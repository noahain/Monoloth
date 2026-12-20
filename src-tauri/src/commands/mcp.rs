use tauri::{AppHandle, State};

use crate::config::AppConfig;
use crate::mcp::{self, McpSettings, McpState, McpStatus};

#[tauri::command]
pub fn get_mcp_status(config: State<AppConfig>, state: State<McpState>) -> McpStatus {
    mcp::status(&config, &state)
}

#[tauri::command]
pub fn set_mcp_settings(
    app: AppHandle,
    config: State<AppConfig>,
    state: State<McpState>,
    settings: McpSettings,
) -> Result<McpStatus, String> {
    if settings.enabled && !state.is_running() {
        mcp::start_server(app.clone(), &state, &settings).map_err(|error| {
            state.mark_error(error.clone());
            error
        })?;
    } else if !settings.enabled {
        state.stop();
    }
    config.set("mcp", serde_json::to_value(&settings).map_err(|error| error.to_string())?);
    if settings.enabled && !state.is_running() {
        let error = "MCP server did not start".to_string();
        state.mark_error(error.clone());
        return Err(error);
    }
    Ok(mcp::status(&config, &state))
}
