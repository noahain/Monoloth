use percent_encoding::percent_decode_str;
use serde::{Deserialize, Serialize};
use std::collections::{HashMap, HashSet};
use std::fs::{self, File};
use std::io::{self, Read};
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicUsize, Ordering};
use std::sync::Mutex;
use std::time::{SystemTime, UNIX_EPOCH};
use zip::ZipArchive;

pub const API_VERSION: u32 = 1;
pub const BUILTIN_SKINS: [&str; 6] = ["solid", "transparent", "acrylic", "glass", "frosted", "aero"];
const ALLOWED_PERMISSIONS: [&str; 7] = [
    "storage",
    "workspace:read",
    "local-service",
    "launch-service",
    "local-websocket",
    "open-external",
    "clipboard",
];
const MAX_FILES: usize = 500;
const MAX_BYTES: u64 = 20 * 1024 * 1024;
const MAX_MANIFEST_BYTES: u64 = 256 * 1024;
const MAX_STORAGE_BYTES: usize = 256 * 1024 * 1024;
const MAX_STORAGE_KEY_BYTES: usize = 128;
static UNIQUE_COUNTER: AtomicUsize = AtomicUsize::new(0);
static STORAGE_LOCK: Mutex<()> = Mutex::new(());

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct ManagedServiceSpec {
    pub id: String,
    pub name: String,
    pub command: String,
    #[serde(default)]
    pub args: Vec<String>,
    #[serde(default)]
    pub env: HashMap<String, String>,
    #[serde(default = "default_service_auth")]
    pub auth: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub username: Option<String>,
    pub ready_path: String,
    #[serde(default = "default_service_timeout_ms")]
    pub timeout_ms: u64,
}

fn default_service_auth() -> String {
    "none".to_string()
}

