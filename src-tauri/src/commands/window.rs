use crate::config::AppConfig;
use tauri::Manager;
use tauri::State;

#[tauri::command]
pub fn toggle_custom_titlebar(app: tauri::AppHandle, config: State<AppConfig>, enable: bool) -> Result<(), String> {
    let window = app.get_webview_window("main").ok_or("Main window not found")?;
    if enable {
        if let Ok(pos) = window.outer_position() {
            let x = pos.x as i64;
            let y = pos.y as i64;
            if x > crate::config::WINDOW_MINIMIZED_SENTINEL && y > crate::config::WINDOW_MINIMIZED_SENTINEL {
                config.set_window_position(pos.x, pos.y);
            }
        }
    }
    window.set_decorations(!enable).ok();
    config.set("use_custom_titlebar", serde_json::Value::Bool(enable));
    Ok(())
}

#[tauri::command]
pub fn minimize_window(app: tauri::AppHandle) -> Result<(), String> {
    let window = app.get_webview_window("main").ok_or("Main window not found")?;
    window.minimize().map_err(|e| e.to_string())?;
    Ok(())
}

#[tauri::command]
pub fn toggle_maximize_window(app: tauri::AppHandle, config: State<AppConfig>) -> Result<bool, String> {
    let window = app.get_webview_window("main").ok_or("Main window not found")?;
    let maximized = window.is_maximized().unwrap_or(false);
    if maximized {
        window.unmaximize().map_err(|e| e.to_string())?;
        if let (Some(x), Some(y)) = (
            config.get("window_x").as_i64(),
            config.get("window_y").as_i64()
        ) {
            window.set_position(tauri::Position::Physical(
                tauri::PhysicalPosition { x: x as i32, y: y as i32 }
            )).ok();
        }
        if let (Some(w), Some(h)) = (
            config.get("window_width").as_i64(),
            config.get("window_height").as_i64()
        ) {
            window.set_size(tauri::Size::Physical(
                tauri::PhysicalSize { width: w as u32, height: h as u32 }
            )).ok();
        }
        config.set_window_maximized(false);
    } else {
        if let Ok(pos) = window.outer_position() {
            config.set_window_position(pos.x, pos.y);
        }
        window.maximize().map_err(|e| e.to_string())?;
        config.set_window_maximized(true);
    }
    Ok(!maximized)
}

#[tauri::command]
pub fn close_window(app: tauri::AppHandle) -> Result<(), String> {
    let window = app.get_webview_window("main").ok_or("Main window not found")?;
    window.close().map_err(|e| e.to_string())?;
    Ok(())
}

#[tauri::command]
pub fn is_window_maximized(app: tauri::AppHandle) -> bool {
    app.get_webview_window("main")
        .and_then(|w| w.is_maximized().ok())
        .unwrap_or(false)
}

#[tauri::command]
pub fn get_desktop_wallpaper() -> serde_json::Value {
    serde_json::json!({
        "dataUrl": desktop_wallpaper_data_url(),
        "color": desktop_background_color()
    })
}

fn desktop_wallpaper_data_url() -> Option<String> {
    #[cfg(windows)]
    {
        let (bytes, mime) = read_windows_wallpaper()?;
        use base64::Engine;
        let encoded = base64::engine::general_purpose::STANDARD.encode(&bytes);
        Some(format!("data:{};base64,{}", mime, encoded))
    }
    #[cfg(not(windows))]
    {
        None
    }
}

fn desktop_background_color() -> String {
    #[cfg(windows)]
    {
        if let Some(color) = read_windows_background_color() {
            return color;
        }
    }
    "#1b1a19".to_string()
}

#[cfg(windows)]
fn read_windows_wallpaper() -> Option<(Vec<u8>, &'static str)> {
    let path = windows_wallpaper_path()?;
    let metadata = std::fs::metadata(&path).ok()?;
    if metadata.len() > 20 * 1024 * 1024 {
        return None;
    }
    let bytes = std::fs::read(&path).ok()?;
    let mime = wallpaper_mime(&bytes)?;
    Some((bytes, mime))
}

#[cfg(windows)]
fn windows_wallpaper_path() -> Option<std::path::PathBuf> {
    use winreg::enums::HKEY_CURRENT_USER;
    use winreg::RegKey;

    if let Ok(appdata) = std::env::var("APPDATA") {
        let transcoded = std::path::PathBuf::from(appdata)
            .join("Microsoft")
            .join("Windows")
            .join("Themes")
            .join("TranscodedWallpaper");
        if transcoded.is_file() {
            return Some(transcoded);
        }
    }

    let hkcu = RegKey::predef(HKEY_CURRENT_USER);
    let desktop = hkcu.open_subkey("Control Panel\\Desktop").ok()?;
    let path: String = desktop.get_value("WallPaper").ok()?;
    if path.is_empty() {
        return None;
    }
    let path = std::path::PathBuf::from(path);
    if path.is_file() { Some(path) } else { None }
}

#[cfg(windows)]
fn wallpaper_mime(bytes: &[u8]) -> Option<&'static str> {
    if bytes.starts_with(&[0xFF, 0xD8, 0xFF]) {
        return Some("image/jpeg");
    }
    if bytes.starts_with(&[0x89, 0x50, 0x4E, 0x47]) {
        return Some("image/png");
    }
    if bytes.starts_with(b"GIF8") {
        return Some("image/gif");
    }
    if bytes.starts_with(b"BM") {
        return Some("image/bmp");
    }
    if bytes.len() > 12 && &bytes[0..4] == b"RIFF" && &bytes[8..12] == b"WEBP" {
        return Some("image/webp");
    }
    None
}

#[cfg(windows)]
fn read_windows_background_color() -> Option<String> {
    use winreg::enums::HKEY_CURRENT_USER;
    use winreg::RegKey;

    let hkcu = RegKey::predef(HKEY_CURRENT_USER);
    let colors = hkcu.open_subkey("Control Panel\\Colors").ok()?;
    let value: String = colors.get_value("Background").ok()?;
    parse_rgb(&value)
}

#[cfg(any(windows, test))]
fn parse_rgb(value: &str) -> Option<String> {
    let channels: Vec<u8> = value
        .split_whitespace()
        .map(|part| part.parse::<u8>())
        .collect::<Result<_, _>>()
        .ok()?;
    if channels.len() != 3 {
        return None;
    }
    Some(format!("#{:02x}{:02x}{:02x}", channels[0], channels[1], channels[2]))
}

#[cfg(test)]
mod tests {
    use super::parse_rgb;

    #[test]
    fn parses_windows_background_color() {
        assert_eq!(parse_rgb("0 0 0"), Some("#000000".to_string()));
        assert_eq!(parse_rgb("255 128 0"), Some("#ff8000".to_string()));
        assert_eq!(parse_rgb("not a color"), None);
    }
}

