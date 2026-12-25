use base64::Engine as _;
use serde_json::json;
use tauri::{AppHandle, Emitter, State};

use crate::events;
use crate::whiteboards::{
    WhiteboardAsset, WhiteboardAssetData, WhiteboardCommit, WhiteboardDocument, WhiteboardsStore, WhiteboardSummary,
};

#[derive(serde::Serialize)]
#[serde(rename_all = "camelCase")]
pub struct WhiteboardImportResult {
    pub document: WhiteboardDocument,
    pub asset: WhiteboardAsset,
}

fn emit_change(app: &AppHandle, workspace: &str, board_id: &str, revision: u64, deleted: bool) {
    let _ = app.emit(
        events::WHITEBOARDS_CHANGE,
        json!({
            "workspace": workspace,
            "boardId": board_id,
            "revision": revision,
            "source": "ui",
            "deleted": deleted
        }),
    );
}

#[tauri::command]
pub fn whiteboards_list(store: State<WhiteboardsStore>, workspace: String) -> Result<Vec<WhiteboardSummary>, String> {
    store.list(&workspace)
}

#[tauri::command]
pub fn get_whiteboard(store: State<WhiteboardsStore>, workspace: String, board_id: String) -> Result<WhiteboardDocument, String> {
    store.get(&workspace, &board_id)
}

#[tauri::command]
pub fn create_whiteboard(
    app: AppHandle,
    store: State<WhiteboardsStore>,
    workspace: String,
    name: Option<String>,
) -> Result<WhiteboardDocument, String> {
    let document = store.create(&workspace, name.as_deref())?;
    emit_change(&app, &workspace, &document.id, document.revision, false);
    Ok(document)
}

#[tauri::command]
pub fn rename_whiteboard(
    app: AppHandle,
    store: State<WhiteboardsStore>,
    workspace: String,
    board_id: String,
    name: String,
) -> Result<WhiteboardSummary, String> {
    let summary = store.rename(&workspace, &board_id, &name)?;
    emit_change(&app, &workspace, &board_id, summary.revision, false);
    Ok(summary)
}

#[tauri::command]
pub fn duplicate_whiteboard(
    app: AppHandle,
    store: State<WhiteboardsStore>,
    workspace: String,
    board_id: String,
) -> Result<WhiteboardDocument, String> {
    let document = store.duplicate(&workspace, &board_id)?;
    emit_change(&app, &workspace, &document.id, document.revision, false);
    Ok(document)
}

#[tauri::command]
pub fn delete_whiteboard(
    app: AppHandle,
    store: State<WhiteboardsStore>,
    workspace: String,
    board_id: String,
) -> Result<(), String> {
    store.delete(&workspace, &board_id)?;
    emit_change(&app, &workspace, &board_id, 0, true);
    Ok(())
}

#[tauri::command]
pub fn commit_whiteboard(
    app: AppHandle,
    store: State<WhiteboardsStore>,
    workspace: String,
    board_id: String,
    commit: WhiteboardCommit,
) -> Result<WhiteboardDocument, String> {
    let document = store.commit(&workspace, &board_id, &commit)?;
    emit_change(&app, &workspace, &board_id, document.revision, false);
    Ok(document)
}

#[tauri::command]
pub fn import_whiteboard_asset(
    app: AppHandle,
    store: State<WhiteboardsStore>,
    workspace: String,
    board_id: String,
    file_name: String,
    data_base64: String,
) -> Result<WhiteboardImportResult, String> {
    let bytes = base64::engine::general_purpose::STANDARD
        .decode(&data_base64)
        .map_err(|error| format!("Invalid image data: {}", error))?;
    let (document, asset) = store.import_asset_bytes(&workspace, &board_id, &file_name, &bytes)?;
    emit_change(&app, &workspace, &board_id, document.revision, false);
    Ok(WhiteboardImportResult { document, asset })
}

#[tauri::command]
pub fn import_whiteboard_asset_from_path(
    app: AppHandle,
    store: State<WhiteboardsStore>,
    workspace: String,
    board_id: String,
    source_path: String,
) -> Result<WhiteboardImportResult, String> {
    let (document, asset) = store.import_asset_path(&workspace, &board_id, &source_path)?;
    emit_change(&app, &workspace, &board_id, document.revision, false);
    Ok(WhiteboardImportResult { document, asset })
}

#[tauri::command]
pub fn read_whiteboard_asset(
    store: State<WhiteboardsStore>,
    workspace: String,
    board_id: String,
    asset_id: String,
) -> Result<WhiteboardAssetData, String> {
    store.read_asset(&workspace, &board_id, &asset_id)
}

#[tauri::command]
pub fn write_export_file(path: String, data_base64: String) -> Result<(), String> {
    crate::whiteboards::write_export_bytes(&path, &data_base64)
}
