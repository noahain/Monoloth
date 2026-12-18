use crate::config::AppConfig;
use crate::credentials;
use crate::extensions;
use base64::Engine as _;
use futures_util::StreamExt;
use percent_encoding::percent_decode_str;
use reqwest::header::{HeaderMap, HeaderName, HeaderValue, AUTHORIZATION};
use reqwest::{Method, Response, Url};
use serde::{Deserialize, Serialize};
use std::collections::{BTreeMap, HashMap};
use std::net::{IpAddr, Ipv4Addr, Ipv6Addr, SocketAddr};
use std::sync::atomic::{AtomicUsize, Ordering};
use std::sync::{Arc, Mutex, OnceLock};
use std::time::{Duration, SystemTime, UNIX_EPOCH};
use tauri::ipc::Channel;

pub const MAX_CONNECTIONS_PER_EXTENSION: usize = 8;
pub const MAX_REQUEST_BODY_BYTES: usize = 2 * 1024 * 1024;
pub const MAX_RESPONSE_BODY_BYTES: usize = 4 * 1024 * 1024;
pub const MAX_STREAM_EVENT_BYTES: usize = 1024 * 1024;
pub const MAX_STREAM_TOTAL_BYTES: usize = 64 * 1024 * 1024;
pub const MAX_REQUEST_HEADERS: usize = 32;
pub const MAX_HEADER_NAME_BYTES: usize = 64;
pub const MAX_HEADER_VALUE_BYTES: usize = 2048;
pub const MAX_SECRET_BYTES: usize = 2048;
pub const REQUEST_TIMEOUT_SECS: u64 = 30;
pub const CONNECT_TIMEOUT_SECS: u64 = 5;
pub const STREAM_RESPONSE_TIMEOUT_SECS: u64 = 15;
pub const STREAM_READ_TIMEOUT_SECS: u64 = 300;
pub const MAX_STREAMS_TOTAL: usize = 32;
pub const MAX_STREAMS_PER_EXTENSION: usize = 4;

static CONNECTION_COUNTER: AtomicUsize = AtomicUsize::new(0);

#[derive(Debug, Clone, Serialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct ServiceError {
    pub code: String,
    pub message: String,
}

impl ServiceError {
    pub fn new(code: &str, message: impl Into<String>) -> Self {
        Self {
            code: code.to_string(),
            message: message.into(),
        }
    }
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct LocalServiceConnection {
    pub id: String,
    pub extension_id: String,
    pub label: String,
    pub base_url: String,
    pub auth_mode: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub username: Option<String>,
    #[serde(default)]
    pub session_only: bool,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ServiceCallResponse {
    pub ok: bool,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub status: Option<u16>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub headers: Option<BTreeMap<String, String>>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub body: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub error: Option<ServiceError>,
}

impl ServiceCallResponse {
    pub fn http(response: LocalHttpResponse) -> Self {
        Self {
            ok: true,
            status: Some(response.status),
            headers: Some(response.headers),
            body: Some(response.body),
            error: None,
        }
    }

    pub fn ok() -> Self {
        Self {
            ok: true,
            status: None,
            headers: None,
            body: None,
            error: None,
        }
    }

    pub fn failure(error: ServiceError) -> Self {
        Self {
            ok: false,
            status: None,
            headers: None,
            body: None,
            error: Some(error),
        }
    }

    pub fn from_result(result: Result<LocalHttpResponse, ServiceError>) -> Self {
        match result {
            Ok(response) => Self::http(response),
            Err(error) => Self::failure(error),
        }
    }

    pub fn from_unit(result: Result<(), ServiceError>) -> Self {
        match result {
            Ok(()) => Self::ok(),
            Err(error) => Self::failure(error),
        }
    }
}

#[derive(Debug, Clone)]
pub struct LocalHttpResponse {
    pub status: u16,
    pub headers: BTreeMap<String, String>,
    pub body: String,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct StreamEvent {
    pub stream_id: String,
    #[serde(rename = "type")]
    pub kind: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub event: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub id: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub data: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub error: Option<ServiceError>,
}

struct ActiveStream {
    extension_id: String,
    connection_id: String,
    cancel: tokio::sync::watch::Sender<bool>,
}

#[derive(Clone, Default)]
pub struct LocalServiceState {
    streams: Arc<Mutex<HashMap<String, ActiveStream>>>,
    managed_connections: Arc<Mutex<HashMap<String, LocalServiceConnection>>>,
}

impl LocalServiceState {
    fn guard(&self) -> std::sync::MutexGuard<'_, HashMap<String, ActiveStream>> {
        self.streams
            .lock()
            .unwrap_or_else(|poison| poison.into_inner())
    }

    fn managed_guard(&self) -> std::sync::MutexGuard<'_, HashMap<String, LocalServiceConnection>> {
        self.managed_connections
            .lock()
            .unwrap_or_else(|poison| poison.into_inner())
    }

    pub fn register_managed_connection(&self, connection: LocalServiceConnection) {
        self.managed_guard()
            .insert(connection.id.clone(), connection);
    }

    pub fn remove_managed_connection(&self, connection_id: &str) {
        self.managed_guard().remove(connection_id);
    }

    pub fn managed_connection_for(
        &self,
        extension_id: &str,
        connection_id: &str,
    ) -> Option<LocalServiceConnection> {
        self.managed_guard()
            .get(connection_id)
            .filter(|connection| connection.extension_id == extension_id)
            .cloned()
    }

    fn register_stream(
        &self,
        stream_id: &str,
        extension_id: &str,
        connection_id: &str,
    ) -> Result<tokio::sync::watch::Receiver<bool>, ServiceError> {
        let mut streams = self.guard();
        if streams.contains_key(stream_id) {
            return Err(ServiceError::new(
                "stream_limit",
                "A stream with that id is already open.",
            ));
        }
        if streams.len() >= MAX_STREAMS_TOTAL {
            return Err(ServiceError::new(
                "stream_limit",
                "Too many local service streams are open.",
            ));
        }
        let own_count = streams
            .values()
            .filter(|stream| stream.extension_id == extension_id)
            .count();
        if own_count >= MAX_STREAMS_PER_EXTENSION {
            return Err(ServiceError::new(
                "stream_limit",
                "This extension has too many open local service streams.",
            ));
        }
        let (cancel, receiver) = tokio::sync::watch::channel(false);
        streams.insert(
            stream_id.to_string(),
            ActiveStream {
                extension_id: extension_id.to_string(),
                connection_id: connection_id.to_string(),
                cancel,
            },
        );
        Ok(receiver)
    }

    pub fn remove_stream(&self, stream_id: &str) {
        self.guard().remove(stream_id);
    }

    pub fn cancel_stream(&self, extension_id: &str, stream_id: &str) -> Result<(), ServiceError> {
        let streams = self.guard();
        let Some(stream) = streams.get(stream_id) else {
            return Ok(());
        };
        if stream.extension_id != extension_id {
            return Err(ServiceError::new("stream_not_found", "Stream not found."));
        }
        let _ = stream.cancel.send(true);
        Ok(())
    }

    pub fn cancel_connection(&self, extension_id: &str, connection_id: &str) {
        let streams = self.guard();
        for stream in streams.values() {
            if stream.extension_id == extension_id && stream.connection_id == connection_id {
                let _ = stream.cancel.send(true);
            }
        }
    }

    pub fn cancel_extension(&self, extension_id: &str) {
        let streams = self.guard();
        for stream in streams.values() {
            if stream.extension_id == extension_id {
                let _ = stream.cancel.send(true);
            }
        }
    }
}

fn connections_guard() -> std::sync::MutexGuard<'static, ()> {
    static LOCK: OnceLock<Mutex<()>> = OnceLock::new();
    LOCK.get_or_init(|| Mutex::new(()))
        .lock()
        .unwrap_or_else(|poison| poison.into_inner())
}

