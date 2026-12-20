use crate::terminal_output::{OutputBuffer, TerminalOutput};
use parking_lot::Mutex;
use portable_pty::{CommandBuilder, PtySize, PtySystem};
use std::collections::HashMap;
use std::io::Write;
use std::process::Child;
use std::sync::{Arc, OnceLock};
use std::thread;
use tauri::Emitter;
use serde::Serialize;

#[derive(Serialize, Clone)]
#[serde(rename_all = "camelCase")]
struct PtyOutput {
    data: String,
    eof: bool,
    session_id: String,
    generation: u64,
}

struct PtySession {
    writer: Arc<Mutex<Box<dyn Write + Send>>>,
    resizer: Option<Arc<Mutex<Box<dyn portable_pty::MasterPty + Send>>>>,
    child: Box<dyn portable_pty::ChildKiller + Send>,
    read_thread: Option<thread::JoinHandle<()>>,
}

#[derive(Clone)]
pub struct PtyManager {
    sessions: Arc<Mutex<HashMap<String, PtySession>>>,
    parallel_children: Arc<Mutex<HashMap<String, Child>>>,
    app_handle: Arc<OnceLock<tauri::AppHandle>>,
    session_generation: Arc<Mutex<HashMap<String, u64>>>,
    outputs: Arc<Mutex<HashMap<String, Arc<Mutex<OutputBuffer>>>>>,
}

impl PtyManager {
    pub fn new() -> Self {
        Self {
            sessions: Arc::new(Mutex::new(HashMap::new())),
            parallel_children: Arc::new(Mutex::new(HashMap::new())),
            app_handle: Arc::new(OnceLock::new()),
            session_generation: Arc::new(Mutex::new(HashMap::new())),
            outputs: Arc::new(Mutex::new(HashMap::new())),
        }
    }

    pub fn set_app_handle(&self, handle: tauri::AppHandle) {
        let _ = self.app_handle.set(handle);
    }

    pub fn spawn(&self, session_id: &str, command: &str, args: &[&str], cwd: &str, cols: u16, rows: u16) -> Result<u64, String> {
        self.terminate(session_id);

        let pty_system = portable_pty::NativePtySystem::default();
        let pair = pty_system
            .openpty(portable_pty::PtySize {
                rows,
                cols,
                pixel_width: 0,
                pixel_height: 0,
            })
            .map_err(|e| format!("Failed to open PTY: {}", e))?;

        let mut cmd = CommandBuilder::new(command);
        for arg in args {
            cmd.arg(arg);
        }
        cmd.cwd(cwd);
        cmd.env("COLUMNS", cols.to_string());
        cmd.env("LINES", rows.to_string());

        let child = pair
            .slave
            .spawn_command(cmd)
            .map_err(|e| format!("Failed to spawn command: {}", e))?;

        let reader = pair
            .master
            .try_clone_reader()
            .map_err(|e| format!("Failed to clone reader: {}", e))?;

        let writer = pair
            .master
            .take_writer()
            .map_err(|e| format!("Failed to get writer: {}", e))?;

        let gen = {
            let mut gens = self.session_generation.lock();
            let g = gens.entry(session_id.to_string()).or_insert(0);
            *g += 1;
            *g
        };

        let buffer = Arc::new(Mutex::new(OutputBuffer::new(cols, rows)));
        self.outputs.lock().insert(session_id.to_string(), buffer.clone());

        let app_ref = self.app_handle.clone();
        let sid = session_id.to_string();
        let read_handle = thread::spawn(move || {
            Self::read_loop(app_ref, reader, sid, gen, buffer);
        });

        let session = PtySession {
            writer: Arc::new(Mutex::new(writer)),
            resizer: Some(Arc::new(Mutex::new(pair.master))),
            child,
            read_thread: Some(read_handle),
        };

        self.sessions.lock().insert(session_id.to_string(), session);

        Ok(gen)
    }

