use std::collections::HashMap;
use std::sync::{Mutex, MutexGuard, OnceLock};

const MAX_SECRET_BYTES: usize = 2048;

fn cache() -> &'static Mutex<HashMap<String, String>> {
    static CACHE: OnceLock<Mutex<HashMap<String, String>>> = OnceLock::new();
    CACHE.get_or_init(|| Mutex::new(HashMap::new()))
}

fn cache_guard() -> MutexGuard<'static, HashMap<String, String>> {
    cache()
        .lock()
        .unwrap_or_else(|poison| poison.into_inner())
}

fn valid_id(id: &str) -> bool {
    !id.is_empty()
        && id.len() <= 64
        && id
            .bytes()
            .all(|byte| byte.is_ascii_alphanumeric() || byte == b'-' || byte == b'_')
}

fn validate_secret(secret: &str) -> Result<(), String> {
    if secret.len() > MAX_SECRET_BYTES || secret.as_bytes().contains(&0) {
        return Err("Credential is too long or contains an invalid character.".into());
    }
    Ok(())
}

pub fn store_secret(id: &str, secret: &str) -> Result<(), String> {
    if !valid_id(id) {
        return Err("Invalid connection id.".into());
    }
    validate_secret(secret)?;
    let result = platform::store(id, secret);
    cache_guard().insert(id.to_string(), secret.to_string());
    result
}

pub fn remember_session_secret(id: &str, secret: &str) -> Result<(), String> {
    if !valid_id(id) {
        return Err("Invalid connection id.".into());
    }
    validate_secret(secret)?;
    cache_guard().insert(id.to_string(), secret.to_string());
    Ok(())
}

pub fn forget_session_secret(id: &str) {
    if !valid_id(id) {
        return;
    }
    cache_guard().remove(id);
}

pub fn load_secret(id: &str) -> Result<Option<String>, String> {
    if !valid_id(id) {
        return Err("Invalid connection id.".into());
    }
    if let Some(secret) = cache_guard().get(id).cloned() {
        return Ok(Some(secret));
    }
    let loaded = platform::load(id)?;
    if let Some(secret) = &loaded {
        cache_guard().insert(id.to_string(), secret.clone());
    }
    Ok(loaded)
}

pub fn delete_secret(id: &str) -> Result<(), String> {
    if !valid_id(id) {
        return Err("Invalid connection id.".into());
    }
    cache_guard().remove(id);
    platform::delete(id)
}

#[cfg(windows)]
mod platform {
    use winapi::shared::minwindef::LPBYTE;
    use winapi::um::wincred::{
        CredDeleteW, CredFree, CredReadW, CredWriteW, CREDENTIALW, CRED_PERSIST_LOCAL_MACHINE,
        CRED_TYPE_GENERIC,
    };
    use winapi::um::winnt::{LPCWSTR, PVOID};

    fn wide(value: &str) -> Vec<u16> {
        value.encode_utf16().chain(std::iter::once(0)).collect()
    }

    fn target_name(id: &str) -> Vec<u16> {
        wide(&format!("MonolothExtensions:{}", id))
    }

    pub fn store(id: &str, secret: &str) -> Result<(), String> {
        let mut target = target_name(id);
        let mut user = wide("Monoloth Extensions");
        let mut blob = secret.as_bytes().to_vec();
        let mut credential: CREDENTIALW = unsafe { std::mem::zeroed() };
        credential.Type = CRED_TYPE_GENERIC;
        credential.TargetName = target.as_mut_ptr();
        credential.UserName = user.as_mut_ptr();
        credential.CredentialBlobSize = blob.len() as u32;
        credential.CredentialBlob = blob.as_mut_ptr() as LPBYTE;
        credential.Persist = CRED_PERSIST_LOCAL_MACHINE;
        let written = unsafe { CredWriteW(&mut credential as *mut CREDENTIALW, 0) };
        if written == 0 {
            return Err("Secure credential storage is unavailable.".into());
        }
        Ok(())
    }

    pub fn load(id: &str) -> Result<Option<String>, String> {
        let target = target_name(id);
        let mut pointer: *mut CREDENTIALW = std::ptr::null_mut();
        let read = unsafe {
            CredReadW(
                target.as_ptr() as LPCWSTR,
                CRED_TYPE_GENERIC,
                0,
                &mut pointer,
            )
        };
        if read == 0 || pointer.is_null() {
            return Ok(None);
        }
        let secret = unsafe {
            let credential = &*pointer;
            let slice = if credential.CredentialBlob.is_null() || credential.CredentialBlobSize == 0 {
                &[][..]
            } else {
                std::slice::from_raw_parts(
                    credential.CredentialBlob,
                    credential.CredentialBlobSize as usize,
                )
            };
            String::from_utf8_lossy(slice).into_owned()
        };
        unsafe { CredFree(pointer as PVOID) };
        Ok(Some(secret))
    }

