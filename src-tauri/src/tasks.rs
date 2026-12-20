use parking_lot::Mutex;
use serde::{Deserialize, Serialize};
use std::collections::HashMap;
use std::fs;
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicUsize, Ordering};

const MAX_LISTS: usize = 200;
const MAX_NOTES: usize = 200;
const MAX_ITEMS_PER_LIST: usize = 1000;
const MAX_TITLE_CHARS: usize = 200;
const MAX_ITEM_CHARS: usize = 4000;
const MAX_NOTE_BODY_CHARS: usize = 200_000;

static TEMP_COUNTER: AtomicUsize = AtomicUsize::new(0);

#[derive(Debug, Clone, Serialize, Deserialize, Default, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct TaskItem {
    pub id: String,
    pub text: String,
    pub done: bool,
    pub created_at: i64,
    pub updated_at: i64,
}

#[derive(Debug, Clone, Serialize, Deserialize, Default, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct TaskList {
    pub id: String,
    pub title: String,
    pub items: Vec<TaskItem>,
}

#[derive(Debug, Clone, Serialize, Deserialize, Default, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct TaskNote {
    pub id: String,
    pub title: String,
    pub body: String,
    pub updated_at: i64,
}

#[derive(Debug, Clone, Serialize, Deserialize, Default, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct TaskBoard {
    pub lists: Vec<TaskList>,
    pub notes: Vec<TaskNote>,
}

#[derive(Debug, Clone, Serialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct SavedNote {
    pub board: TaskBoard,
    pub note_id: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
struct WorkspaceRecord {
    root: String,
    board: TaskBoard,
}

fn store_version() -> u32 {
    1
}

#[derive(Debug, Clone, Serialize, Deserialize)]
struct StoreFile {
    #[serde(default = "store_version")]
    version: u32,
    #[serde(default)]
    boards: HashMap<String, WorkspaceRecord>,
}

impl Default for StoreFile {
    fn default() -> Self {
        Self {
            version: store_version(),
            boards: HashMap::new(),
        }
    }
}

pub struct TasksStore {
    path: PathBuf,
    lock: Mutex<()>,
}

fn now_ms() -> i64 {
    std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .map(|duration| duration.as_millis() as i64)
        .unwrap_or(0)
}

fn new_id(prefix: &str) -> String {
    format!("{}{:08x}", prefix, rand::random::<u32>())
}

fn unique_id(prefix: &str, exists: impl Fn(&str) -> bool) -> String {
    for _ in 0..16 {
        let id = new_id(prefix);
        if !exists(&id) {
            return id;
        }
    }
    format!("{}{}", prefix, now_ms())
}

pub fn workspace_key(root: &str) -> String {
    let trimmed = root.trim().trim_end_matches(|ch| ch == '/' || ch == '\\');
    let slashed = trimmed.replace('\\', "/");
    #[cfg(windows)]
    {
        slashed.to_lowercase()
    }
    #[cfg(not(windows))]
    {
        slashed
    }
}

fn validate_title(raw: &str, label: &str) -> Result<String, String> {
    let title = raw.trim();
    if title.is_empty() {
        return Err(format!("{} cannot be empty", label));
    }
    if title.chars().count() > MAX_TITLE_CHARS {
        return Err(format!("{} must be at most {} characters", label, MAX_TITLE_CHARS));
    }
    Ok(title.to_string())
}

fn validate_note_title(raw: &str) -> Result<String, String> {
    let title = raw.trim();
    if title.chars().count() > MAX_TITLE_CHARS {
        return Err(format!("Note title must be at most {} characters", MAX_TITLE_CHARS));
    }
    Ok(title.to_string())
}

fn validate_item_text(raw: &str) -> Result<String, String> {
    let text = raw.trim();
    if text.is_empty() {
        return Err("Task text cannot be empty".into());
    }
    if text.chars().count() > MAX_ITEM_CHARS {
        return Err(format!("Task text must be at most {} characters", MAX_ITEM_CHARS));
    }
    Ok(text.to_string())
}

fn validate_note_body(raw: &str) -> Result<String, String> {
    if raw.chars().count() > MAX_NOTE_BODY_CHARS {
        return Err(format!("Note body must be at most {} characters", MAX_NOTE_BODY_CHARS));
    }
    Ok(raw.to_string())
}