fn default_service_timeout_ms() -> u64 {
    20_000
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct ExtensionManifest {
    pub id: String,
    pub name: String,
    pub version: String,
    pub api_version: u32,
    #[serde(rename = "type")]
    pub kind: String,
    pub entry: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub author: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub description: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub extends: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub icon: Option<String>,
    #[serde(default)]
    pub permissions: Vec<String>,
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub services: Vec<ManagedServiceSpec>,
}

#[derive(Debug, Clone, PartialEq)]
pub struct InstalledExtension {
    pub id: String,
    pub manifest: Option<ExtensionManifest>,
    pub enabled: bool,
    pub error: Option<String>,
}

pub fn is_valid_id(id: &str) -> bool {
    if id.len() > 64 {
        return false;
    }
    let segments: Vec<&str> = id.split('.').collect();
    segments.len() >= 2
        && segments.iter().all(|segment| {
            !segment.is_empty()
                && !segment.starts_with('-')
                && !segment.ends_with('-')
                && segment
                    .chars()
                    .all(|c| c.is_ascii_lowercase() || c.is_ascii_digit() || c == '-')
        })
}

pub fn is_valid_version(version: &str) -> bool {
    if version.is_empty() || version.len() > 64 {
        return false;
    }
    let mut parts = version.splitn(2, |c| c == '-' || c == '+');
    let core = parts.next().unwrap_or("");
    let suffix = parts.next();
    let numbers: Vec<&str> = core.split('.').collect();
    if numbers.len() != 3 {
        return false;
    }
    if !numbers
        .iter()
        .all(|part| !part.is_empty() && part.chars().all(|c| c.is_ascii_digit()))
    {
        return false;
    }
    match suffix {
        None => true,
        Some(rest) => {
            !rest.is_empty()
                && rest
                    .chars()
                    .all(|c| c.is_ascii_alphanumeric() || c == '-' || c == '.')
        }
    }
}

pub fn validate_relative_path(path: &str) -> Result<(), String> {
    if path.is_empty() || path.starts_with('/') || path.contains('\\') || path.contains('\0') {
        return Err("Path must be a relative path inside the extension folder.".into());
    }
    for segment in path.split('/') {
        if segment.is_empty()
            || segment == "."
            || segment == ".."
            || segment.contains(':')
            || segment.ends_with('.')
            || segment.ends_with(' ')
        {
            return Err("Path must stay inside the extension folder.".into());
        }
    }
    Ok(())
}

pub fn validate_manifest(manifest: &ExtensionManifest) -> Result<(), String> {
    if !is_valid_id(&manifest.id) {
        return Err("Extension id must be lowercase dot-separated segments, for example author.name.".into());
    }
    let name = manifest.name.trim();
    if name.is_empty() || name.chars().count() > 80 {
        return Err("Extension name must be between 1 and 80 characters.".into());
    }
    if !is_valid_version(&manifest.version) {
        return Err("Extension version must be a semantic version such as 1.0.0.".into());
    }
    if manifest.api_version != API_VERSION {
        return Err(format!("Unsupported extension API version: {}", manifest.api_version));
    }
    validate_relative_path(&manifest.entry)?;
    if manifest.author.as_deref().map(|value| value.chars().count() > 120).unwrap_or(false) {
        return Err("Author is too long.".into());
    }
    if manifest.description.as_deref().map(|value| value.chars().count() > 240).unwrap_or(false) {
        return Err("Description is too long.".into());
    }
    match manifest.kind.as_str() {
        "theme" => {
            if !manifest.permissions.is_empty() {
                return Err("Theme extensions cannot request permissions.".into());
            }
            if !manifest.services.is_empty() {
                return Err("Theme extensions cannot declare managed services.".into());
            }
            if !manifest.entry.to_ascii_lowercase().ends_with(".css") {
                return Err("Theme entry must be a .css file.".into());
            }
            let base = manifest.extends.as_deref().unwrap_or("solid");
            if !BUILTIN_SKINS.contains(&base) {
                return Err(format!("Unknown base skin: {}", base));
            }
        }
        "surface" => {
            if manifest.extends.is_some() {
                return Err("Surface extensions cannot set extends.".into());
            }
            if !manifest.entry.to_ascii_lowercase().ends_with(".html") {
                return Err("Surface entry must be an .html file.".into());
            }
            if let Some(icon) = &manifest.icon {
                validate_relative_path(icon)?;
                if !is_surface_icon_path(icon) {
                    return Err("Surface icon must be a PNG, JPEG, WebP, or SVG image.".into());
                }
            }
            if manifest
                .permissions
                .iter()
                .any(|permission| !ALLOWED_PERMISSIONS.contains(&permission.as_str()))
            {
                return Err("Surface requests an unknown permission.".into());
            }
            if !manifest.services.is_empty()
                && !manifest.permissions.iter().any(|permission| permission == "launch-service")
            {
                return Err("Surface must request launch-service permission to declare managed services.".into());
            }
            validate_managed_services(&manifest.services)?;
        }
        other => return Err(format!("Unknown extension type: {}", other)),
    }
    Ok(())
}

fn is_valid_service_id(id: &str) -> bool {
    !id.is_empty()
        && id.len() <= 32
        && !id.starts_with('-')
        && !id.ends_with('-')
        && id
            .bytes()
            .all(|byte| byte.is_ascii_lowercase() || byte.is_ascii_digit() || byte == b'-')
}

fn is_valid_env_name(name: &str) -> bool {
    if name.is_empty() || name.len() > 128 {
        return false;
    }
    let mut bytes = name.bytes();
    let Some(first) = bytes.next() else {
        return false;
    };
    (first.is_ascii_alphabetic() || first == b'_')
        && bytes.all(|byte| byte.is_ascii_alphanumeric() || byte == b'_')
}

fn validate_managed_services(services: &[ManagedServiceSpec]) -> Result<(), String> {
    if services.len() > 8 {
        return Err("Surface can declare at most 8 managed services.".into());
    }
    let mut ids = HashSet::new();
    for service in services {
        if !is_valid_service_id(&service.id) {
            return Err("Managed service id must be lowercase letters, digits, or hyphens, max 32 characters.".into());
        }
        if !ids.insert(service.id.as_str()) {
            return Err("Managed service ids must be unique.".into());
        }
        let name = service.name.trim();
        if name.is_empty() || name.chars().count() > 80 || name.chars().any(char::is_control) {
            return Err("Managed service name must be between 1 and 80 characters without control characters.".into());
        }
        let command = service.command.trim();
        if command.is_empty()
            || command.len() > 512
            || command.chars().any(char::is_control)
            || command.contains('"')
            || command.contains('\'')
        {
            return Err("Managed service command must be 1 to 512 characters without control characters or quotes.".into());
        }
        if service.args.len() > 32 {
            return Err("Managed service can have at most 32 args.".into());
        }
        for arg in &service.args {
            if arg.len() > 1024 || arg.chars().any(char::is_control) {
                return Err("Managed service args must be at most 1024 characters without control characters.".into());
            }
        }
        if service.env.len() > 32 {
            return Err("Managed service can have at most 32 environment variables.".into());
        }
        for (key, value) in &service.env {
            if !is_valid_env_name(key) {
                return Err("Managed service environment variable names must be valid identifiers.".into());
            }
            if value.len() > 2048 || value.chars().any(char::is_control) {
                return Err("Managed service env values must be at most 2048 characters without control characters.".into());
            }
        }
        if !matches!(service.auth.as_str(), "none" | "basic" | "bearer") {
            return Err("Managed service auth must be none, basic, or bearer.".into());
        }
        if let Some(username) = &service.username {
            let trimmed = username.trim();
            if trimmed.is_empty()
                || trimmed.chars().count() > 128
                || trimmed.chars().any(char::is_control)
                || trimmed.contains(':')
                || trimmed.contains('{')
                || trimmed.contains('}')
            {
                return Err("Managed service username must be 1 to 128 characters without control characters, colons, or braces.".into());
            }
        }
        crate::services::validate_request_path(&service.ready_path)
            .map_err(|message| format!("Managed service readyPath: {}", message))?;
        if service.timeout_ms < 1000 || service.timeout_ms > 120_000 {
            return Err("Managed service timeoutMs must be between 1000 and 120000.".into());
        }
    }
    Ok(())
}

fn normalize_css(css: &str) -> String {
    let chars: Vec<char> = css.chars().collect();
    let mut out = String::new();
    let mut i = 0usize;
    let mut quote: Option<char> = None;
    while i < chars.len() {
        let c = chars[i];
        if let Some(q) = quote {
            if c == q {
                quote = None;
                out.push(c);
                i += 1;
            } else if c == '\\' {
                i += 1;
                if i < chars.len() {
                    out.push(chars[i]);
                    i += 1;
                }
            } else {
                out.push(c);
                i += 1;
            }
            continue;
        }
        if c == '"' || c == '\'' {
            quote = Some(c);
            out.push(c);
            i += 1;
            continue;
        }
        if c == '/' && i + 1 < chars.len() && chars[i + 1] == '*' {
            i += 2;
            while i + 1 < chars.len() && !(chars[i] == '*' && chars[i + 1] == '/') {
                i += 1;
            }
            i = (i + 2).min(chars.len());
            continue;
        }
        if c == '\\' {
            i += 1;
            let mut value = 0u32;
            let mut digits = 0usize;
            while i < chars.len() && digits < 6 {
                if let Some(digit) = chars[i].to_digit(16) {
                    value = value * 16 + digit;
                    i += 1;
                    digits += 1;
                } else {
                    break;
                }
            }
            if digits > 0 {
                if i < chars.len() && chars[i].is_whitespace() {
                    i += 1;
                }
                out.push(char::from_u32(value).unwrap_or('\u{FFFD}'));
            } else if i < chars.len() {
                out.push(chars[i]);
                i += 1;
            }
            continue;
        }
        out.push(c);
        i += 1;
    }
    out
}

fn is_local_css_target(target: &str) -> bool {
    if target.starts_with('#') || target.starts_with("data:image/") {
        return true;
    }
    if target.starts_with('/') || target.starts_with('\\') || target.starts_with("//") {
        return false;
    }
    if let Some(first) = target.split('/').next() {
        if first.contains(':') {
            return false;
        }
    }
    !target
        .split(|c| c == '/' || c == '\\')
        .any(|part| part == "..")
}

pub fn validate_theme_css(css: &str) -> Result<(), String> {
    let normalized = normalize_css(css);
    let lower = normalized.to_ascii_lowercase();
    if lower.contains("@import") {
        return Err("Theme CSS cannot use @import.".into());
    }
    if lower.contains("image-set(") {
        return Err("Theme CSS cannot use image-set(); use local url() assets instead.".into());
    }
    let mut search = 0usize;
    while let Some(found) = lower[search..].find("url(") {
        let start = search + found + 4;
        let Some(close) = lower[start..].find(')') else {
            return Err("Theme CSS has an unterminated url().".into());
        };
        let raw = normalized[start..start + close].trim();
        let target = raw.trim_matches(|c| c == '"' || c == '\'').trim();
        if !target.is_empty() && !is_local_css_target(target) {
            return Err(format!("Theme CSS cannot load a remote or absolute resource: {}", target));
        }
        search = start + close + 1;
        if search >= lower.len() {
            break;
        }
    }
    Ok(())
}

pub fn extensions_root(base_dir: &Path) -> PathBuf {
    base_dir.join("extensions")
}

pub fn data_root(base_dir: &Path) -> PathBuf {
    base_dir.join("extension-data")
}

fn unique_suffix() -> String {
    let nanos = SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|duration| duration.as_nanos())
        .unwrap_or(0);
    let count = UNIQUE_COUNTER.fetch_add(1, Ordering::SeqCst);
    format!("{}-{}-{}", std::process::id(), nanos, count)
}

fn is_surface_icon_path(path: &str) -> bool {
    matches!(
        path.rsplit('.').next().unwrap_or("").to_ascii_lowercase().as_str(),
        "png" | "jpg" | "jpeg" | "webp" | "svg"
    )
}

fn validate_pack_files(dir: &Path, manifest: &ExtensionManifest) -> Result<(), String> {
    let canonical_dir =
        fs::canonicalize(dir).map_err(|error| format!("Cannot resolve extension folder: {}", error))?;
    let missing_entry = if manifest.kind == "theme" {
        "Theme stylesheet is missing."
    } else {
        "Surface entry file is missing."
    };
    let entry = fs::canonicalize(dir.join(&manifest.entry))
        .map_err(|_| missing_entry.to_string())?;
    if !entry.starts_with(&canonical_dir) || !entry.is_file() {
        return Err(if manifest.kind == "theme" {
            "Theme stylesheet must be a file inside the extension folder.".into()
        } else {
            "Surface entry must be a file inside the extension folder.".into()
        });
    }
    if manifest.kind == "theme" {
        let css = fs::read_to_string(&entry)
            .map_err(|error| format!("Cannot read theme stylesheet: {}", error))?;
        return validate_theme_css(&css);
    }
    if let Some(icon) = &manifest.icon {
        let canonical_icon =
            fs::canonicalize(dir.join(icon)).map_err(|_| "Surface icon is missing.".to_string())?;
        if !canonical_icon.starts_with(&canonical_dir) || !canonical_icon.is_file() {
            return Err("Surface icon must be an image inside the extension folder.".into());
        }
    }
    Ok(())
}

