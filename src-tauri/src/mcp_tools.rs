use base64::Engine as _;
use serde_json::{json, Value};
use std::path::{Component, Path, PathBuf};
use std::time::Duration;
use tauri::{AppHandle, Emitter, Manager};

use crate::browser::{self, BrowserState};
use crate::config::AppConfig;
use crate::events;
use crate::mcp::McpSettings;
use crate::native_context::NativeContextState;
use crate::pty::PtyManager;
use crate::tasks::{workspace_key, TasksStore};
use crate::whiteboards::{WhiteboardsStore, MAX_IMAGE_BYTES};

pub struct ToolCallResult {
    pub content: Vec<Value>,
    pub is_error: bool,
}

impl ToolCallResult {
    pub fn text(text: impl Into<String>) -> Self {
        Self {
            content: vec![json!({ "type": "text", "text": text.into() })],
            is_error: false,
        }
    }

    pub fn error(text: impl Into<String>) -> Self {
        Self {
            content: vec![json!({ "type": "text", "text": text.into() })],
            is_error: true,
        }
    }

    pub fn with_image(mut self, mime_type: &str, data_base64: String) -> Self {
        self.content.push(json!({ "type": "image", "data": data_base64, "mimeType": mime_type }));
        self
    }

    pub fn with_image_first(mut self, mime_type: &str, data_base64: String) -> Self {
        self.content.insert(0, json!({ "type": "image", "data": data_base64, "mimeType": mime_type }));
        self
    }

    pub fn to_value(&self) -> Value {
        let mut value = json!({ "content": self.content });
        if self.is_error {
            value["isError"] = json!(true);
        }
        value
    }
}

fn property(kind: &str, description: &str) -> Value {
    json!({ "type": kind, "description": description })
}

fn object_schema(properties: Value, required: &[&str]) -> Value {
    json!({
        "type": "object",
        "properties": properties,
        "required": required,
        "additionalProperties": false
    })
}

fn tool(name: &str, description: &str, schema: Value) -> Value {
    json!({ "name": name, "description": description, "inputSchema": schema })
}