fn all_connections(config: &AppConfig) -> Vec<LocalServiceConnection> {
    config
        .get("extensions")
        .get("connections")
        .cloned()
        .and_then(|value| serde_json::from_value::<Vec<LocalServiceConnection>>(value).ok())
        .unwrap_or_default()
}

fn save_connections(config: &AppConfig, connections: &[LocalServiceConnection]) {
    let mut state = config.get("extensions");
    if !state.is_object() {
        state = serde_json::json!({});
    }
    if let Some(root) = state.as_object_mut() {
        root.insert(
            "connections".to_string(),
            serde_json::to_value(connections).unwrap_or_else(|_| serde_json::json!([])),
        );
    }
    config.set("extensions", state);
}

pub fn list_connections(
    config: &AppConfig,
    extension_id: Option<&str>,
) -> Vec<LocalServiceConnection> {
    let mut connections = all_connections(config);
    if let Some(id) = extension_id {
        connections.retain(|connection| connection.extension_id == id);
    }
    connections
}

fn find_connection(
    config: &AppConfig,
    extension_id: &str,
    connection_id: &str,
) -> Option<LocalServiceConnection> {
    all_connections(config).into_iter().find(|connection| {
        connection.id == connection_id && connection.extension_id == extension_id
    })
}

fn find_active_connection(
    config: &AppConfig,
    state: &LocalServiceState,
    extension_id: &str,
    connection_id: &str,
) -> Option<LocalServiceConnection> {
    find_connection(config, extension_id, connection_id)
        .or_else(|| state.managed_connection_for(extension_id, connection_id))
}

fn ensure_local_service_extension(extension_id: &str) -> Result<(), String> {
    extensions::installed_surface(
        extension_id,
        "local-service",
        "Extension does not have permission to use local services.",
    )
    .map(|_| ())
}

fn ensure_service_extension(extension_id: &str) -> Result<(), ServiceError> {
    ensure_local_service_extension(extension_id)
        .map_err(|_| ServiceError::new("permission_denied", "This extension cannot use local services."))
}

fn new_connection_id() -> String {
    let nanos = SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|duration| duration.as_nanos())
        .unwrap_or(0);
    let count = CONNECTION_COUNTER.fetch_add(1, Ordering::SeqCst);
    format!("c{:x}{:x}", nanos, count)
}

fn clean_label(raw: &str) -> Result<String, String> {
    let label = raw.trim();
    if label.is_empty() || label.chars().count() > 80 {
        return Err("Label must be between 1 and 80 characters.".into());
    }
    if label.chars().any(char::is_control) {
        return Err("Label cannot contain control characters.".into());
    }
    Ok(label.to_string())
}

fn clean_username(raw: Option<&str>) -> Result<Option<String>, String> {
    let Some(value) = raw else {
        return Ok(None);
    };
    let trimmed = value.trim();
    if trimmed.is_empty() {
        return Ok(None);
    }
    if trimmed.chars().count() > 128 || trimmed.chars().any(char::is_control) || trimmed.contains(':') {
        return Err("Username is not valid for Basic authentication.".into());
    }
    Ok(Some(trimmed.to_string()))
}

