use crate::config::AppConfig;
use crate::credentials;
use crate::extensions::{self, ManagedServiceSpec};
use crate::services::{self, LocalServiceConnection, LocalServiceState};
use rand::RngCore;
use reqwest::header::{HeaderValue, AUTHORIZATION};
use serde::Serialize;
use serde_json::{Map, Value};
use std::collections::HashMap;
use std::fs;
use std::net::TcpListener;
use std::path::PathBuf;
use std::process::{Child, Command, Stdio};
use std::sync::atomic::{AtomicUsize, Ordering};
use std::sync::{Arc, Mutex, OnceLock};
use std::time::{Duration, SystemTime, UNIX_EPOCH};

const MANAGED_POLL_MS: u64 = 250;
const DEFAULT_SERVICE_USERNAME: &str = "monoloth";
static MANAGED_COUNTER: AtomicUsize = AtomicUsize::new(0);

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ManagedServiceView {
    pub id: String,
    pub service: String,
    pub extension_id: String,
    pub label: String,
    pub base_url: String,
    pub port: u16,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub workspace_root: Option<String>,
}

#[derive(Debug, Clone, Serialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct ManagedLauncherView {
    pub extension_id: String,
    pub extension_name: String,
    pub service: String,
    pub name: String,
    pub executable: String,
}

struct ManagedRecord {
    connection: LocalServiceConnection,
    service: String,
    port: u16,
    workspace_root: Option<String>,
    child: Child,
}

#[derive(Default)]
struct ManagedInner {
    records: Mutex<HashMap<String, ManagedRecord>>,
}

fn stop_child(child: &mut Child, id: &str) {
    let _ = child.kill();
    let _ = child.wait();
    credentials::forget_session_secret(id);
}

impl Drop for ManagedInner {
    fn drop(&mut self) {
        let mut records = self
            .records
            .lock()
            .unwrap_or_else(|poison| poison.into_inner());
        for (_, mut record) in records.drain() {
            stop_child(&mut record.child, &record.connection.id);
        }
    }
}

#[derive(Clone, Default)]
pub struct ManagedState {
    inner: Arc<ManagedInner>,
}

impl ManagedState {
    fn guard(&self) -> std::sync::MutexGuard<'_, HashMap<String, ManagedRecord>> {
        self.inner
            .records
            .lock()
            .unwrap_or_else(|poison| poison.into_inner())
    }
}

fn start_lock() -> &'static tokio::sync::Mutex<()> {
    static LOCK: OnceLock<tokio::sync::Mutex<()>> = OnceLock::new();
    LOCK.get_or_init(|| tokio::sync::Mutex::new(()))
}

fn new_managed_id() -> String {
    let nanos = SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|duration| duration.as_nanos())
        .unwrap_or(0);
    let count = MANAGED_COUNTER.fetch_add(1, Ordering::SeqCst);
    format!("m{:x}{:x}", nanos, count)
}

fn generate_password() -> String {
    let mut bytes = [0u8; 24];
    rand::thread_rng().fill_bytes(&mut bytes);
    let mut password = String::with_capacity(bytes.len() * 2);
    for byte in bytes {
        use std::fmt::Write as _;
        let _ = write!(&mut password, "{:02x}", byte);
    }
    password
}

pub fn validate_executable(raw: &str) -> Result<String, String> {
    let trimmed = raw.trim();
    if trimmed.is_empty() {
        return Err("Executable cannot be empty. Use the command name to find it on PATH.".into());
    }
    if trimmed.len() > 512 || trimmed.chars().any(char::is_control) {
        return Err("Executable path is not valid.".into());
    }
    if trimmed.contains('"') || trimmed.contains('\'') {
        return Err("Enter the executable path without quotes.".into());
    }
    Ok(trimmed.to_string())
}

fn object_entry<'a>(map: &'a mut Map<String, Value>, key: &str) -> &'a mut Map<String, Value> {
    let entry = map
        .entry(key.to_string())
        .or_insert_with(|| Value::Object(Map::new()));
    if !entry.is_object() {
        *entry = Value::Object(Map::new());
    }
    entry.as_object_mut().expect("object")
}

