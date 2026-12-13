use std::path::PathBuf;

use parking_lot::Mutex;
use tauri::AppHandle;
use tauri_plugin_clipboard_manager::ClipboardExt;

static FILE_CLIPBOARD: Mutex<Option<arboard::Clipboard>> = Mutex::new(None);

#[tauri::command]
pub fn read_clipboard(app: AppHandle) -> Result<String, String> {
    app.clipboard().read_text().map_err(|error| error.to_string())
}

#[tauri::command]
pub fn write_clipboard_files(paths: Vec<String>) -> Result<(), String> {
    let paths: Vec<PathBuf> = paths.into_iter().map(PathBuf::from).collect();
    let mut clipboard = FILE_CLIPBOARD.lock();
    if clipboard.is_none() {
        *clipboard = Some(arboard::Clipboard::new().map_err(|error| error.to_string())?);
    }
    let clipboard = clipboard
        .as_mut()
        .ok_or_else(|| "Clipboard unavailable".to_string())?;
    clipboard
        .set()
        .file_list(&paths)
        .map_err(|error| error.to_string())
}
