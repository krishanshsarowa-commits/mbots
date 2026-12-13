use std::collections::BTreeMap;
use std::path::{Path, PathBuf};
use std::sync::Mutex;

const MAX_STORE_BYTES: u64 = 8 * 1024 * 1024;
const SECRETS_FILE_NAME: &str = "secrets.bin";

pub struct SecretStore {
    path: PathBuf,
    lock: Mutex<()>,
}

impl SecretStore {
    pub fn new(app_data_dir: PathBuf) -> Self {
        Self {
            path: app_data_dir.join(SECRETS_FILE_NAME),
            lock: Mutex::new(()),
        }
    }

    pub fn get(&self, key: &str) -> Result<Option<String>, String> {
        let _guard = self
            .lock
            .lock()
            .map_err(|_| "Secret store lock poisoned.")?;
        let map = self.read_map_locked()?;
        Ok(map.get(key).cloned())
    }

    pub fn set(&self, key: &str, value: &str) -> Result<(), String> {
        let _guard = self
            .lock
            .lock()
            .map_err(|_| "Secret store lock poisoned.")?;
        let mut map = self.read_map_locked()?;
        let trimmed = value.trim();
        if trimmed.is_empty() {
            map.remove(key);
        } else {
            map.insert(key.to_string(), trimmed.to_string());
        }
        self.write_map_locked(&map)
    }

    pub fn delete(&self, key: &str) -> Result<(), String> {
        let _guard = self
            .lock
            .lock()
            .map_err(|_| "Secret store lock poisoned.")?;
        let mut map = self.read_map_locked()?;
        if map.remove(key).is_some() {
            self.write_map_locked(&map)?;
        }
        Ok(())
    }

    pub fn delete_prefix(&self, prefix: &str) -> Result<(), String> {
        let _guard = self
            .lock
            .lock()
            .map_err(|_| "Secret store lock poisoned.")?;
        let mut map = self.read_map_locked()?;
        let before = map.len();
        map.retain(|k, _| !k.starts_with(prefix));
        if map.len() != before {
            self.write_map_locked(&map)?;
        }
        Ok(())
    }

    fn read_map_locked(&self) -> Result<BTreeMap<String, String>, String> {
        use std::io::Read;
        let mut options = std::fs::OpenOptions::new();
        options.read(true);
        #[cfg(unix)]
        {
            use std::os::unix::fs::OpenOptionsExt;
            options.custom_flags(libc::O_NOFOLLOW | libc::O_NONBLOCK);
        }
        #[cfg(windows)]
        {
            use std::os::windows::fs::OpenOptionsExt;
            options.custom_flags(
                windows_sys::Win32::Storage::FileSystem::FILE_FLAG_OPEN_REPARSE_POINT,
            );
        }
        let file = match options.open(&self.path) {
            Ok(file) => file,
            Err(e) if e.kind() == std::io::ErrorKind::NotFound => return Ok(BTreeMap::new()),
            Err(_) => return Err("Could not open saved app credentials safely.".into()),
        };
        let meta = file
            .metadata()
            .map_err(|_| "Could not inspect saved credentials.")?;
        if !meta.is_file() {
            return Err("Refused to access an unsafe credentials path.".into());
        }
        #[cfg(unix)]
        {
            use std::os::unix::fs::MetadataExt;
            if meta.nlink() != 1
                || meta.mode() & 0o077 != 0
                || meta.uid() != unsafe { libc::geteuid() }
            {
                return Err("Saved app credentials must be private to your account.".into());
            }
        }
        let mut raw = Vec::new();
        file.take(MAX_STORE_BYTES + 1)
            .read_to_end(&mut raw)
            .map_err(|_| "Could not read saved app credentials.")?;
        if raw.len() as u64 > MAX_STORE_BYTES {
            return Err("The credentials file is too large.".into());
        }
        if raw.is_empty() {
            return Ok(BTreeMap::new());
        }
        let plain = unprotect_bytes(&raw)?;
        serde_json::from_slice(&plain)
            .map_err(|_| "Saved app credentials could not be opened.".to_string())
    }

    fn write_map_locked(&self, map: &BTreeMap<String, String>) -> Result<(), String> {
        if let Some(parent) = self.path.parent() {
            std::fs::create_dir_all(parent)
                .map_err(|_| "Could not prepare credentials folder.".to_string())?;
        }
        if self.path.exists() {
            reject_symlink(&self.path)?;
        }
        let json = serde_json::to_vec(map)
            .map_err(|_| "Could not serialize app credentials.".to_string())?;
        let protected = protect_bytes(&json)?;
        if protected.len() as u64 > MAX_STORE_BYTES {
            return Err("The credentials file is too large.".into());
        }
        write_private_atomic(&self.path, &protected)
    }
}