fn validate_secret_input(secret: &str) -> Result<(), String> {
    if secret.is_empty() || secret.len() > MAX_SECRET_BYTES || secret.as_bytes().contains(&0) {
        return Err("Credential must be between 1 and 2048 bytes without null characters.".into());
    }
    Ok(())
}

fn validate_auth_mode(auth_mode: &str) -> Result<&str, String> {
    match auth_mode {
        "none" | "basic" | "bearer" => Ok(auth_mode),
        _ => Err("Authentication mode must be none, basic, or bearer.".into()),
    }
}

fn validate_loopback_host(host: &str) -> bool {
    matches!(
        host.to_ascii_lowercase().as_str(),
        "localhost" | "127.0.0.1" | "::1" | "[::1]"
    )
}

pub fn normalize_base_url(raw: &str) -> Result<String, String> {
    let trimmed = raw.trim();
    if trimmed.is_empty() || trimmed.len() > 512 {
        return Err("Base URL is required (max 512 characters).".into());
    }
    if trimmed
        .chars()
        .any(|character| character.is_control() || character.is_whitespace())
    {
        return Err("Base URL cannot contain spaces or control characters.".into());
    }
    let mut url = Url::parse(trimmed).map_err(|_| "Base URL is not valid.".to_string())?;
    if url.scheme() != "http" && url.scheme() != "https" {
        return Err("Base URL must use http or https.".into());
    }
    if !url.username().is_empty() || url.password().is_some() {
        return Err("Base URL cannot include a username or password.".into());
    }
    let host = url
        .host_str()
        .ok_or_else(|| "Base URL needs a host.".to_string())?;
    if !validate_loopback_host(host) {
        return Err("Base URL must point to localhost, 127.0.0.1, or ::1.".into());
    }
    if url.query().is_some() || url.fragment().is_some() {
        return Err("Base URL cannot include a query string or fragment.".into());
    }
    if url.port() == Some(0) {
        return Err("Base URL port is not valid.".into());
    }
    url.set_query(None);
    url.set_fragment(None);
    let path = url.path().trim_end_matches('/').to_string();
    url.set_path(if path.is_empty() { "/" } else { &path });
    let mut normalized = url.to_string();
    while normalized.ends_with('/') {
        normalized.pop();
    }
    if normalized.is_empty() {
        return Err("Base URL is not valid.".into());
    }
    Ok(normalized)
}

pub fn validate_request_path(path: &str) -> Result<(), String> {
    if path.is_empty() || path.len() > 4096 {
        return Err("Request path is required (max 4096 characters).".into());
    }
    if !path.starts_with('/')
        || path.starts_with("//")
        || path.contains('\\')
        || path.contains('#')
    {
        return Err("Request path must be a relative path starting with /.".into());
    }
    if path
        .chars()
        .any(|character| character.is_control() || character.is_whitespace())
    {
        return Err("Request path cannot contain spaces or control characters.".into());
    }
    let path_only = path.split('?').next().unwrap_or(path);
    for segment in path_only.split('/').skip(1) {
        let decoded = percent_decode_str(segment).decode_utf8_lossy();
        if decoded == "."
            || decoded == ".."
            || decoded.contains('/')
            || decoded.contains('\\')
            || decoded.contains('\0')
        {
            return Err("Request path cannot contain dot segments or escaped separators.".into());
        }
    }
    Ok(())
}

pub fn build_request_url(base_url: &str, path: &str) -> Result<Url, String> {
    validate_request_path(path)?;
    let base = Url::parse(base_url).map_err(|_| "Connection URL is invalid.".to_string())?;
    let joined = base
        .join(path)
        .map_err(|_| "Request path is not valid.".to_string())?;
    if joined.scheme() != base.scheme()
        || joined.host_str() != base.host_str()
        || joined.port_or_known_default() != base.port_or_known_default()
    {
        return Err("Request path leaves the approved connection.".into());
    }
    if !joined.username().is_empty() || joined.password().is_some() {
        return Err("Request path cannot include credentials.".into());
    }
    if !validate_loopback_host(joined.host_str().unwrap_or("")) {
        return Err("Request path leaves the loopback host.".into());
    }
    let base_path = base.path().trim_end_matches('/');
    let joined_path = joined.path();
    if !base_path.is_empty()
        && !(joined_path == base_path
            || joined_path.starts_with(&format!("{}/", base_path)))
    {
        return Err("Request path is outside the approved base URL.".into());
    }
    Ok(joined)
}

fn parse_method(raw: &str) -> Result<Method, ServiceError> {
    let method = raw.trim().to_ascii_uppercase();
    match method.as_str() {
        "GET" | "POST" | "PUT" | "PATCH" | "DELETE" | "HEAD" | "OPTIONS" => {
            Method::from_bytes(method.as_bytes()).map_err(|_| {
                ServiceError::new("invalid_method", "Request method is not supported.")
            })
        }
        _ => Err(ServiceError::new(
            "invalid_method",
            "Request method is not supported.",
        )),
    }
}

fn allowed_request_header(name: &str) -> bool {
    if matches!(
        name,
        "authorization"
            | "proxy-authorization"
            | "cookie"
            | "set-cookie"
            | "host"
            | "content-length"
            | "transfer-encoding"
            | "connection"
            | "keep-alive"
            | "upgrade"
            | "te"
            | "trailer"
            | "proxy-connection"
            | "origin"
            | "referer"
            | "forwarded"
            | "x-real-ip"
    ) {
        return false;
    }
    if name.starts_with("proxy-")
        || name.starts_with("sec-")
        || name.starts_with("x-forwarded-")
    {
        return false;
    }
    matches!(
        name,
        "accept"
            | "accept-language"
            | "cache-control"
            | "content-type"
            | "if-match"
            | "if-none-match"
            | "if-modified-since"
            | "if-unmodified-since"
            | "pragma"
            | "range"
            | "x-requested-with"
    ) || name.starts_with("x-")
}