pub fn list_tools() -> Vec<Value> {
    vec![
        tool("terminal_list", "List existing plain terminal tabs with id, title, cwd, workspace, size, and exited state.", object_schema(json!({}), &[])),
        tool("terminal_read", "Read plain-text output from an existing plain terminal tab. Defaults to the focused terminal and returns the recent output tail.", object_schema(json!({
            "terminal": property("string", "Terminal session id from terminal_list. Defaults to the focused terminal."),
            "maxChars": property("number", "Maximum characters to return. Default 16000, max 120000.")
        }), &[])),
        tool("terminal_send", "Send raw text to an existing plain terminal tab. Text is written verbatim, including control characters. submit appends Enter. Requires Terminal input permission.", object_schema(json!({
            "terminal": property("string", "Terminal session id. Defaults to the focused terminal."),
            "text": property("string", "Text to send verbatim. Use control characters such as \\u0003 for Ctrl+C."),
            "submit": property("boolean", "Append a carriage return (Enter) after the text.")
        }), &["text"])),
        tool("browser_list", "List live browser tabs with id, title, url, workspace, focus, loading, and Back/Forward availability.", object_schema(json!({}), &[])),
        tool("browser_snapshot", "Read the current browser page: URL, title, visible text summary, and interactive elements with refs usable by browser_click and browser_type.", object_schema(json!({
            "tab": property("string", "Browser tab id. Defaults to the active browser tab."),
            "maxChars": property("number", "Maximum page text characters. Default 8000, max 20000.")
        }), &[])),
        tool("browser_console", "Read console messages and page errors buffered for the current page.", object_schema(json!({
            "tab": property("string", "Browser tab id. Defaults to the active browser tab."),
            "limit": property("number", "Maximum entries. Default 50, max 200."),
            "clear": property("boolean", "Clear the buffer after reading.")
        }), &[])),
        tool("browser_network", "Read best-effort fetch and XMLHttpRequest records buffered for the current page.", object_schema(json!({
            "tab": property("string", "Browser tab id. Defaults to the active browser tab."),
            "limit": property("number", "Maximum entries. Default 50, max 200."),
            "clear": property("boolean", "Clear the buffer after reading.")
        }), &[])),
        tool("browser_clear_data", "Clear cookies, site storage, cache, and service workers for the shared Browser profile. Open Browser tabs keep in-memory state until reloaded. Requires Browser control permission.", object_schema(json!({}), &[])),
        tool("browser_navigate", "Navigate a browser tab to an http or https URL and wait up to 15 seconds for load completion. Requires Browser control permission.", object_schema(json!({
            "url": property("string", "Destination http or https URL."),
            "tab": property("string", "Browser tab id. Defaults to the active browser tab.")
        }), &["url"])),
        tool("browser_back", "Go back one history entry and wait up to 15 seconds for navigation completion. Requires Browser control permission.", object_schema(json!({
            "tab": property("string", "Browser tab id. Defaults to the active browser tab.")
        }), &[])),
        tool("browser_forward", "Go forward one history entry and wait up to 15 seconds for navigation completion. Requires Browser control permission.", object_schema(json!({
            "tab": property("string", "Browser tab id. Defaults to the active browser tab.")
        }), &[])),
        tool("browser_reload", "Reload a browser tab and wait up to 15 seconds for load completion. Requires Browser control permission.", object_schema(json!({
            "tab": property("string", "Browser tab id. Defaults to the active browser tab.")
        }), &[])),
        tool("browser_click", "Click an element by snapshot ref, CSS selector, or viewport x/y coordinates. Requires exactly one target form and Browser control permission.", json!({
            "type": "object",
            "properties": {
                "tab": property("string", "Browser tab id. Defaults to the active browser tab."),
                "ref": property("string", "Element ref from browser_snapshot."),
                "selector": property("string", "CSS selector."),
                "x": property("number", "Viewport x coordinate."),
                "y": property("number", "Viewport y coordinate.")
            },
            "oneOf": [
                { "required": ["ref"] },
                { "required": ["selector"] },
                { "required": ["x", "y"] }
            ],
            "additionalProperties": false
        })),
        tool("browser_type", "Type text into an input, textarea, or contenteditable element. Requires exactly one of ref or selector and Browser control permission.", json!({
            "type": "object",
            "properties": {
                "tab": property("string", "Browser tab id. Defaults to the active browser tab."),
                "ref": property("string", "Element ref from browser_snapshot."),
                "selector": property("string", "CSS selector."),
                "text": property("string", "Text to enter."),
                "clear": property("boolean", "Replace existing value first. Default true."),
                "submit": property("boolean", "Submit the enclosing form or press Enter after typing.")
            },
            "required": ["text"],
            "oneOf": [
                { "required": ["ref"] },
                { "required": ["selector"] }
            ],
            "additionalProperties": false
        })),
        tool("browser_press_key", "Dispatch keyboard events on the focused element or exactly one ref/selector target. Requires Browser control permission.", object_schema(json!({
            "tab": property("string", "Browser tab id. Defaults to the active browser tab."),
            "key": property("string", "Key name such as Enter, Escape, Tab, ArrowDown, or a single character."),
            "modifiers": json!({ "type": "array", "items": { "type": "string" }, "description": "Modifier names: ctrl, meta, alt, shift." }),
            "ref": property("string", "Optional element ref."),
            "selector": property("string", "Optional CSS selector.")
        }), &["key"])),
        tool("browser_eval", "Evaluate a synchronous JavaScript expression or statement in the page and return a JSON-serializable result. Requires Browser control permission.", object_schema(json!({
            "tab": property("string", "Browser tab id. Defaults to the active browser tab."),
            "expression": property("string", "Synchronous JavaScript expression or statement.")
        }), &["expression"])),
        tool("tasks_read", "Read the workspace Tasks board: all todo lists with items and all notes with bodies.", object_schema(json!({
            "workspace": property("string", "Open workspace root path. Defaults to the active workspace.")
        }), &[])),
        tool("tasks_add_list", "Add a todo list to the workspace Tasks board. Requires Task editing permission.", object_schema(json!({
            "workspace": property("string", "Open workspace root path. Defaults to the active workspace."),
            "title": property("string", "Todo list title.")
        }), &["title"])),
        tool("tasks_add_item", "Add a task item to a todo list. Requires Task editing permission.", object_schema(json!({
            "workspace": property("string", "Open workspace root path. Defaults to the active workspace."),
            "listId": property("string", "Todo list id from tasks_read."),
            "text": property("string", "Task text.")
        }), &["listId", "text"])),
        tool("tasks_update_item", "Update task text or done state. Requires Task editing permission.", object_schema(json!({
            "workspace": property("string", "Open workspace root path. Defaults to the active workspace."),
            "itemId": property("string", "Task item id."),
            "text": property("string", "New task text."),
            "done": property("boolean", "New done state.")
        }), &["itemId"])),
        tool("tasks_delete_item", "Delete a task item. Requires Task editing permission.", object_schema(json!({
            "workspace": property("string", "Open workspace root path. Defaults to the active workspace."),
            "itemId": property("string", "Task item id.")
        }), &["itemId"])),
        tool("notes_write", "Create a note or update an existing note. Requires Task editing permission.", object_schema(json!({
            "workspace": property("string", "Open workspace root path. Defaults to the active workspace."),
            "noteId": property("string", "Existing note id. Omit to create a new note."),
            "title": property("string", "Note title."),
            "body": property("string", "Note body text.")
        }), &["title", "body"])),
        tool("notes_delete", "Delete a note. Requires Task editing permission.", object_schema(json!({
            "workspace": property("string", "Open workspace root path. Defaults to the active workspace."),
            "noteId": property("string", "Note id.")
        }), &["noteId"])),
        tool("git_open_diff", "Open a file's git diff in a Monoloth tab and focus it so the user can see it. Pass a file path relative to the workspace or absolute inside it. Requires Git diff viewing permission.", object_schema(json!({
            "workspace": property("string", "Open workspace root path. Defaults to the active workspace."),
            "path": property("string", "File path relative to the workspace or absolute inside the workspace.")
        }), &["path"])),
        tool("tabs_list", "List open tabs across loaded Monoloth workspaces with tabId, type, title, workspace, and active state.", object_schema(json!({}), &[])),
        tool("tab_open", "Open a tab in Monoloth and focus it. Supports terminal, agent, browser, tasks, whiteboard, diff, file, and extension tabs. Requires the matching surface permission: Terminal input, Agent tabs, Browser control, Task editing, Whiteboard editing, Git diff viewing, File tabs, or Extension tabs. Whiteboard tabs without a boardId create a new board. Diff and file tabs require path; file tabs require an existing workspace file. Extension tabs require extensionId. Browser tabs accept an optional http or https url.", object_schema(json!({
            "workspace": property("string", "Open workspace root path. Defaults to the active workspace."),
            "type": property("string", "Tab surface type: terminal, agent, browser, tasks, whiteboard, diff, file, or extension."),
            "url": property("string", "Optional http or https URL for browser tabs."),
            "path": property("string", "File path relative to the workspace or absolute inside the workspace. Required for diff and file tabs."),
            "boardId": property("string", "Whiteboard id from whiteboards_list. Omit to create a new board."),
            "extensionId": property("string", "Extension id for extension tabs.")
        }), &["type"])),
        tool("tab_close", "Close an open Monoloth tab by tabId from tabs_list. Requires the matching surface permission. Existing unsaved-change and running-agent close prompts still apply.", object_schema(json!({
            "workspace": property("string", "Open workspace root path. Defaults to the active workspace."),
            "tabId": property("string", "Tab id from tabs_list.")
        }), &["tabId"])),
        tool("whiteboards_list", "List whiteboards for the workspace with id, name, update time, revision, and element count.", object_schema(json!({
            "workspace": property("string", "Open workspace root path. Defaults to the active workspace.")
        }), &[])),
        tool("whiteboard_read", "Read a whiteboard document including elements, image asset metadata, view state, and revision. Set includeImages to also receive the stored image assets as image content.", object_schema(json!({
            "workspace": property("string", "Open workspace root path. Defaults to the active workspace."),
            "boardId": property("string", "Whiteboard id from whiteboards_list."),
            "includeImages": property("boolean", "Also return up to 8 stored image assets as MCP image content.")
        }), &["boardId"])),
        tool("whiteboard_open", "Open a whiteboard in a Monoloth tab and focus it so the user can see it. Requires Whiteboard editing permission.", object_schema(json!({
            "workspace": property("string", "Open workspace root path. Defaults to the active workspace."),
            "boardId": property("string", "Whiteboard id.")
        }), &["boardId"])),
        tool("whiteboard_snapshot", "Render a PNG snapshot of a whiteboard, including placed images, geometric annotations, and text labels, and return it as MCP image content for visual inspection. Returns text metadata plus the PNG image.", object_schema(json!({
            "workspace": property("string", "Open workspace root path. Defaults to the active workspace."),
            "boardId": property("string", "Whiteboard id."),
            "maxDimension": property("number", "Maximum snapshot width or height in pixels. Default 1600, max 2400.")
        }), &["boardId"])),
        tool("whiteboard_add_image", "Place an image on a whiteboard from a local sourcePath or base64 dataBase64 payload (PNG, JPEG, WebP, or GIF; max 25 MB and 50 megapixels). Optional x, y, width, and height position or size it; defaults scale it to fit 480 px at (40, 80). Returns the created image element, asset metadata, and revision. Requires Whiteboard editing permission.", object_schema(json!({
            "workspace": property("string", "Open workspace root path. Defaults to the active workspace."),
            "boardId": property("string", "Whiteboard id."),
            "sourcePath": property("string", "Local image file path to copy into the board."),
            "dataBase64": property("string", "Base64-encoded image bytes instead of sourcePath."),
            "fileName": property("string", "Optional display file name when using dataBase64."),
            "x": property("number", "Optional left position in board coordinates. Default 40."),
            "y": property("number", "Optional top position in board coordinates. Default 80."),
            "width": property("number", "Optional display width. Default scales the natural size to fit 480 px."),
            "height": property("number", "Optional display height. Default keeps the aspect ratio.")
        }), &["boardId"])),
        tool("whiteboard_create", "Create a new whiteboard with an optional name. Requires Whiteboard editing permission.", object_schema(json!({
            "workspace": property("string", "Open workspace root path. Defaults to the active workspace."),
            "name": property("string", "Optional board name. Defaults to Untitled board.")
        }), &[])),
        tool("whiteboard_rename", "Rename a whiteboard. Requires Whiteboard editing permission.", object_schema(json!({
            "workspace": property("string", "Open workspace root path. Defaults to the active workspace."),
            "boardId": property("string", "Whiteboard id."),
            "name": property("string", "New board name.")
        }), &["boardId", "name"])),
        tool("whiteboard_delete", "Delete a whiteboard and its stored images. Requires Whiteboard editing permission.", object_schema(json!({
            "workspace": property("string", "Open workspace root path. Defaults to the active workspace."),
            "boardId": property("string", "Whiteboard id.")
        }), &["boardId"])),
        tool("whiteboard_add_elements", "Add elements to a whiteboard. Each element needs a type (rectangle, ellipse, diamond, line, arrow, freedraw, text, sticky, frame) and geometry or content; styles default when omitted. Returns the created elements. Requires Whiteboard editing permission.", object_schema(json!({
            "workspace": property("string", "Open workspace root path. Defaults to the active workspace."),
            "boardId": property("string", "Whiteboard id."),
            "elements": property("array", "Element objects to add. Use whiteboard_add_image for images.")
        }), &["boardId", "elements"])),
        tool("whiteboard_update_elements", "Update existing whiteboard elements by id with partial fields. Returns the updated elements. Requires Whiteboard editing permission.", object_schema(json!({
            "workspace": property("string", "Open workspace root path. Defaults to the active workspace."),
            "boardId": property("string", "Whiteboard id."),
            "patches": property("array", "Objects with an id and fields to change.")
        }), &["boardId", "patches"])),
        tool("whiteboard_delete_elements", "Delete whiteboard elements by id. Requires Whiteboard editing permission.", object_schema(json!({
            "workspace": property("string", "Open workspace root path. Defaults to the active workspace."),
            "boardId": property("string", "Whiteboard id."),
            "elementIds": property("array", "Element ids to remove.")
        }), &["boardId", "elementIds"])),
    ]
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn tool_descriptions_document_default_targets() {
        let tools = list_tools();
        for tool_value in tools {
            let name = tool_value.get("name").and_then(Value::as_str).unwrap_or("");
            let properties = tool_value.pointer("/inputSchema/properties");
            if let Some(tab) = properties.and_then(|value| value.get("tab")).and_then(|value| value.get("description")).and_then(Value::as_str) {
                assert!(tab.contains("Defaults to the active browser tab."), "{} tab description", name);
            }
            if let Some(workspace) = properties.and_then(|value| value.get("workspace")).and_then(|value| value.get("description")).and_then(Value::as_str) {
                assert!(workspace.contains("Defaults to the active workspace."), "{} workspace description", name);
            }
        }
    }

    #[test]
    fn git_tools_are_listed() {
        let tools = list_tools();
        assert!(tools.iter().any(|tool_value| tool_value.get("name").and_then(Value::as_str) == Some("git_open_diff")));
    }

    #[test]
    fn tab_tools_are_listed() {
        let names: Vec<&str> = list_tools().iter().filter_map(|tool_value| tool_value.get("name").and_then(Value::as_str)).collect();
        for expected in ["tabs_list", "tab_open", "tab_close"] {
            assert!(names.contains(&expected), "missing {}", expected);
        }
    }

    #[test]
    fn tab_permissions_follow_surface_type() {
        let mut settings = McpSettings::default();
        for kind in ["terminal", "agent", "browser", "tasks", "whiteboard", "diff", "file", "extension"] {
            assert!(check_surface_permission(&settings, kind).is_err(), "{} should be gated by default", kind);
        }
        settings.allow_terminal_write = true;
        assert!(check_surface_permission(&settings, "terminal").is_ok());
        assert!(check_surface_permission(&settings, "agent").is_err());
        settings.allow_agent_tabs = true;
        assert!(check_surface_permission(&settings, "agent").is_ok());
        settings.allow_file_tabs = true;
        assert!(check_surface_permission(&settings, "file").is_ok());
        settings.allow_extension_tabs = true;
        assert!(check_surface_permission(&settings, "extension").is_ok());
        assert!(check_surface_permission(&settings, "unknown").is_err());
    }

    #[test]
    fn git_diff_paths_stay_inside_workspace() {
        let root = std::env::temp_dir().join("monoloth-git-diff-workspace");
        let workspace = root.to_string_lossy().to_string();
        assert_eq!(resolve_workspace_path(&workspace, "src/main.ts").unwrap(), root.join("src").join("main.ts"));
        assert_eq!(resolve_workspace_path(&workspace, "src/../README.md").unwrap(), root.join("README.md"));
        let absolute = root.join("docs").join("guide.md");
        assert_eq!(resolve_workspace_path(&workspace, &absolute.to_string_lossy()).unwrap(), absolute);
        assert!(resolve_workspace_path(&workspace, "../outside.txt").is_err());
        assert!(resolve_workspace_path(&workspace, ".").is_err());
        assert!(resolve_workspace_path(&workspace, "  ").is_err());
        let outside = std::env::temp_dir().join("monoloth-elsewhere").join("file.txt");
        assert!(resolve_workspace_path(&workspace, &outside.to_string_lossy()).is_err());
    }

    #[test]
    fn whiteboard_tools_are_listed() {
        let names: Vec<String> = list_tools()
            .iter()
            .filter_map(|tool_value| tool_value.get("name").and_then(Value::as_str).map(str::to_string))
            .collect();
        for expected in [
            "whiteboards_list",
            "whiteboard_read",
            "whiteboard_open",
            "whiteboard_snapshot",
            "whiteboard_add_image",
            "whiteboard_create",
            "whiteboard_rename",
            "whiteboard_delete",
            "whiteboard_add_elements",
            "whiteboard_update_elements",
            "whiteboard_delete_elements",
        ] {
            assert!(names.iter().any(|name| name == expected), "missing {}", expected);
        }
    }
}

