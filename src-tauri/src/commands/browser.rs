use tauri::{AppHandle, Emitter, Manager, PhysicalPosition, PhysicalSize, Position, Rect, Size, State};

use crate::browser::{self, BrowserState};
use crate::events;

fn webview_for(app: &AppHandle, state: &BrowserState, tab_id: &str) -> Result<tauri::Webview, String> {
    let label = state.label_for(tab_id).ok_or_else(|| format!("Browser tab not found: {}", tab_id))?;
    app.get_webview(&label).ok_or_else(|| format!("Browser view not found: {}", tab_id))
}

#[tauri::command]
pub async fn browser_create(
    app: AppHandle,
    state: State<'_, BrowserState>,
    tab_id: String,
    workspace: String,
    url: String,
    x: f64,
    y: f64,
    width: f64,
    height: f64,
    visible: bool,
) -> Result<(), String> {
    let label = browser::webview_label(&tab_id);
    if let Some(existing) = app.get_webview(&label) {
        let _ = existing.close();
    }
    let initial = browser::initial_url(&url);
    let parsed = initial.parse::<tauri::Url>().map_err(|error| format!("Invalid browser URL: {}", error))?;
    let window = app.get_window("main").ok_or("Main window not found")?;
    let manager = state.inner().clone();
    let manager_load = manager.clone();
    let manager_title = manager;
    let app_load = app.clone();
    let tab_load = tab_id.clone();
    let app_title = app.clone();
    let tab_title = tab_id.clone();
    let app_nav = app.clone();
    let tab_nav = tab_id.clone();
    let builder = tauri::webview::WebviewBuilder::new(label.clone(), tauri::WebviewUrl::External(parsed))
        .initialization_script(browser::combined_script())
        .on_navigation(move |url| {
            match browser::parse_menu_url(url) {
                Some(browser::MenuNotification::Prepare) => {
                    let _ = app_nav.emit(events::BROWSER_MENU_PREPARE, serde_json::json!({ "tabId": tab_nav.clone() }));
                    false
                }
                Some(browser::MenuNotification::Menu { x, y, token }) => {
                    let _ = app_nav.emit(events::BROWSER_MENU, serde_json::json!({
                        "tabId": tab_nav.clone(),
                        "x": x,
                        "y": y,
                        "token": token
                    }));
                    false
                }
                None => browser::is_allowed_navigation(url),
            }
        })
        .on_page_load(move |_webview, payload| {
            let started = matches!(payload.event(), tauri::webview::PageLoadEvent::Started);
            manager_load.on_page_load(&app_load, &tab_load, started, payload.url().as_str());
        })
        .on_document_title_changed(move |_webview, title| {
            manager_title.set_title(&app_title, &tab_title, &title);
        });
    let position = PhysicalPosition::new(x.round() as i32, y.round() as i32);
    let size = PhysicalSize::new(width.max(1.0).round() as u32, height.max(1.0).round() as u32);
    state.insert_session(&tab_id, &label, &workspace, &initial);
    let webview = match window.add_child(builder, position, size) {
        Ok(webview) => webview,
        Err(error) => {
            state.remove_session(&tab_id);
            return Err(format!("Could not create browser view: {}", error));
        }
    };
    if visible {
        let _ = webview.show();
    } else {
        let _ = webview.hide();
    }
    state.emit_snapshot(&app, &tab_id);
    Ok(())
}

#[tauri::command]
pub async fn browser_set_bounds(
    app: AppHandle,
    state: State<'_, BrowserState>,
    tab_id: String,
    x: f64,
    y: f64,
    width: f64,
    height: f64,
    visible: bool,
) -> Result<(), String> {
    let webview = webview_for(&app, &state, &tab_id)?;
    let position = PhysicalPosition::new(x.round() as i32, y.round() as i32);
    let size = PhysicalSize::new(width.max(1.0).round() as u32, height.max(1.0).round() as u32);
    webview.set_bounds(Rect {
        position: Position::Physical(position),
        size: Size::Physical(size),
    }).map_err(|error| error.to_string())?;
    if visible {
        webview.show().map_err(|error| error.to_string())?;
    } else {
        webview.hide().map_err(|error| error.to_string())?;
    }
    Ok(())
}