pub fn read_and_validate_dir(dir: &Path) -> Result<ExtensionManifest, String> {
    let manifest_path = dir.join("extension.json");
    let metadata = fs::metadata(&manifest_path).map_err(|_| "extension.json is missing.".to_string())?;
    if metadata.len() > MAX_MANIFEST_BYTES {
        return Err("extension.json is too large.".into());
    }
    let raw =
        fs::read_to_string(&manifest_path).map_err(|error| format!("Cannot read extension.json: {}", error))?;
    let manifest: ExtensionManifest =
        serde_json::from_str(&raw).map_err(|error| format!("Invalid extension.json: {}", error))?;
    validate_manifest(&manifest)?;
    validate_pack_files(dir, &manifest)?;
    Ok(manifest)
}

pub fn installed_surface(
    extension_id: &str,
    permission: &str,
    denied: &str,
) -> Result<ExtensionManifest, String> {
    if !is_valid_id(extension_id) {
        return Err("Invalid extension id.".into());
    }
    let dir = extensions_root(&crate::config::config_dir()).join(extension_id);
    let manifest = read_and_validate_dir(&dir)
        .map_err(|_| "Extension is not installed or is invalid.".to_string())?;
    if manifest.id != extension_id
        || manifest.kind != "surface"
        || !manifest
            .permissions
            .iter()
            .any(|value| value == permission)
    {
        return Err(denied.to_string());
    }
    Ok(manifest)
}

fn validate_archive_name(name: &str) -> Result<(), String> {
    let normalized = name.replace('\\', "/");
    if normalized.is_empty() || normalized.starts_with('/') || normalized.contains('\0') {
        return Err("Archive contains an unsafe path.".into());
    }
    let trimmed = normalized.trim_end_matches('/');
    if trimmed.is_empty() {
        return Err("Archive contains an unsafe path.".into());
    }
    validate_relative_path(trimmed)
}

struct ZipEntryInfo {
    index: usize,
    relative: String,
    is_dir: bool,
}

struct ZipPlan {
    entries: Vec<ZipEntryInfo>,
}

fn plan_zip(archive: &mut ZipArchive<File>) -> Result<(ExtensionManifest, ZipPlan), String> {
    let mut raw_entries: Vec<(usize, String, bool)> = Vec::new();
    let mut file_count = 0usize;
    let mut total_bytes = 0u64;
    let mut seen = HashSet::new();
    for index in 0..archive.len() {
        let entry = archive.by_index(index).map_err(|error| format!("Cannot read archive: {}", error))?;
        if entry.is_symlink() {
            return Err("Archive cannot contain symbolic links.".into());
        }
        let name = entry.name().replace('\\', "/");
        let is_dir = entry.is_dir() || name.ends_with('/');
        validate_archive_name(&name)?;
        if !is_dir {
            file_count += 1;
            total_bytes = total_bytes.saturating_add(entry.size());
            if file_count > MAX_FILES {
                return Err(format!("Archive has too many files (max {}).", MAX_FILES));
            }
            if total_bytes > MAX_BYTES {
                return Err("Archive is too large unpacked (max 20 MB).".into());
            }
            let key = name.to_ascii_lowercase();
            if !seen.insert(key) {
                return Err("Archive contains duplicate file names.".into());
            }
        }
        raw_entries.push((index, name, is_dir));
    }

    let root_manifest = raw_entries
        .iter()
        .find(|(_, name, is_dir)| !*is_dir && name == "extension.json")
        .map(|(index, _, _)| *index);
    let wrapped_manifests: Vec<(usize, String)> = raw_entries
        .iter()
        .filter(|(_, name, is_dir)| {
            !*is_dir && name.ends_with("/extension.json") && name.matches('/').count() == 1
        })
        .map(|(index, name, _)| (*index, name.clone()))
        .collect();

    let (manifest_index, prefix) = if let Some(index) = root_manifest {
        (index, String::new())
    } else if wrapped_manifests.len() == 1 {
        let (index, name) = &wrapped_manifests[0];
        (*index, name[..name.len() - "extension.json".len()].to_string())
    } else {
        return Err("Archive must contain extension.json at its root or inside one top-level folder.".into());
    };

    let mut entries = Vec::new();
    for (index, name, is_dir) in &raw_entries {
        let is_dir = *is_dir;
        let relative = if prefix.is_empty() {
            name.clone()
        } else if is_dir && name.trim_end_matches('/') == prefix.trim_end_matches('/') {
            continue;
        } else {
            match name.strip_prefix(&prefix) {
                Some(rest) if !rest.is_empty() => rest.to_string(),
                _ => return Err("Archive contains files outside the extension folder.".into()),
            }
        };
        entries.push(ZipEntryInfo {
            index: *index,
            relative: if is_dir { relative.trim_end_matches('/').to_string() } else { relative },
            is_dir,
        });
    }

    let manifest = {
        let mut entry = archive
            .by_index(manifest_index)
            .map_err(|error| format!("Cannot read extension.json: {}", error))?;
        if entry.size() > MAX_MANIFEST_BYTES {
            return Err("extension.json is too large.".into());
        }
        let mut raw = String::new();
        entry
            .read_to_string(&mut raw)
            .map_err(|error| format!("Cannot read extension.json: {}", error))?;
        let manifest: ExtensionManifest =
            serde_json::from_str(&raw).map_err(|error| format!("Invalid extension.json: {}", error))?;
        validate_manifest(&manifest)?;
        manifest
    };
    let entry_index = entries
        .iter()
        .find(|entry| !entry.is_dir && entry.relative == manifest.entry)
        .map(|entry| entry.index)
        .ok_or_else(|| "Extension entry file is missing from the archive.".to_string())?;
    if manifest.kind == "theme" {
        let mut entry = archive
            .by_index(entry_index)
            .map_err(|error| error.to_string())?;
        if entry.size() > MAX_BYTES {
            return Err("Extension is too large (max 20 MB unpacked).".into());
        }
        let mut css = String::new();
        entry
            .read_to_string(&mut css)
            .map_err(|error| format!("Cannot read theme stylesheet: {}", error))?;
        validate_theme_css(&css)?;
    }
    if manifest.kind == "surface" {
        if let Some(icon) = &manifest.icon {
            if !entries
                .iter()
                .any(|entry| !entry.is_dir && entry.relative.as_str() == icon.as_str())
            {
                return Err("Surface icon is missing from the archive.".into());
            }
        }
    }
    Ok((manifest, ZipPlan { entries }))
}