fn atomic_write_json<T: Serialize>(path: &Path, value: &T) -> Result<(), String> {
    let bytes = serde_json::to_vec(value).map_err(|error| format!("Cannot encode task storage: {}", error))?;
    if let Some(parent) = path.parent() {
        fs::create_dir_all(parent).map_err(|error| format!("Cannot create task storage folder: {}", error))?;
    }
    let file_name = path.file_name().and_then(|name| name.to_str()).unwrap_or("tasks.json");
    let suffix = format!("{}-{}", std::process::id(), TEMP_COUNTER.fetch_add(1, Ordering::SeqCst));
    let temp = path.with_file_name(format!(".{}.{}.tmp", file_name, suffix));
    let backup = path.with_file_name(format!(".{}.{}.bak", file_name, suffix));
    fs::write(&temp, bytes).map_err(|error| format!("Cannot write task storage: {}", error))?;
    let had_old = path.exists();
    if had_old {
        if let Err(error) = fs::rename(path, &backup) {
            let _ = fs::remove_file(&temp);
            return Err(format!("Cannot update task storage: {}", error));
        }
    }
    if let Err(error) = fs::rename(&temp, path) {
        let _ = fs::remove_file(&temp);
        if had_old {
            let _ = fs::rename(&backup, path);
        }
        return Err(format!("Cannot update task storage: {}", error));
    }
    if had_old {
        let _ = fs::remove_file(&backup);
    }
    Ok(())
}

impl TasksStore {
    pub fn new() -> Self {
        Self::with_path(crate::config::config_dir().join("tasks.json"))
    }

    pub fn with_path(path: PathBuf) -> Self {
        Self {
            path,
            lock: Mutex::new(()),
        }
    }

    pub fn path(&self) -> &Path {
        &self.path
    }

    fn corrupt_error(&self, error: impl std::fmt::Display) -> String {
        format!("Task storage is corrupt ({}): {}", self.path.display(), error)
    }

    fn load(&self) -> Result<StoreFile, String> {
        match fs::read(&self.path) {
            Ok(bytes) => serde_json::from_slice::<StoreFile>(&bytes).map_err(|error| self.corrupt_error(error)),
            Err(error) if error.kind() == std::io::ErrorKind::NotFound => Ok(StoreFile::default()),
            Err(error) => Err(format!("Cannot read task storage ({}): {}", self.path.display(), error)),
        }
    }

    fn mutate<F>(&self, root: &str, action: F) -> Result<TaskBoard, String>
    where
        F: FnOnce(&mut TaskBoard) -> Result<(), String>,
    {
        let _guard = self.lock.lock();
        let mut store = self.load()?;
        let key = workspace_key(root);
        let record = store.boards.entry(key).or_insert_with(|| WorkspaceRecord {
            root: root.to_string(),
            board: TaskBoard::default(),
        });
        action(&mut record.board)?;
        let board = record.board.clone();
        atomic_write_json(&self.path, &store)?;
        Ok(board)
    }

    pub fn get_board(&self, root: &str) -> Result<TaskBoard, String> {
        let _guard = self.lock.lock();
        let store = self.load()?;
        Ok(store.boards.get(&workspace_key(root)).map(|record| record.board.clone()).unwrap_or_default())
    }

    pub fn create_list(&self, root: &str, title: &str) -> Result<TaskBoard, String> {
        let title = validate_title(title, "Todo list title")?;
        self.mutate(root, |board| {
            if board.lists.len() >= MAX_LISTS {
                return Err(format!("A board can have at most {} todo lists", MAX_LISTS));
            }
            let id = unique_id("l_", |id| board.lists.iter().any(|list| list.id == id));
            board.lists.push(TaskList { id, title, items: Vec::new() });
            Ok(())
        })
    }

    pub fn rename_list(&self, root: &str, list_id: &str, title: &str) -> Result<TaskBoard, String> {
        let title = validate_title(title, "Todo list title")?;
        self.mutate(root, |board| {
            let list = board.lists.iter_mut().find(|list| list.id == list_id)
                .ok_or_else(|| format!("Todo list not found: {}", list_id))?;
            list.title = title;
            Ok(())
        })
    }

    pub fn delete_list(&self, root: &str, list_id: &str) -> Result<TaskBoard, String> {
        self.mutate(root, |board| {
            let before = board.lists.len();
            board.lists.retain(|list| list.id != list_id);
            if board.lists.len() == before {
                return Err(format!("Todo list not found: {}", list_id));
            }
            Ok(())
        })
    }

    pub fn add_item(&self, root: &str, list_id: &str, text: &str) -> Result<TaskBoard, String> {
        let text = validate_item_text(text)?;
        self.mutate(root, |board| {
            let list_index = board.lists.iter().position(|list| list.id == list_id)
                .ok_or_else(|| format!("Todo list not found: {}", list_id))?;
            if board.lists[list_index].items.len() >= MAX_ITEMS_PER_LIST {
                return Err(format!("A todo list can have at most {} items", MAX_ITEMS_PER_LIST));
            }
            let id = unique_id("i_", |id| board.lists.iter().any(|list| list.items.iter().any(|item| item.id == id)));
            let stamp = now_ms();
            board.lists[list_index].items.push(TaskItem { id, text, done: false, created_at: stamp, updated_at: stamp });
            Ok(())
        })
    }

