use std::collections::HashMap;
use std::fs;
use std::path::PathBuf;

use serde::Serialize;
use tauri::http::{header, Response, StatusCode};
use tauri::State;

use super::{clean_path, parse_path};
use crate::config::AppConfig;
use crate::extensions::{self, ExtensionManifest};

#[derive(Debug, Default, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ExtensionSummary {
    pub id: String,
    pub name: String,
    pub version: String,
    pub api_version: u32,
    #[serde(rename = "type")]
    pub kind: String,
    pub entry: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub author: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub description: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub extends: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub icon: Option<String>,
    pub permissions: Vec<String>,
    pub enabled: bool,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub error: Option<String>,
    pub asset_base: String,
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ExtensionList {
    pub safe_mode: bool,
    pub items: Vec<ExtensionSummary>,
}

pub const EXTENSION_SCHEME: &str = "monoloth-ext";

#[cfg(windows)]
const ASSET_ORIGIN: &str = "http://monoloth-ext.localhost";
#[cfg(not(windows))]
const ASSET_ORIGIN: &str = "monoloth-ext://localhost";

fn base_dir() -> PathBuf {
    crate::config::config_dir()
}

fn asset_base(id: &str) -> String {
    format!("{}/{}/", ASSET_ORIGIN, id)
}

fn enabled_map(config: &AppConfig) -> HashMap<String, bool> {
    let mut map = HashMap::new();
    let Some(enabled) = config
        .get("extensions")
        .get("enabled")
        .and_then(|value| value.as_object())
        .cloned()
    else {
        return map;
    };
    for (id, value) in enabled {
        if let Some(flag) = value.as_bool() {
            map.insert(id, flag);
        }
    }
    map
}

fn is_enabled(config: &AppConfig, id: &str) -> bool {
    enabled_map(config).get(id).copied().unwrap_or(true)
}

fn write_enabled(config: &AppConfig, id: &str, enabled: Option<bool>) {
    let mut state = config.get("extensions");
    if !state.is_object() {
        state = serde_json::json!({});
    }
    let Some(root) = state.as_object_mut() else {
        return;
    };
    let entry = root
        .entry("enabled".to_string())
        .or_insert_with(|| serde_json::json!({}));
    if !entry.is_object() {
        *entry = serde_json::json!({});
    }
    if let Some(flags) = entry.as_object_mut() {
        match enabled {
            Some(flag) => {
                flags.insert(id.to_string(), serde_json::Value::Bool(flag));
            }
            None => {
                flags.remove(id);
            }
        }
    }
    config.set("extensions", state);
}

fn summary_from_installed(installed: extensions::InstalledExtension) -> ExtensionSummary {
    let extensions::InstalledExtension { id, manifest, enabled, error } = installed;
    let Some(manifest) = manifest else {
        return ExtensionSummary {
            id: id.clone(),
            name: id,
            api_version: extensions::API_VERSION,
            enabled,
            error,
            ..Default::default()
        };
    };
    summary_from_manifest(&manifest, enabled, error)
}

fn summary_from_manifest(
    manifest: &ExtensionManifest,
    enabled: bool,
    error: Option<String>,
) -> ExtensionSummary {
    ExtensionSummary {
        id: manifest.id.clone(),
        name: manifest.name.clone(),
        version: manifest.version.clone(),
        api_version: manifest.api_version,
        kind: manifest.kind.clone(),
        entry: manifest.entry.clone(),
        author: manifest.author.clone(),
        description: manifest.description.clone(),
        extends: manifest.extends.clone(),
        icon: manifest.icon.clone(),
        permissions: manifest.permissions.clone(),
        enabled,
        error,
        asset_base: String::new(),
    }
}

fn finish_summary(mut summary: ExtensionSummary) -> ExtensionSummary {
    summary.asset_base = if summary.error.is_none()
        && (summary.kind == "theme" || summary.kind == "surface")
    {
        asset_base(&summary.id)
    } else {
        String::new()
    };
    summary
}

pub fn is_safe_mode() -> bool {
    std::env::args().any(|arg| arg == "--safe-mode")
}

#[tauri::command]
pub fn list_extensions(config: State<AppConfig>) -> ExtensionList {
    let enabled = enabled_map(&config);
    let items = extensions::scan_installed(&base_dir(), &enabled)
        .into_iter()
        .map(|installed| finish_summary(summary_from_installed(installed)))
        .collect();
    ExtensionList {
        safe_mode: is_safe_mode(),
        items,
    }
}

