use parking_lot::Mutex;
use serde::{Deserialize, Serialize};
use serde_json::{json, Value};
use std::path::PathBuf;
use std::sync::Arc;
use tauri::AppHandle;
use tokio::io::{AsyncBufReadExt, AsyncWriteExt, BufReader};
use tokio::net::{TcpListener, TcpStream};
use tokio::sync::watch;

use crate::config::{self, AppConfig};
use crate::mcp_tools;

pub const PROTOCOL_VERSION: &str = "2025-11-25";
pub const MAX_LINE_BYTES: usize = 8 * 1024 * 1024;
const SUPPORTED_VERSIONS: [&str; 3] = ["2025-11-25", "2025-06-18", "2025-03-26"];

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase", default)]
pub struct McpSettings {
    pub enabled: bool,
    pub allow_terminal_write: bool,
    pub allow_browser_control: bool,
    pub allow_tasks_write: bool,
    pub allow_whiteboard_write: bool,
    pub allow_git_diff_open: bool,
    pub allow_agent_tabs: bool,
    pub allow_file_tabs: bool,
    pub allow_extension_tabs: bool,
}

impl Default for McpSettings {
    fn default() -> Self {
        Self {
            enabled: false,
            allow_terminal_write: false,
            allow_browser_control: false,
            allow_tasks_write: false,
            allow_whiteboard_write: false,
            allow_git_diff_open: false,
            allow_agent_tabs: false,
            allow_file_tabs: false,
            allow_extension_tabs: false,
        }
    }
}