#[tauri::command]
pub async fn browser_navigate(app: AppHandle, state: State<'_, BrowserState>, tab_id: String, url: String) -> Result<(), String> {
    let parsed = browser::parse_navigation_url(&url)?;
    let webview = webview_for(&app, &state, &tab_id)?;
    state.prepare_navigate(&app, &tab_id, &parsed)?;
    if let Err(error) = webview.navigate(parsed) {
        let message = error.to_string();
        state.emit_error(&app, &tab_id, &message);
        return Err(message);
    }
    Ok(())
}

#[tauri::command]
pub async fn browser_back(app: AppHandle, state: State<'_, BrowserState>, tab_id: String) -> Result<(), String> {
    let webview = webview_for(&app, &state, &tab_id)?;
    if let Some(target) = state.prepare_back(&app, &tab_id)? {
        webview.navigate(target).map_err(|error| error.to_string())?;
    }
    Ok(())
}

#[tauri::command]
pub async fn browser_forward(app: AppHandle, state: State<'_, BrowserState>, tab_id: String) -> Result<(), String> {
    let webview = webview_for(&app, &state, &tab_id)?;
    if let Some(target) = state.prepare_forward(&app, &tab_id)? {
        webview.navigate(target).map_err(|error| error.to_string())?;
    }
    Ok(())
}

#[tauri::command]
pub async fn browser_reload(app: AppHandle, state: State<'_, BrowserState>, tab_id: String) -> Result<(), String> {
    let webview = webview_for(&app, &state, &tab_id)?;
    state.prepare_reload(&app, &tab_id)?;
    webview.reload().map_err(|error| error.to_string())?;
    Ok(())
}

#[tauri::command]
pub async fn browser_close(app: AppHandle, state: State<'_, BrowserState>, tab_id: String) -> Result<(), String> {
    let label = state.label_for(&tab_id).unwrap_or_else(|| browser::webview_label(&tab_id));
    if let Some(webview) = app.get_webview(&label) {
        let _ = webview.close();
    }
    state.remove_session(&tab_id);
    Ok(())
}

#[tauri::command]
pub async fn browser_focus(app: AppHandle, state: State<'_, BrowserState>, tab_id: String) -> Result<(), String> {
    let webview = webview_for(&app, &state, &tab_id)?;
    state.record_focus(&tab_id);
    webview.set_focus().map_err(|error| error.to_string())?;
    Ok(())
}

#[tauri::command]
pub async fn browser_sync_url(app: AppHandle, state: State<'_, BrowserState>, tab_id: String) -> Result<(), String> {
    let webview = webview_for(&app, &state, &tab_id)?;
    let page = BrowserState::eval_tool_with_timeout(
        &app,
        &state,
        &tab_id,
        "history",
        &serde_json::json!({}),
        std::time::Duration::from_millis(300),
    ).await;
    let (url, kind) = match page {
        Ok(value) => (
            value.get("url").and_then(|value| value.as_str()).map(str::to_string),
            value.get("kind").and_then(|value| value.as_str()).unwrap_or("").to_string(),
        ),
        Err(_) => (None, String::new()),
    };
    let url = url.or_else(|| webview.url().ok().map(|url| url.to_string()));
    if let Some(url) = url {
        state.sync_url(&app, &tab_id, &url, &kind);
    }
    Ok(())
}

#[tauri::command]
pub async fn clear_browser_data(app: AppHandle) -> Result<(), String> {
    browser::clear_browsing_data(&app)
}

#[tauri::command]
pub async fn browser_menu_selection(
    app: AppHandle,
    state: State<'_, BrowserState>,
    tab_id: String,
    token: String,
) -> Result<String, String> {
    let value = BrowserState::eval_tool(
        &app,
        &state,
        &tab_id,
        "menuSelection",
        &serde_json::json!({ "token": token }),
    ).await?;
    if value.get("ok").and_then(serde_json::Value::as_bool) == Some(true) {
        Ok(value.get("text").and_then(serde_json::Value::as_str).unwrap_or("").to_string())
    } else {
        Err(value.get("error").and_then(serde_json::Value::as_str).unwrap_or("Could not read selection").to_string())
    }
}

