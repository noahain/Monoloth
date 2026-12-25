use tauri::State;

use crate::config::AppConfig;
pub use crate::managed::ManagedState;
use crate::managed::{self, ManagedLauncherView, ManagedServiceView};
use crate::services::{LocalServiceConnection, LocalServiceState};

#[tauri::command]
pub fn list_managed_launchers(
    config: State<AppConfig>,
    extension_id: Option<String>,
) -> Vec<ManagedLauncherView> {
    managed::list_launchers(&config, extension_id.as_deref())
}

#[tauri::command]
pub fn set_managed_launcher_executable(
    config: State<AppConfig>,
    extension_id: String,
    service: String,
    executable: String,
) -> Result<String, String> {
    managed::set_launcher_executable(&config, &extension_id, &service, &executable)
}

#[tauri::command]
pub async fn start_managed_service(
    config: State<'_, AppConfig>,
    managed_state: State<'_, ManagedState>,
    service_state: State<'_, LocalServiceState>,
    extension_id: String,
    service: String,
    workspace_root: Option<String>,
) -> Result<LocalServiceConnection, String> {
    let cfg = config.inner().clone();
    let managed = managed_state.inner().clone();
    let services_state = service_state.inner().clone();
    managed::start_managed(
        &cfg,
        managed,
        services_state,
        &extension_id,
        &service,
        workspace_root.as_deref(),
    )
    .await
}

#[tauri::command]
pub fn list_managed_services(
    managed_state: State<ManagedState>,
    service_state: State<LocalServiceState>,
    extension_id: Option<String>,
) -> Vec<ManagedServiceView> {
    managed::list_managed(&managed_state, &service_state, extension_id.as_deref())
}

#[tauri::command]
pub fn stop_managed_service(
    managed_state: State<ManagedState>,
    service_state: State<LocalServiceState>,
    id: String,
) -> Result<(), String> {
    managed::stop_managed(&managed_state, &service_state, &id)
}

#[tauri::command]
pub fn stop_managed_service_for(
    managed_state: State<ManagedState>,
    service_state: State<LocalServiceState>,
    extension_id: String,
    service: String,
    workspace_root: Option<String>,
) -> Result<bool, String> {
    managed::stop_managed_for(
        &managed_state,
        &service_state,
        &extension_id,
        &service,
        workspace_root.as_deref(),
    )
}