impl McpSettings {
    pub fn from_config(config: &AppConfig) -> Self {
        serde_json::from_value::<McpSettings>(config.get("mcp")).unwrap_or_default()
    }
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct Endpoint {
    pub port: u16,
    pub token: String,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct McpStatus {
    pub enabled: bool,
    pub running: bool,
    pub port: Option<u16>,
    pub executable_path: String,
    pub error: Option<String>,
}

struct RunningServer {
    port: u16,
    shutdown: watch::Sender<bool>,
}

#[derive(Default)]
struct StateInner {
    running: Option<RunningServer>,
    last_error: Option<String>,
}

#[derive(Clone, Default)]
pub struct McpState {
    inner: Arc<Mutex<StateInner>>,
}

pub fn endpoint_path() -> PathBuf {
    config::config_dir().join("mcp-endpoint.json")
}

fn generate_token() -> String {
    (0..32).map(|_| format!("{:02x}", rand::random::<u8>())).collect()
}

fn write_endpoint(endpoint: &Endpoint) -> Result<(), String> {
    let path = endpoint_path();
    if let Some(parent) = path.parent() {
        std::fs::create_dir_all(parent).map_err(|error| format!("Cannot create MCP config folder: {}", error))?;
    }
    let text = serde_json::to_string(endpoint).map_err(|error| error.to_string())?;
    #[cfg(unix)]
    {
        use std::io::Write;
        use std::os::unix::fs::OpenOptionsExt;
        let mut file = std::fs::OpenOptions::new()
            .write(true)
            .create(true)
            .truncate(true)
            .mode(0o600)
            .open(&path)
            .map_err(|error| format!("Cannot write MCP endpoint: {}", error))?;
        file.write_all(text.as_bytes()).map_err(|error| format!("Cannot write MCP endpoint: {}", error))?;
        return Ok(());
    }
    #[cfg(not(unix))]
    {
        std::fs::write(&path, text).map_err(|error| format!("Cannot write MCP endpoint: {}", error))
    }
}

impl McpState {
    pub fn is_running(&self) -> bool {
        self.inner.lock().running.is_some()
    }

    pub fn port(&self) -> Option<u16> {
        self.inner.lock().running.as_ref().map(|server| server.port)
    }

    pub fn last_error(&self) -> Option<String> {
        self.inner.lock().last_error.clone()
    }

    pub fn mark_error(&self, message: String) {
        self.inner.lock().last_error = Some(message);
    }

    pub fn stop(&self) {
        let running = {
            let mut inner = self.inner.lock();
            inner.last_error = None;
            inner.running.take()
        };
        if let Some(server) = running {
            let _ = std::fs::remove_file(endpoint_path());
            let _ = server.shutdown.send(true);
        }
    }
}

pub fn start_server(app: AppHandle, state: &McpState, settings: &McpSettings) -> Result<(), String> {
    if !settings.enabled {
        state.stop();
        return Ok(());
    }
    if state.is_running() {
        return Ok(());
    }
    let std_listener = std::net::TcpListener::bind(("127.0.0.1", 0))
        .map_err(|error| format!("Could not bind MCP listener: {}", error))?;
    std_listener.set_nonblocking(true).map_err(|error| format!("Could not configure MCP listener: {}", error))?;
    let port = std_listener.local_addr().map_err(|error| error.to_string())?.port();
    let listener = tauri::async_runtime::block_on(async move { TcpListener::from_std(std_listener) })
        .map_err(|error| format!("Could not start MCP listener: {}", error))?;
    let token = generate_token();
    write_endpoint(&Endpoint { port, token: token.clone() })?;
    let (shutdown_tx, shutdown_rx) = watch::channel(false);
    {
        let mut inner = state.inner.lock();
        inner.running = Some(RunningServer { port, shutdown: shutdown_tx });
        inner.last_error = None;
    }
    tauri::async_runtime::spawn(async move {
        let mut connections = tokio::task::JoinSet::new();
        let mut shutdown = shutdown_rx.clone();
        loop {
            tokio::select! {
                _ = shutdown.changed() => {
                    if *shutdown.borrow() {
                        break;
                    }
                }
                accepted = listener.accept() => {
                    match accepted {
                        Ok((stream, _address)) => {
                            let app_handle = app.clone();
                            let expected = token.clone();
                            let rx = shutdown_rx.clone();
                            connections.spawn(async move {
                                let _ = handle_connection(app_handle, stream, expected, rx).await;
                            });
                        }
                        Err(error) => log::warn!("MCP accept failed: {}", error),
                    }
                }
            }
        }
        connections.abort_all();
    });
    Ok(())
}

pub fn apply_settings(app: &AppHandle, state: &McpState, settings: &McpSettings) -> Result<(), String> {
    if !settings.enabled {
        state.stop();
        return Ok(());
    }
    start_server(app.clone(), state, settings).map_err(|error| {
        state.mark_error(error.clone());
        error
    })
}

pub fn status(config: &AppConfig, state: &McpState) -> McpStatus {
    let settings = McpSettings::from_config(config);
    let running = state.is_running();
    McpStatus {
        enabled: settings.enabled,
        running,
        port: if running { state.port() } else { None },
        executable_path: std::env::current_exe()
            .ok()
            .and_then(|path| path.to_str().map(str::to_string))
            .unwrap_or_default(),
        error: state.last_error(),
    }
}

async fn handle_connection(
    app: AppHandle,
    stream: TcpStream,
    token: String,
    shutdown: watch::Receiver<bool>,
) -> Result<(), String> {
    let (read_half, mut write_half) = tokio::io::split(stream);
    let mut reader = BufReader::new(read_half);
    let mut line = String::new();
    if reader.read_line(&mut line).await.unwrap_or(0) == 0 {
        return Ok(());
    }
    let Ok(auth) = serde_json::from_str::<Value>(&line) else {
        return Ok(());
    };
    if auth.get("auth").and_then(Value::as_str) != Some(token.as_str()) {
        return Ok(());
    }
    let mut shutdown = shutdown;
    loop {
        line.clear();
        let read = tokio::select! {
            changed = shutdown.changed() => {
                if changed.is_err() || *shutdown.borrow() {
                    break;
                }
                continue;
            }
            result = reader.read_line(&mut line) => match result {
                Ok(0) => break,
                Ok(count) => count,
                Err(_) => break,
            }
        };
        if read > MAX_LINE_BYTES {
            break;
        }
        let trimmed = line.trim();
        if trimmed.is_empty() {
            continue;
        }
        let response = match serde_json::from_str::<Value>(trimmed) {
            Ok(message) => handle_message(&app, message, shutdown.clone()).await,
            Err(_) => Some(error_response(Value::Null, -32700, "Parse error")),
        };
        if let Some(response) = response {
            let mut text = serde_json::to_string(&response).unwrap_or_default();
            text.push('\n');
            if write_half.write_all(text.as_bytes()).await.is_err() {
                break;
            }
            if write_half.flush().await.is_err() {
                break;
            }
        }
    }
    Ok(())
}

fn result_response(id: Value, result: Value) -> Value {
    json!({ "jsonrpc": "2.0", "id": id, "result": result })
}

fn error_response(id: Value, code: i64, message: &str) -> Value {
    json!({ "jsonrpc": "2.0", "id": id, "error": { "code": code, "message": message } })
}

async fn handle_message(app: &AppHandle, message: Value, mut shutdown: watch::Receiver<bool>) -> Option<Value> {
    let Some(object) = message.as_object() else {
        return Some(error_response(Value::Null, -32600, "Invalid Request"));
    };
    if object.get("jsonrpc").and_then(Value::as_str) != Some("2.0") {
        return Some(error_response(object.get("id").cloned().unwrap_or(Value::Null), -32600, "Invalid Request"));
    }
    let Some(method) = object.get("method").and_then(Value::as_str) else {
        return Some(error_response(object.get("id").cloned().unwrap_or(Value::Null), -32600, "Invalid Request"));
    };
    let Some(id) = object.get("id").cloned() else {
        return None;
    };
    let params = object.get("params").cloned().unwrap_or_else(|| json!({}));
    match method {
        "initialize" => {
            let requested = params.get("protocolVersion").and_then(Value::as_str).unwrap_or(PROTOCOL_VERSION);
            let version = if SUPPORTED_VERSIONS.contains(&requested) { requested } else { PROTOCOL_VERSION };
            Some(result_response(id, json!({
                "protocolVersion": version,
                "capabilities": { "tools": {} },
                "serverInfo": { "name": "monoloth", "version": env!("CARGO_PKG_VERSION") }
            })))
        }
        "ping" => Some(result_response(id, json!({}))),
        "tools/list" => Some(result_response(id, json!({ "tools": mcp_tools::list_tools() }))),
        "tools/call" => {
            let Some(name) = params.get("name").and_then(Value::as_str) else {
                return Some(error_response(id, -32602, "Tool name is required"));
            };
            let known = mcp_tools::list_tools().iter().any(|tool| tool.get("name").and_then(Value::as_str) == Some(name));
            if !known {
                return Some(error_response(id, -32602, &format!("Unknown tool: {}", name)));
            }
            let args = params.get("arguments").cloned().unwrap_or_else(|| json!({}));
            let app_handle = app.clone();
            let tool_name = name.to_string();
            let call = async move { mcp_tools::call_tool(&app_handle, &tool_name, &args).await };
            let result = tokio::select! {
                value = call => value.to_value(),
                changed = shutdown.changed() => {
                    let _ = changed;
                    mcp_tools::ToolCallResult::error("MCP server is stopping").to_value()
                }
            };
            Some(result_response(id, result))
        }
        "resources/list" => Some(result_response(id, json!({ "resources": [] }))),
        "resources/templates/list" => Some(result_response(id, json!({ "resourceTemplates": [] }))),
        "prompts/list" => Some(result_response(id, json!({ "prompts": [] }))),
        _ => Some(error_response(id, -32601, "Method not found")),
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn mcp_settings_use_the_frontend_config_keys() {
        let value = serde_json::to_value(McpSettings::default()).unwrap();
        for key in ["enabled", "allowTerminalWrite", "allowBrowserControl", "allowTasksWrite", "allowWhiteboardWrite", "allowGitDiffOpen", "allowAgentTabs", "allowFileTabs", "allowExtensionTabs"] {
            assert!(value.get(key).and_then(Value::as_bool).is_some(), "missing key {}", key);
        }
        let decoded: McpSettings = serde_json::from_value(value).unwrap();
        assert_eq!(decoded, McpSettings::default());
    }
}
