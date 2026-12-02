use crate::config::AppConfig;
use crate::history::HistoryManager;
use crate::pty::PtyManager;
use log::warn;
use serde_json::Value;
use tauri::State;

use super::{expand_env_vars, shell_command};

fn is_panel_session(session_id: &str) -> bool {
    session_id.starts_with("panel-") || session_id == "panel"
}

fn should_record_history(session_id: &str, record: bool) -> bool {
    record && !is_panel_session(session_id)
}

struct StartupCommand {
    command: String,
    cmd_type: String,
}

struct SecondaryPlan {
    before: Vec<(String, String)>,
    parallel: Vec<(usize, String)>,
    hidden: Vec<(usize, String)>,
}

fn spawn_panel_session(
    pty: &PtyManager,
    session_id: &str,
    directory: &str,
    shell: Option<&str>,
    cols: u16,
    rows: u16,
) -> Result<u64, String> {
    let (cmd, args) = resolve_panel_shell(shell)?;
    let args_str: Vec<&str> = args.iter().map(|s| s.as_str()).collect();
    pty.spawn(session_id, &cmd, &args_str, directory, cols, rows)
}

fn resolve_startup_command(config: &AppConfig, profile_name: Option<&str>) -> StartupCommand {
    let (command, cmd_type) = match profile_name {
        Some(name) if !name.is_empty() && name != "Default" => {
            let overrides = crate::config::load_json_pub(&crate::config::profile_path(name));
            let global = config.get_all_for_profile("Default");
            let global_cmd = global.get("startup_command").and_then(|v| v.as_str()).unwrap_or("opencode");
            let global_cmd_type = global.get("startup_command_type").and_then(|v| v.as_str()).unwrap_or("preset");
            let cmd = overrides.get("startup_command").and_then(|v| v.as_str())
                .unwrap_or(global_cmd).to_string();
            let ctype = overrides.get("startup_command_type").and_then(|v| v.as_str())
                .unwrap_or(global_cmd_type).to_string();
            (cmd, ctype)
        }
        _ => (
            config.get("startup_command").as_str().unwrap_or("opencode").to_string(),
            config.get("startup_command_type").as_str().unwrap_or("preset").to_string(),
        ),
    };
    StartupCommand { command, cmd_type }
}

fn resolve_active_profile(config: &AppConfig, profile_name: Option<&str>) -> String {
    match profile_name {
        Some(n) if !n.is_empty() => n.to_string(),
        _ => config.get_active_profile(),
    }
}

fn resolve_executable(startup: &StartupCommand) -> Result<(String, Vec<String>), String> {
    if startup.cmd_type == "custom" {
        resolve_custom_command(&startup.command)
    } else {
        resolve_command(&startup.command)
    }
}

/// v3 agent tabs carry the command configured for that agent. Bare names go
/// through preset resolution (PATH/shell probes); anything with arguments or a
/// path separator is a custom command line.
fn agent_startup_command(agent: &str) -> StartupCommand {
    let command = agent.trim().to_string();
    let custom = command.chars().any(char::is_whitespace)
        || command.contains('/')
        || command.contains('\\');
    StartupCommand {
        command,
        cmd_type: if custom { "custom".to_string() } else { "preset".to_string() },
    }
}

fn spawn_agent_session(
    pty: &PtyManager,
    config: &AppConfig,
    history: &HistoryManager,
    session_id: &str,
    directory: &str,
    agent: &str,
    cols: u16,
    rows: u16,
    record: bool,
    panel_shell: &str,
) -> Result<u64, String> {
    let plan = build_secondary_plan(config, panel_shell);
    run_before_commands(&plan.before, directory);

    let startup = agent_startup_command(agent);
    let (cmd, args) = resolve_executable(&startup)?;
    let args_str: Vec<&str> = args.iter().map(|s| s.as_str()).collect();
    let generation = pty.spawn(session_id, &cmd, &args_str, directory, cols, rows)?;

    if should_record_history(session_id, record) {
        let active_profile = resolve_active_profile(config, None);
        log_terminal_start(history, session_id, &active_profile, &startup.command, directory);
    }

    run_post_commands(&plan, pty, directory, cols, rows, panel_shell, session_id);

    Ok(generation)
}

fn push_secondary_entry(
    cmd_obj: &serde_json::Map<String, Value>,
    idx: usize,
    panel_shell: &str,
    before: &mut Vec<(String, String)>,
    parallel: &mut Vec<(usize, String)>,
    hidden: &mut Vec<(usize, String)>,
) {
    if cmd_obj.get("enabled").and_then(|v| v.as_bool()) == Some(false) {
        return;
    }
    let cmd_str = match cmd_obj.get("command").and_then(|v| v.as_str()) {
        Some(s) if !s.trim().is_empty() => s.to_string(),
        _ => return,
    };
    let mode = cmd_obj.get("mode").and_then(|v| v.as_str()).unwrap_or("parallel");
    if mode == "before" {
        before.push((cmd_str, panel_shell.to_string()));
        return;
    }

    let headless = cmd_obj
        .get("hidden")
        .and_then(|v| v.as_bool())
        .unwrap_or(mode == "hidden");
    if headless {
        hidden.push((idx, cmd_str));
    } else {
        parallel.push((idx, cmd_str));
    }
}

fn secondary_commands(config: &AppConfig) -> Value {
    let terminal = config.get("terminal");
    if let Some(commands) = terminal.get("secondaryCommands") {
        return commands.clone();
    }
    config.get("secondary_commands")
}

fn build_secondary_plan(config: &AppConfig, panel_shell: &str) -> SecondaryPlan {
    let secondary = secondary_commands(config);
    let mut before: Vec<(String, String)> = Vec::new();
    let mut parallel: Vec<(usize, String)> = Vec::new();
    let mut hidden: Vec<(usize, String)> = Vec::new();
    if let Value::Array(cmds) = &secondary {
        for (idx, cmd_val) in cmds.iter().enumerate() {
            if let Some(cmd_obj) = cmd_val.as_object() {
                push_secondary_entry(cmd_obj, idx, panel_shell, &mut before, &mut parallel, &mut hidden);
            }
        }
    }
    SecondaryPlan { before, parallel, hidden }
}

