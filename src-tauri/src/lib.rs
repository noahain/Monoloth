mod browser;
mod commands;
mod config;
mod credentials;
mod extensions;
mod history;
mod managed;
mod mcp;
mod mcp_bridge;
mod mcp_tools;
mod native_context;
mod pty;
mod services;
mod tasks;
mod terminal_output;
pub use mcp_bridge::run_mcp_stdio_bridge;

#[derive(Clone)]
pub struct MainWindow(pub tauri::WebviewWindow);

use tauri::ipc::Channel;
use tauri::{Emitter, Listener, Manager};
use tauri_plugin_updater::UpdaterExt;
use tokio::sync::{oneshot, Mutex};

use config::{AppConfig, MAX_WINDOW_DIMENSION, MAX_WINDOW_POSITION, MIN_WINDOW_HEIGHT, MIN_WINDOW_POSITION, MIN_WINDOW_WIDTH, WINDOW_MINIMIZED_SENTINEL};
use history::HistoryManager;
use pty::PtyManager;

fn is_valid_window_position(x: i32, y: i32) -> bool {
    (x as i64) > WINDOW_MINIMIZED_SENTINEL
        && (y as i64) > WINDOW_MINIMIZED_SENTINEL
        && (x as i64) >= MIN_WINDOW_POSITION
        && (y as i64) >= MIN_WINDOW_POSITION
        && (x as i64) <= MAX_WINDOW_POSITION
        && (y as i64) <= MAX_WINDOW_POSITION
}

fn is_valid_window_size(width: u32, height: u32) -> bool {
    (width as i64) >= MIN_WINDOW_WIDTH
        && (height as i64) >= MIN_WINDOW_HEIGHT
        && (width as i64) <= MAX_WINDOW_DIMENSION
        && (height as i64) <= MAX_WINDOW_DIMENSION
}

fn throttle(last: &parking_lot::Mutex<std::time::Instant>) -> bool {
    let mut guard = last.lock();
    let now = std::time::Instant::now();
    if now.duration_since(*guard) > std::time::Duration::from_millis(500) {
        *guard = now;
        true
    } else {
        false
    }
}

fn setup_window(app: &mut tauri::App, cfg: &AppConfig) -> Result<tauri::WebviewWindow, String> {
    let width = cfg.get("window_width").as_i64().unwrap_or(1200) as u32;
    let height = cfg.get("window_height").as_i64().unwrap_or(700) as u32;
    let maximized = cfg.get("window_maximized").as_bool().unwrap_or(false);
    let use_custom_titlebar = cfg.get("use_custom_titlebar").as_bool().unwrap_or(true);
    let is_wayland = std::env::var("WAYLAND_DISPLAY").is_ok();

    let window = app.get_webview_window("main").unwrap();

    // Wayland clients cannot set/query absolute window position
    if !is_wayland {
        if let (Some(x), Some(y)) = (
            cfg.get("window_x").as_i64(),
            cfg.get("window_y").as_i64(),
        ) {
            window.set_position(tauri::Position::Physical(tauri::PhysicalPosition {
                x: x as i32,
                y: y as i32,
            })).ok();
        }
    }

    window.set_size(tauri::Size::Physical(tauri::PhysicalSize { width, height })).ok();
    if maximized {
        window.maximize().ok();
    }
    window.show().ok();

    // decorations: false is set statically in tauri.conf.json to avoid Linux bug
    // #11856 where set_decorations(false) before show() breaks drag regions.
    // Only flip to native decorations if user disabled custom titlebar.
    if !use_custom_titlebar {
        window.set_decorations(true).ok();
    }

    Ok(window)
}

struct WindowStateHandler {
    cfg: AppConfig,
    pty: PtyManager,
    history: HistoryManager,
    mcp: mcp::McpState,
    window: tauri::WebviewWindow,
    is_wayland: bool,
    last_size_save: parking_lot::Mutex<std::time::Instant>,
    last_pos_save: parking_lot::Mutex<std::time::Instant>,
}

impl WindowStateHandler {
    fn handle(&self, event: &tauri::WindowEvent) {
        match event {
            tauri::WindowEvent::Resized(size) => self.on_resized(*size),
            tauri::WindowEvent::Moved(pos) => self.on_moved(*pos),
            tauri::WindowEvent::CloseRequested { .. } => self.on_close_requested(),
            _ => {}
        }
    }

