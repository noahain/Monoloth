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
use std::path::{Path, PathBuf};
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

struct SpawnedService {
    child: Child,
    #[cfg(windows)]
    job: Option<JobHandle>,
}

#[cfg(windows)]
struct JobHandle(usize);

#[cfg(windows)]
impl JobHandle {
    fn raw(&self) -> winapi::um::winnt::HANDLE {
        self.0 as winapi::um::winnt::HANDLE
    }
}

#[cfg(windows)]
impl Drop for JobHandle {
    fn drop(&mut self) {
        unsafe {
            winapi::um::handleapi::CloseHandle(self.raw());
        }
    }
}

struct ManagedRecord {
    connection: LocalServiceConnection,
    service: String,
    port: u16,
    workspace_root: Option<String>,
    spawned: SpawnedService,
}

#[derive(Default)]
struct ManagedInner {
    records: Mutex<HashMap<String, ManagedRecord>>,
}

fn stop_spawned(spawned: &mut SpawnedService, id: &str) {
    #[cfg(windows)]
    if let Some(job) = spawned.job.as_ref() {
        unsafe {
            winapi::um::jobapi2::TerminateJobObject(job.raw(), 1);
        }
    }
    let _ = spawned.child.kill();
    let _ = spawned.child.wait();
    #[cfg(windows)]
    {
        spawned.job = None;
    }
    credentials::forget_session_secret(id);
}