fn arg_str<'a>(args: &'a Value, key: &str) -> Option<&'a str> {
    args.get(key).and_then(Value::as_str)
}

fn arg_opt<'a>(args: &'a Value, key: &str) -> Option<&'a str> {
    arg_str(args, key).map(str::trim).filter(|value| !value.is_empty())
}

fn arg_bool(args: &Value, key: &str) -> bool {
    args.get(key).and_then(Value::as_bool).unwrap_or(false)
}

fn arg_usize(args: &Value, key: &str) -> Option<usize> {
    args.get(key).and_then(Value::as_u64).map(|value| value as usize)
}

fn pretty(value: &impl serde::Serialize) -> String {
    serde_json::to_string_pretty(value).unwrap_or_else(|_| "{}".to_string())
}

fn normalize_path(path: &Path) -> PathBuf {
    let mut normalized = PathBuf::new();
    for component in path.components() {
        match component {
            Component::CurDir => {}
            Component::ParentDir => {
                if !normalized.pop() {
                    normalized.push(component.as_os_str());
                }
            }
            other => normalized.push(other.as_os_str()),
        }
    }
    normalized
}

#[cfg(windows)]
fn same_component(left: Component<'_>, right: Component<'_>) -> bool {
    left.as_os_str().to_string_lossy().eq_ignore_ascii_case(&right.as_os_str().to_string_lossy())
}