fn build_request_headers(
    headers: Option<&HashMap<String, String>>,
) -> Result<HeaderMap, ServiceError> {
    let mut map = HeaderMap::new();
    let Some(headers) = headers else {
        return Ok(map);
    };
    if headers.len() > MAX_REQUEST_HEADERS {
        return Err(ServiceError::new(
            "invalid_headers",
            "Too many request headers.",
        ));
    }
    for (name, value) in headers {
        let lower = name.to_ascii_lowercase();
        if lower.is_empty()
            || lower.len() > MAX_HEADER_NAME_BYTES
            || !lower
                .bytes()
                .all(|byte| byte.is_ascii_lowercase() || byte.is_ascii_digit() || byte == b'-')
            || !allowed_request_header(&lower)
        {
            return Err(ServiceError::new(
                "invalid_headers",
                "A request header is not allowed.",
            ));
        }
        if value.len() > MAX_HEADER_VALUE_BYTES
            || value
                .chars()
                .any(|character| character.is_control() && character != '\t')
        {
            return Err(ServiceError::new(
                "invalid_headers",
                "A request header value is not valid.",
            ));
        }
        let header_name = HeaderName::from_bytes(lower.as_bytes())
            .map_err(|_| ServiceError::new("invalid_headers", "A request header name is not valid."))?;
        let header_value = HeaderValue::from_str(value)
            .map_err(|_| ServiceError::new("invalid_headers", "A request header value is not valid."))?;
        map.insert(header_name, header_value);
    }
    Ok(map)
}

pub fn basic_auth_header(username: &str, password: &str) -> String {
    let encoded = base64::engine::general_purpose::STANDARD.encode(format!("{}:{}", username, password));
    format!("Basic {}", encoded)
}

fn credentials_required() -> ServiceError {
    ServiceError::new(
        "credentials_required",
        "Enter credentials for this connection.",
    )
}

fn build_auth_header(connection: &LocalServiceConnection) -> Result<Option<String>, ServiceError> {
    let mode = connection.auth_mode.as_str();
    if mode == "none" {
        return Ok(None);
    }
    if mode != "basic" && mode != "bearer" {
        return Err(ServiceError::new(
            "connection_invalid",
            "Connection authentication is invalid.",
        ));
    }
    let username = connection.username.as_deref().unwrap_or("").trim();
    if mode == "basic" && username.is_empty() {
        return Err(ServiceError::new(
            "credentials_required",
            "Basic authentication needs a username.",
        ));
    }
    let secret = credentials::load_secret(&connection.id)
        .map_err(|_| credentials_required())?
        .ok_or_else(credentials_required)?;
    Ok(Some(if mode == "basic" {
        basic_auth_header(username, &secret)
    } else {
        format!("Bearer {}", secret)
    }))
}

fn build_client(url: &Url, streaming: bool) -> Result<reqwest::Client, ServiceError> {
    let mut builder = reqwest::Client::builder()
        .no_proxy()
        .redirect(reqwest::redirect::Policy::none())
        .connect_timeout(Duration::from_secs(CONNECT_TIMEOUT_SECS))
        .user_agent("Monoloth");
    if streaming {
        builder = builder.read_timeout(Duration::from_secs(STREAM_READ_TIMEOUT_SECS));
    } else {
        builder = builder.timeout(Duration::from_secs(REQUEST_TIMEOUT_SECS));
    }
    if url
        .host_str()
        .map(|host| host.eq_ignore_ascii_case("localhost"))
        .unwrap_or(false)
    {
        let addresses = [
            SocketAddr::new(IpAddr::V4(Ipv4Addr::LOCALHOST), 0),
            SocketAddr::new(IpAddr::V6(Ipv6Addr::LOCALHOST), 0),
        ];
        builder = builder.resolve_to_addrs("localhost", &addresses);
    }
    builder
        .build()
        .map_err(|_| ServiceError::new("upstream_error", "Could not prepare the local connection."))
}

fn map_reqwest_error(error: reqwest::Error) -> ServiceError {
    if error.is_timeout() {
        ServiceError::new("upstream_timeout", "The local service did not respond in time.")
    } else if error.is_connect() {
        ServiceError::new("upstream_unreachable", "Could not connect to the local service.")
    } else {
        ServiceError::new("upstream_error", "The local service request failed.")
    }
}

fn collect_response_headers(headers: &HeaderMap) -> BTreeMap<String, String> {
    const SKIP: [&str; 12] = [
        "set-cookie",
        "set-cookie2",
        "connection",
        "keep-alive",
        "transfer-encoding",
        "content-encoding",
        "content-length",
        "proxy-authenticate",
        "te",
        "trailer",
        "upgrade",
        "alt-svc",
    ];
    let mut out = BTreeMap::new();
    for (name, value) in headers {
        let key = name.as_str();
        if SKIP.contains(&key) || out.len() >= 64 {
            continue;
        }
        if let Ok(text) = value.to_str() {
            if text.len() <= MAX_HEADER_VALUE_BYTES {
                out.insert(key.to_string(), text.to_string());
            }
        }
    }
    out
}

