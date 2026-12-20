use parking_lot::Mutex;
use serde::Serialize;
use std::collections::HashMap;
use std::sync::atomic::{AtomicU64, Ordering};
use std::sync::Arc;
use tauri::{AppHandle, Emitter, Manager, Url};

use crate::events;

const INSTRUMENTATION_SCRIPT: &str = include_str!("browser_agent.js");
const TOOL_SCRIPT: &str = include_str!("browser_tools.js");

const MENU_SCHEME: &str = "https";
pub const MENU_HOST: &str = "monolith-menu.invalid";
pub const MENU_PREPARE_PATH: &str = "/prepare";
pub const MENU_PATH: &str = "/menu";
const MENU_QUERY_X: &str = "x";
const MENU_QUERY_Y: &str = "y";
const MENU_QUERY_TOKEN: &str = "token";

pub fn combined_script() -> String {
    let menu = serde_json::json!({
        "scheme": MENU_SCHEME,
        "host": MENU_HOST,
        "preparePath": MENU_PREPARE_PATH,
        "menuPath": MENU_PATH,
        "query": { "x": MENU_QUERY_X, "y": MENU_QUERY_Y, "token": MENU_QUERY_TOKEN }
    });
    format!("window.__MONOLOTH_MENU__ = {};\n{}\n{}", menu, INSTRUMENTATION_SCRIPT, TOOL_SCRIPT)
}
static FOCUS_SEQ: AtomicU64 = AtomicU64::new(1);
static CREATED_SEQ: AtomicU64 = AtomicU64::new(1);

#[derive(Debug, Clone, Serialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct BrowserStateEvent {
    pub tab_id: String,
    pub url: String,
    pub title: String,
    pub loading: bool,
    pub can_go_back: bool,
    pub can_go_forward: bool,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub error: Option<String>,
}

#[derive(Debug, Clone)]
struct BrowserSession {
    tab_id: String,
    label: String,
    workspace: String,
    history: Vec<String>,
    index: usize,
    url: String,
    title: String,
    loading: bool,
    pending: Option<String>,
    last_focus: u64,
    created_seq: u64,
}

#[derive(Clone, Default)]
pub struct BrowserState {
    sessions: Arc<Mutex<HashMap<String, BrowserSession>>>,
}

pub fn webview_label(tab_id: &str) -> String {
    format!("browser-{}", tab_id)
}

pub fn is_http_url(raw: &str) -> bool {
    match Url::parse(raw) {
        Ok(url) => matches!(url.scheme(), "http" | "https"),
        Err(_) => false,
    }
}

pub fn parse_navigation_url(raw: &str) -> Result<Url, String> {
    let url = Url::parse(raw.trim()).map_err(|_| "Enter a valid http or https URL".to_string())?;
    if !matches!(url.scheme(), "http" | "https") {
        return Err("Only http and https URLs are allowed".into());
    }
    Ok(url)
}

pub fn is_allowed_navigation(url: &Url) -> bool {
    matches!(url.scheme(), "http" | "https") || (url.scheme() == "about" && url.path() == "blank")
}

pub enum MenuNotification {
    Prepare,
    Menu { x: f64, y: f64, token: String },
}

pub fn parse_menu_url(url: &Url) -> Option<MenuNotification> {
    if url.scheme() != MENU_SCHEME || url.host_str() != Some(MENU_HOST) {
        return None;
    }
    if url.path() == MENU_PREPARE_PATH {
        return Some(MenuNotification::Prepare);
    }
    if url.path() != MENU_PATH {
        return None;
    }
    let mut x = 0.0;
    let mut y = 0.0;
    let mut token = String::new();
    for (key, value) in url.query_pairs() {
        if key.as_ref() == MENU_QUERY_X {
            x = value.parse::<f64>().unwrap_or(0.0);
        } else if key.as_ref() == MENU_QUERY_Y {
            y = value.parse::<f64>().unwrap_or(0.0);
        } else if key.as_ref() == MENU_QUERY_TOKEN {
            token = value.chars().take(128).collect();
        }
    }
    if !x.is_finite() {
        x = 0.0;
    }
    if !y.is_finite() {
        y = 0.0;
    }
    Some(MenuNotification::Menu { x: x.clamp(0.0, 100_000.0), y: y.clamp(0.0, 100_000.0), token })
}