    fn emit_output(
        app_handle: &Arc<OnceLock<tauri::AppHandle>>,
        data: String,
        eof: bool,
        session_id: &str,
        generation: u64,
    ) {
        if let Some(handle) = app_handle.get() {
            let _ = handle.emit(
                "pty-output",
                PtyOutput {
                    data,
                    eof,
                    session_id: session_id.to_string(),
                    generation,
                },
            );
        }
    }

    fn read_loop(
        app_handle: Arc<OnceLock<tauri::AppHandle>>,
        mut reader: Box<dyn std::io::Read + Send>,
        session_id: String,
        generation: u64,
        buffer: Arc<Mutex<OutputBuffer>>,
    ) {
        let mut buf = [0u8; 8192];
        let mut leftover = Vec::new();
        loop {
            match reader.read(&mut buf) {
                Ok(0) => {
                    Self::flush_leftover(&app_handle, &mut leftover, &session_id, generation, &buffer);
                    buffer.lock().mark_exited();
                    Self::emit_output(&app_handle, String::new(), true, &session_id, generation);
                    break;
                }
                Ok(n) => {
                    let mut data = Vec::with_capacity(leftover.len() + n);
                    data.append(&mut leftover);
                    data.extend_from_slice(&buf[..n]);
                    let mut emit_buf = Vec::new();
                    Self::decode_chunk(&data, &mut leftover, &mut emit_buf);
                    if !emit_buf.is_empty() {
                        let output = String::from_utf8_lossy(&emit_buf).to_string();
                        buffer.lock().push(&output);
                        Self::emit_output(&app_handle, output, false, &session_id, generation);
                    }
                }
                Err(_) => {
                    Self::flush_leftover(&app_handle, &mut leftover, &session_id, generation, &buffer);
                    buffer.lock().mark_exited();
                    Self::emit_output(&app_handle, String::new(), true, &session_id, generation);
                    break;
                }
            }
        }
    }

    fn decode_chunk(data: &[u8], leftover: &mut Vec<u8>, emit_buf: &mut Vec<u8>) {
        let mut current = data;
        loop {
            match std::str::from_utf8(current) {
                Ok(s) => {
                    emit_buf.extend_from_slice(s.as_bytes());
                    break;
                }
                Err(e) => {
                    let valid_up_to = e.valid_up_to();
                    if valid_up_to > 0 {
                        emit_buf.extend_from_slice(&current[..valid_up_to]);
                    }
                    if let Some(error_len) = e.error_len() {
                        emit_buf.extend_from_slice("�".as_bytes());
                        current = &current[valid_up_to + error_len..];
                    } else {
                        *leftover = current[valid_up_to..].to_vec();
                        break;
                    }
                }
            }
        }
    }

    fn flush_leftover(
        app_handle: &Arc<OnceLock<tauri::AppHandle>>,
        leftover: &mut Vec<u8>,
        session_id: &str,
        generation: u64,
        buffer: &Arc<Mutex<OutputBuffer>>,
    ) {
        if leftover.is_empty() {
            return;
        }
        let output = String::from_utf8_lossy(leftover).to_string();
        leftover.clear();
        buffer.lock().push(&output);
        Self::emit_output(app_handle, output, false, session_id, generation);
    }

    pub fn write_input(&self, session_id: &str, data: &str) -> Result<(), String> {
        let writer = {
            let sessions = self.sessions.lock();
            sessions
                .get(session_id)
                .map(|s| s.writer.clone())
                .ok_or_else(|| format!("No PTY session: {}", session_id))?
        };
        let mut writer = writer.lock();
        writer
            .write_all(data.as_bytes())
            .map_err(|e| format!("Failed to write: {}", e))?;
        writer
            .flush()
            .map_err(|e| format!("Failed to flush: {}", e))?;
        Ok(())
    }

