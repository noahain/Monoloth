use std::fs;
use std::path::{Path, PathBuf};

use tauri::Manager;

use super::{clean_path, parse_path};

const MAX_ICON_SIZE: u64 = 10 * 1024 * 1024;
const MAX_ICON_DIMENSION: u32 = 256;
const ALLOWED_EXTENSIONS: [&str; 5] = ["png", "jpg", "jpeg", "webp", "bmp"];

#[cfg(windows)]
fn window_icon_bits(rgba: &[u8]) -> (Vec<u8>, Vec<u8>) {
    let pixel_count = rgba.len() / 4;
    let mut xor_bits = Vec::with_capacity(pixel_count * 4);
    let mut and_mask = Vec::with_capacity(pixel_count);
    for pixel in rgba.chunks_exact(4) {
        xor_bits.extend_from_slice(&[pixel[2], pixel[1], pixel[0], pixel[3]]);
        and_mask.push(pixel[3].wrapping_sub(u8::MAX));
    }
    (and_mask, xor_bits)
}

#[cfg(windows)]
fn set_taskbar_icon(window: &tauri::WebviewWindow, rgba: &[u8], width: u32, height: u32) -> Result<(), String> {
    use std::sync::Mutex;
    use winapi::shared::minwindef::{LPARAM, WPARAM};
    use winapi::shared::windef::{HICON, HWND};
    use winapi::um::winuser::{CreateIcon, DestroyIcon, SendMessageW, ICON_BIG, WM_SETICON};

    static CURRENT_ICON: Mutex<Option<isize>> = Mutex::new(None);

    let (and_mask, xor_bits) = window_icon_bits(rgba);
    let hicon = unsafe {
        CreateIcon(
            std::ptr::null_mut(),
            width as i32,
            height as i32,
            1,
            32,
            and_mask.as_ptr(),
            xor_bits.as_ptr(),
        )
    };
    if hicon.is_null() {
        return Err("Could not create window icon".into());
    }
    let hwnd = window.hwnd().map_err(|error| error.to_string())?.0 as HWND;
    let mut current = CURRENT_ICON.lock().map_err(|_| "Icon state unavailable".to_string())?;
    unsafe {
        SendMessageW(hwnd, WM_SETICON, ICON_BIG as WPARAM, hicon as LPARAM);
    }
    if let Some(previous) = current.replace(hicon as isize) {
        unsafe {
            DestroyIcon(previous as HICON);
        }
    }
    Ok(())
}

fn icons_dir() -> PathBuf {
    crate::config::config_dir().join("app-icons")
}

fn icon_extension(path: &Path) -> Result<String, String> {
    let extension = path
        .extension()
        .and_then(|value| value.to_str())
        .unwrap_or("")
        .to_lowercase();
    if !ALLOWED_EXTENSIONS.contains(&extension.as_str()) {
        return Err("Unsupported icon format. Use PNG, JPG, WebP, or BMP.".into());
    }
    Ok(extension)
}

fn validate_icon_file(path: &Path) -> Result<String, String> {
    if !path.is_file() {
        return Err("Icon file not found".into());
    }
    let extension = icon_extension(path)?;
    let metadata = fs::metadata(path).map_err(|error| format!("Cannot read icon metadata: {}", error))?;
    if metadata.len() == 0 {
        return Err("Icon file is empty".into());
    }
    if metadata.len() > MAX_ICON_SIZE {
        return Err("Icon file too large (max 10MB)".into());
    }
    Ok(extension)
}

#[tauri::command]
pub fn import_app_icon(source_path: String) -> Result<String, String> {
    let source = parse_path(&source_path);
    let extension = validate_icon_file(&source)?;
    image::open(&source).map_err(|error| format!("Unsupported icon image: {}", error))?;
    let dir = icons_dir();
    fs::create_dir_all(&dir).map_err(|error| format!("Cannot create icons folder: {}", error))?;

    let raw_stem = source
        .file_stem()
        .and_then(|value| value.to_str())
        .map(|value| value.trim())
        .filter(|value| !value.is_empty())
        .unwrap_or("icon");
    let stem: String = raw_stem.chars().take(80).collect();
    let mut candidate = dir.join(format!("{}.{}", stem, extension));
    let mut counter = 2;
    while candidate.exists() {
        candidate = dir.join(format!("{} ({}).{}", stem, counter, extension));
        counter += 1;
    }

    fs::copy(&source, &candidate).map_err(|error| format!("Cannot copy icon: {}", error))?;
    let canonical = fs::canonicalize(&candidate).map_err(|error| format!("Cannot resolve icon path: {}", error))?;
    Ok(clean_path(&canonical.to_string_lossy()))
}

#[tauri::command]
pub fn remove_app_icon(icon_path: String) -> Result<(), String> {
    let path = parse_path(&icon_path);
    let dir = icons_dir();
    if !dir.exists() {
        return Ok(());
    }
    let canonical_dir = fs::canonicalize(&dir).map_err(|error| format!("Cannot resolve icons folder: {}", error))?;
    let parent = path.parent().ok_or_else(|| "Invalid icon path".to_string())?;
    let canonical_parent = fs::canonicalize(parent).map_err(|_| "Icon file not found".to_string())?;
    if canonical_parent != canonical_dir {
        return Err("Only imported icons can be removed".into());
    }
    if !path.exists() {
        return Ok(());
    }
    fs::remove_file(&path).map_err(|error| format!("Cannot remove icon: {}", error))
}

#[tauri::command]
pub fn set_app_icon(app: tauri::AppHandle, data_url: String) -> Result<(), String> {
    let encoded = data_url.split_once(',').map(|(_, value)| value).ok_or("Invalid icon data")?;
    use base64::Engine;
    let bytes = base64::engine::general_purpose::STANDARD
        .decode(encoded)
        .map_err(|error| format!("Invalid icon data: {}", error))?;
    if bytes.len() as u64 > MAX_ICON_SIZE {
        return Err("Icon file too large (max 10MB)".into());
    }

    let rgba = image::load_from_memory(&bytes)
        .map_err(|error| format!("Unsupported icon image: {}", error))?;
    let rgba = rgba.to_rgba8();
    let width = rgba.width();
    let height = rgba.height();
    let longest = width.max(height);
    let resized = if longest > MAX_ICON_DIMENSION {
        let scale = MAX_ICON_DIMENSION as f32 / longest as f32;
        let next_width = ((width as f32 * scale).round() as u32).max(1);
        let next_height = ((height as f32 * scale).round() as u32).max(1);
        image::imageops::resize(&rgba, next_width, next_height, image::imageops::FilterType::Lanczos3)
    } else {
        rgba
    };
    let final_width = resized.width();
    let final_height = resized.height();
    let window = app.get_webview_window("main").ok_or("Main window not found")?;
    let pixels = resized.into_raw();
    #[cfg(windows)]
    set_taskbar_icon(&window, &pixels, final_width, final_height)?;
    let icon = tauri::image::Image::new_owned(pixels, final_width, final_height);
    window.set_icon(icon).map_err(|error| error.to_string())?;
    Ok(())
}

#[cfg(all(test, windows))]
mod tests {
    use super::window_icon_bits;

    #[test]
    fn icon_bits_swap_channels_and_mask_alpha() {
        let (and_mask, xor_bits) = window_icon_bits(&[10, 20, 30, 255, 1, 2, 3, 0]);
        assert_eq!(xor_bits, vec![30, 20, 10, 255, 3, 2, 1, 0]);
        assert_eq!(and_mask, vec![0, 1]);
    }
}