fn copy_dir_limited(src: &Path, dst: &Path) -> Result<(), String> {
    let mut files = 0usize;
    let mut bytes = 0u64;
    let mut stack = vec![(src.to_path_buf(), dst.to_path_buf())];
    fs::create_dir_all(dst).map_err(|error| format!("Cannot create staging folder: {}", error))?;
    while let Some((from, to)) = stack.pop() {
        let children =
            fs::read_dir(&from).map_err(|error| format!("Cannot read extension folder: {}", error))?;
        for child in children {
            let child = child.map_err(|error| error.to_string())?;
            let path = child.path();
            let meta = fs::symlink_metadata(&path).map_err(|error| error.to_string())?;
            if meta.file_type().is_symlink() {
                return Err("Extension folders cannot contain symbolic links.".into());
            }
            let target = to.join(child.file_name());
            if meta.is_dir() {
                fs::create_dir_all(&target).map_err(|error| error.to_string())?;
                stack.push((path, target));
            } else if meta.is_file() {
                files += 1;
                bytes = bytes.saturating_add(meta.len());
                if files > MAX_FILES {
                    return Err(format!("Extension has too many files (max {}).", MAX_FILES));
                }
                if bytes > MAX_BYTES {
                    return Err("Extension is too large (max 20 MB unpacked).".into());
                }
                fs::copy(&path, &target)
                    .map_err(|error| format!("Cannot copy extension file: {}", error))?;
            }
        }
    }
    Ok(())
}

fn extract_zip(source: &Path, staging: &Path) -> Result<ExtensionManifest, String> {
    let file = File::open(source).map_err(|error| format!("Cannot open archive: {}", error))?;
    let mut archive =
        ZipArchive::new(file).map_err(|error| format!("Invalid zip archive: {}", error))?;
    let (manifest, plan) = plan_zip(&mut archive)?;
    let mut budget = MAX_BYTES;
    for entry_info in &plan.entries {
        if entry_info.is_dir {
            continue;
        }
        let target = entry_info
            .relative
            .split('/')
            .fold(staging.to_path_buf(), |path, segment| path.join(segment));
        if let Some(parent) = target.parent() {
            fs::create_dir_all(parent)
                .map_err(|error| format!("Cannot create folder in archive: {}", error))?;
        }
        let mut entry = archive
            .by_index(entry_info.index)
            .map_err(|error| error.to_string())?;
        let mut output =
            File::create(&target).map_err(|error| format!("Cannot extract archive: {}", error))?;
        let written = {
            let mut limited = (&mut entry).take(budget.saturating_add(1));
            io::copy(&mut limited, &mut output)
                .map_err(|error| format!("Cannot extract archive: {}", error))?
        };
        if written > budget {
            return Err("Archive is too large unpacked (max 20 MB).".into());
        }
        budget -= written;
    }
    Ok(manifest)
}

pub fn inspect_source(source: &Path) -> Result<ExtensionManifest, String> {
    if source.is_dir() {
        return read_and_validate_dir(source);
    }
    if !source.is_file() {
        return Err("Choose an extension folder or .zip file.".into());
    }
    let file = File::open(source).map_err(|error| format!("Cannot open archive: {}", error))?;
    let mut archive =
        ZipArchive::new(file).map_err(|error| format!("Invalid zip archive: {}", error))?;
    let (manifest, _) = plan_zip(&mut archive)?;
    Ok(manifest)
}

pub fn install_source(source: &Path, base_dir: &Path, overwrite: bool) -> Result<ExtensionManifest, String> {
    let root = extensions_root(base_dir);
    fs::create_dir_all(&root).map_err(|error| format!("Cannot create extensions folder: {}", error))?;
    let manifest = inspect_source(source)?;
    if source.is_dir() {
        let canonical_source = fs::canonicalize(source).map_err(|error| error.to_string())?;
        let canonical_root = fs::canonicalize(&root).map_err(|error| error.to_string())?;
        if canonical_root.starts_with(&canonical_source) {
            return Err("Choose the extension folder itself, not a folder that contains the extensions folder.".into());
        }
    }
    let target = root.join(&manifest.id);
    if target.exists() && !overwrite {
        return Err(format!("Extension {} is already installed.", manifest.id));
    }
    let staging = root.join(format!(".staging-{}-{}", manifest.id, unique_suffix()));
    let result = (|| -> Result<ExtensionManifest, String> {
        fs::create_dir_all(&staging).map_err(|error| format!("Cannot create staging folder: {}", error))?;
        if source.is_dir() {
            copy_dir_limited(source, &staging)?;
        } else {
            extract_zip(source, &staging)?;
        }
        let staged_manifest = read_and_validate_dir(&staging)?;
        if staged_manifest.id != manifest.id {
            return Err("Extension id changed while installing.".into());
        }
        let backup = root.join(format!(".backup-{}-{}", manifest.id, unique_suffix()));
        let had_old = target.exists();
        if had_old {
            fs::rename(&target, &backup)
                .map_err(|error| format!("Cannot replace existing extension: {}", error))?;
        }
        if let Err(error) = fs::rename(&staging, &target) {
            if had_old {
                let _ = fs::rename(&backup, &target);
            }
            return Err(format!("Cannot install extension: {}", error));
        }
        if had_old {
            let _ = fs::remove_dir_all(&backup);
        }
        Ok(staged_manifest)
    })();
    if result.is_err() {
        let _ = fs::remove_dir_all(&staging);
    }
    result
}

pub fn scan_installed(base_dir: &Path, enabled: &HashMap<String, bool>) -> Vec<InstalledExtension> {
    let root = extensions_root(base_dir);
    let mut result = Vec::new();
    let Ok(entries) = fs::read_dir(&root) else {
        return result;
    };
    for entry in entries.flatten() {
        let dir_name = entry.file_name().to_string_lossy().to_string();
        let path = entry.path();
        if !path.is_dir() || dir_name.starts_with('.') {
            continue;
        }
        let is_enabled = enabled.get(&dir_name).copied().unwrap_or(true);
        match read_and_validate_dir(&path) {
            Ok(manifest) if manifest.id == dir_name => {
                result.push(InstalledExtension {
                    id: manifest.id.clone(),
                    manifest: Some(manifest),
                    enabled: is_enabled,
                    error: None,
                });
            }
            Ok(_) => result.push(InstalledExtension {
                id: dir_name,
                manifest: None,
                enabled: is_enabled,
                error: Some("Folder name does not match the extension id.".into()),
            }),
            Err(error) => result.push(InstalledExtension {
                id: dir_name,
                manifest: None,
                enabled: is_enabled,
                error: Some(error),
            }),
        }
    }
    result.sort_by(|a, b| a.id.cmp(&b.id));
    result
}

pub fn remove_installed(base_dir: &Path, id: &str, delete_data: bool) -> Result<(), String> {
    if !is_valid_id(id) {
        return Err("Invalid extension id.".into());
    }
    let root = extensions_root(base_dir);
    let target = root.join(id);
    if target.exists() {
        let canonical_root = fs::canonicalize(&root).map_err(|error| error.to_string())?;
        let canonical_target = fs::canonicalize(&target).map_err(|error| error.to_string())?;
        if !canonical_target.starts_with(&canonical_root) {
            return Err("Refusing to remove a path outside the extensions folder.".into());
        }
        fs::remove_dir_all(&canonical_target)
            .map_err(|error| format!("Cannot remove extension: {}", error))?;
    }
    if delete_data {
        let data_dir = data_root(base_dir);
        let data_target = data_dir.join(id);
        if data_target.exists() {
            let canonical_data_root = fs::canonicalize(&data_dir).map_err(|error| error.to_string())?;
            let canonical_data_target =
                fs::canonicalize(&data_target).map_err(|error| error.to_string())?;
            if canonical_data_target.starts_with(&canonical_data_root) {
                fs::remove_dir_all(&canonical_data_target).map_err(|error| error.to_string())?;
            }
        }
    }
    Ok(())
}