#[tauri::command]
pub fn inspect_extension(path: String) -> Result<ExtensionManifest, String> {
    extensions::inspect_source(&parse_path(&path))
}

#[tauri::command]
pub async fn install_extension(
    path: String,
    overwrite: bool,
    config: State<'_, AppConfig>,
) -> Result<ExtensionSummary, String> {
    let source = parse_path(&path);
    let cfg = config.inner().clone();
    tauri::async_runtime::spawn_blocking(move || -> Result<ExtensionSummary, String> {
        let manifest = extensions::install_source(&source, &base_dir(), overwrite)?;
        let enabled = is_enabled(&cfg, &manifest.id);
        Ok(finish_summary(summary_from_manifest(
            &manifest,
            enabled,
            None,
        )))
    })
    .await
    .map_err(|error| error.to_string())?
}

#[tauri::command]
pub fn set_extension_enabled(
    config: State<AppConfig>,
    id: String,
    enabled: bool,
) -> Result<(), String> {
    if !extensions::is_valid_id(&id) {
        return Err("Invalid extension id.".into());
    }
    if !extensions::extensions_root(&base_dir()).join(&id).is_dir() {
        return Err("Extension is not installed.".into());
    }
    write_enabled(&config, &id, Some(enabled));
    Ok(())
}

#[tauri::command]
pub async fn remove_extension(
    config: State<'_, AppConfig>,
    service_state: State<'_, super::LocalServiceState>,
    managed_state: State<'_, super::ManagedState>,
    id: String,
    delete_data: bool,
) -> Result<(), String> {
    let cfg = config.inner().clone();
    let services = service_state.inner().clone();
    let managed = managed_state.inner().clone();
    let remove_id = id.clone();
    tauri::async_runtime::spawn_blocking(move || -> Result<(), String> {
        extensions::remove_installed(&base_dir(), &remove_id, delete_data)?;
        super::services::cleanup_extension_services(&cfg, &services, &remove_id);
        crate::managed::stop_for_extension(&managed, &services, &remove_id);
        crate::managed::remove_extension_launchers(&cfg, &remove_id);
        write_enabled(&cfg, &remove_id, None);
        Ok(())
    })
    .await
    .map_err(|error| error.to_string())?
}

#[tauri::command]
pub fn get_extensions_folder() -> Result<String, String> {
    let root = extensions::extensions_root(&base_dir());
    fs::create_dir_all(&root).map_err(|error| format!("Cannot create extensions folder: {}", error))?;
    Ok(clean_path(&root.to_string_lossy()))
}

#[tauri::command]
pub async fn get_extension_storage(id: String, key: String) -> Result<Option<serde_json::Value>, String> {
    tauri::async_runtime::spawn_blocking(move || {
        extensions::get_installed_storage(&base_dir(), &id, &key)
    })
    .await
    .map_err(|error| error.to_string())?
}

#[tauri::command]
pub async fn set_extension_storage(
    id: String,
    key: String,
    value: serde_json::Value,
) -> Result<(), String> {
    tauri::async_runtime::spawn_blocking(move || {
        extensions::set_installed_storage(&base_dir(), &id, &key, value)
    })
    .await
    .map_err(|error| error.to_string())?
}

#[tauri::command]
pub async fn remove_extension_storage(id: String, key: String) -> Result<(), String> {
    tauri::async_runtime::spawn_blocking(move || {
        extensions::remove_installed_storage(&base_dir(), &id, &key)
    })
    .await
    .map_err(|error| error.to_string())?
}

fn mime_for(path: &std::path::Path) -> &'static str {
    match path
        .extension()
        .and_then(|value| value.to_str())
        .unwrap_or("")
        .to_ascii_lowercase()
        .as_str()
    {
        "html" | "htm" => "text/html; charset=utf-8",
        "css" => "text/css; charset=utf-8",
        "js" | "mjs" => "text/javascript; charset=utf-8",
        "json" => "application/json; charset=utf-8",
        "txt" => "text/plain; charset=utf-8",
        "png" => "image/png",
        "jpg" | "jpeg" => "image/jpeg",
        "webp" => "image/webp",
        "gif" => "image/gif",
        "svg" => "image/svg+xml",
        "woff" => "font/woff",
        "woff2" => "font/woff2",
        "ttf" => "font/ttf",
        "otf" => "font/otf",
        "ico" => "image/x-icon",
        _ => "application/octet-stream",
    }
}