#[cfg(not(windows))]
fn same_component(left: Component<'_>, right: Component<'_>) -> bool {
    left == right
}

fn path_within(path: &Path, root: &Path) -> bool {
    let mut components = path.components();
    root.components().all(|root_component| {
        components.next().is_some_and(|component| same_component(component, root_component))
    }) && components.next().is_some()
}

fn resolve_workspace_path(workspace: &str, raw_path: &str) -> Result<PathBuf, String> {
    let raw_path = raw_path.trim();
    if raw_path.is_empty() {
        return Err("path is required".into());
    }
    let root = normalize_path(Path::new(workspace));
    let resolved = normalize_path(&root.join(raw_path));
    if !path_within(&resolved, &root) {
        return Err("path must be inside the workspace".into());
    }
    Ok(resolved)
}

fn check_surface_permission(settings: &McpSettings, tab_type: &str) -> Result<(), String> {
    let (allowed, error) = match tab_type {
        "terminal" => (settings.allow_terminal_write, "Terminal input is disabled in Monoloth Settings → MCP"),
        "agent" => (settings.allow_agent_tabs, "Agent tabs are disabled in Monoloth Settings → MCP"),
        "browser" => (settings.allow_browser_control, "Browser control is disabled in Monoloth Settings → MCP"),
        "tasks" => (settings.allow_tasks_write, "Task editing is disabled in Monoloth Settings → MCP"),
        "whiteboard" => (settings.allow_whiteboard_write, "Whiteboard editing is disabled in Monoloth Settings -> MCP"),
        "diff" => (settings.allow_git_diff_open, "Git diff viewing is disabled in Monoloth Settings -> MCP"),
        "file" => (settings.allow_file_tabs, "File tabs are disabled in Monoloth Settings → MCP"),
        "extension" => (settings.allow_extension_tabs, "Extension tabs are disabled in Monoloth Settings → MCP"),
        _ => return Err(format!("Unknown tab type: {}", tab_type)),
    };
    if allowed {
        Ok(())
    } else {
        Err(error.to_string())
    }
}

async fn terminal_tool(app: &AppHandle, name: &str, args: &Value) -> ToolCallResult {
    let config = app.state::<AppConfig>();
    let pty = app.state::<PtyManager>();
    let context = app.state::<NativeContextState>();
    let settings = McpSettings::from_config(&config);
    let explicit = arg_opt(args, "terminal");
    match name {
        "terminal_list" => {
            let active = context.default_terminal_id();
            let entries: Vec<Value> = context.terminals().into_iter().filter_map(|entry| {
                let exited = pty.terminal_exited(&entry.id)?;
                let (cols, rows) = pty.output_size(&entry.id).unwrap_or((0, 0));
                Some(json!({
                    "id": entry.id,
                    "title": entry.title,
                    "cwd": entry.cwd,
                    "workspace": entry.workspace,
                    "active": active.as_deref() == Some(entry.id.as_str()),
                    "exited": exited,
                    "cols": cols,
                    "rows": rows
                }))
            }).collect();
            ToolCallResult::text(pretty(&entries))
        }
        "terminal_read" => {
            let target = match context.resolve_terminal(explicit, &pty) {
                Ok(value) => value,
                Err(error) => return ToolCallResult::error(error),
            };
            let max_chars = arg_usize(args, "maxChars").unwrap_or(16000).min(120000);
            match pty.read_output(&target.id, Some(max_chars)) {
                Some(output) => {
                    let mut text = String::new();
                    if output.truncated {
                        text.push_str("[output truncated]\n");
                    }
                    text.push_str(&output.text);
                    ToolCallResult::text(text)
                }
                None => ToolCallResult::error(format!("Terminal not found: {}", target.id)),
            }
        }
        "terminal_send" => {
            if !settings.allow_terminal_write {
                return ToolCallResult::error("Terminal input is disabled in Monoloth Settings → MCP");
            }
            let Some(input) = arg_str(args, "text") else {
                return ToolCallResult::error("text is required");
            };
            let target = match context.resolve_terminal(explicit, &pty) {
                Ok(value) => value,
                Err(error) => return ToolCallResult::error(error),
            };
            if pty.terminal_exited(&target.id).unwrap_or(true) {
                return ToolCallResult::error(format!("Terminal has exited: {}", target.id));
            }
            let payload = if arg_bool(args, "submit") {
                format!("{}\r", input)
            } else {
                input.to_string()
            };
            match pty.write_input(&target.id, &payload) {
                Ok(()) => ToolCallResult::text(format!("Sent {} characters to terminal {}", payload.chars().count(), target.id)),
                Err(error) => ToolCallResult::error(error),
            }
        }
        _ => ToolCallResult::error(format!("Unknown terminal tool: {}", name)),
    }
}