fn configured_executable(config: &AppConfig, extension_id: &str, service_id: &str) -> Option<String> {
    let extensions = config.get("extensions");
    let direct = extensions
        .get("launcher")
        .and_then(|launcher| launcher.get("services"))
        .and_then(|services| services.get(extension_id))
        .and_then(|extension| extension.get(service_id))
        .and_then(|value| value.as_str())
        .map(str::trim)
        .filter(|value| !value.is_empty())
        .map(str::to_string);
    if direct.is_some() {
        return direct;
    }
    if service_id != "opencode" {
        return None;
    }
    extensions
        .get("launcher")
        .and_then(|launcher| launcher.get("opencode"))
        .and_then(|opencode| opencode.get("executable"))
        .and_then(|value| value.as_str())
        .map(str::trim)
        .filter(|value| !value.is_empty())
        .map(str::to_string)
}

fn launcher_executable(
    config: &AppConfig,
    extension_id: &str,
    service: &ManagedServiceSpec,
) -> Result<String, String> {
    let raw = configured_executable(config, extension_id, &service.id)
        .unwrap_or_else(|| service.command.trim().to_string());
    validate_executable(&raw)
}

pub fn set_launcher_executable(
    config: &AppConfig,
    extension_id: &str,
    service_id: &str,
    raw: &str,
) -> Result<String, String> {
    load_service_spec(extension_id, service_id)?;
    let normalized = validate_executable(raw)?;
    let mut state = config.get("extensions");
    if !state.is_object() {
        state = Value::Object(Map::new());
    }
    if let Some(root) = state.as_object_mut() {
        let launcher = object_entry(root, "launcher");
        let services = object_entry(launcher, "services");
        let extension = object_entry(services, extension_id);
        extension.insert(service_id.to_string(), Value::String(normalized.clone()));
    }
    config.set("extensions", state);
    Ok(normalized)
}

pub fn remove_extension_launchers(config: &AppConfig, extension_id: &str) {
    let mut state = config.get("extensions");
    let mut changed = false;
    if let Some(root) = state.as_object_mut() {
        if let Some(launcher) = root.get_mut("launcher").and_then(|value| value.as_object_mut()) {
            if let Some(services) = launcher.get_mut("services").and_then(|value| value.as_object_mut()) {
                changed = services.remove(extension_id).is_some();
            }
        }
    }
    if changed {
        config.set("extensions", state);
    }
}

fn load_service_spec(extension_id: &str, service_id: &str) -> Result<ManagedServiceSpec, String> {
    let manifest = extensions::installed_surface(
        extension_id,
        "launch-service",
        "Extension does not have permission to start managed services.",
    )?;
    manifest
        .services
        .into_iter()
        .find(|service| service.id == service_id)
        .ok_or_else(|| "Extension does not declare this managed service.".to_string())
}

pub fn list_launchers(config: &AppConfig, extension_id: Option<&str>) -> Vec<ManagedLauncherView> {
    let installed = extensions::scan_installed(&crate::config::config_dir(), &HashMap::new());
    let mut launchers = Vec::new();
    for entry in installed {
        let Some(manifest) = entry.manifest else {
            continue;
        };
        if manifest.kind != "surface"
            || !manifest
                .permissions
                .iter()
                .any(|permission| permission == "launch-service")
            || manifest.services.is_empty()
        {
            continue;
        }
        if extension_id.map(|id| id != manifest.id).unwrap_or(false) {
            continue;
        }
        for service in &manifest.services {
            launchers.push(ManagedLauncherView {
                extension_id: manifest.id.clone(),
                extension_name: manifest.name.clone(),
                service: service.id.clone(),
                name: service.name.trim().to_string(),
                executable: configured_executable(config, &manifest.id, &service.id)
                    .unwrap_or_else(|| service.command.trim().to_string()),
            });
        }
    }
    launchers.sort_by(|first, second| {
        first
            .extension_name
            .to_ascii_lowercase()
            .cmp(&second.extension_name.to_ascii_lowercase())
            .then(
                first
                    .name
                    .to_ascii_lowercase()
                    .cmp(&second.name.to_ascii_lowercase()),
            )
            .then(first.service.cmp(&second.service))
    });
    launchers
}

