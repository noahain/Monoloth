use parking_lot::Mutex;
use serde::{Deserialize, Serialize};
use std::collections::HashMap;
use std::sync::atomic::{AtomicU64, Ordering};
use std::sync::Arc;

use crate::browser::BrowserState;
use crate::pty::PtyManager;
use crate::tasks::workspace_key;

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct TerminalContext {
    pub id: String,
    pub tab_id: String,
    pub title: String,
    pub cwd: String,
    pub workspace: String,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct TabContext {
    pub tab_id: String,
    #[serde(rename = "type")]
    pub tab_type: String,
    pub title: String,
    pub workspace: String,
    pub active: bool,
}

#[derive(Debug, Clone, Serialize, Deserialize, Default)]
#[serde(rename_all = "camelCase")]
pub struct NativeContextSnapshot {
    #[serde(default)]
    pub revision: u64,
    #[serde(default)]
    pub active_workspace: Option<String>,
    #[serde(default)]
    pub open_workspaces: Vec<String>,
    #[serde(default)]
    pub default_terminal_id: Option<String>,
    #[serde(default)]
    pub default_browser_id: Option<String>,
    #[serde(default)]
    pub terminals: Vec<TerminalContext>,
    #[serde(default)]
    pub tabs: Vec<TabContext>,
}

#[derive(Debug, Clone, Default)]
struct Inner {
    revision: u64,
    active_workspace: Option<String>,
    open_workspaces: Vec<String>,
    default_terminal_id: Option<String>,
    default_browser_id: Option<String>,
    terminals: Vec<TerminalContext>,
    tabs: Vec<TabContext>,
    terminal_focus: HashMap<String, u64>,
}

#[derive(Clone, Default)]
pub struct NativeContextState {
    inner: Arc<Mutex<Inner>>,
    focus_seq: Arc<AtomicU64>,
}

fn select_terminal<'a>(
    terminals: &'a [TerminalContext],
    active_workspace: Option<&str>,
    focus: &HashMap<String, u64>,
    existing: impl Fn(&str) -> bool,
) -> Option<&'a TerminalContext> {
    let active_key = active_workspace.map(workspace_key);
    terminals.iter().enumerate()
        .filter(|(_, entry)| existing(&entry.id))
        .filter(|(_, entry)| match &active_key {
            Some(key) => workspace_key(&entry.workspace) == *key,
            None => true,
        })
        .max_by_key(|(index, entry)| (focus.get(&entry.id).copied().unwrap_or(0), std::cmp::Reverse(*index)))
        .map(|(_, entry)| entry)
}

impl NativeContextState {
    pub fn apply(&self, snapshot: NativeContextSnapshot, browser: &BrowserState) -> bool {
        let mut inner = self.inner.lock();
        if snapshot.revision <= inner.revision {
            return false;
        }
        inner.revision = snapshot.revision;
        inner.active_workspace = snapshot.active_workspace;
        inner.open_workspaces = snapshot.open_workspaces;
        inner.terminals = snapshot.terminals;
        inner.tabs = snapshot.tabs;
        let next_terminal = snapshot.default_terminal_id.filter(|value| !value.is_empty());
        if let Some(id) = &next_terminal {
            inner.terminal_focus.insert(id.clone(), self.focus_seq.fetch_add(1, Ordering::SeqCst));
        }
        let next_browser = snapshot.default_browser_id.filter(|value| !value.is_empty());
        if let Some(id) = &next_browser {
            browser.record_focus(id);
        }
        inner.default_terminal_id = next_terminal;
        inner.default_browser_id = next_browser;
        true
    }

    pub fn terminals(&self) -> Vec<TerminalContext> {
        self.inner.lock().terminals.clone()
    }

    pub fn tabs(&self) -> Vec<TabContext> {
        self.inner.lock().tabs.clone()
    }

    pub fn default_terminal_id(&self) -> Option<String> {
        self.inner.lock().default_terminal_id.clone()
    }

    pub fn default_browser_id(&self) -> Option<String> {
        self.inner.lock().default_browser_id.clone()
    }

    pub fn resolve_workspace(&self, explicit: Option<&str>) -> Result<String, String> {
        let inner = self.inner.lock();
        if let Some(value) = explicit.map(str::trim).filter(|value| !value.is_empty()) {
            let key = workspace_key(value);
            if let Some(root) = inner.open_workspaces.iter().find(|root| workspace_key(root) == key) {
                return Ok(root.clone());
            }
            return Err("Workspace is not open in Monoloth".into());
        }
        inner.active_workspace.clone().filter(|value| !value.is_empty()).ok_or_else(|| "No active workspace".into())
    }

    pub fn resolve_terminal(&self, explicit: Option<&str>, pty: &PtyManager) -> Result<TerminalContext, String> {
        let inner = self.inner.lock();
        let existing = |id: &str| {
            inner.terminals.iter()
                .find(|entry| entry.id == id && pty.terminal_exited(id).is_some())
                .cloned()
        };
        if let Some(id) = explicit.map(str::trim).filter(|value| !value.is_empty()) {
            return existing(id).ok_or_else(|| format!("Terminal not found: {}", id));
        }
        if let Some(found) = inner.default_terminal_id.as_deref().and_then(&existing) {
            return Ok(found);
        }
        select_terminal(
            &inner.terminals,
            inner.active_workspace.as_deref(),
            &inner.terminal_focus,
            |id| pty.terminal_exited(id).is_some(),
        )
        .cloned()
        .ok_or_else(|| "No terminal tab is open".into())
    }

    pub fn resolve_browser(&self, explicit: Option<&str>, browser: &BrowserState) -> Result<String, String> {
        let inner = self.inner.lock();
        if let Some(id) = explicit.map(str::trim).filter(|value| !value.is_empty()) {
            if browser.has_session(id) {
                return Ok(id.to_string());
            }
            return Err(format!("Browser tab not found: {}", id));
        }
        if let Some(default) = inner.default_browser_id.as_deref() {
            if browser.has_session(default) {
                return Ok(default.to_string());
            }
        }
        let active_key = inner.active_workspace.as_deref().map(workspace_key);
        let best = browser.live_tab_ids().into_iter()
            .filter(|id| match &active_key {
                Some(key) => browser.session_workspace(id).map(|root| workspace_key(&root) == *key).unwrap_or(false),
                None => true,
            })
            .max_by_key(|id| (browser.last_focus_seq(id), browser.created_seq(id)))
            .ok_or_else(|| "No browser tab is open".to_string())?;
        Ok(best)
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn term(id: &str, workspace: &str) -> TerminalContext {
        TerminalContext {
            id: id.to_string(),
            tab_id: id.to_string(),
            title: id.to_string(),
            cwd: workspace.to_string(),
            workspace: workspace.to_string(),
        }
    }

    #[test]
    fn terminal_fallback_uses_focus_then_first_reported_tab() {
        let terminals = vec![term("a", "C:\\one"), term("b", "C:\\one"), term("c", "C:\\two")];
        let focus = HashMap::new();
        assert_eq!(select_terminal(&terminals, Some("C:\\one"), &focus, |_| true).unwrap().id, "a");
        let mut focus = HashMap::new();
        focus.insert("b".to_string(), 5);
        assert_eq!(select_terminal(&terminals, Some("C:\\one"), &focus, |_| true).unwrap().id, "b");
        assert_eq!(select_terminal(&terminals, Some("C:\\one"), &focus, |id| id != "b").unwrap().id, "a");
    }
}