async fn browser_tool(app: &AppHandle, name: &str, args: &Value) -> ToolCallResult {
    let config = app.state::<AppConfig>();
    let browser = app.state::<BrowserState>();
    let context = app.state::<NativeContextState>();
    let settings = McpSettings::from_config(&config);
    let explicit = arg_opt(args, "tab");
    let target = context.resolve_browser(explicit, &browser);
    let target = match target {
        Ok(value) => value,
        Err(error) => return ToolCallResult::error(error),
    };
    let control = matches!(name, "browser_navigate" | "browser_back" | "browser_forward" | "browser_reload" | "browser_click" | "browser_type" | "browser_press_key" | "browser_eval" | "browser_clear_data");
    if control && !settings.allow_browser_control {
        return ToolCallResult::error("Browser control is disabled in Monoloth Settings → MCP");
    }
    if name == "browser_click" {
        let has_ref = arg_str(args, "ref").map(|value| !value.trim().is_empty()).unwrap_or(false);
        let has_selector = arg_str(args, "selector").map(|value| !value.trim().is_empty()).unwrap_or(false);
        let has_x = args.get("x").and_then(Value::as_f64).is_some();
        let has_y = args.get("y").and_then(Value::as_f64).is_some();
        if has_x != has_y {
            return ToolCallResult::error("Provide both x and y coordinates");
        }
        let modes = [has_ref, has_selector, has_x && has_y].into_iter().filter(|value| *value).count();
        if modes != 1 {
            return ToolCallResult::error("Provide exactly one of ref, selector, or x and y");
        }
    }
    if name == "browser_type" {
        let has_ref = arg_str(args, "ref").map(|value| !value.trim().is_empty()).unwrap_or(false);
        let has_selector = arg_str(args, "selector").map(|value| !value.trim().is_empty()).unwrap_or(false);
        if has_ref == has_selector {
            return ToolCallResult::error("Provide exactly one of ref or selector");
        }
    }
    if name == "browser_press_key" {
        let has_ref = arg_str(args, "ref").map(|value| !value.trim().is_empty()).unwrap_or(false);
        let has_selector = arg_str(args, "selector").map(|value| !value.trim().is_empty()).unwrap_or(false);
        if has_ref && has_selector {
            return ToolCallResult::error("Provide at most one of ref or selector");
        }
    }
    match name {
        "browser_clear_data" => match browser::clear_browsing_data(app) {
            Ok(()) => ToolCallResult::text("Cleared Browser cookies and site data. Open Browser tabs keep in-memory state until reloaded."),
            Err(error) => ToolCallResult::error(error),
        },
        "browser_list" => {
            let active = context.default_browser_id();
            let entries: Vec<Value> = browser.live_tab_ids().into_iter().filter_map(|id| {
                let snapshot = browser.snapshot_event(&id)?;
                Some(json!({
                    "id": id,
                    "title": snapshot.title,
                    "url": snapshot.url,
                    "workspace": browser.session_workspace(&id),
                    "active": active.as_deref() == Some(snapshot.tab_id.as_str()),
                    "loading": snapshot.loading,
                    "canGoBack": snapshot.can_go_back,
                    "canGoForward": snapshot.can_go_forward
                }))
            }).collect();
            ToolCallResult::text(pretty(&entries))
        }
        "browser_snapshot" | "browser_console" | "browser_network" => {
            let tool = match name {
                "browser_snapshot" => "snapshot",
                "browser_console" => "console",
                _ => "network",
            };
            let page_args = json!({
                "maxChars": arg_usize(args, "maxChars"),
                "limit": arg_usize(args, "limit"),
                "clear": arg_bool(args, "clear")
            });
            match BrowserState::eval_tool(app, &browser, &target, tool, &page_args).await {
                Ok(value) if value.get("ok").and_then(Value::as_bool) == Some(true) => ToolCallResult::text(pretty(&value)),
                Ok(value) => ToolCallResult::error(value.get("error").and_then(Value::as_str).unwrap_or("Page tool failed").to_string()),
                Err(error) => ToolCallResult::error(error),
            }
        }
        "browser_click" | "browser_type" | "browser_press_key" | "browser_eval" => {
            let tool = match name {
                "browser_click" => "click",
                "browser_type" => "type",
                "browser_press_key" => "press",
                _ => "eval",
            };
            let page_args = match name {
                "browser_click" => json!({
                    "ref": arg_str(args, "ref"),
                    "selector": arg_str(args, "selector"),
                    "x": args.get("x").and_then(Value::as_f64),
                    "y": args.get("y").and_then(Value::as_f64)
                }),
                "browser_type" => json!({
                    "ref": arg_str(args, "ref"),
                    "selector": arg_str(args, "selector"),
                    "text": arg_str(args, "text").unwrap_or(""),
                    "clear": args.get("clear").and_then(Value::as_bool).unwrap_or(true),
                    "submit": arg_bool(args, "submit")
                }),
                "browser_press_key" => json!({
                    "key": arg_str(args, "key").unwrap_or(""),
                    "modifiers": args.get("modifiers").cloned().unwrap_or_else(|| json!([])),
                    "ref": arg_str(args, "ref"),
                    "selector": arg_str(args, "selector")
                }),
                _ => json!({ "expression": arg_str(args, "expression").unwrap_or("") }),
            };
            if name == "browser_press_key" && page_args.get("key").and_then(Value::as_str) == Some("") {
                return ToolCallResult::error("key is required");
            }
            if name == "browser_eval" && arg_str(args, "expression").is_none() {
                return ToolCallResult::error("expression is required");
            }
            match BrowserState::eval_tool(app, &browser, &target, tool, &page_args).await {
                Ok(value) if value.get("ok").and_then(Value::as_bool) == Some(true) => ToolCallResult::text(pretty(&value)),
                Ok(value) => ToolCallResult::error(value.get("error").and_then(Value::as_str).unwrap_or("Page tool failed").to_string()),
                Err(error) => ToolCallResult::error(error),
            }
        }
        "browser_navigate" => {
            let Some(raw) = arg_str(args, "url") else {
                return ToolCallResult::error("url is required");
            };
            let url = match browser::parse_navigation_url(raw) {
                Ok(value) => value,
                Err(error) => return ToolCallResult::error(error),
            };
            let Some(label) = browser.label_for(&target) else {
                return ToolCallResult::error("Browser tab not found");
            };
            let Some(webview) = app.get_webview(&label) else {
                return ToolCallResult::error("Browser view not found");
            };
            if let Err(error) = browser.prepare_navigate(app, &target, &url) {
                return ToolCallResult::error(error);
            }
            if let Err(error) = webview.navigate(url.clone()) {
                let message = error.to_string();
                browser.emit_error(app, &target, &message);
                return ToolCallResult::error(message);
            }
            match BrowserState::wait_for_navigation(app, &browser, &target, Some(url.as_str()), Duration::from_secs(15)).await {
                Ok(value) => ToolCallResult::text(pretty(&value)),
                Err(error) => ToolCallResult::error(error),
            }
        }
        "browser_back" | "browser_forward" => {
            let next = if name == "browser_back" {
                browser.prepare_back(app, &target)
            } else {
                browser.prepare_forward(app, &target)
            };
            let next = match next {
                Ok(value) => value,
                Err(error) => return ToolCallResult::error(error),
            };
            let Some(url) = next else {
                return ToolCallResult::text(pretty(&json!({ "timeout": false, "state": browser.snapshot_event(&target) })));
            };
            let Some(label) = browser.label_for(&target) else {
                return ToolCallResult::error("Browser tab not found");
            };
            let Some(webview) = app.get_webview(&label) else {
                return ToolCallResult::error("Browser view not found");
            };
            if let Err(error) = webview.navigate(url.clone()) {
                return ToolCallResult::error(error.to_string());
            }
            match BrowserState::wait_for_navigation(app, &browser, &target, Some(url.as_str()), Duration::from_secs(15)).await {
                Ok(value) => ToolCallResult::text(pretty(&value)),
                Err(error) => ToolCallResult::error(error),
            }
        }
        "browser_reload" => {
            let Some(label) = browser.label_for(&target) else {
                return ToolCallResult::error("Browser tab not found");
            };
            let Some(webview) = app.get_webview(&label) else {
                return ToolCallResult::error("Browser view not found");
            };
            if let Err(error) = browser.prepare_reload(app, &target) {
                return ToolCallResult::error(error);
            }
            if let Err(error) = webview.reload() {
                return ToolCallResult::error(error.to_string());
            }
            match BrowserState::wait_for_navigation(app, &browser, &target, None, Duration::from_secs(15)).await {
                Ok(value) => ToolCallResult::text(pretty(&value)),
                Err(error) => ToolCallResult::error(error),
            }
        }
        _ => ToolCallResult::error(format!("Unknown browser tool: {}", name)),
    }
}