fn service_username(service: &ManagedServiceSpec) -> String {
    service
        .username
        .as_deref()
        .map(str::trim)
        .filter(|value| !value.is_empty())
        .unwrap_or(DEFAULT_SERVICE_USERNAME)
        .to_string()
}

fn replace_placeholders(template: &str, port: &str, username: &str, password: &str) -> String {
    template
        .replace("{port}", port)
        .replace("{username}", username)
        .replace("{password}", password)
}

fn normalize_workspace_root(raw: Option<&str>) -> Result<Option<String>, String> {
    let Some(value) = raw.map(str::trim).filter(|value| !value.is_empty()) else {
        return Ok(None);
    };
    if value.len() > 1024 || value.chars().any(char::is_control) {
        return Err("Workspace folder is not valid.".into());
    }
    let path = PathBuf::from(value);
    let metadata = fs::metadata(&path).map_err(|_| "Workspace folder is not available.".to_string())?;
    if !metadata.is_dir() {
        return Err("Workspace folder is not available.".into());
    }
    Ok(Some(value.to_string()))
}

#[cfg(windows)]
fn path_case(value: &str) -> String {
    value.to_ascii_lowercase()
}

#[cfg(not(windows))]
fn path_case(value: &str) -> String {
    value.to_string()
}

fn workspace_key(root: &Option<String>) -> String {
    let Some(value) = root else {
        return String::new();
    };
    let trimmed = value
        .trim()
        .trim_end_matches(|character| character == '\\' || character == '/');
    path_case(trimmed)
}

fn pick_loopback_port() -> Result<u16, String> {
    let listener = TcpListener::bind(("127.0.0.1", 0))
        .map_err(|_| "Could not reserve a loopback port.".to_string())?;
    let port = listener
        .local_addr()
        .map_err(|_| "Could not reserve a loopback port.".to_string())?
        .port();
    drop(listener);
    if port == 0 {
        return Err("Could not reserve a loopback port.".into());
    }
    Ok(port)
}

fn spawn_service(
    executable: &str,
    args: &[String],
    env: &[(String, String)],
    cwd: Option<&str>,
    name: &str,
) -> Result<Child, String> {
    let mut command = Command::new(executable);
    command.args(args.iter());
    for (key, value) in env {
        command.env(key, value);
    }
    command
        .stdin(Stdio::null())
        .stdout(Stdio::null())
        .stderr(Stdio::null());
    if let Some(directory) = cwd {
        command.current_dir(directory);
    }
    #[cfg(windows)]
    {
        use std::os::windows::process::CommandExt;
        const CREATE_NO_WINDOW: u32 = 0x08000000;
        command.creation_flags(CREATE_NO_WINDOW);
    }
    command.spawn().map_err(|_| {
        format!(
            "Could not start {}. Check the executable in Settings -> Extensions.",
            name
        )
    })
}