async fn read_limited_body(
    response: Response,
    limit: usize,
    too_large_code: &str,
    too_large_message: &str,
) -> Result<Vec<u8>, ServiceError> {
    let mut stream = response.bytes_stream();
    let mut body = Vec::new();
    while let Some(chunk) = stream.next().await {
        let bytes = chunk.map_err(map_reqwest_error)?;
        if body.len().saturating_add(bytes.len()) > limit {
            return Err(ServiceError::new(too_large_code, too_large_message));
        }
        body.extend_from_slice(&bytes);
    }
    Ok(body)
}

async fn execute_request(
    connection: &LocalServiceConnection,
    method: &str,
    path: &str,
    headers: Option<HashMap<String, String>>,
    body: Option<String>,
) -> Result<LocalHttpResponse, ServiceError> {
    if let Some(body) = &body {
        if body.len() > MAX_REQUEST_BODY_BYTES {
            return Err(ServiceError::new(
                "request_too_large",
                "Request body is too large.",
            ));
        }
    }
    let method = parse_method(method)?;
    let url = build_request_url(&connection.base_url, path)
        .map_err(|message| ServiceError::new("invalid_path", message))?;
    let mut request_headers = build_request_headers(headers.as_ref())?;
    if let Some(auth) = build_auth_header(connection)? {
        let value = HeaderValue::from_str(&auth).map_err(|_| {
            ServiceError::new(
                "credentials_required",
                "Credentials cannot be sent as HTTP headers.",
            )
        })?;
        request_headers.insert(AUTHORIZATION, value);
    }
    let client = build_client(&url, false)?;
    let mut request = client.request(method, url).headers(request_headers);
    if let Some(body) = body {
        request = request.body(body);
    }
    let response = request.send().await.map_err(map_reqwest_error)?;
    let status = response.status();
    if status.is_redirection() {
        return Err(ServiceError::new(
            "redirect_rejected",
            "Redirects are not allowed through local connections.",
        ));
    }
    if status.as_u16() == 401 || status.as_u16() == 403 {
        return Err(ServiceError::new(
            "upstream_unauthorized",
            format!(
                "The local service rejected the credentials (HTTP {}).",
                status.as_u16()
            ),
        ));
    }
    let headers = collect_response_headers(response.headers());
    let bytes = read_limited_body(
        response,
        MAX_RESPONSE_BODY_BYTES,
        "response_too_large",
        "The local service response is too large.",
    )
    .await?;
    Ok(LocalHttpResponse {
        status: status.as_u16(),
        headers,
        body: String::from_utf8_lossy(&bytes).into_owned(),
    })
}

pub async fn request_local_service(
    config: &AppConfig,
    state: &LocalServiceState,
    extension_id: &str,
    connection_id: &str,
    method: &str,
    path: &str,
    headers: Option<HashMap<String, String>>,
    body: Option<String>,
) -> Result<LocalHttpResponse, ServiceError> {
    ensure_service_extension(extension_id)?;
    let connection = find_active_connection(config, state, extension_id, connection_id)
        .ok_or_else(|| ServiceError::new("connection_not_found", "Connection not found."))?;
    execute_request(&connection, method, path, headers, body).await
}

pub fn approve_connection(
    config: &AppConfig,
    extension_id: &str,
    connection_id: Option<&str>,
    label: &str,
    base_url: &str,
    auth_mode: &str,
    username: Option<&str>,
    password: Option<&str>,
    token: Option<&str>,
) -> Result<LocalServiceConnection, String> {
    ensure_local_service_extension(extension_id)?;
    let label = clean_label(label)?;
    let base_url = normalize_base_url(base_url)?;
    let auth_mode = validate_auth_mode(auth_mode)?.to_string();
    let username = if auth_mode == "basic" {
        let cleaned = clean_username(username)?;
        if cleaned.is_none() {
            return Err("Username is required for Basic authentication.".into());
        }
        cleaned
    } else {
        None
    };
    let supplied_secret = match auth_mode.as_str() {
        "basic" => password.filter(|value| !value.is_empty()),
        "bearer" => token.filter(|value| !value.is_empty()),
        _ => None,
    };
    if let Some(secret) = supplied_secret {
        validate_secret_input(secret)?;
    }

    let _guard = connections_guard();
    let mut connections = all_connections(config);
    let existing_index = if let Some(id) = connection_id {
        let index = connections
            .iter()
            .position(|connection| connection.id == id && connection.extension_id == extension_id)
            .ok_or_else(|| "Connection not found.".to_string())?;
        Some(index)
    } else {
        let count = connections
            .iter()
            .filter(|connection| connection.extension_id == extension_id)
            .count();
        if count >= MAX_CONNECTIONS_PER_EXTENSION {
            return Err(format!(
                "This extension can have at most {} local connections.",
                MAX_CONNECTIONS_PER_EXTENSION
            ));
        }
        None
    };

    let existing = existing_index.map(|index| connections[index].clone());
    let id = existing
        .as_ref()
        .map(|connection| connection.id.clone())
        .unwrap_or_else(new_connection_id);

    if auth_mode != "none" && supplied_secret.is_none() {
        let keeps_secret = existing
            .as_ref()
            .map(|connection| connection.auth_mode == auth_mode)
            .unwrap_or(false);
        if !keeps_secret {
            return Err(if auth_mode == "basic" {
                "Password is required for Basic authentication.".into()
            } else {
                "Token is required for Bearer authentication.".into()
            });
        }
    }

    let mut session_only = existing
        .as_ref()
        .map(|connection| connection.session_only)
        .unwrap_or(false);
    match auth_mode.as_str() {
        "none" => {
            let _ = credentials::delete_secret(&id);
            session_only = false;
        }
        _ => {
            if let Some(secret) = supplied_secret {
                session_only = credentials::store_secret(&id, secret).is_err();
            }
        }
    }

    let connection = LocalServiceConnection {
        id: id.clone(),
        extension_id: extension_id.to_string(),
        label,
        base_url,
        auth_mode,
        username,
        session_only,
    };
    match existing_index {
        Some(index) => connections[index] = connection.clone(),
        None => connections.push(connection.clone()),
    }
    save_connections(config, &connections);
    Ok(connection)
}