fn surface_csp(id: &str) -> String {
    let base = format!("{}/{}/", ASSET_ORIGIN, id);
    format!(
        "default-src 'none'; script-src {base} 'unsafe-inline'; style-src {base} 'unsafe-inline'; img-src {base} data: blob:; font-src {base} data:; media-src {base} data: blob:; connect-src 'none'; frame-src 'none'; object-src 'none'; base-uri 'none'; form-action 'none'",
        base = base
    )
}

const SURFACE_CONTEXT_MENU_SCRIPT: &str = r#"<script>(function () {
  'use strict';
  if (window.__monolothSurfaceMenu) return;
  window.__monolothSurfaceMenu = true;
  var activeEditable = null;
  var lastActive = null;
  var savedRange = null;

  function post(message) {
    try { window.parent.postMessage(message, '*'); } catch (_) {}
  }

  function isInput(element) {
    return Boolean(element && element.tagName && (
      element.tagName === 'TEXTAREA'
      || (element.tagName === 'INPUT' && typeof element.selectionStart === 'number')
    ));
  }

  function isEditable(element) {
    if (!element || !element.tagName || element.disabled || element.readOnly) return false;
    if (element.tagName === 'TEXTAREA') return true;
    if (element.tagName === 'INPUT') {
      var type = (element.getAttribute('type') || 'text').toLowerCase();
      return ['text', 'search', 'url', 'email', 'password', 'tel', 'number'].indexOf(type) >= 0;
    }
    return element.isContentEditable === true;
  }

  function selectedText() {
    var active = document.activeElement;
    if (isInput(active)) {
      try {
        return String(active.value.slice(active.selectionStart || 0, active.selectionEnd || 0));
      } catch (_) {}
    }
    var selection = window.getSelection ? window.getSelection() : null;
    return selection ? String(selection) : '';
  }

  document.addEventListener('contextmenu', function (event) {
    event.preventDefault();
    var active = document.activeElement;
    lastActive = active;
    activeEditable = isEditable(active) ? active : null;
    savedRange = null;
    if (activeEditable && activeEditable.isContentEditable && window.getSelection && window.getSelection().rangeCount) {
      try { savedRange = window.getSelection().getRangeAt(0).cloneRange(); } catch (_) {}
    }
    var selection = selectedText();
    if (selection.length > 200000) selection = selection.slice(0, 200000);
    var x = event.clientX;
    var y = event.clientY;
    if (!x && !y) {
      var rect = lastActive && lastActive.getBoundingClientRect ? lastActive.getBoundingClientRect() : null;
      x = rect ? rect.left + rect.width / 2 : window.innerWidth / 2;
      y = rect ? rect.top + rect.height / 2 : window.innerHeight / 2;
    }
    post({
      v: 1,
      event: 'surface.contextmenu',
      data: { x: x, y: y, selection: selection, editable: Boolean(activeEditable) }
    });
  }, true);

  function insertText(text) {
    if (!activeEditable || !activeEditable.isConnected) return;
    if (activeEditable.isContentEditable) {
      try { activeEditable.focus(); } catch (_) {}
      var selection = window.getSelection ? window.getSelection() : null;
      if (savedRange && selection) {
        try { selection.removeAllRanges(); selection.addRange(savedRange); } catch (_) {}
      }
      try { document.execCommand('insertText', false, text); } catch (_) {}
      return;
    }
    try {
      activeEditable.focus();
      if (document.execCommand('insertText', false, text)) return;
    } catch (_) {}
    try {
      var start = activeEditable.selectionStart || 0;
      var end = activeEditable.selectionEnd || 0;
      activeEditable.value = activeEditable.value.slice(0, start) + text + activeEditable.value.slice(end);
      activeEditable.dispatchEvent(new Event('input', { bubbles: true }));
      var caret = start + text.length;
      if (typeof activeEditable.setSelectionRange === 'function') activeEditable.setSelectionRange(caret, caret);
    } catch (_) {}
  }

  function selectAll() {
    var target = lastActive && lastActive.isConnected ? lastActive : document.activeElement;
    if (isInput(target)) {
      try { target.focus(); target.select(); } catch (_) {}
      return;
    }
    var selection = window.getSelection ? window.getSelection() : null;
    if (!selection) return;
    try {
      var range = document.createRange();
      range.selectNodeContents(document.body);
      selection.removeAllRanges();
      selection.addRange(range);
    } catch (_) {}
  }

  window.addEventListener('message', function (event) {
    if (event.source !== window.parent) return;
    var message = event.data;
    if (!message || message.v !== 1 || message.event !== 'surface.command' || !message.data) return;
    if (message.data.command === 'paste' && typeof message.data.text === 'string') insertText(message.data.text);
    else if (message.data.command === 'selectAll') selectAll();
  });
})();</script>"#;

