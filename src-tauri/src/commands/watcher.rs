use notify::{Config, RecommendedWatcher, RecursiveMode, Watcher};
use std::ffi::OsStr;
use std::path::PathBuf;
use std::sync::Mutex;
use tauri::{AppHandle, Emitter, State};

pub struct TreeWatcher {
    current: Mutex<Option<(Vec<PathBuf>, bool, RecommendedWatcher)>>,
}

impl TreeWatcher {
    pub fn new() -> Self {
        Self {
            current: Mutex::new(None),
        }
    }
}

#[tauri::command]
pub fn watch_tree(
    app: AppHandle,
    watcher: State<'_, TreeWatcher>,
    paths: Vec<String>,
    recursive: bool,
) -> Result<(), String> {
    let mut next_paths: Vec<PathBuf> = paths
        .into_iter()
        .map(PathBuf::from)
        .filter(|path| path.is_dir())
        .collect();
    next_paths.sort();
    next_paths.dedup();

    let mut current = watcher
        .current
        .lock()
        .map_err(|_| "Watcher lock poisoned".to_string())?;
    if current
        .as_ref()
        .is_some_and(|(paths, current_recursive, _)| {
            paths == &next_paths && *current_recursive == recursive
        })
    {
        return Ok(());
    }

    let handle = app.clone();
    let mut next = RecommendedWatcher::new(
        move |event: notify::Result<notify::Event>| {
            let Ok(event) = event else {
                return;
            };
            if matches!(event.kind, notify::EventKind::Access(_)) {
                return;
            }
            let only_git = !event.paths.is_empty()
                && event
                    .paths
                    .iter()
                    .all(|path| path.components().any(|part| part.as_os_str() == OsStr::new(".git")));
            if only_git {
                return;
            }
            let _ = handle.emit("fs-change", ());
        },
        Config::default(),
    )
    .map_err(|error| error.to_string())?;

    for path in &next_paths {
        let mode = if recursive {
            RecursiveMode::Recursive
        } else {
            RecursiveMode::NonRecursive
        };
        next.watch(path, mode)
            .map_err(|error| error.to_string())?;
    }

    *current = Some((next_paths, recursive, next));
    Ok(())
}