pub fn remove_connection(
    config: &AppConfig,
    extension_id: &str,
    connection_id: &str,
) -> Result<LocalServiceConnection, String> {
    let _guard = connections_guard();
    let mut connections = all_connections(config);
    let Some(index) = connections
        .iter()
        .position(|connection| connection.id == connection_id && connection.extension_id == extension_id)
    else {
        return Err("Connection not found.".into());
    };
    let removed = connections.remove(index);
    save_connections(config, &connections);
    let _ = credentials::delete_secret(&removed.id);
    Ok(removed)
}

pub fn remove_connections_for_extension(
    config: &AppConfig,
    extension_id: &str,
) -> Vec<LocalServiceConnection> {
    let _guard = connections_guard();
    let mut connections = all_connections(config);
    let removed: Vec<LocalServiceConnection> = connections
        .iter()
        .filter(|connection| connection.extension_id == extension_id)
        .cloned()
        .collect();
    if removed.is_empty() {
        return removed;
    }
    connections.retain(|connection| connection.extension_id != extension_id);
    save_connections(config, &connections);
    for connection in &removed {
        let _ = credentials::delete_secret(&connection.id);
    }
    removed
}

#[derive(Debug, Clone, PartialEq)]
struct SseEvent {
    event: Option<String>,
    id: Option<String>,
    data: String,
}

struct SseParser {
    buffer: Vec<u8>,
    event: Option<String>,
    id: Option<String>,
    data: String,
    has_data: bool,
}

impl SseParser {
    fn new() -> Self {
        Self {
            buffer: Vec::new(),
            event: None,
            id: None,
            data: String::new(),
            has_data: false,
        }
    }

    fn dispatch(&mut self, out: &mut Vec<SseEvent>) {
        if !self.has_data && self.event.is_none() {
            self.id = None;
            return;
        }
        let mut data = std::mem::take(&mut self.data);
        if data.ends_with('\n') {
            data.pop();
        }
        out.push(SseEvent {
            event: self.event.take(),
            id: self.id.take(),
            data,
        });
        self.has_data = false;
    }

    fn feed_line(&mut self, line: &[u8], out: &mut Vec<SseEvent>) -> Result<(), String> {
        if line.is_empty() {
            self.dispatch(out);
            return Ok(());
        }
        let text = String::from_utf8_lossy(line);
        if text.starts_with(':') {
            return Ok(());
        }
        let (field, value) = match text.find(':') {
            Some(index) => (&text[..index], &text[index + 1..]),
            None => (text.as_ref(), ""),
        };
        let value = value.strip_prefix(' ').unwrap_or(value);
        match field {
            "event" => self.event = Some(value.to_string()),
            "data" => {
                if self.data.len().saturating_add(value.len()) > MAX_STREAM_EVENT_BYTES {
                    return Err("The streamed event is too large.".into());
                }
                self.data.push_str(value);
                self.data.push('\n');
                self.has_data = true;
            }
            "id" => {
                if !value.contains('\0') {
                    self.id = Some(value.to_string());
                }
            }
            _ => {}
        }
        Ok(())
    }

    fn push(&mut self, chunk: &[u8]) -> Result<Vec<SseEvent>, String> {
        self.buffer.extend_from_slice(chunk);
        if self.buffer.len() > MAX_STREAM_EVENT_BYTES.saturating_mul(2) {
            return Err("The streamed event is too large.".into());
        }
        let mut events = Vec::new();
        loop {
            let Some(position) = self.buffer.iter().position(|byte| *byte == b'\n') else {
                break;
            };
            let mut line: Vec<u8> = self.buffer.drain(..=position).collect();
            line.pop();
            if line.last() == Some(&b'\r') {
                line.pop();
            }
            self.feed_line(&line, &mut events)?;
        }
        if self.buffer.len() > MAX_STREAM_EVENT_BYTES {
            return Err("The streamed event is too large.".into());
        }
        Ok(events)
    }

    fn finish(&mut self) -> Result<Vec<SseEvent>, String> {
        let mut events = Vec::new();
        if !self.buffer.is_empty() {
            let mut line = std::mem::take(&mut self.buffer);
            if line.last() == Some(&b'\r') {
                line.pop();
            }
            self.feed_line(&line, &mut events)?;
        }
        self.dispatch(&mut events);
        Ok(events)
    }
}

fn stream_event(stream_id: &str, kind: &str) -> StreamEvent {
    StreamEvent {
        stream_id: stream_id.to_string(),
        kind: kind.to_string(),
        event: None,
        id: None,
        data: None,
        error: None,
    }
}

fn send_stream_event(on_event: &Channel<StreamEvent>, event: StreamEvent) -> bool {
    on_event.send(event).is_ok()
}

