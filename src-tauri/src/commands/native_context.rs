use tauri::State;

use crate::browser::BrowserState;
use crate::native_context::{NativeContextSnapshot, NativeContextState};

#[tauri::command]
pub fn sync_native_state(
    state: State<NativeContextState>,
    browser: State<BrowserState>,
    snapshot: NativeContextSnapshot,
) -> Result<(), String> {
    state.apply(snapshot, &browser);
    Ok(())
}