pub fn resolve_asset(base_dir: &Path, request_path: &str) -> Result<(String, PathBuf), String> {
    let trimmed = request_path.trim_start_matches('/');
    let raw_parts: Vec<&str> = trimmed.split('/').collect();
    if raw_parts.len() < 2 {
        return Err("Not found".into());
    }
    let id = percent_decode_str(raw_parts[0])
        .decode_utf8()
        .map_err(|_| "Invalid path".to_string())?
        .to_string();
    if !is_valid_id(&id) {
        return Err("Not found".into());
    }
    let mut segments = Vec::new();
    for raw in &raw_parts[1..] {
        let segment = percent_decode_str(raw)
            .decode_utf8()
            .map_err(|_| "Invalid path".to_string())?;
        if segment.is_empty()
            || segment == "."
            || segment == ".."
            || segment.contains('/')
            || segment.contains('\\')
            || segment.contains('\0')
        {
            return Err("Invalid path".into());
        }
        segments.push(segment.to_string());
    }
    let canonical_root =
        fs::canonicalize(extensions_root(base_dir).join(&id)).map_err(|_| "Not found".to_string())?;
    let candidate = segments
        .iter()
        .fold(canonical_root.clone(), |path, segment| path.join(segment));
    let canonical = fs::canonicalize(candidate).map_err(|_| "Not found".to_string())?;
    if !canonical.starts_with(&canonical_root) || !canonical.is_file() {
        return Err("Not found".into());
    }
    Ok((id, canonical))
}



fn ensure_storage_allowed(base_dir: &Path, id: &str) -> Result<(), String> {
    if !is_valid_id(id) {
        return Err("Invalid extension id.".into());
    }
    let dir = extensions_root(base_dir).join(id);
    if !dir.is_dir() {
        return Err("Extension is not installed.".into());
    }
    let manifest = read_and_validate_dir(&dir)?;
    if manifest.id != id {
        return Err("Extension folder name does not match its id.".into());
    }
    if manifest.kind != "surface" {
        return Err("Only surface extensions can use extension storage.".into());
    }
    if !manifest.permissions.iter().any(|permission| permission == "storage") {
        return Err("Extension does not declare the storage permission.".into());
    }
    Ok(())
}

fn validate_storage_key(key: &str) -> Result<(), String> {
    if key.is_empty()
        || key.len() > MAX_STORAGE_KEY_BYTES
        || key.chars().any(char::is_control)
    {
        return Err("Storage key must be 1 to 128 characters without control characters.".into());
    }
    Ok(())
}

fn storage_dir(base_dir: &Path, id: &str) -> PathBuf {
    data_root(base_dir).join(id).join("storage")
}

fn legacy_storage_file(base_dir: &Path, id: &str) -> PathBuf {
    data_root(base_dir).join(id).join("storage.json")
}

fn storage_key_name(key: &str) -> String {
    let mut first: u64 = 0xcbf29ce484222325;
    let mut second: u64 = 0x84222325cbf29ce4;
    for byte in key.as_bytes() {
        first ^= u64::from(*byte);
        first = first.wrapping_mul(0x100000001b3);
        second = second.wrapping_mul(0x100000001b3);
        second ^= u64::from(*byte);
    }
    format!("{:016x}{:016x}.json", first, second)
}

fn storage_entry_path(storage_dir: &Path, key: &str) -> PathBuf {
    storage_dir.join(storage_key_name(key))
}

fn quota_error(limit: usize) -> String {
    if limit >= 1024 * 1024 && limit % (1024 * 1024) == 0 {
        format!(
            "Extension storage quota exceeded ({} MB).",
            limit / (1024 * 1024)
        )
    } else {
        format!("Extension storage quota exceeded ({} bytes).", limit)
    }
}

fn storage_usage(storage_dir: &Path) -> Result<usize, String> {
    let entries = match fs::read_dir(storage_dir) {
        Ok(entries) => entries,
        Err(error) if error.kind() == io::ErrorKind::NotFound => return Ok(0),
        Err(error) => return Err(format!("Cannot read extension storage: {}", error)),
    };
    let mut total = 0usize;
    for entry in entries {
        let entry = entry.map_err(|error| format!("Cannot read extension storage: {}", error))?;
        let metadata = entry
            .metadata()
            .map_err(|error| format!("Cannot read extension storage: {}", error))?;
        if metadata.is_file() {
            total = total.saturating_add(metadata.len() as usize);
        }
    }
    Ok(total)
}

fn read_storage_entry(
    storage_dir: &Path,
    key: &str,
) -> Result<Option<serde_json::Value>, String> {
    let path = storage_entry_path(storage_dir, key);
    let bytes = match fs::read(&path) {
        Ok(bytes) => bytes,
        Err(error) if error.kind() == io::ErrorKind::NotFound => return Ok(None),
        Err(error) => return Err(format!("Cannot read extension storage: {}", error)),
    };
    let entry: serde_json::Value = serde_json::from_slice(&bytes)
        .map_err(|_| "Stored extension data is unreadable.".to_string())?;
    let object = entry
        .as_object()
        .ok_or_else(|| "Stored extension data is unreadable.".to_string())?;
    let stored_key = object
        .get("key")
        .and_then(|value| value.as_str())
        .ok_or_else(|| "Stored extension data is unreadable.".to_string())?;
    if stored_key != key {
        return Err("Stored extension data is unreadable.".into());
    }
    Ok(Some(
        object
            .get("value")
            .cloned()
            .unwrap_or(serde_json::Value::Null),
    ))
}

fn write_storage_entry(
    storage_dir: &Path,
    key: &str,
    value: &serde_json::Value,
    limit: usize,
) -> Result<(), String> {
    let entry = serde_json::json!({ "key": key, "value": value });
    let bytes = serde_json::to_vec(&entry)
        .map_err(|error| format!("Cannot encode extension storage: {}", error))?;
    let target = storage_entry_path(storage_dir, key);
    let old_size = match fs::metadata(&target) {
        Ok(metadata) => metadata.len() as usize,
        Err(error) if error.kind() == io::ErrorKind::NotFound => 0,
        Err(error) => return Err(format!("Cannot read extension storage: {}", error)),
    };
    let other_bytes = storage_usage(storage_dir)?.saturating_sub(old_size);
    if other_bytes.saturating_add(bytes.len()) > limit {
        return Err(quota_error(limit));
    }
    fs::create_dir_all(storage_dir)
        .map_err(|error| format!("Cannot create extension storage: {}", error))?;
    let temp = storage_dir.join(format!(".storage-{}.tmp", unique_suffix()));
    let backup = storage_dir.join(format!(".storage-{}.bak", unique_suffix()));
    fs::write(&temp, bytes)
        .map_err(|error| format!("Cannot write extension storage: {}", error))?;
    let had_old = target.exists();
    if had_old {
        if let Err(error) = fs::rename(&target, &backup) {
            let _ = fs::remove_file(&temp);
            return Err(format!("Cannot update extension storage: {}", error));
        }
    }
    if let Err(error) = fs::rename(&temp, &target) {
        let _ = fs::remove_file(&temp);
        if had_old {
            let _ = fs::rename(&backup, &target);
        }
        return Err(format!("Cannot update extension storage: {}", error));
    }
    if had_old {
        let _ = fs::remove_file(&backup);
    }
    Ok(())
}