async fn wait_ready(
    child: &mut Child,
    service: &ManagedServiceSpec,
    port: u16,
    username: &str,
    password: &str,
) -> Result<(), String> {
    let client = reqwest::Client::builder()
        .no_proxy()
        .redirect(reqwest::redirect::Policy::none())
        .connect_timeout(Duration::from_millis(800))
        .timeout(Duration::from_secs(2))
        .build()
        .map_err(|_| "Could not prepare the managed service readiness check.".to_string())?;
    let base_url = format!("http://127.0.0.1:{}", port);
    let url = services::build_request_url(&base_url, &service.ready_path)
        .map_err(|message| format!("Managed service readyPath is not valid: {}", message))?;
    let auth = match service.auth.as_str() {
        "basic" => Some(
            HeaderValue::from_str(&services::basic_auth_header(username, password)).map_err(|_| {
                "Could not prepare managed service authentication.".to_string()
            })?,
        ),
        "bearer" => Some(
            HeaderValue::from_str(&format!("Bearer {}", password)).map_err(|_| {
                "Could not prepare managed service authentication.".to_string()
            })?,
        ),
        _ => None,
    };
    let deadline = tokio::time::Instant::now() + Duration::from_millis(service.timeout_ms);
    loop {
        if let Ok(Some(status)) = child.try_wait() {
            let code = status
                .code()
                .map(|value| format!(" (code {})", value))
                .unwrap_or_default();
            return Err(format!(
                "{} exited before it was ready{}.",
                service.name.trim(),
                code
            ));
        }
        let mut request = client.get(url.clone());
        if let Some(value) = &auth {
            request = request.header(AUTHORIZATION, value.clone());
        }
        if let Ok(response) = request.send().await {
            if response.status().is_success() {
                return Ok(());
            }
        }
        if tokio::time::Instant::now() >= deadline {
            return Err(format!(
                "{} did not become ready in time.",
                service.name.trim()
            ));
        }
        tokio::time::sleep(Duration::from_millis(MANAGED_POLL_MS)).await;
    }
}

fn reap_stale(managed: &ManagedState, service_state: &LocalServiceState) {
    let mut removed: Vec<(String, String)> = Vec::new();
    {
        let mut records = managed.guard();
        let dead: Vec<String> = records
            .iter_mut()
            .filter_map(|(id, record)| match record.child.try_wait() {
                Ok(Some(_)) | Err(_) => Some(id.clone()),
                Ok(None) => None,
            })
            .collect();
        for id in dead {
            if let Some(record) = records.remove(&id) {
                removed.push((id, record.connection.extension_id));
            }
        }
    }
    for (id, extension_id) in removed {
        credentials::forget_session_secret(&id);
        service_state.remove_managed_connection(&id);
        service_state.cancel_connection(&extension_id, &id);
    }
}

pub async fn start_managed(
    config: &AppConfig,
    managed: ManagedState,
    service_state: LocalServiceState,
    extension_id: &str,
    service_id: &str,
    workspace_root: Option<&str>,
) -> Result<LocalServiceConnection, String> {
    let service = load_service_spec(extension_id, service_id)?;
    let workspace = normalize_workspace_root(workspace_root)?;
    let _guard = start_lock().lock().await;
    reap_stale(&managed, &service_state);

    let key = workspace_key(&workspace);
    {
        let records = managed.guard();
        if let Some(record) = records.values().find(|record| {
            record.service == service_id
                && record.connection.extension_id == extension_id
                && workspace_key(&record.workspace_root) == key
        }) {
            return Ok(record.connection.clone());
        }
    }

    let executable = launcher_executable(config, extension_id, &service)?;
    let port = pick_loopback_port()?;
    let id = new_managed_id();
    let password = generate_password();
    let username = service_username(&service);
    let port_text = port.to_string();
    let args: Vec<String> = service
        .args
        .iter()
        .map(|arg| replace_placeholders(arg, &port_text, &username, &password))
        .collect();
    let env: Vec<(String, String)> = service
        .env
        .iter()
        .map(|(key, value)| {
            (
                key.clone(),
                replace_placeholders(value, &port_text, &username, &password),
            )
        })
        .collect();
    credentials::remember_session_secret(&id, &password)?;
    let mut child = match spawn_service(
        &executable,
        &args,
        &env,
        workspace.as_deref(),
        service.name.trim(),
    ) {
        Ok(child) => child,
        Err(error) => {
            credentials::forget_session_secret(&id);
            return Err(error);
        }
    };
    if let Err(error) = wait_ready(&mut child, &service, port, &username, &password).await {
        stop_child(&mut child, &id);
        return Err(error);
    }
    if let Err(error) = load_service_spec(extension_id, service_id) {
        stop_child(&mut child, &id);
        return Err(error);
    }

    let connection = LocalServiceConnection {
        id: id.clone(),
        extension_id: extension_id.to_string(),
        label: format!("{} (managed)", service.name.trim()),
        base_url: format!("http://127.0.0.1:{}", port),
        auth_mode: service.auth.clone(),
        username: if service.auth == "basic" {
            Some(username)
        } else {
            None
        },
        session_only: true,
    };
    service_state.register_managed_connection(connection.clone());
    managed.guard().insert(
        id,
        ManagedRecord {
            connection: connection.clone(),
            service: service_id.to_string(),
            port,
            workspace_root: workspace,
            child,
        },
    );
    Ok(connection)
}