pub fn parse_history_target(raw: &str) -> Result<Url, String> {
    let url = Url::parse(raw.trim()).map_err(|_| format!("Invalid history URL: {}", raw))?;
    if is_allowed_navigation(&url) {
        Ok(url)
    } else {
        Err(format!("Blocked history URL: {}", raw))
    }
}

pub fn initial_url(raw: &str) -> String {
    if is_http_url(raw) {
        raw.to_string()
    } else {
        "about:blank".to_string()
    }
}

pub fn clear_browsing_data(app: &AppHandle) -> Result<(), String> {
    let main = app.try_state::<crate::MainWindow>().ok_or_else(|| "Main window not found".to_string())?;
    main.0.clear_all_browsing_data().map_err(|error| format!("Could not clear Browser data: {}", error))
}

impl BrowserSession {
    fn new(tab_id: &str, label: &str, workspace: &str, url: &str) -> Self {
        Self {
            tab_id: tab_id.to_string(),
            label: label.to_string(),
            workspace: workspace.to_string(),
            history: vec![url.to_string()],
            index: 0,
            url: url.to_string(),
            title: String::new(),
            loading: false,
            pending: Some(url.to_string()),
            last_focus: 0,
            created_seq: CREATED_SEQ.fetch_add(1, Ordering::SeqCst),
        }
    }

    fn event(&self) -> BrowserStateEvent {
        BrowserStateEvent {
            tab_id: self.tab_id.clone(),
            url: self.url.clone(),
            title: self.title.clone(),
            loading: self.loading,
            can_go_back: self.index > 0,
            can_go_forward: self.index + 1 < self.history.len(),
            error: None,
        }
    }

    fn on_started(&mut self, url: &str) {
        self.url = url.to_string();
        self.loading = true;
        if self.pending.is_none() {
            if self.index + 1 < self.history.len() {
                self.history.truncate(self.index + 1);
            }
            self.history.push(url.to_string());
            self.index = self.history.len().saturating_sub(1);
        }
        self.pending = Some(url.to_string());
    }

    fn on_finished(&mut self, url: &str) {
        self.url = url.to_string();
        self.loading = false;
        self.pending = None;
        if self.history.is_empty() || self.index >= self.history.len() {
            self.history.push(url.to_string());
            self.index = self.history.len().saturating_sub(1);
        } else {
            self.history[self.index] = url.to_string();
        }
    }

    fn prepare_navigate(&mut self, url: &str) {
        if self.index + 1 < self.history.len() {
            self.history.truncate(self.index + 1);
        }
        self.history.push(url.to_string());
        self.index = self.history.len().saturating_sub(1);
        self.url = url.to_string();
        self.loading = true;
        self.pending = Some(url.to_string());
    }

    fn prepare_back(&mut self) -> Option<String> {
        if self.index == 0 {
            return None;
        }
        self.index -= 1;
        let target = self.history.get(self.index)?.clone();
        self.url = target.clone();
        self.loading = true;
        self.pending = Some(target.clone());
        Some(target)
    }

    fn prepare_forward(&mut self) -> Option<String> {
        if self.index + 1 >= self.history.len() {
            return None;
        }
        self.index += 1;
        let target = self.history.get(self.index)?.clone();
        self.url = target.clone();
        self.loading = true;
        self.pending = Some(target.clone());
        Some(target)
    }

    fn prepare_reload(&mut self) {
        self.loading = true;
        self.pending = Some(self.url.clone());
    }

    fn sync_history(&mut self, url: &str, kind: &str) -> bool {
        if self.loading || self.url == url || !is_http_url(url) {
            return false;
        }
        let next = url.to_string();
        let closest = self.history.iter().enumerate()
            .filter(|(_, entry)| entry.as_str() == next.as_str())
            .map(|(index, _)| index)
            .min_by_key(|index| index.abs_diff(self.index));
        let move_index = kind == "pop" && closest.is_some();
        if let (true, Some(index)) = (move_index, closest) {
            self.index = index;
        } else {
            if self.index + 1 < self.history.len() {
                self.history.truncate(self.index + 1);
            }
            self.history.push(next.clone());
            self.index = self.history.len().saturating_sub(1);
        }
        self.url = next;
        true
    }
}