fn migrate_legacy_storage(base_dir: &Path, id: &str) -> Result<(), String> {
    let legacy = legacy_storage_file(base_dir, id);
    let bytes = match fs::read(&legacy) {
        Ok(bytes) => bytes,
        Err(error) if error.kind() == io::ErrorKind::NotFound => return Ok(()),
        Err(error) => return Err(format!("Cannot read extension storage: {}", error)),
    };
    if bytes.len() > MAX_STORAGE_BYTES {
        return Err("Extension storage is over its quota.".into());
    }
    let value: serde_json::Value = serde_json::from_slice(&bytes)
        .map_err(|_| "Stored extension data is unreadable.".to_string())?;
    let map = value
        .as_object()
        .ok_or_else(|| "Stored extension data is unreadable.".to_string())?;
    let storage_dir = storage_dir(base_dir, id);
    for (key, value) in map {
        validate_storage_key(key).map_err(|_| "Stored extension data is unreadable.".to_string())?;
        write_storage_entry(&storage_dir, key, value, MAX_STORAGE_BYTES)?;
    }
    let _ = fs::remove_file(&legacy);
    Ok(())
}

fn with_storage_access<T>(
    base_dir: &Path,
    id: &str,
    key: &str,
    action: impl FnOnce(&Path) -> Result<T, String>,
) -> Result<T, String> {
    ensure_storage_allowed(base_dir, id)?;
    validate_storage_key(key)?;
    let _guard = STORAGE_LOCK
        .lock()
        .map_err(|_| "Extension storage is busy.".to_string())?;
    migrate_legacy_storage(base_dir, id)?;
    action(&storage_dir(base_dir, id))
}

pub fn get_installed_storage(
    base_dir: &Path,
    id: &str,
    key: &str,
) -> Result<Option<serde_json::Value>, String> {
    with_storage_access(base_dir, id, key, |directory| {
        read_storage_entry(directory, key)
    })
}

pub fn set_installed_storage(
    base_dir: &Path,
    id: &str,
    key: &str,
    value: serde_json::Value,
) -> Result<(), String> {
    set_installed_storage_with_limit(base_dir, id, key, value, MAX_STORAGE_BYTES)
}

fn set_installed_storage_with_limit(
    base_dir: &Path,
    id: &str,
    key: &str,
    value: serde_json::Value,
    limit: usize,
) -> Result<(), String> {
    with_storage_access(base_dir, id, key, |directory| {
        write_storage_entry(directory, key, &value, limit)
    })
}

