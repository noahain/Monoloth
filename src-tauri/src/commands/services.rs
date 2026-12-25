use std::collections::HashMap;

use tauri::ipc::Channel;
use tauri::State;

use crate::config::AppConfig;
pub use crate::services::LocalServiceState;
use crate::services::{self, LocalServiceConnection, ServiceCallResponse, SocketEvent, StreamEvent};

#[tauri::command]
pub fn list_local_services(
    extension_id: Option<String>,
    config: State<AppConfig>,
) -> Vec<LocalServiceConnection> {
    services::list_connections(&config, extension_id.as_deref())
}

#[tauri::command]
pub fn approve_local_service(
    config: State<AppConfig>,
    extension_id: String,
    connection_id: Option<String>,
    label: String,
    base_url: String,
    auth_mode: String,
    username: Option<String>,
    password: Option<String>,
    token: Option<String>,
) -> Result<LocalServiceConnection, String> {
    services::approve_connection(
        &config,
        &extension_id,
        connection_id.as_deref(),
        &label,
        &base_url,
        &auth_mode,
        username.as_deref(),
        password.as_deref(),
        token.as_deref(),
    )
}

#[tauri::command]
pub fn remove_local_service(
    config: State<AppConfig>,
    state: State<LocalServiceState>,
    extension_id: String,
    connection_id: String,
) -> Result<(), String> {
    let connection = services::remove_connection(&config, &extension_id, &connection_id)?;
    state.cancel_connection(&connection.extension_id, &connection.id);
    Ok(())
}

#[tauri::command]
pub async fn local_service_request(
    config: State<'_, AppConfig>,
    state: State<'_, LocalServiceState>,
    extension_id: String,
    connection_id: String,
    method: String,
    path: String,
    headers: Option<HashMap<String, String>>,
    body: Option<String>,
    response_type: Option<String>,
    timeout_ms: Option<u64>,
) -> Result<ServiceCallResponse, String> {
    let cfg = config.inner().clone();
    let local_state = state.inner().clone();
    let result = services::request_local_service(
        &cfg,
        &local_state,
        &extension_id,
        &connection_id,
        &method,
        &path,
        headers,
        body,
        response_type.as_deref(),
        timeout_ms,
    )
    .await;
    Ok(ServiceCallResponse::from_result(result))
}

#[tauri::command]
pub async fn open_local_service_stream(
    config: State<'_, AppConfig>,
    state: State<'_, LocalServiceState>,
    extension_id: String,
    connection_id: String,
    stream_id: String,
    path: String,
    headers: Option<HashMap<String, String>>,
    on_event: Channel<StreamEvent>,
) -> Result<ServiceCallResponse, String> {
    let cfg = config.inner().clone();
    let service_state = state.inner().clone();
    let result = services::open_stream(
        &cfg,
        service_state,
        &extension_id,
        &connection_id,
        &stream_id,
        &path,
        headers,
        on_event,
    )
    .await;
    Ok(ServiceCallResponse::from_unit(result))
}

#[tauri::command]
pub fn close_local_service_stream(
    extension_id: String,
    stream_id: String,
    state: State<LocalServiceState>,
) -> Result<(), String> {
    state
        .cancel_stream(&extension_id, &stream_id)
        .map_err(|error| error.message)
}

#[tauri::command]
pub async fn open_local_service_socket(
    config: State<'_, AppConfig>,
    state: State<'_, LocalServiceState>,
    extension_id: String,
    connection_id: String,
    socket_id: String,
    path: String,
    headers: Option<HashMap<String, String>>,
    on_event: Channel<SocketEvent>,
) -> Result<ServiceCallResponse, String> {
    let cfg = config.inner().clone();
    let service_state = state.inner().clone();
    let result = services::open_socket(
        &cfg,
        service_state,
        &extension_id,
        &connection_id,
        &socket_id,
        &path,
        headers,
        on_event,
    )
    .await;
    Ok(ServiceCallResponse::from_unit(result))
}

#[tauri::command]
pub fn send_local_service_socket(
    state: State<LocalServiceState>,
    extension_id: String,
    socket_id: String,
    data: String,
    encoding: Option<String>,
) -> ServiceCallResponse {
    let result = services::send_socket(&state, &extension_id, &socket_id, &data, encoding.as_deref());
    ServiceCallResponse::from_unit(result)
}

#[tauri::command]
pub fn close_local_service_socket(
    state: State<LocalServiceState>,
    extension_id: String,
    socket_id: String,
) -> ServiceCallResponse {
    let result = services::close_socket(&state, &extension_id, &socket_id);
    ServiceCallResponse::from_unit(result)
}

pub(crate) fn cleanup_extension_services(
    config: &AppConfig,
    state: &LocalServiceState,
    extension_id: &str,
) {
    let _ = services::remove_connections_for_extension(config, extension_id);
    state.cancel_extension(extension_id);
}