    pub fn update_item(&self, root: &str, item_id: &str, text: Option<&str>, done: Option<bool>) -> Result<TaskBoard, String> {
        let text = match text {
            Some(value) => Some(validate_item_text(value)?),
            None => None,
        };
        if text.is_none() && done.is_none() {
            return Err("No task changes supplied".into());
        }
        self.mutate(root, |board| {
            for list in &mut board.lists {
                if let Some(item) = list.items.iter_mut().find(|item| item.id == item_id) {
                    if let Some(value) = text {
                        item.text = value;
                    }
                    if let Some(value) = done {
                        item.done = value;
                    }
                    item.updated_at = now_ms();
                    return Ok(());
                }
            }
            Err(format!("Task not found: {}", item_id))
        })
    }

    pub fn delete_item(&self, root: &str, item_id: &str) -> Result<TaskBoard, String> {
        self.mutate(root, |board| {
            for list in &mut board.lists {
                let before = list.items.len();
                list.items.retain(|item| item.id != item_id);
                if list.items.len() != before {
                    return Ok(());
                }
            }
            Err(format!("Task not found: {}", item_id))
        })
    }

    pub fn save_note(&self, root: &str, note_id: Option<&str>, title: &str, body: &str) -> Result<SavedNote, String> {
        let title = validate_note_title(title)?;
        let body = validate_note_body(body)?;
        let mut saved_id = String::new();
        let board = self.mutate(root, |board| {
            if let Some(id) = note_id {
                let note = board.notes.iter_mut().find(|note| note.id == id)
                    .ok_or_else(|| format!("Note not found: {}", id))?;
                note.title = title.clone();
                note.body = body.clone();
                note.updated_at = now_ms();
                saved_id = id.to_string();
                return Ok(());
            }
            if board.notes.len() >= MAX_NOTES {
                return Err(format!("A board can have at most {} notes", MAX_NOTES));
            }
            let id = unique_id("n_", |id| board.notes.iter().any(|note| note.id == id));
            board.notes.push(TaskNote {
                id: id.clone(),
                title: title.clone(),
                body: body.clone(),
                updated_at: now_ms(),
            });
            saved_id = id;
            Ok(())
        })?;
        Ok(SavedNote { board, note_id: saved_id })
    }

    pub fn update_note(&self, root: &str, note_id: &str, title: Option<&str>, body: Option<&str>) -> Result<TaskBoard, String> {
        let title = match title {
            Some(value) => Some(validate_note_title(value)?),
            None => None,
        };
        let body = match body {
            Some(value) => Some(validate_note_body(value)?),
            None => None,
        };
        if title.is_none() && body.is_none() {
            return Err("No note changes supplied".into());
        }
        self.mutate(root, |board| {
            let note = board.notes.iter_mut().find(|note| note.id == note_id)
                .ok_or_else(|| format!("Note not found: {}", note_id))?;
            if let Some(value) = title {
                note.title = value;
            }
            if let Some(value) = body {
                note.body = value;
            }
            note.updated_at = now_ms();
            Ok(())
        })
    }

    pub fn delete_note(&self, root: &str, note_id: &str) -> Result<TaskBoard, String> {
        self.mutate(root, |board| {
            let before = board.notes.len();
            board.notes.retain(|note| note.id != note_id);
            if board.notes.len() == before {
                return Err(format!("Note not found: {}", note_id));
            }
            Ok(())
        })
    }

