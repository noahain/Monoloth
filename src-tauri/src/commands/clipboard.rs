use std::borrow::Cow;
use std::io::Cursor;
use std::path::PathBuf;

use base64::Engine as _;
use image::ImageEncoder as _;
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

#[derive(serde::Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ClipboardImage {
    pub data_base64: String,
    pub mime_type: String,
}

pub fn encode_png_base64(rgba: Vec<u8>, width: u32, height: u32) -> Result<String, String> {
    let image = image::RgbaImage::from_raw(width, height, rgba).ok_or_else(|| "Clipboard image has invalid dimensions".to_string())?;
    let mut cursor = Cursor::new(Vec::new());
    let encoder = image::codecs::png::PngEncoder::new(&mut cursor);
    encoder
        .write_image(image.as_raw(), width, height, image::ExtendedColorType::Rgba8)
        .map_err(|error| format!("Could not encode clipboard image: {}", error))?;
    Ok(base64::engine::general_purpose::STANDARD.encode(cursor.into_inner()))
}

#[tauri::command]
pub fn read_clipboard_image() -> Result<Option<ClipboardImage>, String> {
    let mut clipboard = arboard::Clipboard::new().map_err(|error| format!("Clipboard unavailable: {}", error))?;
    let image = match clipboard.get_image() {
        Ok(image) => image,
        Err(_) => return Ok(None),
    };
    let width = image.width as u32;
    let height = image.height as u32;
    if width == 0 || height == 0 {
        return Ok(None);
    }
    let data_base64 = encode_png_base64(image.bytes.into_owned(), width, height)?;
    Ok(Some(ClipboardImage {
        data_base64,
        mime_type: "image/png".into(),
    }))
}

#[tauri::command]
pub fn write_clipboard_image(data_base64: String) -> Result<(), String> {
    let bytes = base64::engine::general_purpose::STANDARD
        .decode(&data_base64)
        .map_err(|error| format!("Invalid image data: {}", error))?;
    let image = image::load_from_memory(&bytes).map_err(|error| format!("Could not decode image: {}", error))?;
    let rgba = image.to_rgba8();
    let (width, height) = rgba.dimensions();
    let mut clipboard = arboard::Clipboard::new().map_err(|error| format!("Clipboard unavailable: {}", error))?;
    clipboard
        .set_image(arboard::ImageData {
            width: width as usize,
            height: height as usize,
            bytes: Cow::Owned(rgba.into_raw()),
        })
        .map_err(|error| format!("Could not write clipboard image: {}", error))
}