fn tasks_tool(app: &AppHandle, name: &str, args: &Value) -> ToolCallResult {
    let config = app.state::<AppConfig>();
    let context = app.state::<NativeContextState>();
    let tasks = app.state::<TasksStore>();
    let workspace = match context.resolve_workspace(arg_opt(args, "workspace")) {
        Ok(value) => value,
        Err(error) => return ToolCallResult::error(error),
    };
    if name == "tasks_read" {
        return match tasks.get_board(&workspace) {
            Ok(board) => ToolCallResult::text(pretty(&board)),
            Err(error) => ToolCallResult::error(error),
        };
    }
    let settings = McpSettings::from_config(&config);
    if !settings.allow_tasks_write {
        return ToolCallResult::error("Task editing is disabled in Monoloth Settings → MCP");
    }
    let result = match name {
        "tasks_add_list" => match arg_str(args, "title") {
            Some(title) => tasks.create_list(&workspace, title),
            None => return ToolCallResult::error("title is required"),
        },
        "tasks_add_item" => match (arg_str(args, "listId"), arg_str(args, "text")) {
            (Some(list_id), Some(text)) => tasks.add_item(&workspace, list_id, text),
            _ => return ToolCallResult::error("listId and text are required"),
        },
        "tasks_update_item" => match arg_str(args, "itemId") {
            Some(item_id) => {
                let text = arg_str(args, "text");
                let done = args.get("done").and_then(Value::as_bool);
                tasks.update_item(&workspace, item_id, text, done)
            }
            None => return ToolCallResult::error("itemId is required"),
        },
        "tasks_delete_item" => match arg_str(args, "itemId") {
            Some(item_id) => tasks.delete_item(&workspace, item_id),
            None => return ToolCallResult::error("itemId is required"),
        },
        "notes_write" => {
            let title = arg_str(args, "title").unwrap_or("");
            let body = arg_str(args, "body").unwrap_or("");
            let note_id = arg_opt(args, "noteId");
            return match tasks.save_note(&workspace, note_id, title, body) {
                Ok(saved) => {
                    let _ = app.emit(events::TASKS_CHANGE, json!({ "workspace": workspace }));
                    ToolCallResult::text(pretty(&saved))
                }
                Err(error) => ToolCallResult::error(error),
            };
        }
        "notes_delete" => match arg_str(args, "noteId") {
            Some(note_id) => tasks.delete_note(&workspace, note_id),
            None => return ToolCallResult::error("noteId is required"),
        },
        _ => return ToolCallResult::error(format!("Unknown tasks tool: {}", name)),
    };
    match result {
        Ok(board) => {
            let _ = app.emit(events::TASKS_CHANGE, json!({ "workspace": workspace }));
            ToolCallResult::text(pretty(&board))
        }
        Err(error) => ToolCallResult::error(error),
    }
}

fn git_open_diff(app: &AppHandle, args: &Value) -> ToolCallResult {
    tab_open(app, &json!({
        "workspace": arg_opt(args, "workspace"),
        "type": "diff",
        "path": arg_str(args, "path")
    }))
}

fn emit_whiteboard_mcp_change(app: &AppHandle, workspace: &str, board_id: &str, revision: u64, deleted: bool) {
    let _ = app.emit(
        events::WHITEBOARDS_CHANGE,
        json!({
            "workspace": workspace,
            "boardId": board_id,
            "revision": revision,
            "source": "mcp",
            "deleted": deleted
        }),
    );
}