    pub fn delete(id: &str) -> Result<(), String> {
        let target = target_name(id);
        unsafe {
            CredDeleteW(
                target.as_ptr() as LPCWSTR,
                CRED_TYPE_GENERIC,
                0,
            );
        }
        Ok(())
    }
}

#[cfg(target_os = "macos")]
mod platform {
    use std::process::Command;

    const SERVICE: &str = "MonolothExtensions";

    pub fn store(id: &str, secret: &str) -> Result<(), String> {
        let output = Command::new("/usr/bin/security")
            .args([
                "add-generic-password",
                "-U",
                "-s",
                SERVICE,
                "-a",
                id,
                "-w",
                secret,
            ])
            .output()
            .map_err(|_| "Secure credential storage is unavailable.".to_string())?;
        if !output.status.success() {
            return Err("Secure credential storage is unavailable.".into());
        }
        Ok(())
    }

    pub fn load(id: &str) -> Result<Option<String>, String> {
        let output = Command::new("/usr/bin/security")
            .args(["find-generic-password", "-s", SERVICE, "-a", id, "-w"])
            .output()
            .map_err(|_| "Secure credential storage is unavailable.".to_string())?;
        if !output.status.success() {
            return Ok(None);
        }
        let mut secret = String::from_utf8_lossy(&output.stdout).into_owned();
        if secret.ends_with('\n') {
            secret.pop();
            if secret.ends_with('\r') {
                secret.pop();
            }
        }
        Ok(Some(secret))
    }

    pub fn delete(id: &str) -> Result<(), String> {
        let _ = Command::new("/usr/bin/security")
            .args(["delete-generic-password", "-s", SERVICE, "-a", id])
            .output();
        Ok(())
    }
}

#[cfg(target_os = "linux")]
mod platform {
    use std::io::Write;
    use std::process::{Command, Stdio};

    pub fn store(id: &str, secret: &str) -> Result<(), String> {
        let mut child = Command::new("secret-tool")
            .args([
                "store",
                "--label=Monoloth extension connection",
                "application",
                "monoloth-extensions",
                "connection",
                id,
            ])
            .stdin(Stdio::piped())
            .stdout(Stdio::null())
            .stderr(Stdio::null())
            .spawn()
            .map_err(|_| "Secure credential storage is unavailable.".to_string())?;
        if let Some(mut stdin) = child.stdin.take() {
            stdin
                .write_all(secret.as_bytes())
                .map_err(|_| "Secure credential storage is unavailable.".to_string())?;
        }
        let status = child
            .wait()
            .map_err(|_| "Secure credential storage is unavailable.".to_string())?;
        if !status.success() {
            return Err("Secure credential storage is unavailable.".into());
        }
        Ok(())
    }

    pub fn load(id: &str) -> Result<Option<String>, String> {
        let output = Command::new("secret-tool")
            .args([
                "lookup",
                "application",
                "monoloth-extensions",
                "connection",
                id,
            ])
            .output()
            .map_err(|_| "Secure credential storage is unavailable.".to_string())?;
        if !output.status.success() {
            return Ok(None);
        }
        let mut secret = String::from_utf8_lossy(&output.stdout).into_owned();
        if secret.ends_with('\n') {
            secret.pop();
            if secret.ends_with('\r') {
                secret.pop();
            }
        }
        Ok(Some(secret))
    }

    pub fn delete(id: &str) -> Result<(), String> {
        let status = Command::new("secret-tool")
            .args([
                "clear",
                "application",
                "monoloth-extensions",
                "connection",
                id,
            ])
            .status();
        if let Ok(exit) = status {
            if !exit.success() {
                return Ok(());
            }
        }
        Ok(())
    }
}

#[cfg(not(any(windows, target_os = "macos", target_os = "linux")))]
mod platform {
    pub fn store(_id: &str, _secret: &str) -> Result<(), String> {
        Err("Secure credential storage is unavailable.".into())
    }

    pub fn load(_id: &str) -> Result<Option<String>, String> {
        Ok(None)
    }

    pub fn delete(_id: &str) -> Result<(), String> {
        Ok(())
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn rejects_invalid_connection_ids_and_secrets_before_storage() {
        assert!(store_secret("bad/id", "secret").is_err());
        assert!(load_secret("bad/id").is_err());
        assert!(delete_secret("").is_err());
        let too_long = "x".repeat(MAX_SECRET_BYTES + 1);
        assert!(store_secret("good-id", &too_long).is_err());
        assert!(store_secret("good-id", "bad\0secret").is_err());
    }
}