fn run_before_commands(before: &[(String, String)], cwd: &str) {
    for (cmd_str, shell) in before {
        if let Err(e) = run_before_command(cmd_str, cwd, shell) {
            warn!("Before command failed: {}", e);
        }
    }
}

fn spawn_parallel_entries(
    parallel: &[(usize, String)],
    pty: &PtyManager,
    cwd: &str,
    panel_shell: &str,
    session_id: &str,
) {
    for (idx, cmd_str) in parallel {
        match run_parallel_command(cmd_str.clone(), cwd.to_string(), panel_shell) {
            Ok(child) => pty.track_parallel_child(
                format!("parallel-{}-{}", session_id, idx),
                child,
            ),
            Err(e) => warn!("Parallel command failed: {}", e),
        }
    }
}

fn spawn_hidden_entries(
    hidden: &[(usize, String)],
    pty: &PtyManager,
    cwd: &str,
    cols: u16,
    rows: u16,
    panel_shell: &str,
    session_id: &str,
) {
    for (idx, cmd_str) in hidden {
        let hidden_sid = format!("hidden-{}-{}", session_id, idx);
        match resolve_hidden_command(panel_shell, cmd_str) {
            Ok((exe, args)) => {
                let args_ref: Vec<&str> = args.iter().map(|s| s.as_str()).collect();
                if let Err(e) = pty.spawn(&hidden_sid, &exe, &args_ref, cwd, cols, rows) {
                    warn!("Hidden command failed: {}", e);
                }
            }
            Err(e) => warn!("Hidden command resolve failed: {}", e),
        }
    }
}

fn run_post_commands(
    plan: &SecondaryPlan,
    pty: &PtyManager,
    cwd: &str,
    cols: u16,
    rows: u16,
    panel_shell: &str,
    session_id: &str,
) {
    if plan.parallel.is_empty() && plan.hidden.is_empty() {
        return;
    }
    pty.kill_parallel_by_prefix(&format!("parallel-{}-", session_id));
    pty.terminate_by_prefix(&format!("hidden-{}-", session_id));
    spawn_parallel_entries(&plan.parallel, pty, cwd, panel_shell, session_id);
    spawn_hidden_entries(&plan.hidden, pty, cwd, cols, rows, panel_shell, session_id);
}

fn history_tool_label(startup_command: &str) -> String {
    let trimmed = startup_command.trim();
    if trimmed.is_empty() {
        return "shell".to_string();
    }
    if !trimmed.chars().any(char::is_whitespace) && (trimmed.contains('/') || trimmed.contains('\\')) {
        if let Some(name) = std::path::Path::new(trimmed).file_name().and_then(|name| name.to_str()) {
            return name.to_string();
        }
    }
    trimmed.to_string()
}

fn log_terminal_start(
    history: &HistoryManager,
    session_id: &str,
    active_profile: &str,
    startup_command: &str,
    directory: &str,
) {
    let display_command = history_tool_label(startup_command);
    history.session_start_with_id(session_id, active_profile, &display_command, directory);
}

fn resolve_preset_with_cache(
    config: &AppConfig,
    startup: &StartupCommand,
) -> Result<(String, Vec<String>, bool), String> {
    if startup.cmd_type == "custom" {
        let resolved = resolve_custom_command(&startup.command)?;
        return Ok((resolved.0, resolved.1, false));
    }

    if startup.command == "opencode" {
        if let Ok(p) = std::env::var("OPENCODE_BIN_PATH") {
            if !p.trim().is_empty() {
                let resolved = resolve_command("opencode")?;
                return Ok((resolved.0, resolved.1, false));
            }
        }
    }

    if let Some((command, args)) = config.get_cached_preset(&startup.command) {
        return Ok((command, args, true));
    }

    let resolved = resolve_command(&startup.command)?;
    Ok((resolved.0, resolved.1, false))
}

#[tauri::command]
pub fn start_terminal(
    pty: State<PtyManager>,
    config: State<AppConfig>,
    history: State<HistoryManager>,
    session_id: String,
    directory: String,
    record_history: Option<bool>,
    shell: Option<String>,
    agent: Option<String>,
    cols: u16,
    rows: u16,
    profile_name: Option<String>,
) -> Result<u64, String> {
    let record = record_history.unwrap_or(true);
    let is_panel = is_panel_session(&session_id);
    let directory = expand_env_vars(&directory);
    let panel_shell = config.get("panelShell").as_str().unwrap_or("cmd").to_string();

    if is_panel {
        return spawn_panel_session(
            &pty, &session_id, &directory, shell.as_deref(), cols, rows,
        );
    }

    // v3 terminal surfaces ask for a plain shell; v2 main tabs pass None and
    // keep the configured startup command.
    if let Some(shell_name) = shell.as_deref() {
        let generation = spawn_panel_session(
            &pty, &session_id, &directory, Some(shell_name), cols, rows,
        )?;
        if should_record_history(&session_id, record) {
            let active_profile = resolve_active_profile(&config, profile_name.as_deref());
            log_terminal_start(&history, &session_id, &active_profile, shell_name, &directory);
        }
        return Ok(generation);
    }

    // v3 agent tabs name the agent they want; a plain shell-less spawn keeps
    // the v2 startup command for anything that doesn't.
    if let Some(agent) = agent.as_deref().map(str::trim).filter(|agent| !agent.is_empty()) {
        return spawn_agent_session(
            &pty, &config, &history, &session_id, &directory, agent, cols, rows, record,
            &panel_shell,
        );
    }

    let startup = resolve_startup_command(&config, profile_name.as_deref());
    let active_profile = resolve_active_profile(&config, profile_name.as_deref());

    let (cmd, args, used_cache) = resolve_preset_with_cache(&config, &startup)?;

    let plan = build_secondary_plan(&config, &panel_shell);
    run_before_commands(&plan.before, &directory);

    let args_str: Vec<&str> = args.iter().map(|s| s.as_str()).collect();
    let (cmd, args, gen) = match pty.spawn(&session_id, &cmd, &args_str, &directory, cols, rows) {
        Ok(gen) => (cmd, args, gen),
        Err(_) if used_cache => {
            config.clear_cached_preset(&startup.command);
            let (cmd2, args2) = resolve_executable(&startup)?;
            let args2_str: Vec<&str> = args2.iter().map(|s| s.as_str()).collect();
            let gen = pty.spawn(&session_id, &cmd2, &args2_str, &directory, cols, rows)?;
            (cmd2, args2, gen)
        }
        Err(e) => return Err(e),
    };

    if startup.cmd_type != "custom" {
        config.save_cached_preset(&startup.command, &cmd, &args);
    }

    if should_record_history(&session_id, record) {
        log_terminal_start(
            &history, &session_id, &active_profile, &startup.command, &directory,
        );
    }

    run_post_commands(&plan, &pty, &directory, cols, rows, &panel_shell, &session_id);

    Ok(gen)
}