fn send_stream_error(
    on_event: &Channel<StreamEvent>,
    stream_id: &str,
    code: &str,
    message: &str,
) -> bool {
    let mut event = stream_event(stream_id, "error");
    event.error = Some(ServiceError::new(code, message));
    send_stream_event(on_event, event)
}

fn send_sse_events(
    on_event: &Channel<StreamEvent>,
    stream_id: &str,
    events: Vec<SseEvent>,
) -> bool {
    for event in events {
        if !send_stream_event(
            on_event,
            StreamEvent {
                stream_id: stream_id.to_string(),
                kind: "sse".into(),
                event: event.event,
                id: event.id,
                data: Some(event.data),
                error: None,
            },
        ) {
            return false;
        }
    }
    true
}

async fn run_stream(
    response: Response,
    is_sse: bool,
    stream_id: String,
    state: LocalServiceState,
    mut cancel_rx: tokio::sync::watch::Receiver<bool>,
    on_event: Channel<StreamEvent>,
) {
    let mut body = response.bytes_stream();
    let mut parser = SseParser::new();
    let mut total = 0usize;
    let mut channel_ok = true;
    'stream: loop {
        if *cancel_rx.borrow() {
            break;
        }
        tokio::select! {
            changed = cancel_rx.changed() => {
                if changed.is_err() || *cancel_rx.borrow() {
                    break 'stream;
                }
            }
            next = body.next() => {
                match next {
                    Some(Ok(chunk)) => {
                        if chunk.is_empty() {
                            continue 'stream;
                        }
                        total = total.saturating_add(chunk.len());
                        if total > MAX_STREAM_TOTAL_BYTES {
                            channel_ok = send_stream_error(
                                &on_event,
                                &stream_id,
                                "response_too_large",
                                "The local service stream is too large.",
                            );
                            break 'stream;
                        }
                        if is_sse {
                            match parser.push(&chunk) {
                                Ok(events) => {
                                    if !send_sse_events(&on_event, &stream_id, events) {
                                        channel_ok = false;
                                        break 'stream;
                                    }
                                }
                                Err(message) => {
                                    channel_ok = send_stream_error(
                                        &on_event,
                                        &stream_id,
                                        "stream_event_too_large",
                                        &message,
                                    );
                                    break 'stream;
                                }
                            }
                        } else {
                            let mut event = stream_event(&stream_id, "chunk");
                            event.data = Some(String::from_utf8_lossy(&chunk).into_owned());
                            if !send_stream_event(&on_event, event) {
                                channel_ok = false;
                                break 'stream;
                            }
                        }
                    }
                    Some(Err(_)) => {
                        channel_ok = send_stream_error(
                            &on_event,
                            &stream_id,
                            "upstream_error",
                            "The local service stream was interrupted.",
                        );
                        break 'stream;
                    }
                    None => {
                        if is_sse {
                            match parser.finish() {
                                Ok(events) => {
                                    if !send_sse_events(&on_event, &stream_id, events) {
                                        channel_ok = false;
                                    }
                                }
                                Err(message) => {
                                    channel_ok = send_stream_error(
                                        &on_event,
                                        &stream_id,
                                        "stream_event_too_large",
                                        &message,
                                    );
                                }
                            }
                        }
                        break 'stream;
                    }
                }
            }
        }
    }
    if channel_ok {
        let _ = send_stream_event(&on_event, stream_event(&stream_id, "close"));
    }
    state.remove_stream(&stream_id);
}

fn validate_stream_id(stream_id: &str) -> Result<(), ServiceError> {
    if stream_id.is_empty()
        || stream_id.len() > 64
        || !stream_id
            .bytes()
            .all(|byte| byte.is_ascii_alphanumeric() || byte == b'-' || byte == b'_')
    {
        return Err(ServiceError::new("invalid_params", "Stream id is not valid."));
    }
    Ok(())
}