    pub fn reset(&self) -> Result<(), String> {
        let _guard = self.lock.lock();
        if !self.path.exists() {
            return Ok(());
        }
        let stamp = now_ms();
        let mut backup = self.path.with_file_name(format!("tasks.corrupt-{}.json", stamp));
        let mut counter = 1;
        while backup.exists() {
            backup = self.path.with_file_name(format!("tasks.corrupt-{}-{}.json", stamp, counter));
            counter += 1;
        }
        fs::rename(&self.path, &backup)
            .map_err(|error| format!("Cannot back up corrupt task storage: {}", error))?;
        Ok(())
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn temp_store() -> (TasksStore, PathBuf) {
        let dir = std::env::temp_dir().join(format!("monoloth_tasks_test_{}", rand::random::<u32>()));
        fs::create_dir_all(&dir).unwrap();
        let store = TasksStore::with_path(dir.join("tasks.json"));
        (store, dir)
    }

    #[test]
    fn missing_board_loads_empty_without_creating_file() {
        let (store, dir) = temp_store();
        let board = store.get_board("C:\\code\\demo").unwrap();
        assert!(board.lists.is_empty());
        assert!(board.notes.is_empty());
        assert!(!store.path().exists());
        let _ = fs::remove_dir_all(dir);
    }

    #[test]
    fn lists_and_items_roundtrip() {
        let (store, dir) = temp_store();
        let root = "C:\\code\\demo";
        let board = store.create_list(root, "  To do  ").unwrap();
        let list_id = board.lists[0].id.clone();
        assert_eq!(board.lists[0].title, "To do");
        let board = store.add_item(root, &list_id, "Fix login").unwrap();
        let item_id = board.lists[0].items[0].id.clone();
        let board = store.update_item(root, &item_id, Some("Fix redirect"), Some(true)).unwrap();
        assert_eq!(board.lists[0].items[0].text, "Fix redirect");
        assert!(board.lists[0].items[0].done);
        let reloaded = store.get_board(root).unwrap();
        assert_eq!(reloaded, board);
        assert_eq!(store.rename_list(root, &list_id, "Today").unwrap().lists[0].title, "Today");
        let board = store.delete_item(root, &item_id).unwrap();
        assert!(board.lists[0].items.is_empty());
        let board = store.delete_list(root, &list_id).unwrap();
        assert!(board.lists.is_empty());
        let _ = fs::remove_dir_all(dir);
    }

    #[test]
    fn notes_create_update_and_delete() {
        let (store, dir) = temp_store();
        let root = "/home/user/demo";
        let saved = store.save_note(root, None, "Deploy", "Step one").unwrap();
        assert_eq!(saved.board.notes.len(), 1);
        let note_id = saved.note_id.clone();
        let updated = store.save_note(root, Some(&note_id), "Deploy", "Step one\nStep two").unwrap();
        assert_eq!(updated.board.notes[0].body, "Step one\nStep two");
        assert_eq!(updated.note_id, note_id);
        let updated = store.update_note(root, &note_id, Some("Deploy v2"), None).unwrap();
        assert_eq!(updated.notes[0].title, "Deploy v2");
        assert_eq!(updated.notes[0].body, "Step one\nStep two");
        let board = store.delete_note(root, &note_id).unwrap();
        assert!(board.notes.is_empty());
        let _ = fs::remove_dir_all(dir);
    }

    #[test]
    fn validation_and_limits_are_enforced() {
        let (store, dir) = temp_store();
        let root = "C:\\code\\demo";
        assert!(store.create_list(root, "   ").is_err());
        assert!(store.create_list(root, &"a".repeat(MAX_TITLE_CHARS + 1)).is_err());
        let board = store.create_list(root, "List").unwrap();
        let list_id = board.lists[0].id.clone();
        assert!(store.add_item(root, &list_id, " ").is_err());
        assert!(store.add_item(root, &list_id, &"x".repeat(MAX_ITEM_CHARS + 1)).is_err());
        assert!(store.save_note(root, None, "", &"x".repeat(MAX_NOTE_BODY_CHARS + 1)).is_err());
        assert!(store.update_item(root, "missing", None, Some(true)).is_err());
        assert!(store.update_item(root, "missing", None, None).is_err());
        let _ = fs::remove_dir_all(dir);
    }

    #[test]
    fn corrupt_file_refuses_mutations_and_reset_backs_it_up() {
        let (store, dir) = temp_store();
        fs::write(store.path(), b"{ not json").unwrap();
        let root = "C:\\code\\demo";
        let error = store.get_board(root).unwrap_err();
        assert!(error.contains("Task storage is corrupt"));
        assert!(error.contains("tasks.json"));
        assert!(store.create_list(root, "List").is_err());
        store.reset().unwrap();
        assert!(!store.path().exists());
        let backups: Vec<PathBuf> = fs::read_dir(&dir).unwrap()
            .filter_map(|entry| entry.ok().map(|entry| entry.path()))
            .filter(|path| path.file_name().and_then(|name| name.to_str()).map(|name| name.starts_with("tasks.corrupt-")).unwrap_or(false))
            .collect();
        assert_eq!(backups.len(), 1);
        assert_eq!(fs::read_to_string(&backups[0]).unwrap(), "{ not json");
        assert!(store.get_board(root).unwrap().lists.is_empty());
        let _ = fs::remove_dir_all(dir);
    }

    #[test]
    fn workspaces_are_isolated_and_trailing_separators_normalize() {
        let (store, dir) = temp_store();
        store.create_list("C:\\code\\one", "One").unwrap();
        store.create_list("C:\\code\\two", "Two").unwrap();
        let first = store.get_board("C:\\code\\one\\").unwrap();
        assert_eq!(first.lists.len(), 1);
        assert_eq!(first.lists[0].title, "One");
        let second = store.get_board("C:\\code\\two").unwrap();
        assert_eq!(second.lists[0].title, "Two");
        let _ = fs::remove_dir_all(dir);
    }
}