impl BrowserState {
    fn emit(&self, app: &AppHandle, event: BrowserStateEvent) {
        let _ = app.emit(events::BROWSER_STATE, event);
    }

    pub fn emit_snapshot(&self, app: &AppHandle, tab_id: &str) {
        let event = {
            let sessions = self.sessions.lock();
            sessions.get(tab_id).map(BrowserSession::event)
        };
        if let Some(event) = event {
            self.emit(app, event);
        }
    }

    pub fn insert_session(&self, tab_id: &str, label: &str, workspace: &str, initial: &str) {
        let session = BrowserSession::new(tab_id, label, workspace, initial);
        let mut sessions = self.sessions.lock();
        sessions.insert(tab_id.to_string(), session);
    }

    pub fn remove_session(&self, tab_id: &str) {
        self.sessions.lock().remove(tab_id);
    }

    pub fn has_session(&self, tab_id: &str) -> bool {
        self.sessions.lock().contains_key(tab_id)
    }

    pub fn label_for(&self, tab_id: &str) -> Option<String> {
        self.sessions.lock().get(tab_id).map(|session| session.label.clone())
    }

    pub fn session_workspace(&self, tab_id: &str) -> Option<String> {
        self.sessions.lock().get(tab_id).map(|session| session.workspace.clone())
    }

    pub fn last_focus_seq(&self, tab_id: &str) -> u64 {
        self.sessions.lock().get(tab_id).map(|session| session.last_focus).unwrap_or(0)
    }

    pub fn created_seq(&self, tab_id: &str) -> u64 {
        self.sessions.lock().get(tab_id).map(|session| session.created_seq).unwrap_or(0)
    }

    pub fn loading(&self, tab_id: &str) -> bool {
        self.sessions.lock().get(tab_id).map(|session| session.loading).unwrap_or(false)
    }

    pub fn live_tab_ids(&self) -> Vec<String> {
        self.sessions.lock().keys().cloned().collect()
    }

    pub fn record_focus(&self, tab_id: &str) {
        let mut sessions = self.sessions.lock();
        if let Some(session) = sessions.get_mut(tab_id) {
            session.last_focus = FOCUS_SEQ.fetch_add(1, Ordering::SeqCst);
        }
    }

    pub fn snapshot_event(&self, tab_id: &str) -> Option<BrowserStateEvent> {
        self.sessions.lock().get(tab_id).map(BrowserSession::event)
    }

    pub async fn eval_tool(
        app: &AppHandle,
        state: &BrowserState,
        tab_id: &str,
        tool: &str,
        args: &serde_json::Value,
    ) -> Result<serde_json::Value, String> {
        Self::eval_tool_with_timeout(app, state, tab_id, tool, args, std::time::Duration::from_secs(5)).await
    }

    pub async fn eval_tool_with_timeout(
        app: &AppHandle,
        state: &BrowserState,
        tab_id: &str,
        tool: &str,
        args: &serde_json::Value,
        timeout: std::time::Duration,
    ) -> Result<serde_json::Value, String> {
        let label = state.label_for(tab_id).ok_or_else(|| format!("Browser tab not found: {}", tab_id))?;
        let webview = app.get_webview(&label).ok_or_else(|| format!("Browser view not found: {}", tab_id))?;
        let tool_text = serde_json::to_string(tool).map_err(|error| error.to_string())?;
        let args_text = serde_json::to_string(args).map_err(|error| error.to_string())?;
        let script = format!(
            "(function(){{try{{var r=window.__monoloth&&window.__monoloth.call?window.__monoloth.call({tool},{args}):{{ok:false,error:'Page helpers unavailable'}};return JSON.stringify(r);}}catch(e){{return JSON.stringify({{ok:false,error:String(e&&e.message||e)}});}}}})()",
            tool = tool_text,
            args = args_text
        );
        let (tx, rx) = tokio::sync::oneshot::channel::<String>();
        let tx = Mutex::new(Some(tx));
        webview.eval_with_callback(script, move |raw| {
            let sender = tx.lock().take();
            if let Some(sender) = sender {
                let _ = sender.send(raw);
            }
        }).map_err(|error| format!("Could not evaluate page script: {}", error))?;
        let raw = tokio::time::timeout(timeout, rx)
            .await
            .map_err(|_| "Timed out waiting for page script".to_string())?
            .map_err(|_| "Page script was cancelled".to_string())?;
        if raw.trim().is_empty() {
            return Err("Page script threw or returned nothing".into());
        }
        let text: String = serde_json::from_str(&raw).unwrap_or(raw);
        serde_json::from_str::<serde_json::Value>(&text).map_err(|error| format!("Invalid page script result: {}", error))
    }