#[tauri::command]
pub fn send_input(pty: State<PtyManager>, session_id: String, data: String) -> Result<(), String> {
    pty.write_input(&session_id, &data)
}

#[tauri::command]
pub fn resize_terminal(pty: State<PtyManager>, session_id: String, cols: u16, rows: u16) -> Result<(), String> {
    pty.resize(&session_id, cols, rows)
}

#[tauri::command]
pub fn terminate_terminal(pty: State<PtyManager>, history: State<HistoryManager>, session_id: String) {
    if session_id == "main" {
        history.session_end();
    } else {
        history.session_end_by_id(&session_id);
    }
    pty.terminate(&session_id);
}

#[tauri::command]
pub fn retire_panel_tab(pty: State<PtyManager>, history: State<HistoryManager>, session_id: String) {
    if !session_id.starts_with("panel-") && !session_id.starts_with("main-tab-") {
        return;
    }
    history.session_end_by_id(&session_id);
    pty.retire_session(&session_id);
}

#[tauri::command]
pub fn retire_panel_tabs_for_main_tab(
    pty: State<PtyManager>,
    history: State<HistoryManager>,
    main_tab_id: String,
) {
    let prefix = format!("panel-{}-", main_tab_id);
    history.session_end_by_prefix(&prefix);
    pty.retire_by_prefix(&prefix);
}

#[tauri::command]
pub fn terminate_hidden(pty: State<PtyManager>) {
    pty.terminate_by_prefix("hidden-");
}

pub fn run_parallel_command(
    cmd: String,
    cwd: String,
    shell: &str,
) -> Result<std::process::Child, String> {
    let mut command = shell_command(&cmd, shell);
    command.current_dir(&cwd);
    #[cfg(windows)]
    {
        use std::os::windows::process::CommandExt;
        const CREATE_NEW_CONSOLE: u32 = 0x00000010;
        command.creation_flags(CREATE_NEW_CONSOLE);
    }
    command
        .spawn()
        .map_err(|e| format!("Failed to spawn: {}", e))
}

/// Resolve the executable + args for the secondary CMD panel.
///
/// On Windows the frontend offers cmd / powershell. On Unix the requested
/// shell is resolved when it exists; otherwise launch the user's login shell
/// (`$SHELL`), falling back to bash then sh.
fn resolve_panel_shell(requested: Option<&str>) -> Result<(String, Vec<String>), String> {
    #[cfg(windows)]
    {
        let shell_exe = match requested.unwrap_or("cmd") {
            "powershell" | "pwsh" => "powershell",
            _ => "cmd",
        };
        resolve_command(shell_exe)
    }

    #[cfg(not(windows))]
    {
        let requested = requested.map(str::trim).filter(|value| !value.is_empty());
        if let Some(value) = requested {
            let resolved = if value.contains('/') {
                if std::path::Path::new(value).exists() {
                    Some((value.to_string(), vec![]))
                } else {
                    None
                }
            } else {
                find_unix_preset(value).ok()
            };
            if let Some(resolved) = resolved {
                return Ok(resolved);
            }
        }
        let shell = std::env::var("SHELL")
            .ok()
            .filter(|s| !s.trim().is_empty())
            .unwrap_or_else(|| {
                if std::path::Path::new("/bin/bash").exists() {
                    "/bin/bash".to_string()
                } else {
                    "/bin/sh".to_string()
                }
            });
        Ok((shell, vec![]))
    }
}

/// Resolve the shell + user command for a hidden (headless PTY) secondary command.
/// Uses the same shell preference as the CMD panel (panelShell config) but wraps
/// via the shared `shell_command` helper so Windows arg construction stays consistent.
fn resolve_hidden_command(shell_pref: &str, user_cmd: &str) -> Result<(String, Vec<String>), String> {
    let (exe, _) = resolve_panel_shell(Some(shell_pref))?;
    #[cfg(windows)]
    {
        let shell_for_cmd = if exe.eq_ignore_ascii_case("powershell") { "powershell" } else { "cmd" };
        let command = shell_command(user_cmd, shell_for_cmd);
        let program = command.get_program().to_string_lossy().to_string();
        let args: Vec<String> = command.get_args()
            .map(|a| a.to_string_lossy().to_string())
            .collect();
        Ok((program, args))
    }
    #[cfg(not(windows))]
    {
        Ok((exe, vec!["-c".to_string(), user_cmd.to_string()]))
    }
}

#[cfg(any(not(windows), test))]
const UNIX_PRESETS: [&str; 7] = ["opencode", "claude", "qwen", "kimi", "codex", "pi", "gemini"];

