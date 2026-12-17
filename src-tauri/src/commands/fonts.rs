use std::fs;
use std::path::{Path, PathBuf};

use super::{clean_path, parse_path};

const MAX_FONT_SIZE: u64 = 20 * 1024 * 1024;
const ALLOWED_EXTENSIONS: [&str; 4] = ["ttf", "otf", "woff", "woff2"];

fn fonts_dir() -> PathBuf {
    crate::config::config_dir().join("fonts")
}

fn font_extension(path: &Path) -> Result<String, String> {
    let extension = path
        .extension()
        .and_then(|value| value.to_str())
        .unwrap_or("")
        .to_lowercase();
    if !ALLOWED_EXTENSIONS.contains(&extension.as_str()) {
        return Err("Unsupported font format. Use TTF, OTF, WOFF, or WOFF2.".into());
    }
    Ok(extension)
}

fn font_mime(extension: &str) -> &'static str {
    match extension {
        "ttf" => "font/ttf",
        "otf" => "font/otf",
        "woff" => "font/woff",
        _ => "font/woff2",
    }
}

fn validate_font_file(path: &Path) -> Result<(String, u64), String> {
    if !path.is_file() {
        return Err("Font file not found".into());
    }
    let extension = font_extension(path)?;
    let metadata = fs::metadata(path).map_err(|error| format!("Cannot read font metadata: {}", error))?;
    let length = metadata.len();
    if length == 0 {
        return Err("Font file is empty".into());
    }
    if length > MAX_FONT_SIZE {
        return Err("Font file too large (max 20MB)".into());
    }
    Ok((extension, length))
}

#[tauri::command]
pub fn import_font(source_path: String) -> Result<String, String> {
    let source = parse_path(&source_path);
    let (extension, _) = validate_font_file(&source)?;
    let dir = fonts_dir();
    fs::create_dir_all(&dir).map_err(|error| format!("Cannot create fonts folder: {}", error))?;

    let raw_stem = source
        .file_stem()
        .and_then(|value| value.to_str())
        .map(|value| value.trim())
        .filter(|value| !value.is_empty())
        .unwrap_or("font");
    let stem: String = raw_stem.chars().take(80).collect();
    let mut candidate = dir.join(format!("{}.{}", stem, extension));
    let mut counter = 2;
    while candidate.exists() {
        candidate = dir.join(format!("{} ({}).{}", stem, counter, extension));
        counter += 1;
    }

    fs::copy(&source, &candidate).map_err(|error| format!("Cannot copy font: {}", error))?;
    let canonical = fs::canonicalize(&candidate).map_err(|error| format!("Cannot resolve font path: {}", error))?;
    Ok(clean_path(&canonical.to_string_lossy()))
}

#[tauri::command]
pub fn read_font_as_data_url(font_path: String) -> Result<String, String> {
    let path = parse_path(&font_path);
    let (extension, _) = validate_font_file(&path)?;
    let bytes = fs::read(&path).map_err(|error| format!("Cannot read font: {}", error))?;
    use base64::Engine;
    let encoded = base64::engine::general_purpose::STANDARD.encode(&bytes);
    Ok(format!("data:{};base64,{}", font_mime(&extension), encoded))
}

#[tauri::command]
pub fn remove_font(font_path: String) -> Result<(), String> {
    let path = parse_path(&font_path);
    let dir = fonts_dir();
    if !dir.exists() {
        return Ok(());
    }
    let canonical_dir = fs::canonicalize(&dir).map_err(|error| format!("Cannot resolve fonts folder: {}", error))?;
    let parent = path.parent().ok_or_else(|| "Invalid font path".to_string())?;
    let canonical_parent = fs::canonicalize(parent).map_err(|_| "Font file not found".to_string())?;
    if canonical_parent != canonical_dir {
        return Err("Only imported fonts can be removed".into());
    }
    if !path.exists() {
        return Ok(());
    }
    fs::remove_file(&path).map_err(|error| format!("Cannot remove font: {}", error))
}