    fn on_resized(&self, size: tauri::PhysicalSize<u32>) {
        if !is_valid_window_size(size.width, size.height) {
            return;
        }
        if self.window.is_minimized().unwrap_or(false) {
            return;
        }
        let is_max = self.window.is_maximized().unwrap_or(false);
        let was_max = self.cfg.get("window_maximized").as_bool().unwrap_or(false);
        if is_max != was_max {
            self.cfg.set_window_maximized(is_max);
        }
        if is_max {
            return;
        }
        if !throttle(&self.last_size_save) {
            return;
        }
        self.cfg.set_window_size(size.width, size.height);
        self.maybe_save_position();
    }

    fn maybe_save_position(&self) {
        if self.is_wayland {
            return;
        }
        if let Ok(pos) = self.window.outer_position() {
            if is_valid_window_position(pos.x, pos.y) {
                self.cfg.set_window_position(pos.x, pos.y);
            }
        }
    }

    fn save_window_geometry(&self) {
        self.maybe_save_position();
        if let Ok(size) = self.window.inner_size() {
            if is_valid_window_size(size.width, size.height) {
                self.cfg.set_window_size(size.width, size.height);
            }
        }
    }

    fn on_moved(&self, pos: tauri::PhysicalPosition<i32>) {
        if self.window.is_minimized().unwrap_or(false) {
            return;
        }
        if self.is_wayland {
            return;
        }
        if !is_valid_window_position(pos.x, pos.y) {
            return;
        }
        if self.window.is_maximized().unwrap_or(false) {
            return;
        }
        if !throttle(&self.last_pos_save) {
            return;
        }
        self.cfg.set_window_position(pos.x, pos.y);
    }

    fn on_close_requested(&self) {
        let is_max = self.window.is_maximized().unwrap_or(false);
        if !is_max {
            let is_min = self.window.is_minimized().unwrap_or(false);
            if !is_min {
                self.save_window_geometry();
            }
        }
        self.cfg.set_window_maximized(is_max);

        self.history.session_end();
        self.history.session_end_all_main_tabs();
        self.history.session_end_by_id("panel");
        self.history.session_end_all_panel_tabs();
        self.history.session_end_all();
        self.pty.terminate_all();
        self.mcp.stop();
    }
}

#[derive(Default)]
pub struct CancelDownloadState {
    sender: Mutex<Option<oneshot::Sender<()>>>,
}

#[derive(serde::Serialize, serde::Deserialize, Clone)]
#[serde(tag = "event", content = "data", rename_all = "camelCase")]
pub enum DownloadEvent {
    Started { content_length: Option<u64> },
    Progress { chunk_length: usize },
    Finished,
}

#[tauri::command]
async fn start_update_download(
    app: tauri::AppHandle,
    on_event: Channel<DownloadEvent>,
    state: tauri::State<'_, CancelDownloadState>,
) -> Result<(), String> {
    let updater = app.updater().map_err(|e| format!("{}", e))?;
    let update = updater.check().await.map_err(|e| format!("{}", e))?;

    let Some(update) = update else {
        return Err("No update available".to_string());
    };

    let (tx, rx) = oneshot::channel();
    *state.sender.lock().await = Some(tx);

    let on_event_for_finished = on_event.clone();
    let mut started = false;
    let on_progress = move |downloaded: usize, total: Option<u64>| {
        if !started {
            let _ = on_event.send(DownloadEvent::Started { content_length: total });
            started = true;
        }
        let _ = on_event.send(DownloadEvent::Progress { chunk_length: downloaded });
    };
    let on_finished = move || {
        let _ = on_event_for_finished.send(DownloadEvent::Finished);
    };

    let result: Result<(), tauri_plugin_updater::Error> = tokio::select! {
        res = update.download_and_install(on_progress, on_finished) => res,
        _ = rx => {
            return Err("Download cancelled".to_string());
        }
    };

    *state.sender.lock().await = None;
    result.map_err(|e: tauri_plugin_updater::Error| e.to_string())?;

    Ok(())
}