pub fn mask_secret(raw: &str) -> String {
    let trimmed = raw.trim();
    let chars: Vec<char> = trimmed.chars().collect();
    if chars.len() <= 12 {
        return "••••••".to_string();
    }
    let prefix: String = chars.iter().take(4).collect();
    let suffix: String = chars.iter().rev().take(4).rev().collect();
    format!("{prefix}••••{suffix}")
}

pub fn constant_time_eq(a: &[u8], b: &[u8]) -> bool {
    if a.len() != b.len() {
        return false;
    }
    let mut diff = 0u8;
    for (&x, &y) in a.iter().zip(b.iter()) {
        diff |= x ^ y;
    }
    diff == 0
}

pub fn generate_random_token() -> Result<String, String> {
    let mut bytes = [0u8; 32];
    fill_os_random(&mut bytes)?;
    Ok(hex_encode(&bytes))
}

fn hex_encode(bytes: &[u8]) -> String {
    const HEX: &[u8; 16] = b"0123456789abcdef";
    let mut out = String::with_capacity(bytes.len() * 2);
    for &b in bytes {
        out.push(HEX[(b >> 4) as usize] as char);
        out.push(HEX[(b & 0x0f) as usize] as char);
    }
    out
}

fn reject_symlink(path: &Path) -> Result<(), String> {
    let meta = std::fs::symlink_metadata(path)
        .map_err(|_| "Could not inspect saved credentials file.".to_string())?;
    if meta.file_type().is_symlink() || !meta.file_type().is_file() {
        return Err("Refused to access an unsafe credentials path.".to_string());
    }
    Ok(())
}

fn write_private_atomic(path: &Path, bytes: &[u8]) -> Result<(), String> {
    let parent = path
        .parent()
        .ok_or_else(|| "Invalid credentials path.".to_string())?;
    let mut tmp = tempfile::Builder::new()
        .prefix(".secrets-")
        .suffix(".tmp")
        .tempfile_in(parent)
        .map_err(|_| "Could not create temporary credentials file.".to_string())?;

    #[cfg(unix)]
    {
        use std::os::unix::fs::PermissionsExt;
        tmp.as_file()
            .set_permissions(std::fs::Permissions::from_mode(0o600))
            .map_err(|_| "Could not lock down credentials permissions.".to_string())?;
    }

    use std::io::Write;
    tmp.write_all(bytes)
        .and_then(|_| tmp.as_file().sync_all())
        .map_err(|_| "Could not write credentials file.".to_string())?;

    tmp.persist(path)
        .map_err(|_| "Could not save credentials file.".to_string())?;
    Ok(())
}

#[cfg(unix)]
pub(crate) fn fill_os_random(buf: &mut [u8]) -> Result<(), String> {
    use std::io::Read;
    let mut f = std::fs::File::open("/dev/urandom")
        .map_err(|_| "Could not generate a secure session token.".to_string())?;
    f.read_exact(buf)
        .map_err(|_| "Could not read random bytes for session token.".to_string())
}

#[cfg(windows)]
pub(crate) fn fill_os_random(buf: &mut [u8]) -> Result<(), String> {
    use windows_sys::Win32::Security::Cryptography::{
        BCryptGenRandom, BCRYPT_USE_SYSTEM_PREFERRED_RNG,
    };
    let status = unsafe {
        BCryptGenRandom(
            std::ptr::null_mut(),
            buf.as_mut_ptr(),
            buf.len() as u32,
            BCRYPT_USE_SYSTEM_PREFERRED_RNG,
        )
    };
    if status != 0 {
        return Err("Could not generate a secure session token.".to_string());
    }
    Ok(())
}

#[cfg(unix)]
fn protect_bytes(plain: &[u8]) -> Result<Vec<u8>, String> {
    Ok(plain.to_vec())
}

#[cfg(unix)]
fn unprotect_bytes(raw: &[u8]) -> Result<Vec<u8>, String> {
    Ok(raw.to_vec())
}