fn resolve_command(preset: &str) -> Result<(String, Vec<String>), String> {
    #[cfg(windows)]
    {
        match preset {
            "opencode" => {
                let path = find_opencode()?;
                Ok(wrap_path_for_windows(&path))
            }
            other => Ok(wrap_path_for_windows(other)),
        }
    }
    #[cfg(not(windows))]
    {
        if is_unix_preset(preset) {
            let path = if preset == "opencode" {
                find_opencode()?
            } else {
                find_unix_preset(preset)?
            };
            Ok((path, vec![]))
        } else {
            Ok((preset.to_string(), vec![]))
        }
    }
}

#[cfg(any(not(windows), test))]
fn is_unix_preset(preset: &str) -> bool {
    UNIX_PRESETS.contains(&preset)
}

#[cfg(any(not(windows), test))]
fn is_safe_binary_name(bin: &str) -> bool {
    let mut chars = bin.chars();
    match chars.next() {
        Some(c) if c.is_ascii_alphanumeric() => {}
        _ => return false,
    }
    chars.all(|c| c.is_ascii_alphanumeric() || c == '_' || c == '-' || c == '.')
}

fn wrap_path_for_windows(path: &str) -> (String, Vec<String>) {
    if cfg!(windows) {
        // Only wrap in cmd /C for bare names that need PATHEXT resolution.
        // Don't wrap known shells or absolute paths, as cmd /C breaks their
        // TTY detection, colors, and PSReadline support.
        let is_shell = path.eq_ignore_ascii_case("powershell")
            || path.eq_ignore_ascii_case("pwsh")
            || path.eq_ignore_ascii_case("cmd");
        let is_path = path.contains('/') || path.contains('\\');
        if is_shell || is_path {
            (path.to_string(), vec![])
        } else {
            ("cmd".into(), vec!["/C".into(), path.to_string()])
        }
    } else {
        (path.to_string(), vec![])
    }
}

fn resolve_custom_command(cmd_line: &str) -> Result<(String, Vec<String>), String> {
    let trimmed = cmd_line.trim();
    if trimmed.is_empty() {
        return Err("Empty command".into());
    }

    if cfg!(windows) {
        // On Windows, pass the raw command line to cmd /C without splitting.
        // shlex implements POSIX shell lexing where \ is an escape character,
        // which mangles Windows backslash paths (e.g., C:\Users\name\script.bat).
        let args: Vec<String> = vec!["/C".to_string(), trimmed.to_string()];
        return Ok(("cmd".into(), args));
    }

    let parts = shlex::split(trimmed).ok_or_else(|| "Failed to parse command line".to_string())?;
    if parts.is_empty() {
        return Err("Empty command".into());
    }
    let exe = &parts[0];
    Ok((exe.to_string(), parts[1..].to_vec()))
}

fn resolve_windows_where_command(where_output: &str) -> Option<String> {
    where_output
        .lines()
        .any(|l| !l.trim().is_empty())
        .then(|| "opencode".to_string())
}

/// Build a `Command` that never allocates/flashes a console window.
///
/// In release builds the app runs under the `windows` subsystem (no console).
/// Spawning a child console process then forces Windows to allocate a fresh
/// conhost.exe per child, which costs ~1-2s and flashes a window. Setting
/// CREATE_NO_WINDOW avoids that. Debug builds run under the console subsystem
/// so the difference is invisible there — which is why this only froze release.
fn no_window_command(program: &str) -> std::process::Command {
    let mut cmd = std::process::Command::new(program);
    #[cfg(windows)]
    {
        use std::os::windows::process::CommandExt;
        const CREATE_NO_WINDOW: u32 = 0x08000000;
        cmd.creation_flags(CREATE_NO_WINDOW);
    }
    cmd
}

#[cfg(windows)]
fn probe_windows_npm() -> Option<String> {
    let npm_paths = [
        "C:\\Program Files\\nodejs\\opencode.cmd",
        "C:\\Program Files\\nodejs\\opencode.exe",
    ];
    for p in npm_paths {
        if std::path::PathBuf::from(p).exists() {
            return Some(p.to_string());
        }
    }
    None
}

#[cfg(windows)]
fn probe_npm_prefix() -> Option<String> {
    let output = no_window_command("cmd")
        .args(["/C", "npm", "prefix", "-g"])
        .output()
        .ok()?;
    if !output.status.success() {
        return None;
    }
    let prefix = String::from_utf8_lossy(&output.stdout).trim().to_string();
    let cmd_path = format!("{}\\opencode.cmd", prefix);
    if std::path::PathBuf::from(&cmd_path).exists() {
        return Some(cmd_path);
    }
    let exe_path = format!("{}\\opencode.exe", prefix);
    if std::path::PathBuf::from(&exe_path).exists() {
        return Some(exe_path);
    }
    None
}

fn find_opencode() -> Result<String, String> {
    if let Ok(p) = std::env::var("OPENCODE_BIN_PATH") {
        let p = p.trim();
        if !p.is_empty() {
            return Ok(p.to_string());
        }
    }

    #[cfg(windows)]
    {
        if let Ok(output) = no_window_command("where").arg("opencode").output() {
            if output.status.success() {
                let path = String::from_utf8_lossy(&output.stdout);
                if let Some(command) = resolve_windows_where_command(&path) {
                    return Ok(command);
                }
            }
        }

        if let Some(p) = probe_windows_npm() {
            return Ok(p);
        }

        if let Some(p) = probe_npm_prefix() {
            return Ok(p);
        }

        if let Ok(output) = no_window_command("cmd").args(["/C", "yarn", "global", "bin"]).output() {
            if output.status.success() {
                let bin_dir = String::from_utf8_lossy(&output.stdout).trim().to_string();
                let cmd_path = format!("{}\\opencode.cmd", bin_dir);
                if std::path::PathBuf::from(&cmd_path).exists() {
                    return Ok(cmd_path);
                }
            }
        }
    }

    #[cfg(not(windows))]
    if let Ok(path) = find_unix_preset("opencode") {
        return Ok(path);
    }

    Err("opencode not found — install it or set OPENCODE_BIN_PATH".into())
}