    pub async fn wait_for_navigation(
        app: &AppHandle,
        state: &BrowserState,
        tab_id: &str,
        target_url: Option<&str>,
        timeout: std::time::Duration,
    ) -> Result<serde_json::Value, String> {
        let started = std::time::Instant::now();
        let mut saw_loading = state.loading(tab_id);
        loop {
            let loading = state.loading(tab_id);
            saw_loading = saw_loading || loading;
            let label = state.label_for(tab_id).ok_or_else(|| format!("Browser tab not found: {}", tab_id))?;
            let url = app.get_webview(&label).and_then(|webview| webview.url().ok()).map(|url| url.to_string()).unwrap_or_default();
            if saw_loading && !loading {
                break;
            }
            if !loading && started.elapsed() >= std::time::Duration::from_millis(300) {
                let page_url = match Self::eval_tool(app, state, tab_id, "history", &serde_json::json!({})).await {
                    Ok(value) => value.get("url").and_then(|value| value.as_str()).map(str::to_string).unwrap_or_else(|| url.clone()),
                    Err(_) => url.clone(),
                };
                if let Some(target) = target_url {
                    if page_url == target || page_url.trim_end_matches('/') == target.trim_end_matches('/') {
                        break;
                    }
                } else if !page_url.is_empty() {
                    break;
                }
            }
            if started.elapsed() >= timeout {
                let snapshot = state.snapshot_event(tab_id);
                return Ok(serde_json::json!({ "timeout": true, "url": url, "state": snapshot }));
            }
            tokio::time::sleep(std::time::Duration::from_millis(50)).await;
        }
        let snapshot = state.snapshot_event(tab_id);
        Ok(serde_json::json!({ "timeout": false, "state": snapshot }))
    }

    pub fn on_page_load(&self, app: &AppHandle, tab_id: &str, started: bool, url: &str) {
        let event = {
            let mut sessions = self.sessions.lock();
            let Some(session) = sessions.get_mut(tab_id) else { return; };
            if started {
                session.on_started(url);
            } else {
                session.on_finished(url);
            }
            session.event()
        };
        self.emit(app, event);
    }

    pub fn set_title(&self, app: &AppHandle, tab_id: &str, title: &str) {
        let event = {
            let mut sessions = self.sessions.lock();
            let Some(session) = sessions.get_mut(tab_id) else { return; };
            let next = title.trim().to_string();
            if session.title == next {
                return;
            }
            session.title = next;
            session.event()
        };
        self.emit(app, event);
    }

    pub fn sync_url(&self, app: &AppHandle, tab_id: &str, url: &str, kind: &str) {
        let event = {
            let mut sessions = self.sessions.lock();
            let Some(session) = sessions.get_mut(tab_id) else { return; };
            if !session.sync_history(url, kind) {
                return;
            }
            session.event()
        };
        self.emit(app, event);
    }

    pub fn prepare_navigate(&self, app: &AppHandle, tab_id: &str, url: &Url) -> Result<(), String> {
        let event = {
            let mut sessions = self.sessions.lock();
            let session = sessions.get_mut(tab_id).ok_or_else(|| format!("Browser tab not found: {}", tab_id))?;
            session.prepare_navigate(url.as_str());
            session.event()
        };
        self.emit(app, event);
        Ok(())
    }

    pub fn prepare_back(&self, app: &AppHandle, tab_id: &str) -> Result<Option<Url>, String> {
        let (event, target) = {
            let mut sessions = self.sessions.lock();
            let session = sessions.get_mut(tab_id).ok_or_else(|| format!("Browser tab not found: {}", tab_id))?;
            let target = session.prepare_back();
            (session.event(), target)
        };
        self.emit(app, event);
        match target {
            Some(value) => Ok(Some(parse_history_target(&value)?)),
            None => Ok(None),
        }
    }

