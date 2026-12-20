use serde::Serialize;
use tauri::{AppHandle, Emitter, State};

use crate::events;
use crate::tasks::{SavedNote, TaskBoard, TasksStore};

#[derive(Clone, Serialize)]
struct TasksChange {
    workspace: String,
}

fn emit_change(app: &AppHandle, workspace: &str) {
    let _ = app.emit(events::TASKS_CHANGE, TasksChange { workspace: workspace.to_string() });
}

#[tauri::command]
pub fn get_task_board(store: State<TasksStore>, workspace: String) -> Result<TaskBoard, String> {
    store.get_board(&workspace)
}

#[tauri::command]
pub fn create_task_list(app: AppHandle, store: State<TasksStore>, workspace: String, title: String) -> Result<TaskBoard, String> {
    let board = store.create_list(&workspace, &title)?;
    emit_change(&app, &workspace);
    Ok(board)
}

#[tauri::command]
pub fn rename_task_list(app: AppHandle, store: State<TasksStore>, workspace: String, list_id: String, title: String) -> Result<TaskBoard, String> {
    let board = store.rename_list(&workspace, &list_id, &title)?;
    emit_change(&app, &workspace);
    Ok(board)
}

#[tauri::command]
pub fn delete_task_list(app: AppHandle, store: State<TasksStore>, workspace: String, list_id: String) -> Result<TaskBoard, String> {
    let board = store.delete_list(&workspace, &list_id)?;
    emit_change(&app, &workspace);
    Ok(board)
}

#[tauri::command]
pub fn add_task_item(app: AppHandle, store: State<TasksStore>, workspace: String, list_id: String, text: String) -> Result<TaskBoard, String> {
    let board = store.add_item(&workspace, &list_id, &text)?;
    emit_change(&app, &workspace);
    Ok(board)
}

#[tauri::command]
pub fn update_task_item(app: AppHandle, store: State<TasksStore>, workspace: String, item_id: String, text: Option<String>, done: Option<bool>) -> Result<TaskBoard, String> {
    let board = store.update_item(&workspace, &item_id, text.as_deref(), done)?;
    emit_change(&app, &workspace);
    Ok(board)
}

#[tauri::command]
pub fn delete_task_item(app: AppHandle, store: State<TasksStore>, workspace: String, item_id: String) -> Result<TaskBoard, String> {
    let board = store.delete_item(&workspace, &item_id)?;
    emit_change(&app, &workspace);
    Ok(board)
}

#[tauri::command]
pub fn save_task_note(app: AppHandle, store: State<TasksStore>, workspace: String, note_id: Option<String>, title: String, body: String) -> Result<SavedNote, String> {
    let saved = store.save_note(&workspace, note_id.as_deref(), &title, &body)?;
    emit_change(&app, &workspace);
    Ok(saved)
}

#[tauri::command]
pub fn update_task_note(app: AppHandle, store: State<TasksStore>, workspace: String, note_id: String, title: Option<String>, body: Option<String>) -> Result<TaskBoard, String> {
    let board = store.update_note(&workspace, &note_id, title.as_deref(), body.as_deref())?;
    emit_change(&app, &workspace);
    Ok(board)
}

#[tauri::command]
pub fn delete_task_note(app: AppHandle, store: State<TasksStore>, workspace: String, note_id: String) -> Result<TaskBoard, String> {
    let board = store.delete_note(&workspace, &note_id)?;
    emit_change(&app, &workspace);
    Ok(board)
}

#[tauri::command]
pub fn reset_task_storage(store: State<TasksStore>) -> Result<(), String> {
    store.reset()
}