#[cfg(not(windows))]
fn find_unix_preset(bin: &str) -> Result<String, String> {
    if !is_safe_binary_name(bin) {
        return Err("invalid preset binary name".into());
    }
    if let Some(path) = resolve_via_process_path(bin) {
        return Ok(path);
    }
    if let Some(path) = resolve_via_login_shell(bin) {
        return Ok(path);
    }
    if let Some(path) = probe_unix_install_paths(bin) {
        return Ok(path);
    }
    Err(format!("{} not found — install it or use a custom startup command", bin))
}

#[cfg(not(windows))]
fn resolve_via_process_path(bin: &str) -> Option<String> {
    let output = no_window_command("which").arg(bin).output().ok()?;
    if !output.status.success() {
        return None;
    }
    first_existing_line(&String::from_utf8_lossy(&output.stdout))
}

#[cfg(not(windows))]
fn first_existing_line(output: &str) -> Option<String> {
    output
        .lines()
        .map(|line| line.trim())
        .find(|line| !line.is_empty() && std::path::Path::new(line).exists())
        .map(|line| line.to_string())
}

#[cfg(not(windows))]
fn wait_with_timeout(
    child: &mut std::process::Child,
    timeout: std::time::Duration,
) -> Option<std::process::ExitStatus> {
    use std::time::{Duration, Instant};
    let started = Instant::now();
    loop {
        match child.try_wait() {
            Ok(Some(status)) => return Some(status),
            Ok(None) if started.elapsed() >= timeout => {
                let _ = child.kill();
                let _ = child.wait();
                return None;
            }
            Ok(None) => std::thread::sleep(Duration::from_millis(25)),
            Err(_) => return None,
        }
    }
}

/// Ask the user's login shell to resolve a binary using its full profile PATH.
/// GUI-launched apps on Linux/macOS don't inherit shell-profile PATH additions,
/// so `which` against the process PATH often misses user installs.
///
/// Bounded by a 5s timeout: a misconfigured/slow shell profile (e.g. a `.zshrc`
/// that hangs) must not stall terminal startup. On timeout the child is killed
/// and we fall through to absolute-path probing.
#[cfg(not(windows))]
fn resolve_via_login_shell(bin: &str) -> Option<String> {
    use std::process::Stdio;
    use std::time::Duration;
    let shell = std::env::var("SHELL")
        .ok()
        .filter(|s| !s.trim().is_empty())
        .unwrap_or_else(|| "/bin/sh".to_string());
    let script = format!("command -v {} 2>/dev/null", bin);
    let mut child = std::process::Command::new(&shell)
        .args(["-l", "-c", &script])
        .stdin(Stdio::null())
        .stdout(Stdio::piped())
        .stderr(Stdio::null())
        .spawn()
        .ok()?;
    let status = wait_with_timeout(&mut child, Duration::from_secs(5))?;
    if !status.success() {
        return None;
    }
    let mut buf = String::new();
    if let Some(mut out) = child.stdout.take() {
        use std::io::Read;
        let _ = out.read_to_string(&mut buf);
    }
    first_existing_line(&buf)
}

/// Probe common absolute install locations for a binary on Linux/macOS.
#[cfg(not(windows))]
fn probe_unix_install_paths(bin: &str) -> Option<String> {
    let home = std::env::var("HOME").unwrap_or_default();
    let candidates = [
        format!("{}/.opencode/bin/{}", home, bin),
        format!("{}/.local/bin/{}", home, bin),
        format!("{}/.npm-global/bin/{}", home, bin),
        format!("{}/.bun/bin/{}", home, bin),
        format!("{}/.cargo/bin/{}", home, bin),
        format!("{}/.yarn/bin/{}", home, bin),
        format!("/usr/local/bin/{}", bin),
        format!("/opt/homebrew/bin/{}", bin),
        format!("/usr/bin/{}", bin),
    ];
    candidates
        .into_iter()
        .find(|p| std::path::Path::new(p).exists())
}

fn run_before_command(cmd: &str, cwd: &str, shell: &str) -> Result<String, String> {
    run_before_command_with_timeout(cmd, cwd, std::time::Duration::from_secs(30), shell)
}

fn run_before_command_with_timeout(
    cmd: &str,
    cwd: &str,
    timeout: std::time::Duration,
    shell: &str,
) -> Result<String, String> {
    use std::io::Read;
    use std::process::Stdio;
    use std::thread;
    use std::time::{Duration, Instant};

    let mut child = shell_command(cmd, shell)
        .current_dir(cwd)
        .stdout(Stdio::piped())
        .stderr(Stdio::piped())
        .spawn()
        .map_err(|e| format!("Failed to spawn: {}", e))?;

    let stdout = child.stdout.take().map(|mut pipe| {
        thread::spawn(move || {
            let mut output = String::new();
            let _ = pipe.read_to_string(&mut output);
            output
        })
    });
    let stderr = child.stderr.take().map(|mut pipe| {
        thread::spawn(move || {
            let mut output = String::new();
            let _ = pipe.read_to_string(&mut output);
            output
        })
    });

    let started = Instant::now();
    let status = loop {
        match child.try_wait() {
            Ok(Some(status)) => break status,
            Ok(None) if started.elapsed() >= timeout => {
                let _ = child.kill();
                let _ = child.wait();
                drop(stdout);
                drop(stderr);
                return Err(format!("Before command timed out after {}", format_duration(timeout)));
            }
            Ok(None) => thread::sleep(Duration::from_millis(25)),
            Err(e) => return Err(format!("Failed to wait for command: {}", e)),
        }
    };

    let stdout = collect_reader(stdout);
    let stderr = collect_reader(stderr);

    if !status.success() {
        return Err(format!("Command exited with code: {:?}", status.code()));
    }

    Ok(format!("{}{}", stdout, stderr))
}