pub async fn open_stream(
    config: &AppConfig,
    state: LocalServiceState,
    extension_id: &str,
    connection_id: &str,
    stream_id: &str,
    path: &str,
    headers: Option<HashMap<String, String>>,
    on_event: Channel<StreamEvent>,
) -> Result<(), ServiceError> {
    ensure_service_extension(extension_id)?;
    validate_stream_id(stream_id)?;
    let connection = find_active_connection(config, &state, extension_id, connection_id)
        .ok_or_else(|| ServiceError::new("connection_not_found", "Connection not found."))?;
    let url = build_request_url(&connection.base_url, path)
        .map_err(|message| ServiceError::new("invalid_path", message))?;
    let request_headers = build_request_headers(headers.as_ref())?;
    let auth = build_auth_header(&connection)?;
    let client = build_client(&url, true)?;
    let cancel_rx = state.register_stream(stream_id, extension_id, connection_id)?;

    let mut request = client.get(url).headers(request_headers);
    if let Some(auth) = auth {
        let value = HeaderValue::from_str(&auth).map_err(|_| {
            state.remove_stream(stream_id);
            ServiceError::new(
                "credentials_required",
                "Credentials cannot be sent as HTTP headers.",
            )
        })?;
        request = request.header(AUTHORIZATION, value);
    }
    let response = match tokio::time::timeout(
        Duration::from_secs(STREAM_RESPONSE_TIMEOUT_SECS),
        request.send(),
    )
    .await
    {
        Ok(Ok(response)) => response,
        Ok(Err(error)) => {
            state.remove_stream(stream_id);
            return Err(map_reqwest_error(error));
        }
        Err(_) => {
            state.remove_stream(stream_id);
            return Err(ServiceError::new(
                "upstream_timeout",
                "The local service did not respond in time.",
            ));
        }
    };
    let status = response.status();
    if status.is_redirection() {
        state.remove_stream(stream_id);
        return Err(ServiceError::new(
            "redirect_rejected",
            "Redirects are not allowed through local connections.",
        ));
    }
    if status.as_u16() == 401 || status.as_u16() == 403 {
        state.remove_stream(stream_id);
        return Err(ServiceError::new(
            "upstream_unauthorized",
            format!(
                "The local service rejected the credentials (HTTP {}).",
                status.as_u16()
            ),
        ));
    }
    if !status.is_success() {
        state.remove_stream(stream_id);
        return Err(ServiceError::new(
            "upstream_error",
            format!("The local service returned HTTP {}.", status.as_u16()),
        ));
    }
    let content_type = response
        .headers()
        .get(reqwest::header::CONTENT_TYPE)
        .and_then(|value| value.to_str().ok())
        .unwrap_or("")
        .to_ascii_lowercase();
    let is_sse = content_type.starts_with("text/event-stream");
    let stream_id_owned = stream_id.to_string();
    tauri::async_runtime::spawn(async move {
        run_stream(
            response,
            is_sse,
            stream_id_owned,
            state,
            cancel_rx,
            on_event,
        )
        .await;
    });
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn normalizes_only_loopback_base_urls() {
        assert_eq!(
            normalize_base_url("http://127.0.0.1:4096/").unwrap(),
            "http://127.0.0.1:4096"
        );
        assert_eq!(
            normalize_base_url("  http://localhost:4096/api/  ").unwrap(),
            "http://localhost:4096/api"
        );
        assert_eq!(
            normalize_base_url("http://[::1]:4096").unwrap(),
            "http://[::1]:4096"
        );
        for bad in [
            "",
            "http://example.com:4096",
            "http://127.0.0.1.evil.test:4096",
            "http://user:pass@127.0.0.1:4096",
            "http://127.0.0.1:4096/api?x=1",
            "http://127.0.0.1:4096/#frag",
            "ftp://127.0.0.1:4096",
            "http://127.0.0.1:0",
        ] {
            assert!(normalize_base_url(bad).is_err(), "expected reject: {bad}");
        }
    }

    #[test]
    fn keeps_request_paths_inside_the_base() {
        let url = build_request_url("http://127.0.0.1:4096", "/api/session?limit=5").unwrap();
        assert_eq!(url.as_str(), "http://127.0.0.1:4096/api/session?limit=5");
        let url = build_request_url("http://127.0.0.1:4096/api", "/api/session").unwrap();
        assert_eq!(url.path(), "/api/session");
        for bad in [
            "",
            "api/session",
            "//evil.test/api",
            "http://evil.test/api",
            "/api/../secret",
            "/api/%2e%2e/secret",
            "/api/session\\x",
            "/api/session#frag",
            "/api/bad path",
        ] {
            assert!(build_request_url("http://127.0.0.1:4096", bad).is_err(), "expected reject: {bad}");
        }
        assert!(build_request_url("http://127.0.0.1:4096/api", "/session").is_err());
    }

    #[test]
    fn filters_headers_and_builds_basic_auth() {
        let mut headers = HashMap::new();
        headers.insert("Accept".into(), "application/json".into());
        headers.insert("x-opencode-directory".into(), "F:/repo".into());
        let map = build_request_headers(Some(&headers)).unwrap();
        assert_eq!(map.get("accept").unwrap().to_str().unwrap(), "application/json");
        assert!(map.contains_key("x-opencode-directory"));

        for (name, value) in [
            ("authorization", "Bearer nope"),
            ("cookie", "a=b"),
            ("host", "evil.test"),
            ("x-forwarded-for", "127.0.0.1"),
            ("bad header", "value"),
            ("accept", "bad\r\nvalue"),
        ] {
            let mut bad = HashMap::new();
            bad.insert(name.into(), value.into());
            assert!(build_request_headers(Some(&bad)).is_err(), "expected reject: {name}");
        }
        assert_eq!(
            basic_auth_header("opencode", "secret"),
            "Basic b3BlbmNvZGU6c2VjcmV0"
        );
    }

    #[test]
    fn parses_sse_lines_split_across_chunks() {
        let mut parser = SseParser::new();
        let first = parser
            .push(b": keepalive\r\nevent: message\r\nid: 7\r\ndata: {\"a\":")
            .unwrap();
        assert!(first.is_empty());
        let events = parser
            .push(b"1}\r\n\r\ndata: line one\ndata: line two\n\n")
            .unwrap();
        assert_eq!(
            events,
            vec![
                SseEvent {
                    event: Some("message".into()),
                    id: Some("7".into()),
                    data: "{\"a\":1}".into(),
                },
                SseEvent {
                    event: None,
                    id: None,
                    data: "line one\nline two".into(),
                }
            ]
        );
        let mut eof = SseParser::new();
        eof.push(b"data: tail").unwrap();
        assert_eq!(
            eof.finish().unwrap(),
            vec![SseEvent {
                event: None,
                id: None,
                data: "tail".into(),
            }]
        );
    }

    #[test]
    fn parses_only_supported_http_methods() {
        for method in ["GET", "post", "Patch", "DELETE", "HEAD", "OPTIONS", "PUT"] {
            assert!(parse_method(method).is_ok());
        }
        for method in ["TRACE", "CONNECT", "", "GET /x HTTP/1.1"] {
            assert!(parse_method(method).is_err());
        }
    }
}