    pub fn prepare_forward(&self, app: &AppHandle, tab_id: &str) -> Result<Option<Url>, String> {
        let (event, target) = {
            let mut sessions = self.sessions.lock();
            let session = sessions.get_mut(tab_id).ok_or_else(|| format!("Browser tab not found: {}", tab_id))?;
            let target = session.prepare_forward();
            (session.event(), target)
        };
        self.emit(app, event);
        match target {
            Some(value) => Ok(Some(parse_history_target(&value)?)),
            None => Ok(None),
        }
    }

    pub fn prepare_reload(&self, app: &AppHandle, tab_id: &str) -> Result<(), String> {
        let event = {
            let mut sessions = self.sessions.lock();
            let session = sessions.get_mut(tab_id).ok_or_else(|| format!("Browser tab not found: {}", tab_id))?;
            session.prepare_reload();
            session.event()
        };
        self.emit(app, event);
        Ok(())
    }

    pub fn emit_error(&self, app: &AppHandle, tab_id: &str, message: &str) {
        let event = {
            let sessions = self.sessions.lock();
            sessions.get(tab_id).map(|session| {
                let mut event = session.event();
                event.loading = false;
                event.error = Some(message.to_string());
                event
            })
        };
        if let Some(event) = event {
            self.emit(app, event);
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn explicit_navigation_pushes_and_back_forward_move_index() {
        let mut session = BrowserSession::new("t1", "browser-t1", "C:\\repo", "about:blank");
        session.prepare_navigate("https://a.test/");
        session.on_started("https://a.test/");
        session.on_finished("https://a.test/");
        session.prepare_navigate("https://b.test/");
        session.on_started("https://b.test/");
        session.on_finished("https://b.test/");
        assert_eq!(session.history, vec!["about:blank", "https://a.test/", "https://b.test/"]);
        assert_eq!(session.index, 2);
        assert_eq!(session.prepare_back().as_deref(), Some("https://a.test/"));
        assert_eq!(session.index, 1);
        assert_eq!(session.prepare_forward().as_deref(), Some("https://b.test/"));
        assert_eq!(session.index, 2);
        assert!(session.prepare_forward().is_none());
    }

    #[test]
    fn initial_page_load_does_not_duplicate_starting_url() {
        let mut session = BrowserSession::new("t1", "browser-t1", "C:\\repo", "https://example.com/");
        session.on_started("https://example.com/");
        session.on_finished("https://example.com/");
        assert_eq!(session.history, vec!["https://example.com/"]);
        assert_eq!(session.index, 0);
        assert!(!session.event().can_go_back);
    }

    #[test]
    fn menu_notifications_are_parsed_only_from_the_internal_host() {
        let menu_url = format!(
            "{}://{}{}?{}={}&{}={}&{}={}",
            MENU_SCHEME, MENU_HOST, MENU_PATH, MENU_QUERY_X, 12, MENU_QUERY_Y, 34, MENU_QUERY_TOKEN, "abc"
        );
        match parse_menu_url(&Url::parse(&menu_url).unwrap()) {
            Some(MenuNotification::Menu { x, y, token }) => {
                assert_eq!(x, 12.0);
                assert_eq!(y, 34.0);
                assert_eq!(token, "abc");
            }
            _ => panic!("expected menu notification"),
        }
        let prepare_url = format!("{}://{}{}", MENU_SCHEME, MENU_HOST, MENU_PREPARE_PATH);
        assert!(matches!(parse_menu_url(&Url::parse(&prepare_url).unwrap()), Some(MenuNotification::Prepare)));
        assert!(parse_menu_url(&Url::parse("https://example.com/menu?x=1&y=2").unwrap()).is_none());
    }

    #[test]
    fn redirect_replaces_pending_entry_instead_of_duplicating() {
        let mut session = BrowserSession::new("t1", "browser-t1", "C:\\repo", "about:blank");
        session.prepare_navigate("http://short.test/");
        session.on_started("http://short.test/");
        session.on_started("https://final.test/page");
        session.on_finished("https://final.test/page");
        assert_eq!(session.history, vec!["about:blank", "https://final.test/page"]);
        assert_eq!(session.index, 1);
    }

    #[test]
    fn link_navigation_truncates_forward_history() {
        let mut session = BrowserSession::new("t1", "browser-t1", "C:\\repo", "about:blank");
        session.prepare_navigate("https://a.test/");
        session.on_started("https://a.test/");
        session.on_finished("https://a.test/");
        session.prepare_back();
        session.on_started("about:blank");
        session.on_finished("about:blank");
        session.on_started("https://c.test/");
        session.on_finished("https://c.test/");
        assert_eq!(session.history, vec!["about:blank", "https://c.test/"]);
        assert_eq!(session.index, 1);
    }

    #[test]
    fn back_can_return_to_internal_blank_entry() {
        let mut session = BrowserSession::new("t1", "browser-t1", "C:\\repo", "about:blank");
        session.prepare_navigate("https://a.test/");
        session.on_started("https://a.test/");
        session.on_finished("https://a.test/");
        let target = session.prepare_back().unwrap();
        assert_eq!(target, "about:blank");
        assert!(parse_history_target(&target).is_ok());
        assert!(parse_navigation_url(&target).is_err());
    }

    #[test]
    fn spa_push_appends_history_and_back_returns_to_typed_url() {
        let mut session = BrowserSession::new("t1", "browser-t1", "C:\\repo", "about:blank");
        session.prepare_navigate("https://app.test/start");
        session.on_started("https://app.test/start");
        session.on_finished("https://app.test/start");
        assert!(session.sync_history("https://app.test/route", "push"));
        assert_eq!(session.history, vec![
            "about:blank",
            "https://app.test/start",
            "https://app.test/route"
        ]);
        assert_eq!(session.index, 2);
        assert_eq!(session.prepare_back().as_deref(), Some("https://app.test/start"));
        assert_eq!(session.index, 1);
    }

    #[test]
    fn spa_replace_or_unknown_update_keeps_typed_url_in_history() {
        let mut session = BrowserSession::new("t1", "browser-t1", "C:\\repo", "about:blank");
        session.prepare_navigate("https://app.test/start");
        session.on_started("https://app.test/start");
        session.on_finished("https://app.test/start");
        assert!(session.sync_history("https://app.test/canonical", "replace"));
        assert!(session.sync_history("https://app.test/route", ""));
        assert_eq!(session.history, vec![
            "about:blank",
            "https://app.test/start",
            "https://app.test/canonical",
            "https://app.test/route"
        ]);
        assert_eq!(session.index, 3);
        assert_eq!(session.prepare_back().as_deref(), Some("https://app.test/canonical"));
    }

    #[test]
    fn spa_back_forward_updates_index_and_push_truncates_forward() {
        let mut session = BrowserSession::new("t1", "browser-t1", "C:\\repo", "about:blank");
        session.prepare_navigate("https://app.test/start");
        session.on_started("https://app.test/start");
        session.on_finished("https://app.test/start");
        session.sync_history("https://app.test/route", "push");
        assert!(session.sync_history("https://app.test/start", "pop"));
        assert_eq!(session.index, 1);
        assert_eq!(session.url, "https://app.test/start");
        assert!(session.event().can_go_forward);
        assert!(session.sync_history("https://app.test/route", "pop"));
        assert_eq!(session.index, 2);
        assert!(session.sync_history("https://app.test/start", "pop"));
        session.sync_history("https://app.test/other", "push");
        assert_eq!(session.history, vec![
            "about:blank",
            "https://app.test/start",
            "https://app.test/other"
        ]);
        assert_eq!(session.index, 2);
    }

    #[test]
    fn navigation_urls_are_restricted_to_http_and_https() {
        assert!(parse_navigation_url("https://example.com").is_ok());
        assert!(parse_navigation_url("http://localhost:3000/app").is_ok());
        assert!(parse_navigation_url("javascript:alert(1)").is_err());
        assert!(parse_navigation_url("file:///etc/passwd").is_err());
        assert!(parse_navigation_url("data:text/html,hi").is_err());
        assert_eq!(initial_url("https://example.com"), "https://example.com");
        assert_eq!(initial_url("javascript:alert(1)"), "about:blank");
    }
}