fn whiteboards_tool(app: &AppHandle, name: &str, args: &Value) -> ToolCallResult {
    let config = app.state::<AppConfig>();
    let settings = McpSettings::from_config(&config);
    let context = app.state::<NativeContextState>();
    let store = app.state::<WhiteboardsStore>();
    let workspace = match context.resolve_workspace(arg_opt(args, "workspace")) {
        Ok(value) => value,
        Err(error) => return ToolCallResult::error(error),
    };
    if name == "whiteboards_list" {
        return match store.list(&workspace) {
            Ok(boards) => ToolCallResult::text(pretty(&boards)),
            Err(error) => ToolCallResult::error(error),
        };
    }
    if name == "whiteboard_read" {
        let Some(board_id) = arg_str(args, "boardId") else {
            return ToolCallResult::error("boardId is required");
        };
        return match store.get(&workspace, board_id) {
            Ok(board) => {
                let mut result = ToolCallResult::text(pretty(&board));
                if arg_bool(args, "includeImages") {
                    for asset in board.assets.iter().take(8) {
                        if let Ok(data) = store.read_asset(&workspace, board_id, &asset.id) {
                            result = result.with_image(&data.mime_type, data.data_base64);
                        }
                    }
                }
                result
            }
            Err(error) => ToolCallResult::error(error),
        };
    }
    if name == "whiteboard_open" {
        let Some(board_id) = arg_str(args, "boardId") else {
            return ToolCallResult::error("boardId is required");
        };
        return tab_open(app, &json!({
            "workspace": arg_opt(args, "workspace"),
            "type": "whiteboard",
            "boardId": board_id
        }));
    }
    if name == "whiteboard_snapshot" {
        let Some(board_id) = arg_str(args, "boardId") else {
            return ToolCallResult::error("boardId is required");
        };
        let max_dimension = arg_usize(args, "maxDimension").unwrap_or(1600).clamp(256, 2400) as u32;
        return match store.snapshot(&workspace, board_id, max_dimension) {
            Ok(snapshot) => ToolCallResult::text(pretty(&json!({
                "mimeType": "image/png",
                "width": snapshot.width,
                "height": snapshot.height,
                "revision": snapshot.revision,
                "note": "Rendered snapshot with images, geometric annotations, and text labels. Use whiteboard_read for exact element JSON."
            })))
            .with_image_first("image/png", snapshot.png_base64),
            Err(error) => ToolCallResult::error(error),
        };
    }
    if !settings.allow_whiteboard_write {
        return ToolCallResult::error("Whiteboard editing is disabled in Monoloth Settings -> MCP");
    }
    match name {
        "whiteboard_create" => match store.create(&workspace, arg_opt(args, "name")) {
            Ok(document) => {
                emit_whiteboard_mcp_change(app, &workspace, &document.id, document.revision, false);
                ToolCallResult::text(pretty(&document))
            }
            Err(error) => ToolCallResult::error(error),
        },
        "whiteboard_rename" => {
            let (Some(board_id), Some(board_name)) = (arg_str(args, "boardId"), arg_str(args, "name")) else {
                return ToolCallResult::error("boardId and name are required");
            };
            match store.rename(&workspace, board_id, board_name) {
                Ok(summary) => {
                    emit_whiteboard_mcp_change(app, &workspace, board_id, summary.revision, false);
                    ToolCallResult::text(pretty(&summary))
                }
                Err(error) => ToolCallResult::error(error),
            }
        }
        "whiteboard_delete" => {
            let Some(board_id) = arg_str(args, "boardId") else {
                return ToolCallResult::error("boardId is required");
            };
            match store.delete(&workspace, board_id) {
                Ok(()) => {
                    emit_whiteboard_mcp_change(app, &workspace, board_id, 0, true);
                    ToolCallResult::text(format!("Deleted whiteboard {}", board_id))
                }
                Err(error) => ToolCallResult::error(error),
            }
        }
        "whiteboard_add_image" => {
            let Some(board_id) = arg_str(args, "boardId") else {
                return ToolCallResult::error("boardId is required");
            };
            let source_path = arg_opt(args, "sourcePath");
            let base64_data = arg_str(args, "dataBase64");
            let (file_name, bytes) = if let Some(path) = source_path {
                let path_buf = PathBuf::from(path);
                let metadata = match std::fs::metadata(&path_buf) {
                    Ok(value) => value,
                    Err(error) => return ToolCallResult::error(format!("Cannot read image file: {}", error)),
                };
                if !metadata.is_file() {
                    return ToolCallResult::error("sourcePath is not a file");
                }
                if metadata.len() as usize > MAX_IMAGE_BYTES {
                    return ToolCallResult::error(format!("Image must be at most {} MB", MAX_IMAGE_BYTES / (1024 * 1024)));
                }
                let bytes = match std::fs::read(&path_buf) {
                    Ok(value) => value,
                    Err(error) => return ToolCallResult::error(format!("Cannot read image file: {}", error)),
                };
                let name = path_buf.file_name().and_then(|value| value.to_str()).unwrap_or("image").to_string();
                (name, bytes)
            } else if let Some(data) = base64_data {
                let bytes = match base64::engine::general_purpose::STANDARD.decode(data) {
                    Ok(value) => value,
                    Err(error) => return ToolCallResult::error(format!("Invalid image data: {}", error)),
                };
                (arg_opt(args, "fileName").unwrap_or("image.png").to_string(), bytes)
            } else {
                return ToolCallResult::error("sourcePath or dataBase64 is required");
            };
            let x = args.get("x").and_then(Value::as_f64);
            let y = args.get("y").and_then(Value::as_f64);
            let width = args.get("width").and_then(Value::as_f64);
            let height = args.get("height").and_then(Value::as_f64);
            match store.add_image(&workspace, board_id, &file_name, &bytes, x, y, width, height) {
                Ok((document, asset, element)) => {
                    emit_whiteboard_mcp_change(app, &workspace, board_id, document.revision, false);
                    ToolCallResult::text(pretty(&json!({
                        "element": element,
                        "asset": asset,
                        "revision": document.revision
                    })))
                }
                Err(error) => ToolCallResult::error(error),
            }
        }
        "whiteboard_add_elements" => {
            let Some(board_id) = arg_str(args, "boardId") else {
                return ToolCallResult::error("boardId is required");
            };
            let Some(elements) = args.get("elements").and_then(Value::as_array).cloned() else {
                return ToolCallResult::error("elements must be an array");
            };
            match store.add_elements(&workspace, board_id, elements) {
                Ok(result) => {
                    emit_whiteboard_mcp_change(app, &workspace, board_id, result.revision, false);
                    ToolCallResult::text(pretty(&result))
                }
                Err(error) => ToolCallResult::error(error),
            }
        }
        "whiteboard_update_elements" => {
            let Some(board_id) = arg_str(args, "boardId") else {
                return ToolCallResult::error("boardId is required");
            };
            let Some(patches) = args.get("patches").and_then(Value::as_array).cloned() else {
                return ToolCallResult::error("patches must be an array");
            };
            match store.update_elements(&workspace, board_id, patches) {
                Ok(result) => {
                    emit_whiteboard_mcp_change(app, &workspace, board_id, result.revision, false);
                    ToolCallResult::text(pretty(&result))
                }
                Err(error) => ToolCallResult::error(error),
            }
        }
        "whiteboard_delete_elements" => {
            let Some(board_id) = arg_str(args, "boardId") else {
                return ToolCallResult::error("boardId is required");
            };
            let Some(ids) = args.get("elementIds").and_then(Value::as_array).map(|entries| {
                entries.iter().filter_map(Value::as_str).map(str::to_string).collect::<Vec<_>>()
            }) else {
                return ToolCallResult::error("elementIds must be an array of strings");
            };
            match store.delete_elements(&workspace, board_id, ids) {
                Ok(result) => {
                    emit_whiteboard_mcp_change(app, &workspace, board_id, result.revision, false);
                    ToolCallResult::text(pretty(&result))
                }
                Err(error) => ToolCallResult::error(error),
            }
        }
        _ => ToolCallResult::error(format!("Unknown whiteboard tool: {}", name)),
    }
}

