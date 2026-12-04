use tauri::{AppHandle, Manager};

use super::{clean_path, parse_path};

#[tauri::command]
pub fn allow_asset_file(app: AppHandle, path: String) -> Result<String, String> {
    let path = parse_path(&path);
    if !path.is_file() {
        return Err("File not found".into());
    }

    let canonical = std::fs::canonicalize(&path).map_err(|error| error.to_string())?;
    app.asset_protocol_scope()
        .allow_file(&canonical)
        .map_err(|error| error.to_string())?;
    Ok(clean_path(&canonical.to_string_lossy()))
}