fn collect_reader(handle: Option<std::thread::JoinHandle<String>>) -> String {
    handle.and_then(|h| h.join().ok()).unwrap_or_default()
}

fn format_duration(duration: std::time::Duration) -> String {
    if duration.as_secs() > 0 {
        format!("{}s", duration.as_secs())
    } else {
        format!("{}ms", duration.as_millis())
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::sync::Mutex;

    static TEST_LOCK: Mutex<()> = Mutex::new(());

    #[test]
    fn known_unix_presets_are_tracked() {
        for preset in ["opencode", "claude", "qwen", "kimi", "codex", "pi", "gemini"] {
            assert!(is_unix_preset(preset));
            assert!(is_safe_binary_name(preset));
        }
        assert!(!is_unix_preset("bash"));
    }

    #[test]
    fn agent_startup_keeps_bare_commands_as_presets() {
        let startup = agent_startup_command(" claude ");
        assert_eq!(startup.command, "claude");
        assert_eq!(startup.cmd_type, "preset");
    }

    #[test]
    fn agent_startup_treats_command_lines_as_custom() {
        let with_args = agent_startup_command("aider --model gpt");
        assert_eq!(with_args.cmd_type, "custom");
        let with_path = agent_startup_command("C:\\tools\\agent.exe");
        assert_eq!(with_path.cmd_type, "custom");
    }

    #[test]
    fn retire_guard_accepts_panel_prefix() {
        assert!("panel-mtab-1-tab-1".starts_with("panel-"));
        assert!("panel-tab-1".starts_with("panel-"));
        assert!(!"panel".starts_with("panel-"));
    }

    #[test]
    fn start_terminal_is_panel_accepts_new_format() {
        assert!("panel-mtab-1-tab-1".starts_with("panel-"));
        assert!("panel-tab-1".starts_with("panel-"));
        assert!(!"panel".starts_with("panel-"));
        assert!(!"main".starts_with("panel-"));
        assert!(!"main-tab-1".starts_with("panel-"));
    }

    #[test]
    fn unsafe_binary_names_are_rejected() {
        for bin in ["", "-claude", "../claude", "claude beta", "claude;rm", "claude/bin"] {
            assert!(!is_safe_binary_name(bin));
        }
    }

    #[test]
    #[cfg(windows)]
    fn wrap_bare_name_uses_cmd_c() {
        let _lock = TEST_LOCK.lock().unwrap();
        let (cmd, args) = wrap_path_for_windows("opencode");
        assert_eq!(cmd, "cmd");
        assert_eq!(args, vec!["/C".to_string(), "opencode".to_string()]);
    }

    #[test]
    #[cfg(windows)]
    fn wrap_cmd_path_does_not_wrap() {
        let _lock = TEST_LOCK.lock().unwrap();
        let (cmd, args) = wrap_path_for_windows(r"C:\Users\foo\npm\opencode.cmd");
        assert_eq!(cmd, r"C:\Users\foo\npm\opencode.cmd");
        assert!(args.is_empty());
    }

    #[test]
    #[cfg(windows)]
    fn wrap_exe_path_does_not_wrap() {
        let _lock = TEST_LOCK.lock().unwrap();
        let (cmd, args) = wrap_path_for_windows(r"C:\Program Files\opencode\opencode.exe");
        assert_eq!(cmd, r"C:\Program Files\opencode\opencode.exe");
        assert!(args.is_empty());
    }

    #[test]
    #[cfg(windows)]
    fn wrap_powershell_does_not_wrap() {
        let _lock = TEST_LOCK.lock().unwrap();
        let (cmd, args) = wrap_path_for_windows("powershell");
        assert_eq!(cmd, "powershell");
        assert!(args.is_empty());
    }

    #[test]
    #[cfg(windows)]
    fn wrap_pwsh_does_not_wrap() {
        let _lock = TEST_LOCK.lock().unwrap();
        let (cmd, args) = wrap_path_for_windows("pwsh");
        assert_eq!(cmd, "pwsh");
        assert!(args.is_empty());
    }

    #[test]
    fn resolve_opencode_preset_finds_path() {
        let _lock = TEST_LOCK.lock().unwrap();
        let sentinel = r"C:\monoloth_test_sentinel\opencode.exe";
        std::env::set_var("OPENCODE_BIN_PATH", sentinel);
        let (cmd, args) = resolve_command("opencode").unwrap();
        // Paths should not be wrapped in cmd /C
        assert_eq!(cmd, sentinel);
        assert!(args.is_empty());
        std::env::remove_var("OPENCODE_BIN_PATH");
    }

    #[test]
    fn opencode_bin_path_overrides_where() {
        let _lock = TEST_LOCK.lock().unwrap();
        let sentinel = r"C:\monoloth_test_sentinel\opencode.exe";
        std::env::set_var("OPENCODE_BIN_PATH", sentinel);
        let result = find_opencode().unwrap();
        assert_eq!(result, sentinel);
        std::env::remove_var("OPENCODE_BIN_PATH");
    }

    #[test]
    fn opencode_bin_path_empty_falls_through() {
        let _lock = TEST_LOCK.lock().unwrap();
        std::env::set_var("OPENCODE_BIN_PATH", "   ");
        let result = find_opencode();
        let _ = result;
        std::env::remove_var("OPENCODE_BIN_PATH");
    }

    #[test]
    fn before_command_collects_output() {
        let _lock = TEST_LOCK.lock().unwrap();
        let cmd = if cfg!(windows) { "echo before" } else { "printf before" };
        let output = run_before_command_with_timeout(
            cmd,
            ".",
            std::time::Duration::from_secs(2),
            "cmd",
        ).unwrap();
        assert!(output.contains("before"));
    }

    #[test]
    fn before_command_timeout_does_not_block_on_wait_thread() {
        let _lock = TEST_LOCK.lock().unwrap();
        let cmd = if cfg!(windows) {
            "powershell -NoProfile -Command \"Start-Sleep -Seconds 5\""
        } else {
            "sleep 5"
        };
        let started = std::time::Instant::now();
        let result = run_before_command_with_timeout(
            cmd,
            ".",
            std::time::Duration::from_millis(100),
            "cmd",
        );
        assert!(result.unwrap_err().contains("timed out"));
        assert!(started.elapsed() < std::time::Duration::from_secs(2));
    }

    #[test]
    #[cfg(not(windows))]
    fn before_command_timeout_does_not_wait_for_pipe_inheriting_descendant() {
        let _lock = TEST_LOCK.lock().unwrap();
        let started = std::time::Instant::now();
        let result = run_before_command_with_timeout(
            "sleep 5 & wait",
            ".",
            std::time::Duration::from_millis(100),
            "cmd",
        );
        assert!(result.unwrap_err().contains("timed out"));
        assert!(started.elapsed() < std::time::Duration::from_secs(2));
    }

    #[test]
    fn where_match_delegates_final_resolution_to_cmd() {
        let output = concat!(
            "C:\\first\\opencode.exe\r\n",
            "C:\\second\\opencode.cmd\r\n",
        );
        assert_eq!(resolve_windows_where_command(output), Some("opencode".to_string()));
    }

    #[test]
    fn resolve_windows_where_command_whitespace_returns_none() {
        assert_eq!(resolve_windows_where_command("   \r\n  \r\n"), None);
    }

    // resolve_custom_command tests — mirror the v2.0.1 fix for resolve_command:
    // on Windows, the full command (exe + args) must be wrapped in cmd /C so that
    // Windows' PATHEXT resolution handles extensionless npm scripts (e.g. claude,
    // codex) instead of portable-pty's search_path picking the extensionless file
    // and failing with CreateProcessW error 193.

    #[test]
    #[cfg(windows)]
    fn resolve_custom_bare_name_wraps_in_cmd_c() {
        let (cmd, args) = resolve_custom_command("claude").unwrap();
        assert_eq!(cmd, "cmd");
        assert_eq!(args, vec!["/C".to_string(), "claude".to_string()]);
    }

    #[test]
    #[cfg(windows)]
    fn resolve_custom_cmd_path_wraps_in_cmd_c() {
        let (cmd, args) = resolve_custom_command("C:/Users/foo/npm/claude.cmd").unwrap();
        assert_eq!(cmd, "cmd");
        assert_eq!(args, vec!["/C".to_string(), "C:/Users/foo/npm/claude.cmd".to_string()]);
    }

    #[test]
    #[cfg(windows)]
    fn resolve_custom_exe_path_wraps_in_cmd_c() {
        let (cmd, args) = resolve_custom_command(r#""C:/Program Files/claude/claude.exe""#).unwrap();
        assert_eq!(cmd, "cmd");
        assert_eq!(
            args,
            vec!["/C".to_string(), r#""C:/Program Files/claude/claude.exe""#.to_string()]
        );
    }

    #[test]
    #[cfg(windows)]
    fn resolve_custom_bat_path_wraps_in_cmd_c() {
        let (cmd, args) = resolve_custom_command("C:/tools/start.bat").unwrap();
        assert_eq!(cmd, "cmd");
        assert_eq!(args, vec!["/C".to_string(), "C:/tools/start.bat".to_string()]);
    }

    #[test]
    #[cfg(windows)]
    fn resolve_custom_with_args_wraps_in_cmd_c() {
        let (cmd, args) = resolve_custom_command("claude --model sonnet --verbose").unwrap();
        assert_eq!(cmd, "cmd");
        assert_eq!(
            args,
            vec!["/C".to_string(), "claude --model sonnet --verbose".to_string()]
        );
    }

    #[test]
    #[cfg(windows)]
    fn resolve_custom_with_quoted_arg_wraps_in_cmd_c() {
        let (cmd, args) = resolve_custom_command(r#"claude --prompt "hello world""#).unwrap();
        assert_eq!(cmd, "cmd");
        assert_eq!(
            args,
            vec!["/C".to_string(), r#"claude --prompt "hello world""#.to_string()]
        );
    }

    #[test]
    #[cfg(windows)]
    fn resolve_custom_path_with_space_wraps_in_cmd_c() {
        let (cmd, args) = resolve_custom_command(r#""C:/Program Files/My Tool/run.exe" --flag"#).unwrap();
        assert_eq!(cmd, "cmd");
        assert_eq!(
            args,
            vec!["/C".to_string(), r#""C:/Program Files/My Tool/run.exe" --flag"#.to_string()]
        );
    }

    #[test]
    #[cfg(not(windows))]
    fn resolve_custom_no_wrap_on_non_windows() {
        let (cmd, args) = resolve_custom_command("claude --version").unwrap();
        assert_eq!(cmd, "claude");
        assert_eq!(args, vec!["--version".to_string()]);
    }

    #[test]
    fn resolve_custom_empty_returns_err() {
        let result = resolve_custom_command("");
        assert!(result.is_err());
    }

    #[test]
    fn resolve_custom_only_whitespace_returns_err() {
        let result = resolve_custom_command("   ");
        assert!(result.is_err());
    }

    #[test]
    fn resolve_preset_with_cache_hits_saved_entry() {
        let _lock = TEST_LOCK.lock().unwrap();
        let test_dir = std::env::temp_dir().join("monoloth_test_preset_cache_hit");
        let _ = std::fs::remove_dir_all(&test_dir);
        std::fs::create_dir_all(&test_dir).unwrap();
        crate::config::set_test_appdata(&test_dir);

        let config = AppConfig::new();
        config.save_cached_preset(
            "opencode",
            "cmd",
            &["/C".to_string(), "opencode".to_string()],
        );
        let startup = StartupCommand {
            command: "opencode".into(),
            cmd_type: "preset".into(),
        };
        let (cmd, args, used_cache) = resolve_preset_with_cache(&config, &startup).unwrap();
        assert!(used_cache);
        assert_eq!(cmd, "cmd");
        assert_eq!(args, vec!["/C".to_string(), "opencode".to_string()]);

        let _ = std::fs::remove_dir_all(&test_dir);
    }

    #[test]
    fn resolve_preset_with_cache_skips_custom_commands() {
        let _lock = TEST_LOCK.lock().unwrap();
        let test_dir = std::env::temp_dir().join("monoloth_test_preset_cache_custom");
        let _ = std::fs::remove_dir_all(&test_dir);
        std::fs::create_dir_all(&test_dir).unwrap();
        crate::config::set_test_appdata(&test_dir);

        let config = AppConfig::new();
        config.save_cached_preset("claude", "should-not-use", &[]);
        let startup = StartupCommand {
            command: "claude".into(),
            cmd_type: "custom".into(),
        };
        let (cmd, args, used_cache) = resolve_preset_with_cache(&config, &startup).unwrap();
        assert!(!used_cache);
        #[cfg(windows)]
        {
            assert_eq!(cmd, "cmd");
            assert_eq!(args, vec!["/C".to_string(), "claude".to_string()]);
        }
        #[cfg(not(windows))]
        {
            assert_eq!(cmd, "claude");
            assert!(args.is_empty());
        }

        let _ = std::fs::remove_dir_all(&test_dir);
    }

    #[test]
    fn resolve_preset_with_cache_miss_does_not_write_until_spawn_succeeds() {
        let _lock = TEST_LOCK.lock().unwrap();
        let test_dir = std::env::temp_dir().join("monoloth_test_preset_cache_miss");
        let _ = std::fs::remove_dir_all(&test_dir);
        std::fs::create_dir_all(&test_dir).unwrap();
        crate::config::set_test_appdata(&test_dir);
        std::env::set_var("OPENCODE_BIN_PATH", r"C:\monoloth_cache_test\opencode.exe");

        let config = AppConfig::new();
        assert!(config.get_cached_preset("opencode").is_none());
        let startup = StartupCommand {
            command: "opencode".into(),
            cmd_type: "preset".into(),
        };
        let (cmd, args, used_cache) = resolve_preset_with_cache(&config, &startup).unwrap();
        assert!(!used_cache);
        assert_eq!(cmd, r"C:\monoloth_cache_test\opencode.exe");
        assert!(args.is_empty());
        assert!(config.get_cached_preset("opencode").is_none());

        std::env::remove_var("OPENCODE_BIN_PATH");
        let _ = std::fs::remove_dir_all(&test_dir);
    }

    #[test]
    fn opencode_bin_path_overrides_cached_preset() {
        let _lock = TEST_LOCK.lock().unwrap();
        let test_dir = std::env::temp_dir().join("monoloth_test_opencode_bin_override");
        let _ = std::fs::remove_dir_all(&test_dir);
        std::fs::create_dir_all(&test_dir).unwrap();
        crate::config::set_test_appdata(&test_dir);

        let config = AppConfig::new();
        config.save_cached_preset(
            "opencode",
            "cmd",
            &["/C".to_string(), "opencode".to_string()],
        );

        let sentinel = r"C:\monoloth_test_sentinel_overrides_cache\opencode.exe";
        std::env::set_var("OPENCODE_BIN_PATH", sentinel);

        let startup = StartupCommand {
            command: "opencode".into(),
            cmd_type: "preset".into(),
        };
        let (cmd, args, used_cache) = resolve_preset_with_cache(&config, &startup).unwrap();
        assert!(!used_cache);
        assert_eq!(cmd, sentinel);
        assert!(args.is_empty());

        std::env::remove_var("OPENCODE_BIN_PATH");
        let _ = std::fs::remove_dir_all(&test_dir);
    }

    #[test]
    fn whitespace_opencode_bin_path_uses_cached_preset() {
        let _lock = TEST_LOCK.lock().unwrap();
        let test_dir = std::env::temp_dir().join("monoloth_test_ws_bin_path");
        let _ = std::fs::remove_dir_all(&test_dir);
        std::fs::create_dir_all(&test_dir).unwrap();
        crate::config::set_test_appdata(&test_dir);

        let config = AppConfig::new();
        config.save_cached_preset(
            "opencode",
            "cmd",
            &["/C".to_string(), "opencode".to_string()],
        );

        std::env::set_var("OPENCODE_BIN_PATH", "   ");

        let startup = StartupCommand {
            command: "opencode".into(),
            cmd_type: "preset".into(),
        };
        let (cmd, args, used_cache) = resolve_preset_with_cache(&config, &startup).unwrap();
        assert!(used_cache);
        assert_eq!(cmd, "cmd");
        assert_eq!(args, vec!["/C".to_string(), "opencode".to_string()]);

        std::env::remove_var("OPENCODE_BIN_PATH");
        let _ = std::fs::remove_dir_all(&test_dir);
    }

    #[test]
    fn should_record_history_excludes_panels_even_when_record_true() {
        assert!(!should_record_history("panel", true));
        assert!(!should_record_history("panel-tab-1", true));
        assert!(!should_record_history("panel-mtab-1-tab-2", true));
        assert!(should_record_history("main", true));
        assert!(should_record_history("main-tab-3", true));
        assert!(!should_record_history("main", false));
    }

    #[test]
    fn history_display_uses_preset_name_not_resolved_cmd() {
        assert_eq!(history_tool_label("claude"), "claude");
        assert_eq!(history_tool_label("opencode"), "opencode");
        assert_eq!(history_tool_label("my-agent --flag"), "my-agent --flag");
        assert_eq!(history_tool_label("/bin/zsh"), "zsh");
        assert_eq!(history_tool_label("  "), "shell");
    }
}