#[cfg(windows)]
fn protect_bytes(plain: &[u8]) -> Result<Vec<u8>, String> {
    use windows_sys::Win32::Foundation::LocalFree;
    use windows_sys::Win32::Security::Cryptography::{
        CryptProtectData, CRYPTPROTECT_UI_FORBIDDEN, CRYPT_INTEGER_BLOB,
    };

    let input = CRYPT_INTEGER_BLOB {
        cbData: plain.len() as u32,
        pbData: plain.as_ptr() as *mut u8,
    };
    let mut output = CRYPT_INTEGER_BLOB {
        cbData: 0,
        pbData: std::ptr::null_mut(),
    };
    let ok = unsafe {
        CryptProtectData(
            &input,
            std::ptr::null(),
            std::ptr::null(),
            std::ptr::null_mut(),
            std::ptr::null(),
            CRYPTPROTECT_UI_FORBIDDEN,
            &mut output,
        )
    };
    if ok == 0 || output.pbData.is_null() {
        return Err("Could not protect saved app credentials.".to_string());
    }
    let slice = unsafe { std::slice::from_raw_parts(output.pbData, output.cbData as usize) };
    let protected = slice.to_vec();
    unsafe {
        LocalFree(output.pbData as _);
    }
    Ok(protected)
}

#[cfg(windows)]
fn unprotect_bytes(raw: &[u8]) -> Result<Vec<u8>, String> {
    use windows_sys::Win32::Foundation::LocalFree;
    use windows_sys::Win32::Security::Cryptography::{
        CryptUnprotectData, CRYPTPROTECT_UI_FORBIDDEN, CRYPT_INTEGER_BLOB,
    };

    let input = CRYPT_INTEGER_BLOB {
        cbData: raw.len() as u32,
        pbData: raw.as_ptr() as *mut u8,
    };
    let mut output = CRYPT_INTEGER_BLOB {
        cbData: 0,
        pbData: std::ptr::null_mut(),
    };
    let ok = unsafe {
        CryptUnprotectData(
            &input,
            std::ptr::null_mut(),
            std::ptr::null(),
            std::ptr::null_mut(),
            std::ptr::null(),
            CRYPTPROTECT_UI_FORBIDDEN,
            &mut output,
        )
    };
    if ok == 0 || output.pbData.is_null() {
        return Err("Could not unlock saved app credentials.".to_string());
    }
    let slice = unsafe { std::slice::from_raw_parts(output.pbData, output.cbData as usize) };
    let plain = slice.to_vec();
    unsafe {
        LocalFree(output.pbData as _);
    }
    Ok(plain)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[cfg(unix)]
    #[test]
    fn refuses_links_and_special_files() {
        let dir = tempfile::tempdir().unwrap();
        let store = SecretStore::new(dir.path().to_owned());
        store.set("key", "value").unwrap();
        let other = dir.path().join("other");
        std::fs::hard_link(&store.path, &other).unwrap();
        assert!(store.set("key", "changed").is_err());
        std::fs::remove_file(&store.path).unwrap();
        std::os::unix::fs::symlink(&other, &store.path).unwrap();
        assert!(store.get("key").is_err());
        std::fs::remove_file(&store.path).unwrap();
        std::fs::create_dir(&store.path).unwrap();
        assert!(store.get("key").is_err());
        assert_eq!(mask_secret("12345678"), "••••••");
    }

    #[test]
    fn secret_store_round_trips_masks_and_restricts_permissions() {
        let dir = tempfile::tempdir().expect("tempdir");
        let store = SecretStore::new(dir.path().to_path_buf());

        assert_eq!(store.get("composio_api_key").unwrap(), None);
        store
            .set("composio_api_key", "comp_live_1234567890abcd")
            .unwrap();
        assert_eq!(
            store.get("composio_api_key").unwrap().as_deref(),
            Some("comp_live_1234567890abcd")
        );
        assert_eq!(mask_secret("comp_live_1234567890abcd"), "comp••••abcd");
        assert_eq!(mask_secret("short"), "••••••");

        #[cfg(unix)]
        {
            use std::os::unix::fs::PermissionsExt;
            let mode = std::fs::metadata(dir.path().join(SECRETS_FILE_NAME))
                .unwrap()
                .permissions()
                .mode()
                & 0o777;
            assert_eq!(mode, 0o600);
        }

        store
            .set("app:abc:headers", r#"{"Authorization":"Bearer x"}"#)
            .unwrap();
        store.delete_prefix("app:abc:").unwrap();
        assert_eq!(store.get("app:abc:headers").unwrap(), None);
        assert!(store.get("composio_api_key").unwrap().is_some());

        let token1 = generate_random_token().unwrap();
        let token2 = generate_random_token().unwrap();
        assert_eq!(token1.len(), 64);
        assert_ne!(token1, token2);
        assert!(constant_time_eq(token1.as_bytes(), token1.as_bytes()));
        assert!(!constant_time_eq(token1.as_bytes(), token2.as_bytes()));
    }
}