impl Drop for ManagedInner {
    fn drop(&mut self) {
        let mut records = self
            .records
            .lock()
            .unwrap_or_else(|poison| poison.into_inner());
        for (_, mut record) in records.drain() {
            stop_spawned(&mut record.spawned, &record.connection.id);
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
    extension_dir: &str,
) -> Result<String, String> {
    let raw = configured_executable(config, extension_id, &service.id)
        .unwrap_or_else(|| service.command.trim().to_string());
    let raw = replace_extension_dir(&raw, extension_dir);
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

fn replace_extension_dir(template: &str, extension_dir: &str) -> String {
    template.replace("{extensionDir}", extension_dir)
}

fn replace_placeholders(
    template: &str,
    extension_dir: &str,
    port: &str,
    username: &str,
    password: &str,
) -> String {
    replace_extension_dir(template, extension_dir)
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

fn workspace_match_key(root: Option<&str>) -> String {
    let trimmed = root
        .map(str::trim)
        .unwrap_or("")
        .trim_end_matches(|character| character == '\\' || character == '/');
    path_case(trimmed)
}

fn workspace_key(root: &Option<String>) -> String {
    workspace_match_key(root.as_deref())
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

#[cfg(any(windows, test))]
fn pathext_extensions(pathext: &str) -> Vec<String> {
    let source = if pathext.trim().is_empty() {
        ".COM;.EXE;.BAT;.CMD"
    } else {
        pathext
    };
    source
        .split(';')
        .map(|value| value.trim().trim_start_matches('.').to_ascii_lowercase())
        .filter(|value| !value.is_empty())
        .map(|value| format!(".{}", value))
        .collect()
}

#[cfg(any(windows, test))]
fn append_extension(path: &Path, extension: &str) -> PathBuf {
    let mut value = path.as_os_str().to_os_string();
    value.push(extension);
    PathBuf::from(value)
}

#[cfg(any(windows, test))]
fn is_batch_shim(path: &Path) -> bool {
    matches!(
        path.extension()
            .and_then(|value| value.to_str())
            .map(|value| value.to_ascii_lowercase())
            .as_deref(),
        Some("cmd") | Some("bat")
    )
}

#[cfg(any(windows, test))]
fn resolve_windows_candidate(
    executable: &str,
    path_env: &str,
    pathext: &str,
    exists: &dyn Fn(&Path) -> bool,
) -> Option<(String, bool)> {
    let trimmed = executable.trim();
    if trimmed.is_empty() {
        return None;
    }
    let extensions = pathext_extensions(pathext);
    let explicit = trimmed.contains('/')
        || trimmed.contains('\\')
        || trimmed.as_bytes().get(1) == Some(&b':');
    let mut found: Option<PathBuf> = None;
    if explicit {
        let path = Path::new(trimmed);
        if path.extension().is_some() {
            if exists(path) {
                found = Some(path.to_path_buf());
            }
        } else {
            for extension in &extensions {
                let candidate = append_extension(path, extension);
                if exists(&candidate) {
                    found = Some(candidate);
                    break;
                }
            }
        }
    } else if Path::new(trimmed).extension().is_some() {
        for directory in path_env
            .split(';')
            .map(|value| value.trim().trim_matches('"'))
            .filter(|value| !value.is_empty())
        {
            let candidate = Path::new(directory).join(trimmed);
            if exists(&candidate) {
                found = Some(candidate);
                break;
            }
        }
    } else {
        'outer: for directory in path_env
            .split(';')
            .map(|value| value.trim().trim_matches('"'))
            .filter(|value| !value.is_empty())
        {
            let base = Path::new(directory).join(trimmed);
            for extension in &extensions {
                let candidate = append_extension(&base, extension);
                if exists(&candidate) {
                    found = Some(candidate);
                    break 'outer;
                }
            }
        }
    }
    found.map(|path| {
        let batch = is_batch_shim(&path);
        (path.to_string_lossy().into_owned(), batch)
    })
}

#[cfg(windows)]
fn resolve_windows_program(executable: &str) -> Option<(String, bool)> {
    let path_env = std::env::var("PATH").unwrap_or_default();
    let pathext = std::env::var("PATHEXT").unwrap_or_default();
    resolve_windows_candidate(executable, &path_env, &pathext, &|path| path.is_file())
}

#[cfg(any(windows, test))]
fn quote_windows_arg(arg: &str) -> String {
    if arg.is_empty() {
        return "\"\"".to_string();
    }
    let needs_quotes = arg.chars().any(|ch| {
        ch.is_whitespace()
            || matches!(
                ch,
                '"' | '&' | '|' | '<' | '>' | '(' | ')' | '^' | '%' | '!'
            )
    });
    if !needs_quotes {
        return arg.to_string();
    }
    let mut quoted = String::from("\"");
    let mut backslashes = 0usize;
    for ch in arg.chars() {
        if ch == '\\' {
            backslashes += 1;
            continue;
        }
        if ch == '"' {
            quoted.push_str(&"\\".repeat(backslashes * 2 + 1));
            quoted.push('"');
        } else {
            quoted.push_str(&"\\".repeat(backslashes));
            quoted.push(ch);
        }
        backslashes = 0;
    }
    quoted.push_str(&"\\".repeat(backslashes * 2));
    quoted.push('"');
    quoted
}

#[cfg(windows)]
fn build_batch_command(program: &str, args: &[String]) -> Command {
    use std::os::windows::process::CommandExt;
    let mut line = format!("\"{}\"", program.replace('"', ""));
    for arg in args {
        line.push(' ');
        line.push_str(&quote_windows_arg(arg));
    }
    let wrapped = format!("\"{}\"", line);
    let mut command = Command::new("cmd");
    command.args(["/D", "/S", "/C"]).raw_arg(wrapped);
    command
}

#[cfg(windows)]
fn setup_job(child: &Child) -> Option<JobHandle> {
    use std::os::windows::io::AsRawHandle;
    use winapi::um::jobapi2::{
        AssignProcessToJobObject, CreateJobObjectW, SetInformationJobObject,
    };
    use winapi::um::winnt::{
        JobObjectExtendedLimitInformation, JOBOBJECT_EXTENDED_LIMIT_INFORMATION,
        JOB_OBJECT_LIMIT_KILL_ON_JOB_CLOSE,
    };
    unsafe {
        let job = CreateJobObjectW(std::ptr::null_mut(), std::ptr::null());
        if job.is_null() {
            return None;
        }
        let mut info: JOBOBJECT_EXTENDED_LIMIT_INFORMATION = std::mem::zeroed();
        info.BasicLimitInformation.LimitFlags = JOB_OBJECT_LIMIT_KILL_ON_JOB_CLOSE;
        let configured = SetInformationJobObject(
            job,
            JobObjectExtendedLimitInformation,
            &mut info as *mut _ as *mut _,
            std::mem::size_of::<JOBOBJECT_EXTENDED_LIMIT_INFORMATION>() as u32,
        ) != 0;
        let assigned = configured
            && AssignProcessToJobObject(
                job,
                child.as_raw_handle() as winapi::um::winnt::HANDLE,
            ) != 0;
        if !assigned {
            winapi::um::handleapi::CloseHandle(job);
            return None;
        }
        Some(JobHandle(job as usize))
    }
}

fn spawn_service(
    executable: &str,
    args: &[String],
    env: &[(String, String)],
    cwd: Option<&str>,
    name: &str,
) -> Result<SpawnedService, String> {
    #[cfg(windows)]
    let mut command = {
        let (program, is_batch) = resolve_windows_program(executable)
            .unwrap_or_else(|| (executable.to_string(), is_batch_shim(Path::new(executable))));
        if is_batch {
            build_batch_command(&program, args)
        } else {
            let mut command = Command::new(&program);
            command.args(args.iter());
            command
        }
    };
    #[cfg(not(windows))]
    let mut command = {
        let mut command = Command::new(executable);
        command.args(args.iter());
        command
    };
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
    let child = command.spawn().map_err(|_| {
        format!(
            "Could not start {}. Check the executable in Settings → Extensions.",
            name
        )
    })?;
    #[cfg(windows)]
    let job = setup_job(&child);
    Ok(SpawnedService {
        child,
        #[cfg(windows)]
        job,
    })
}

async fn wait_ready(
    spawned: &mut SpawnedService,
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
        if let Ok(Some(status)) = spawned.child.try_wait() {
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
            .filter_map(|(id, record)| match record.spawned.child.try_wait() {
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

    let extension_dir = extensions::extensions_root(&crate::config::config_dir())
        .join(extension_id)
        .to_string_lossy()
        .into_owned();
    let executable = launcher_executable(config, extension_id, &service, &extension_dir)?;
    let port = pick_loopback_port()?;
    let id = new_managed_id();
    let password = generate_password();
    let username = service_username(&service);
    let port_text = port.to_string();
    let args: Vec<String> = service
        .args
        .iter()
        .map(|arg| replace_placeholders(arg, &extension_dir, &port_text, &username, &password))
        .collect();
    let env: Vec<(String, String)> = service
        .env
        .iter()
        .map(|(key, value)| {
            (
                key.clone(),
                replace_placeholders(value, &extension_dir, &port_text, &username, &password),
            )
        })
        .collect();
    credentials::remember_session_secret(&id, &password)?;
    let mut spawned = match spawn_service(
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
    if let Err(error) = wait_ready(&mut spawned, &service, port, &username, &password).await {
        stop_spawned(&mut spawned, &id);
        return Err(error);
    }
    if let Err(error) = load_service_spec(extension_id, service_id) {
        stop_spawned(&mut spawned, &id);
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
            spawned,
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
    stop_spawned(&mut record.spawned, id);
    service_state.remove_managed_connection(id);
    service_state.cancel_connection(&record.connection.extension_id, id);
    Ok(())
}

fn managed_record_matches(
    record_extension_id: &str,
    record_service: &str,
    record_workspace: &Option<String>,
    extension_id: &str,
    service_id: &str,
    workspace_key_value: &str,
) -> bool {
    record_extension_id == extension_id
        && record_service == service_id
        && workspace_key(record_workspace) == workspace_key_value
}

pub fn stop_managed_for(
    managed: &ManagedState,
    service_state: &LocalServiceState,
    extension_id: &str,
    service_id: &str,
    workspace_root: Option<&str>,
) -> Result<bool, String> {
    let _service = load_service_spec(extension_id, service_id)?;
    let key = workspace_match_key(workspace_root);
    let ids: Vec<String> = {
        let records = managed.guard();
        records
            .iter()
            .filter(|(_, record)| {
                managed_record_matches(
                    &record.connection.extension_id,
                    &record.service,
                    &record.workspace_root,
                    extension_id,
                    service_id,
                    &key,
                )
            })
            .map(|(id, _)| id.clone())
            .collect()
    };
    let stopped = !ids.is_empty();
    for id in ids {
        let _ = stop_managed(managed, service_state, &id);
    }
    Ok(stopped)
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
    fn replaces_service_placeholders_in_order() {
        assert_eq!(
            replace_placeholders(
                "{extensionDir}/server --port {port} --user {username} --password {password} {other}",
                "C:/ext/demo.pack",
                "4096",
                "opencode",
                "abc123"
            ),
            "C:/ext/demo.pack/server --port 4096 --user opencode --password abc123 {other}"
        );
        assert_eq!(
            replace_placeholders(
                "literal {{port}} {{extensionDir}}",
                "C:/ext",
                "4096",
                "user",
                "secret"
            ),
            "literal {4096} {C:/ext}"
        );
        assert_eq!(replace_extension_dir("{extensionDir}/run.cmd", "C:/pack"), "C:/pack/run.cmd");
    }

    #[test]
    fn matches_managed_records_by_extension_service_and_workspace() {
        let workspace = Some("F:\\Repo\\".to_string());
        assert!(managed_record_matches(
            "demo.pack",
            "opencode",
            &workspace,
            "demo.pack",
            "opencode",
            &workspace_key(&Some("F:\\Repo".to_string()))
        ));
        assert!(!managed_record_matches(
            "demo.pack",
            "opencode",
            &workspace,
            "other.pack",
            "opencode",
            &workspace_key(&workspace)
        ));
        assert!(!managed_record_matches(
            "demo.pack",
            "opencode",
            &workspace,
            "demo.pack",
            "other",
            &workspace_key(&workspace)
        ));
        assert!(!managed_record_matches(
            "demo.pack",
            "opencode",
            &workspace,
            "demo.pack",
            "opencode",
            &workspace_match_key(Some("F:\\Other"))
        ));
        assert!(workspace_match_key(None) == "");
    }

    #[test]
    fn resolves_windows_shims_and_direct_programs() {
        assert_eq!(
            pathext_extensions(""),
            vec![".com".to_string(), ".exe".to_string(), ".bat".to_string(), ".cmd".to_string()]
        );
        let expected_cmd = append_extension(&Path::new("C:/tools").join("opencode"), ".cmd");
        let exists = |path: &Path| path == expected_cmd.as_path();
        let resolved = resolve_windows_candidate("opencode", "C:/tools", ".COM;.EXE;.CMD", &exists)
            .expect("resolved cmd shim");
        assert_eq!(resolved.0, expected_cmd.to_string_lossy());
        assert!(resolved.1);

        let expected_exe = append_extension(&Path::new("C:/tools").join("opencode"), ".exe");
        let exists_exe = |path: &Path| path == expected_exe.as_path();
        let resolved = resolve_windows_candidate("opencode", "C:/tools", ".EXE;.CMD", &exists_exe)
            .expect("resolved exe");
        assert!(!resolved.1);

        let expected_explicit = append_extension(Path::new("C:/bin/opencode"), ".cmd");
        let explicit_exists = |path: &Path| path == expected_explicit.as_path();
        let resolved = resolve_windows_candidate("C:/bin/opencode", "", ".CMD", &explicit_exists)
            .expect("explicit path without extension");
        assert_eq!(resolved.0, expected_explicit.to_string_lossy());
        assert!(resolved.1);

        let missing = |_: &Path| false;
        assert!(resolve_windows_candidate("missing", "C:/tools", ".EXE", &missing).is_none());
    }

    #[test]
    fn quotes_windows_batch_arguments() {
        assert_eq!(quote_windows_arg(""), "\"\"");
        assert_eq!(quote_windows_arg("plain"), "plain");
        assert_eq!(quote_windows_arg("has space"), "\"has space\"");
        assert_eq!(quote_windows_arg("a\"b"), "\"a\\\"b\"");
        assert_eq!(quote_windows_arg("trail\\"), "trail\\");
        assert_eq!(quote_windows_arg("trail space\\"), "\"trail space\\\\\"");
        assert_eq!(quote_windows_arg("a&b"), "\"a&b\"");
    }
}