fn inject_surface_context_menu(mime: &str, mut bytes: Vec<u8>) -> Vec<u8> {
    if mime.starts_with("text/html") {
        bytes.extend_from_slice(SURFACE_CONTEXT_MENU_SCRIPT.as_bytes());
    }
    bytes
}

fn plain_response(status: StatusCode, message: &str) -> Response<Vec<u8>> {
    Response::builder()
        .status(status)
        .header(header::CONTENT_TYPE, "text/plain; charset=utf-8")
        .body(message.as_bytes().to_vec())
        .unwrap_or_else(|_| Response::new(Vec::new()))
}

pub fn handle_extension_asset(request: tauri::http::Request<Vec<u8>>) -> Response<Vec<u8>> {
    let (id, path) = match extensions::resolve_asset(&base_dir(), request.uri().path()) {
        Ok(resolved) => resolved,
        Err(_) => return plain_response(StatusCode::NOT_FOUND, "Not found"),
    };
    let bytes = match fs::read(&path) {
        Ok(bytes) => bytes,
        Err(_) => return plain_response(StatusCode::NOT_FOUND, "Not found"),
    };
    let mime = mime_for(&path);
    let body = inject_surface_context_menu(mime, bytes);
    let builder = Response::builder()
        .status(StatusCode::OK)
        .header(header::CONTENT_TYPE, mime)
        .header(header::CACHE_CONTROL, "no-store")
        .header(header::ACCESS_CONTROL_ALLOW_ORIGIN, "*")
        .header("X-Content-Type-Options", "nosniff");
    let builder = if mime.starts_with("text/html") {
        builder.header("Content-Security-Policy", surface_csp(&id))
    } else {
        builder
    };
    builder
        .body(body)
        .unwrap_or_else(|_| plain_response(StatusCode::INTERNAL_SERVER_ERROR, "Response error"))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn surface_csp_blocks_network_and_other_extensions() {
        let csp = surface_csp("demo.field-notes");
        let own = format!("{}/demo.field-notes/", ASSET_ORIGIN);
        assert!(csp.contains(&format!("script-src {} 'unsafe-inline'", own)));
        assert!(csp.contains(&format!("style-src {} 'unsafe-inline'", own)));
        assert!(csp.contains("connect-src 'none'"));
        assert!(csp.contains("frame-src 'none'"));
        assert!(csp.contains("form-action 'none'"));
        assert!(!csp.contains("https:"));
        assert!(!csp.contains(&format!("script-src {} 'unsafe-inline'", ASSET_ORIGIN)));
        assert!(!csp.contains("script-src *"));
    }

    #[test]
    fn serves_surface_script_and_html_types() {
        assert_eq!(mime_for(std::path::Path::new("index.html")), "text/html; charset=utf-8");
        assert_eq!(mime_for(std::path::Path::new("app.js")), "text/javascript; charset=utf-8");
        assert_eq!(mime_for(std::path::Path::new("style.css")), "text/css; charset=utf-8");
    }

    #[test]
    fn injects_the_surface_context_menu_script_into_html_only() {
        let html = inject_surface_context_menu(
            "text/html; charset=utf-8",
            b"<html><body>Surface</body></html>".to_vec(),
        );
        let text = String::from_utf8(html).unwrap();
        assert!(text.contains("surface.contextmenu"));
        assert!(text.ends_with("</script>"));
        let script = inject_surface_context_menu(
            "text/javascript; charset=utf-8",
            b"console.log(1);".to_vec(),
        );
        assert_eq!(script, b"console.log(1);".to_vec());
    }
}