#[tauri::command]
pub async fn browser_capture_frame(
    app: AppHandle,
    state: State<'_, BrowserState>,
    tab_id: String,
    x: f64,
    y: f64,
    width: f64,
    height: f64,
) -> Result<String, String> {
    let _ = webview_for(&app, &state, &tab_id)?;
    #[cfg(windows)]
    {
        capture_frame_windows(&app, x, y, width, height)
    }
    #[cfg(not(windows))]
    {
        let _ = (app, x, y, width, height);
        Err("Browser frame capture is not supported on this platform".into())
    }
}

#[cfg(windows)]
fn capture_frame_windows(app: &AppHandle, x: f64, y: f64, width: f64, height: f64) -> Result<String, String> {
    use base64::Engine;
    use winapi::um::wingdi::{
        BitBlt, CreateCompatibleBitmap, CreateCompatibleDC, DeleteDC, DeleteObject, GetDIBits,
        SelectObject, BITMAPINFO, BITMAPINFOHEADER, BI_RGB, DIB_RGB_COLORS, SRCCOPY,
    };
    use winapi::um::winuser::{GetDC, ReleaseDC};

    let window = app.get_window("main").ok_or("Main window not found")?;
    let origin = window.inner_position().map_err(|error| error.to_string())?;
    let left = origin.x + x.round() as i32;
    let top = origin.y + y.round() as i32;
    let pixel_width = width.round().max(1.0) as i32;
    let pixel_height = height.round().max(1.0) as i32;
    if pixel_width > 8192 || pixel_height > 8192 {
        return Err("Browser frame is too large to capture".into());
    }
    unsafe {
        let screen = GetDC(std::ptr::null_mut());
        if screen.is_null() {
            return Err("Could not access the screen for capture".into());
        }
        let memory = CreateCompatibleDC(screen);
        if memory.is_null() {
            ReleaseDC(std::ptr::null_mut(), screen);
            return Err("Could not create a capture buffer".into());
        }
        let bitmap = CreateCompatibleBitmap(screen, pixel_width, pixel_height);
        if bitmap.is_null() {
            DeleteDC(memory);
            ReleaseDC(std::ptr::null_mut(), screen);
            return Err("Could not create a capture bitmap".into());
        }
        let previous = SelectObject(memory, bitmap as _);
        let copied = BitBlt(memory, 0, 0, pixel_width, pixel_height, screen, left, top, SRCCOPY);
        SelectObject(memory, previous);
        if copied == 0 {
            DeleteObject(bitmap as _);
            DeleteDC(memory);
            ReleaseDC(std::ptr::null_mut(), screen);
            return Err("Could not capture the browser frame".into());
        }
        let mut info: BITMAPINFO = std::mem::zeroed();
        info.bmiHeader.biSize = std::mem::size_of::<BITMAPINFOHEADER>() as u32;
        info.bmiHeader.biWidth = pixel_width;
        info.bmiHeader.biHeight = -pixel_height;
        info.bmiHeader.biPlanes = 1;
        info.bmiHeader.biBitCount = 32;
        info.bmiHeader.biCompression = BI_RGB;
        let mut pixels = vec![0u8; (pixel_width * pixel_height * 4) as usize];
        let lines = GetDIBits(
            memory,
            bitmap,
            0,
            pixel_height as u32,
            pixels.as_mut_ptr() as *mut _,
            &mut info,
            DIB_RGB_COLORS,
        );
        DeleteObject(bitmap as _);
        DeleteDC(memory);
        ReleaseDC(std::ptr::null_mut(), screen);
        if lines == 0 {
            return Err("Could not read captured pixels".into());
        }
        let mut rgb = Vec::with_capacity((pixel_width * pixel_height * 3) as usize);
        for pixel in pixels.chunks_exact(4) {
            rgb.push(pixel[2]);
            rgb.push(pixel[1]);
            rgb.push(pixel[0]);
        }
        let mut jpeg = Vec::new();
        let mut encoder = image::codecs::jpeg::JpegEncoder::new_with_quality(&mut jpeg, 60);
        encoder
            .encode(&rgb, pixel_width as u32, pixel_height as u32, image::ExtendedColorType::Rgb8)
            .map_err(|error| error.to_string())?;
        Ok(format!(
            "data:image/jpeg;base64,{}",
            base64::engine::general_purpose::STANDARD.encode(&jpeg)
        ))
    }
}