pub fn remove_installed_storage(base_dir: &Path, id: &str, key: &str) -> Result<(), String> {
    with_storage_access(base_dir, id, key, |directory| {
        let path = storage_entry_path(directory, key);
        match fs::remove_file(&path) {
            Ok(()) => Ok(()),
            Err(error) if error.kind() == io::ErrorKind::NotFound => Ok(()),
            Err(error) => Err(format!("Cannot remove extension storage: {}", error)),
        }
    })
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::io::{Cursor, Write};

    static TEMP_COUNTER: AtomicUsize = AtomicUsize::new(0);

    fn temp_base(name: &str) -> PathBuf {
        let dir = std::env::temp_dir().join(format!(
            "monoloth-ext-{}-{}-{}",
            name,
            std::process::id(),
            TEMP_COUNTER.fetch_add(1, Ordering::SeqCst)
        ));
        let _ = fs::remove_dir_all(&dir);
        fs::create_dir_all(&dir).unwrap();
        dir
    }

    fn valid_theme() -> ExtensionManifest {
        ExtensionManifest {
            id: "friend.midnight".into(),
            name: "Midnight".into(),
            version: "1.0.0".into(),
            api_version: API_VERSION,
            kind: "theme".into(),
            entry: "theme.css".into(),
            author: Some("Friend".into()),
            description: Some("A dark theme".into()),
            extends: Some("solid".into()),
            icon: None,
            permissions: vec![],
            services: vec![],
        }
    }

    fn write_theme_dir(dir: &Path, css: &str) {
        fs::create_dir_all(dir).unwrap();
        fs::write(
            dir.join("extension.json"),
            r#"{"id":"friend.midnight","name":"Midnight","version":"1.0.0","apiVersion":1,"type":"theme","extends":"glass","entry":"theme.css"}"#,
        )
        .unwrap();
        fs::write(dir.join("theme.css"), css).unwrap();
    }

    fn zip_bytes(files: &[(&str, &[u8])]) -> Vec<u8> {
        let mut writer = zip::ZipWriter::new(Cursor::new(Vec::new()));
        let options = zip::write::SimpleFileOptions::default();
        for (name, data) in files {
            writer.start_file(*name, options).unwrap();
            writer.write_all(*data).unwrap();
        }
        writer.finish().unwrap().into_inner()
    }

    #[test]
    fn accepts_valid_theme_manifest() {
        assert!(validate_manifest(&valid_theme()).is_ok());
    }

    #[test]
    fn validates_ids_paths_and_versions() {
        for id in ["friend.midnight", "noah.opencode-ui", "a1.b2-c3"] {
            assert!(is_valid_id(id), "expected valid id: {id}");
        }
        for id in [
            "midnight",
            "Friend.Midnight",
            ".midnight",
            "friend..midnight",
            "friend/evil",
            "friend.-bad",
        ] {
            assert!(!is_valid_id(id), "expected invalid id: {id}");
        }
        assert!(is_valid_version("1.2.3"));
        assert!(is_valid_version("1.2.3-beta.1"));
        assert!(!is_valid_version("1.2"));
        assert!(!is_valid_version("v1.2.3"));
        assert!(validate_relative_path("assets/bg image.png").is_ok());
        for path in [
            "",
            "/theme.css",
            "../theme.css",
            "assets/../../theme.css",
            "assets\\bg.png",
            "C:/theme.css",
            "assets//bg.png",
        ] {
            assert!(validate_relative_path(path).is_err(), "expected invalid path: {path}");
        }
    }

    #[test]
    fn rejects_invalid_theme_manifests() {
        let mut bad = valid_theme();
        bad.extends = Some("nope".into());
        assert!(validate_manifest(&bad).is_err());

        let mut bad = valid_theme();
        bad.permissions = vec!["storage".into()];
        assert!(validate_manifest(&bad).is_err());

        let mut bad = valid_theme();
        bad.entry = "theme.js".into();
        assert!(validate_manifest(&bad).is_err());

        let mut bad = valid_theme();
        bad.api_version = 2;
        assert!(validate_manifest(&bad).is_err());
    }

    #[test]
    fn validates_surface_manifest_shape() {
        let mut surface = valid_theme();
        surface.kind = "surface".into();
        surface.entry = "index.html".into();
        surface.extends = None;
        surface.permissions = vec!["storage".into(), "workspace:read".into()];
        assert!(validate_manifest(&surface).is_ok());

        surface.permissions.push("root".into());
        assert!(validate_manifest(&surface).is_err());
    }

    #[test]
    fn accepts_new_surface_permissions() {
        let mut surface = valid_theme();
        surface.kind = "surface".into();
        surface.entry = "index.html".into();
        surface.extends = None;
        surface.permissions = vec![
            "local-websocket".into(),
            "open-external".into(),
            "clipboard".into(),
        ];
        assert!(validate_manifest(&surface).is_ok());

        surface.permissions.push("root".into());
        assert!(validate_manifest(&surface).is_err());
    }

    #[test]
    fn validates_declared_managed_services() {
        let mut surface = valid_theme();
        surface.kind = "surface".into();
        surface.entry = "index.html".into();
        surface.extends = None;
        surface.permissions = vec!["launch-service".into(), "local-service".into()];
        let service = ManagedServiceSpec {
            id: "opencode".into(),
            name: "OpenCode".into(),
            command: "opencode".into(),
            args: vec!["serve".into(), "--port".into(), "{port}".into()],
            env: HashMap::from([("OPENCODE_SERVER_PASSWORD".into(), "{password}".into())]),
            auth: "basic".into(),
            username: Some("opencode".into()),
            ready_path: "/api/session".into(),
            timeout_ms: 20_000,
        };
        surface.services = vec![service.clone()];
        assert!(validate_manifest(&surface).is_ok());

        let mut no_permission = surface.clone();
        no_permission.permissions = vec!["local-service".into()];
        assert!(validate_manifest(&no_permission).is_err());

        let mut duplicate = surface.clone();
        duplicate.services.push(service.clone());
        assert!(validate_manifest(&duplicate).is_err());

        let mut bad_service = surface.clone();
        bad_service.services[0].ready_path = "api/session".into();
        assert!(validate_manifest(&bad_service).is_err());

        let mut bad_auth = surface.clone();
        bad_auth.services[0].auth = "digest".into();
        assert!(validate_manifest(&bad_auth).is_err());

        let mut bad_username = surface.clone();
        bad_username.services[0].username = Some("bad{name}".into());
        assert!(validate_manifest(&bad_username).is_err());

        let mut bad_timeout = surface.clone();
        bad_timeout.services[0].timeout_ms = 500;
        assert!(validate_manifest(&bad_timeout).is_err());

        let mut theme = valid_theme();
        theme.services = vec![service];
        assert!(validate_manifest(&theme).is_err());
    }

    #[test]
    fn accepts_local_theme_assets() {
        let css = r#"
            .sidebar { background: url("assets/bg.png") center / cover; }
            .icon { mask: url(icon.svg); }
            .data { background: url(data:image/png;base64,AAAA); }
            .filter { filter: url(#blur); }
        "#;
        assert!(validate_theme_css(css).is_ok());
    }

    #[test]
    fn rejects_remote_imports_and_escaped_urls() {
        for css in [
            "@import url(https://evil.test/a.css);",
            "@import 'theme.css';",
            ".x { background: url(https://evil.test/a.png); }",
            ".x { background: url(//evil.test/a.png); }",
            ".x { background: url(file:///etc/passwd); }",
            ".x { background: url(\\68 ttps://evil.test/a.png); }",
            "@im/**/port url(https://evil.test/a.css);",
            ".x { background: image-set('https://evil.test/a.png' 1x); }",
            ".x { background: url(assets/../secret.png); }",
        ] {
            assert!(validate_theme_css(css).is_err(), "expected reject: {css}");
        }
    }

    #[test]
    fn installs_updates_lists_and_removes_a_folder_pack() {
        let base = temp_base("install");
        let source = base.join("source");
        write_theme_dir(&source, ".sidebar { --sidebar-bg: #101010; }");

        let installed = install_source(&source, &base, false).unwrap();
        assert_eq!(installed.id, "friend.midnight");
        assert!(base.join("extensions/friend.midnight/theme.css").is_file());
        assert!(install_source(&source, &base, false).is_err());

        write_theme_dir(&source, ".sidebar { --sidebar-bg: #121212; }");
        assert!(install_source(&source, &base, true).is_ok());
        let listed = scan_installed(&base, &HashMap::new());
        assert_eq!(listed.len(), 1);
        assert_eq!(listed[0].manifest.as_ref().unwrap().id, "friend.midnight");

        fs::create_dir_all(base.join("extension-data/friend.midnight")).unwrap();
        remove_installed(&base, "friend.midnight", true).unwrap();
        assert!(!base.join("extensions/friend.midnight").exists());
        assert!(!base.join("extension-data/friend.midnight").exists());
        let _ = fs::remove_dir_all(base);
    }

    #[test]
    fn installs_a_wrapped_zip_with_windows_backslash_entries() {
        let base = temp_base("winzip");
        let archive = base.join("midnight-win.zip");
        let manifest = r#"{"id":"friend.midnight","name":"Midnight","version":"1.0.0","apiVersion":1,"type":"theme","entry":"theme.css"}"#;
        let bytes = zip_bytes(&[
            ("Midnight\\extension.json", manifest.as_bytes()),
            ("Midnight\\theme.css", b".stage { color: var(--fg); }"),
            ("Midnight\\assets\\ember.svg", b"<svg/>"),
        ]);
        fs::write(&archive, bytes).unwrap();

        assert_eq!(inspect_source(&archive).unwrap().id, "friend.midnight");
        install_source(&archive, &base, false).unwrap();
        assert!(base.join("extensions/friend.midnight/theme.css").is_file());
        assert!(base.join("extensions/friend.midnight/assets/ember.svg").is_file());

        let traversal = base.join("traversal-win.zip");
        let traversal_bytes = zip_bytes(&[
            ("extension.json", manifest.as_bytes()),
            ("theme.css", b"body {}"),
            ("..\\escape.txt", b"nope"),
        ]);
        fs::write(&traversal, traversal_bytes).unwrap();
        assert!(inspect_source(&traversal).is_err());

        let _ = fs::remove_dir_all(base);
    }

    #[test]
    fn installs_a_wrapped_zip_and_rejects_remote_css() {
        let base = temp_base("zip");
        let archive = base.join("midnight.zip");
        let manifest = r#"{"id":"friend.midnight","name":"Midnight","version":"1.0.0","apiVersion":1,"type":"theme","entry":"theme.css"}"#;
        let bytes = zip_bytes(&[
            ("Midnight/extension.json", manifest.as_bytes()),
            ("Midnight/theme.css", b".stage { color: var(--fg); }"),
        ]);
        fs::write(&archive, bytes).unwrap();

        assert_eq!(inspect_source(&archive).unwrap().id, "friend.midnight");
        install_source(&archive, &base, false).unwrap();
        assert!(resolve_asset(&base, "/friend.midnight/theme.css").is_ok());
        assert!(resolve_asset(&base, "/friend.midnight/../extension.json").is_err());
        assert!(resolve_asset(&base, "/other.pack/theme.css").is_err());

        let bad = base.join("bad.zip");
        let bad_bytes = zip_bytes(&[
            ("extension.json", manifest.as_bytes()),
            ("theme.css", b".stage { background: url(https://evil.test/a.png); }"),
        ]);
        fs::write(&bad, bad_bytes).unwrap();
        assert!(inspect_source(&bad).is_err());

        let traversal = base.join("traversal.zip");
        let traversal_bytes = zip_bytes(&[
            ("extension.json", manifest.as_bytes()),
            ("theme.css", b"body {}"),
            ("../escape.txt", b"nope"),
        ]);
        fs::write(&traversal, traversal_bytes).unwrap();
        assert!(inspect_source(&traversal).is_err());

        let _ = fs::remove_dir_all(base);
    }

    #[test]
    fn installs_a_surface_pack_and_validates_its_files() {
        let base = temp_base("surface");
        let archive = base.join("notes.zip");
        let manifest = r#"{"id":"friend.notes","name":"Notes","version":"1.0.0","apiVersion":1,"type":"surface","entry":"index.html","icon":"icon.svg","permissions":["storage","workspace:read"]}"#;
        let bytes = zip_bytes(&[
            ("notes/extension.json", manifest.as_bytes()),
            ("notes/index.html", b"<!doctype html><html><body>Notes</body></html>"),
            ("notes/app.js", b"window.parent.postMessage({v:1}, '*');"),
            ("notes/icon.svg", b"<svg xmlns='http://www.w3.org/2000/svg'/>"),
        ]);
        fs::write(&archive, bytes).unwrap();

        assert_eq!(inspect_source(&archive).unwrap().kind, "surface");
        install_source(&archive, &base, false).unwrap();
        assert!(base.join("extensions/friend.notes/index.html").is_file());
        assert_eq!(
            resolve_asset(&base, "/friend.notes/index.html").unwrap().0,
            "friend.notes"
        );
        assert!(resolve_asset(&base, "/friend.notes/app.js").is_ok());
        assert!(resolve_asset(&base, "/friend.notes/icon.svg").is_ok());
        assert!(resolve_asset(&base, "/friend.notes/../extension.json").is_err());

        let missing_icon = base.join("missing-icon.zip");
        let missing_bytes = zip_bytes(&[
            ("extension.json", manifest.as_bytes()),
            ("index.html", b"<!doctype html>"),
        ]);
        fs::write(&missing_icon, missing_bytes).unwrap();
        assert!(inspect_source(&missing_icon).is_err());

        let bad_icon_manifest = manifest.replace("icon.svg", "icon.txt");
        let bad_icon = base.join("bad-icon.zip");
        let bad_bytes = zip_bytes(&[
            ("extension.json", bad_icon_manifest.as_bytes()),
            ("index.html", b"<!doctype html>"),
            ("icon.txt", b"not an image"),
        ]);
        fs::write(&bad_icon, bad_bytes).unwrap();
        assert!(inspect_source(&bad_icon).is_err());

        let _ = fs::remove_dir_all(base);
    }

    #[test]
    fn stores_surface_data_with_a_quota_and_key_limits() {
        let base = temp_base("storage");
        let dir = extensions_root(&base).join("friend.notes");
        fs::create_dir_all(&dir).unwrap();
        fs::write(
            dir.join("extension.json"),
            r#"{"id":"friend.notes","name":"Notes","version":"1.0.0","apiVersion":1,"type":"surface","entry":"index.html","permissions":["storage"]}"#,
        )
        .unwrap();
        fs::write(dir.join("index.html"), "<!doctype html>").unwrap();

        assert_eq!(get_installed_storage(&base, "friend.notes", "note").unwrap(), None);
        set_installed_storage(
            &base,
            "friend.notes",
            "note",
            serde_json::json!({ "text": "First light", "pinned": true }),
        )
        .unwrap();
        assert_eq!(
            get_installed_storage(&base, "friend.notes", "note").unwrap(),
            Some(serde_json::json!({ "text": "First light", "pinned": true }))
        );
        set_installed_storage(&base, "friend.notes", "count", serde_json::json!(2)).unwrap();
        remove_installed_storage(&base, "friend.notes", "note").unwrap();
        assert_eq!(get_installed_storage(&base, "friend.notes", "note").unwrap(), None);
        assert_eq!(
            get_installed_storage(&base, "friend.notes", "count").unwrap(),
            Some(serde_json::json!(2))
        );
        remove_installed_storage(&base, "friend.notes", "missing").unwrap();

        let long_key = "k".repeat(129);
        for key in ["", "bad\nkey", long_key.as_str()] {
            assert!(set_installed_storage(&base, "friend.notes", key, serde_json::json!(1)).is_err());
        }
        let storage_path = data_root(&base).join("friend.notes");
        assert!(storage_path.join("storage").is_dir());
        assert!(!storage_path.join("storage.json").exists());
        let huge = "x".repeat(4096);
        let error = set_installed_storage_with_limit(
            &base,
            "friend.notes",
            "huge",
            serde_json::Value::String(huge),
            4096,
        )
        .unwrap_err();
        assert!(error.contains("quota"), "unexpected error: {error}");
        assert_eq!(get_installed_storage(&base, "friend.notes", "huge").unwrap(), None);

        let _ = fs::remove_dir_all(base);
    }

    #[test]
    fn migrates_legacy_storage_into_per_key_files() {
        let base = temp_base("storage-migration");
        let dir = extensions_root(&base).join("friend.notes");
        fs::create_dir_all(&dir).unwrap();
        fs::write(
            dir.join("extension.json"),
            r#"{"id":"friend.notes","name":"Notes","version":"1.0.0","apiVersion":1,"type":"surface","entry":"index.html","permissions":["storage"]}"#,
        )
        .unwrap();
        fs::write(dir.join("index.html"), "<!doctype html>").unwrap();
        let data = data_root(&base).join("friend.notes");
        fs::create_dir_all(&data).unwrap();
        fs::write(
            data.join("storage.json"),
            r#"{"note":"Legacy note","count":2}"#,
        )
        .unwrap();

        assert_eq!(
            get_installed_storage(&base, "friend.notes", "note").unwrap(),
            Some(serde_json::json!("Legacy note"))
        );
        assert_eq!(
            get_installed_storage(&base, "friend.notes", "count").unwrap(),
            Some(serde_json::json!(2))
        );
        assert!(!data.join("storage.json").exists());
        assert!(data.join("storage").is_dir());

        set_installed_storage(&base, "friend.notes", "count", serde_json::json!(3)).unwrap();
        assert_eq!(
            get_installed_storage(&base, "friend.notes", "count").unwrap(),
            Some(serde_json::json!(3))
        );
        remove_installed_storage(&base, "friend.notes", "note").unwrap();
        assert_eq!(
            get_installed_storage(&base, "friend.notes", "note").unwrap(),
            None
        );

        let _ = fs::remove_dir_all(base);
    }

    #[test]
    fn requires_storage_permission_for_surface_data() {
        let base = temp_base("storage-permission");
        let dir = extensions_root(&base).join("friend.closed");
        fs::create_dir_all(&dir).unwrap();
        fs::write(
            dir.join("extension.json"),
            r#"{"id":"friend.closed","name":"Closed","version":"1.0.0","apiVersion":1,"type":"surface","entry":"index.html","permissions":["workspace:read"]}"#,
        )
        .unwrap();
        fs::write(dir.join("index.html"), "<!doctype html>").unwrap();

        let error = set_installed_storage(&base, "friend.closed", "note", serde_json::json!(1))
            .unwrap_err();
        assert!(error.contains("permission"), "unexpected error: {error}");
        assert!(get_installed_storage(&base, "friend.closed", "note").is_err());

        let _ = fs::remove_dir_all(base);
    }
}
