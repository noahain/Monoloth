use std::path::PathBuf;
use std::process::Command;

mod app_icons;
mod browser;
mod clipboard;
mod config;
mod extensions;
mod fonts;
mod fs;
mod git;
mod history;
mod image;
mod managed;
mod mcp;
mod media;
mod native_context;
mod profile;
mod services;
mod shell;
mod tasks;
mod terminal;
mod version;
mod watcher;
mod whiteboards;
mod window;

pub use app_icons::*;
pub use browser::*;
pub use clipboard::*;
pub use config::*;
pub use extensions::*;
pub use fonts::*;
pub use fs::*;
pub use git::*;
pub use history::*;
pub use image::*;
pub use managed::*;
pub use mcp::*;
pub use media::*;
pub use native_context::*;
pub use profile::*;
pub use services::*;
pub use shell::*;
pub use tasks::*;
pub use terminal::*;
pub use version::*;
pub use watcher::*;
pub use whiteboards::*;
pub use window::*;

pub(super) fn expand_env_vars(path: &str) -> String {
    let mut result = String::new();
    let mut chars = path.chars().peekable();
    while let Some(c) = chars.next() {
        if c == '%' {
            let mut var_name = String::new();
            let mut found_closing = false;
            while let Some(&next) = chars.peek() {
                if next == '%' {
                    chars.next();
                    found_closing = true;
                    break;
                }
                var_name.push(next);
                chars.next();
            }
            if found_closing {
                if let Ok(val) = std::env::var(&var_name) {
                    result.push_str(&val);
                } else {
                    result.push('%');
                    result.push_str(&var_name);
                    result.push('%');
                }
            } else {
                result.push('%');
                result.push_str(&var_name);
            }
        } else if c == '~' && !cfg!(windows) && result.is_empty() {
            if chars.peek().map_or(true, |&next| next == '/' || next == ':') {
                if let Ok(home) = std::env::var("HOME") {
                    result.push_str(&home);
                } else {
                    result.push('~');
                }
            } else {
                result.push('~');
            }
        } else {
            result.push(c);
        }
    }
    if cfg!(windows) {
        result
    } else {
        shellexpand::env_with_context_no_errors(&result, |var| std::env::var(var).ok()).into_owned()
    }
}

pub(super) fn clean_path(path: &str) -> String {
    let s = if cfg!(windows) && path.starts_with("\\\\?\\") {
        path[4..].to_string()
    } else {
        path.to_string()
    };
    if s.starts_with("UNC\\") || s.starts_with("unc\\") {
        format!("\\\\{}", &s[4..])
    } else {
        s
    }
}

pub(super) fn parse_path(path: &str) -> PathBuf {
    PathBuf::from(expand_env_vars(path))
}

pub(super) fn shell_command(command: &str, shell: &str) -> Command {
    #[cfg(windows)]
    {
        use std::os::windows::process::CommandExt;
        const CREATE_NO_WINDOW: u32 = 0x08000000;
        let mut cmd = if shell == "powershell" || shell == "pwsh" {
            let mut c = Command::new("powershell");
            c.args(["-NoProfile", "-Command", command]);
            c
        } else {
            let mut c = Command::new("cmd");
            c.args(["/C", command]);
            c
        };
        cmd.creation_flags(CREATE_NO_WINDOW);
        cmd
    }
    #[cfg(not(windows))]
    {
        let _ = shell;
        let mut cmd = Command::new("sh");
        cmd.args(["-c", command]);
        cmd
    }
}