pub fn list_managed(
    managed: &ManagedState,
    service_state: &LocalServiceState,
    extension_id: Option<&str>,
) -> Vec<ManagedServiceView> {
    reap_stale(managed, service_state);
    let records = managed.guard();
    let mut services: Vec<ManagedServiceView> = records
        .values()
        .filter(|record| {
            extension_id
                .map(|id| record.connection.extension_id == id)
                .unwrap_or(true)
        })
        .map(|record| ManagedServiceView {
            id: record.connection.id.clone(),
            service: record.service.clone(),
            extension_id: record.connection.extension_id.clone(),
            label: record.connection.label.clone(),
            base_url: record.connection.base_url.clone(),
            port: record.port,
            workspace_root: record.workspace_root.clone(),
        })
        .collect();
    services.sort_by(|first, second| {
        first
            .label
            .cmp(&second.label)
            .then(first.port.cmp(&second.port))
    });
    services
}

pub fn stop_managed(
    managed: &ManagedState,
    service_state: &LocalServiceState,
    id: &str,
) -> Result<(), String> {
    let removed = managed.guard().remove(id);
    let Some(mut record) = removed else {
        return Ok(());
    };
    stop_child(&mut record.child, id);
    service_state.remove_managed_connection(id);
    service_state.cancel_connection(&record.connection.extension_id, id);
    Ok(())
}

pub fn stop_for_extension(
    managed: &ManagedState,
    service_state: &LocalServiceState,
    extension_id: &str,
) {
    let ids: Vec<String> = {
        let records = managed.guard();
        records
            .iter()
            .filter(|(_, record)| record.connection.extension_id == extension_id)
            .map(|(id, _)| id.clone())
            .collect()
    };
    for id in ids {
        let _ = stop_managed(managed, service_state, &id);
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn validates_launcher_executables_without_quotes() {
        assert_eq!(validate_executable("  opencode  ").unwrap(), "opencode");
        assert_eq!(
            validate_executable("C:\\Program Files\\OpenCode\\opencode.exe").unwrap(),
            "C:\\Program Files\\OpenCode\\opencode.exe"
        );
        let too_long = "x".repeat(513);
        for bad in ["", "   ", "\"opencode\"", "open\ncode", too_long.as_str()] {
            assert!(validate_executable(bad).is_err(), "expected reject: {bad}");
        }
    }

    #[test]
    fn generates_long_hex_passwords() {
        let password = generate_password();
        assert_eq!(password.len(), 48);
        assert!(password.bytes().all(|byte| byte.is_ascii_hexdigit()));
        assert_ne!(password, generate_password());
    }

    #[test]
    fn normalizes_workspace_keys_without_trailing_slashes() {
        assert_eq!(workspace_key(&None), "");
        assert_eq!(
            workspace_key(&Some("F:\\Repo\\".to_string())),
            workspace_key(&Some("F:\\Repo".to_string()))
        );
    }

    #[test]
    fn replaces_service_placeholders_once() {
        assert_eq!(
            replace_placeholders(
                "serve --hostname 127.0.0.1 --port {port} --user {username} --password {password} {other}",
                "4096",
                "opencode",
                "abc123"
            ),
            "serve --hostname 127.0.0.1 --port 4096 --user opencode --password abc123 {other}"
        );
        assert_eq!(
            replace_placeholders("literal {{port}}", "4096", "user", "secret"),
            "literal {4096}"
        );
    }
}