fn tabs_list(app: &AppHandle) -> ToolCallResult {
    let context = app.state::<NativeContextState>();
    ToolCallResult::text(pretty(&context.tabs()))
}

fn tab_open(app: &AppHandle, args: &Value) -> ToolCallResult {
    let settings = McpSettings::from_config(&app.state::<AppConfig>());
    let Some(kind) = arg_opt(args, "type") else {
        return ToolCallResult::error("type is required");
    };
    if let Err(error) = check_surface_permission(&settings, kind) {
        return ToolCallResult::error(error);
    }
    let context = app.state::<NativeContextState>();
    let workspace = match context.resolve_workspace(arg_opt(args, "workspace")) {
        Ok(value) => value,
        Err(error) => return ToolCallResult::error(error),
    };
    let mut payload = json!({ "workspace": workspace.clone(), "type": kind });
    let description = match kind {
        "terminal" => format!("Opened terminal tab in {}", workspace),
        "agent" => format!("Opened agent tab in {}", workspace),
        "tasks" => format!("Opened Tasks tab in {}", workspace),
        "browser" => {
            if let Some(raw_url) = arg_opt(args, "url") {
                let url = match browser::parse_navigation_url(raw_url) {
                    Ok(value) => value.to_string(),
                    Err(error) => return ToolCallResult::error(error),
                };
                payload["url"] = json!(url.clone());
                format!("Opened browser tab for {}", url)
            } else {
                "Opened browser tab in Monoloth".to_string()
            }
        }
        "whiteboard" => {
            let store = app.state::<WhiteboardsStore>();
            let board = if let Some(board_id) = arg_opt(args, "boardId") {
                match store.get(&workspace, board_id) {
                    Ok(value) => value,
                    Err(error) => return ToolCallResult::error(error),
                }
            } else {
                match store.create(&workspace, None) {
                    Ok(value) => value,
                    Err(error) => return ToolCallResult::error(error),
                }
            };
            payload["boardId"] = json!(board.id.clone());
            format!("Opened whiteboard \"{}\" ({}) in Monoloth", board.name, board.id)
        }
        "diff" | "file" => {
            let Some(raw_path) = arg_str(args, "path") else {
                return ToolCallResult::error("path is required for diff and file tabs");
            };
            let path = match resolve_workspace_path(&workspace, raw_path) {
                Ok(value) => value,
                Err(error) => return ToolCallResult::error(error),
            };
            if kind == "file" && !path.is_file() {
                return ToolCallResult::error(format!("File not found: {}", path.display()));
            }
            payload["path"] = json!(path.to_string_lossy());
            if kind == "diff" {
                format!("Opened git diff for {}", path.display())
            } else {
                format!("Opened file tab for {}", path.display())
            }
        }
        "extension" => {
            let Some(extension_id) = arg_opt(args, "extensionId") else {
                return ToolCallResult::error("extensionId is required for extension tabs");
            };
            payload["extensionId"] = json!(extension_id);
            format!("Opened extension tab {}", extension_id)
        }
        _ => return ToolCallResult::error(format!("Unknown tab type: {}", kind)),
    };
    let _ = app.emit(events::TAB_OPEN, payload);
    ToolCallResult::text(description)
}

fn tab_close(app: &AppHandle, args: &Value) -> ToolCallResult {
    let context = app.state::<NativeContextState>();
    let workspace = match context.resolve_workspace(arg_opt(args, "workspace")) {
        Ok(value) => value,
        Err(error) => return ToolCallResult::error(error),
    };
    let Some(tab_id) = arg_opt(args, "tabId") else {
        return ToolCallResult::error("tabId is required");
    };
    let key = workspace_key(&workspace);
    let Some(tab) = context
        .tabs()
        .into_iter()
        .find(|tab| tab.tab_id == tab_id && workspace_key(&tab.workspace) == key)
    else {
        return ToolCallResult::error(format!("Tab not found: {} (use tabs_list)", tab_id));
    };
    let settings = McpSettings::from_config(&app.state::<AppConfig>());
    if let Err(error) = check_surface_permission(&settings, &tab.tab_type) {
        return ToolCallResult::error(error);
    }
    let _ = app.emit(events::TAB_CLOSE, json!({ "workspace": workspace, "tabId": tab.tab_id.clone() }));
    ToolCallResult::text(format!("Requested close of {} tab \"{}\" ({})", tab.tab_type, tab.title, tab.tab_id))
}

pub async fn call_tool(app: &AppHandle, name: &str, args: &Value) -> ToolCallResult {
    if name.starts_with("terminal_") {
        return terminal_tool(app, name, args).await;
    }
    if name.starts_with("browser_") {
        return browser_tool(app, name, args).await;
    }
    if name.starts_with("tasks_") || name.starts_with("notes_") {
        return tasks_tool(app, name, args);
    }
    if name.starts_with("whiteboards_") || name.starts_with("whiteboard_") {
        return whiteboards_tool(app, name, args);
    }
    if name == "git_open_diff" {
        return git_open_diff(app, args);
    }
    if name == "tabs_list" {
        return tabs_list(app);
    }
    if name == "tab_open" {
        return tab_open(app, args);
    }
    if name == "tab_close" {
        return tab_close(app, args);
    }
    ToolCallResult::error(format!("Unknown tool: {}", name))
}