    pub fn resize(&self, session_id: &str, cols: u16, rows: u16) -> Result<(), String> {
        let resizer = {
            let sessions = self.sessions.lock();
            sessions
                .get(session_id)
                .and_then(|s| s.resizer.clone())
                .ok_or_else(|| format!("No PTY session: {}", session_id))?
        };
        let resizer = resizer.lock();
        resizer
            .resize(PtySize {
                rows,
                cols,
                pixel_width: 0,
                pixel_height: 0,
            })
            .map_err(|e| format!("Failed to resize: {}", e))?;
        if let Some(buffer) = self.outputs.lock().get(session_id) {
            buffer.lock().set_size(cols, rows);
        }
        Ok(())
    }

    pub fn read_output(&self, session_id: &str, max_chars: Option<usize>) -> Option<TerminalOutput> {
        let buffer = self.outputs.lock().get(session_id)?.clone();
        let output = buffer.lock().snapshot(max_chars);
        Some(output)
    }

    pub fn output_size(&self, session_id: &str) -> Option<(u16, u16)> {
        let buffer = self.outputs.lock().get(session_id)?.clone();
        let snapshot = buffer.lock().snapshot(None);
        Some((snapshot.cols, snapshot.rows))
    }

    pub fn terminal_exited(&self, session_id: &str) -> Option<bool> {
        let buffer = self.outputs.lock().get(session_id)?.clone();
        let exited = buffer.lock().snapshot(None).exited;
        Some(exited)
    }

    pub fn terminate(&self, session_id: &str) {
        let session = {
            let mut sessions = self.sessions.lock();
            sessions.remove(session_id)
        };
        self.outputs.lock().remove(session_id);

        if let Some(mut s) = session {
            let _ = s.child.kill();
            drop(s.writer);
            s.resizer = None;
            // Do not join here: PTY reader backends can stay blocked briefly after kill.
            let _ = s.read_thread.take();
        }

        self.kill_parallel_by_prefix(&format!("parallel-{}-", session_id));
        self.terminate_by_prefix(&format!("hidden-{}-", session_id));

        if session_id == "main" {
            self.kill_all_parallel();
        }
    }

    pub fn track_parallel_child(&self, key: String, child: Child) {
        let mut map = self.parallel_children.lock();
        if let Some(mut prev) = map.insert(key, child) {
            let _ = prev.kill();
        }
    }

    pub fn kill_all_parallel(&self) {
        let mut map = self.parallel_children.lock();
        for (_, mut child) in map.drain() {
            let _ = child.kill();
        }
    }

    pub fn kill_parallel_by_prefix(&self, prefix: &str) {
        let mut map = self.parallel_children.lock();
        let keys: Vec<String> = map
            .keys()
            .filter(|key| key.starts_with(prefix))
            .cloned()
            .collect();
        for key in keys {
            if let Some(mut child) = map.remove(&key) {
                let _ = child.kill();
            }
        }
    }

    pub fn retire_session(&self, session_id: &str) {
        self.terminate(session_id);
        let mut gens = self.session_generation.lock();
        gens.remove(session_id);
    }

    fn collect_prefix_keys(&self, prefix: &str) -> Vec<String> {
        self.sessions.lock()
            .keys()
            .filter(|k| k.starts_with(prefix))
            .cloned()
            .collect()
    }

    pub fn retire_by_prefix(&self, prefix: &str) {
        for sid in self.collect_prefix_keys(prefix) {
            self.retire_session(&sid);
        }
    }

    pub fn terminate_all(&self) {
        let all_sessions: Vec<String> = {
            self.sessions.lock().keys().cloned().collect()
        };
        for sid in all_sessions {
            self.terminate(&sid);
        }
        self.kill_all_parallel();
    }

    pub fn terminate_by_prefix(&self, prefix: &str) {
        for sid in self.collect_prefix_keys(prefix) {
            self.terminate(&sid);
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn write_input_errors_on_missing_session() {
        let mgr = PtyManager::new();
        assert!(mgr.write_input("nope", "ls\n").is_err());
    }
    #[test]
    fn resize_errors_on_missing_session() {
        let mgr = PtyManager::new();
        assert!(mgr.resize("nope", 80, 24).is_err());
    }
    #[test]
    fn terminate_unknown_is_noop() {
        let mgr = PtyManager::new();
        mgr.terminate("ghost");
    }
}