#[tauri::command]
async fn cancel_update_download(
    state: tauri::State<'_, CancelDownloadState>,
) -> Result<(), String> {
    if let Some(tx) = state.sender.lock().await.take() {
        let _ = tx.send(());
    }
    Ok(())
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    // Upstream WebKitGTK DMABUF renderer bug aborts Wayland explicit-sync
    // sessions at startup (WebKit #280210, tauri#10702). Set only when unset,
    // so a user-provided value -- "0" re-enables the fast path -- wins.
    #[cfg(target_os = "linux")]
    {
        if std::env::var("WAYLAND_DISPLAY").is_ok()
            && std::env::var_os("WEBKIT_DISABLE_DMABUF_RENDERER").is_none()
        {
            std::env::set_var("WEBKIT_DISABLE_DMABUF_RENDERER", "1");
        }
    }

    let app_config = AppConfig::new();
    let history_manager = HistoryManager::new();
    let pty_manager = PtyManager::new();

    tauri::Builder::default()
        .register_uri_scheme_protocol(commands::EXTENSION_SCHEME, |_ctx, request| {
            commands::handle_extension_asset(request)
        })
        .plugin(tauri_plugin_shell::init())
        .plugin(tauri_plugin_clipboard_manager::init())
        .plugin(tauri_plugin_dialog::init())
        .plugin(tauri_plugin_fs::init())
        .plugin(tauri_plugin_updater::Builder::new().build())
        .plugin(tauri_plugin_process::init())
        .setup(|app| {
            app.handle().plugin(
                tauri_plugin_log::Builder::default()
                    .level(log::LevelFilter::Info)
                    .build(),
            )?;

            let pty = app.state::<PtyManager>();
            pty.set_app_handle(app.handle().clone());

            let cfg = app.state::<AppConfig>().inner().clone();
            let is_wayland = std::env::var("WAYLAND_DISPLAY").is_ok();
            let window = setup_window(app, &cfg)?;
            app.manage(MainWindow(window.clone()));

            let prepare_state = app.state::<browser::BrowserState>().inner().clone();
            let prepare_handle = app.handle().clone();
            app.listen("browser-page-menu-prepare", move |event| {
                let payload: serde_json::Value = match serde_json::from_str(event.payload()) {
                    Ok(value) => value,
                    Err(_) => return,
                };
                let Some(tab_id) = payload.get("tabId").and_then(|value| value.as_str()) else {
                    return;
                };
                if prepare_state.label_for(tab_id).is_none() {
                    return;
                }
                let _ = prepare_handle.emit("browser-menu-prepare", serde_json::json!({ "tabId": tab_id }));
            });

            let browser_state = app.state::<browser::BrowserState>().inner().clone();
            let browser_handle = app.handle().clone();
            app.listen("browser-page-menu", move |event| {
                let payload: serde_json::Value = match serde_json::from_str(event.payload()) {
                    Ok(value) => value,
                    Err(_) => return,
                };
                let Some(tab_id) = payload.get("tabId").and_then(|value| value.as_str()) else {
                    return;
                };
                if browser_state.label_for(tab_id).is_none() {
                    return;
                }
                let x = payload.get("x").and_then(|value| value.as_f64()).unwrap_or(0.0);
                let y = payload.get("y").and_then(|value| value.as_f64()).unwrap_or(0.0);
                if !x.is_finite() || !y.is_finite() {
                    return;
                }
                let selection: String = payload
                    .get("selection")
                    .and_then(|value| value.as_str())
                    .unwrap_or("")
                    .chars()
                    .take(200000)
                    .collect();
                let editable = payload.get("editable").and_then(|value| value.as_bool()).unwrap_or(false);
                let _ = browser_handle.emit("browser-menu", serde_json::json!({
                    "tabId": tab_id,
                    "x": x.max(0.0),
                    "y": y.max(0.0),
                    "selection": selection,
                    "editable": editable
                }));
            });

            let mcp_state = app.state::<mcp::McpState>().inner().clone();
            let mcp_settings = mcp::McpSettings::from_config(&app.state::<AppConfig>());
            if mcp_settings.enabled {
                if let Err(error) = mcp::apply_settings(app.handle(), &mcp_state, &mcp_settings) {
                    log::warn!("MCP server failed to start: {}", error);
                }
            }

            let handler = WindowStateHandler {
                cfg,
                pty: app.state::<PtyManager>().inner().clone(),
                history: app.state::<HistoryManager>().inner().clone(),
                mcp: mcp_state,
                window: window.clone(),
                is_wayland,
                last_size_save: parking_lot::Mutex::new(std::time::Instant::now()),
                last_pos_save: parking_lot::Mutex::new(std::time::Instant::now()),
            };

            window.on_window_event(move |event| handler.handle(event));

            Ok(())
        })
        .manage(app_config)
        .manage(history_manager)
        .manage(pty_manager)
        .manage(commands::TreeWatcher::new())
        .manage(commands::LocalServiceState::default())
        .manage(commands::ManagedState::default())
        .manage(browser::BrowserState::default())
        .manage(native_context::NativeContextState::default())
        .manage(mcp::McpState::default())
        .manage(tasks::TasksStore::new())
        .manage(CancelDownloadState::default())
        .invoke_handler(tauri::generate_handler![
            commands::get_config,
            commands::set_config,
            commands::get_all_config,
            commands::get_all_config_for_profile,
            commands::set_many_config,
            commands::pick_directory,
            commands::pick_file,
            commands::list_directory,
            commands::get_drives,
            commands::get_path_info,
            commands::get_file_preview,
            commands::rename_path,
            commands::move_path,
            commands::copy_path,
            commands::import_paths,
            commands::delete_path,
            commands::run_git,
            commands::read_text_file,
            commands::write_text_file,
            commands::read_clipboard,
            commands::write_clipboard_files,
            commands::watch_tree,
            commands::create_directory,
            commands::backup_config,
            commands::start_terminal,
            commands::send_input,
            commands::resize_terminal,
            commands::terminate_terminal,
            commands::retire_panel_tab,
            commands::retire_panel_tabs_for_main_tab,
            commands::terminate_hidden,
            commands::get_task_board,
            commands::create_task_list,
            commands::rename_task_list,
            commands::delete_task_list,
            commands::add_task_item,
            commands::update_task_item,
            commands::delete_task_item,
            commands::save_task_note,
            commands::update_task_note,
            commands::delete_task_note,
            commands::reset_task_storage,
            commands::sync_native_state,
            commands::browser_create,
            commands::browser_set_bounds,
            commands::browser_navigate,
            commands::browser_back,
            commands::browser_forward,
            commands::browser_reload,
            commands::browser_close,
            commands::browser_focus,
            commands::browser_sync_url,
            commands::browser_capture_frame,
            commands::get_mcp_status,
            commands::set_mcp_settings,
            commands::get_current_version,
            commands::get_windows_pty_info,
            commands::analyze_image_brightness,
            commands::read_image_as_data_url,
            commands::import_app_icon,
            commands::remove_app_icon,
            commands::set_app_icon,
            commands::import_font,
            commands::read_font_as_data_url,
            commands::remove_font,
            commands::list_extensions,
            commands::inspect_extension,
            commands::install_extension,
            commands::set_extension_enabled,
            commands::remove_extension,
            commands::get_extensions_folder,
            commands::get_extension_storage,
            commands::set_extension_storage,
            commands::remove_extension_storage,
            commands::list_local_services,
            commands::approve_local_service,
            commands::remove_local_service,
            commands::local_service_request,
            commands::open_local_service_stream,
            commands::close_local_service_stream,
            commands::list_managed_launchers,
            commands::set_managed_launcher_executable,
            commands::start_managed_service,
            commands::list_managed_services,
            commands::stop_managed_service,
            commands::allow_asset_file,
            commands::get_desktop_wallpaper,
            commands::get_profiles,
            commands::create_profile,
            commands::delete_profile,
            commands::switch_profile,
            commands::rename_profile,
            commands::get_profile_appearance,
            commands::set_background_config,
            commands::toggle_custom_titlebar,
            commands::minimize_window,
            commands::toggle_maximize_window,
            commands::close_window,
            commands::is_window_maximized,
            commands::get_history_data,
            commands::set_history_enabled,
            commands::set_history_retention,
            commands::clear_history,
            commands::open_in_explorer,
            commands::execute_background,
            commands::open_external,
            commands::open_external_terminal,
            start_update_download,
            cancel_update_download,
        ])
        .run(tauri::generate_context!())
        .expect("error while running tauri application");
}
