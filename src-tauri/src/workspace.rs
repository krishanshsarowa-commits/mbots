use chrono::{DateTime, Local, TimeZone};
use serde::{Deserialize, Serialize};
use std::collections::HashSet;
use std::fs::{self, File};
use std::io::{Read, Seek, SeekFrom, Write};
use std::path::{Path, PathBuf};
#[cfg(test)]
use std::sync::atomic::{AtomicU64, Ordering};
use std::sync::Mutex;

pub const AGENTS_FILENAME: &str = "AGENTS.md";
pub const MEMORY_FILENAME: &str = "MEMORY.md";
pub const RUN_LOG_FILENAME: &str = "RUN-LOG.md";
pub const METADATA_FILENAME: &str = "minion.json";
pub const LET_GO_DIR: &str = ".let-go";
pub const MAX_FOLDER_LEN: usize = 40;
pub const HEADER_START_MARKER: &str = "<!-- mbots:header:start -->";
pub const HEADER_END_MARKER: &str = "<!-- mbots:header:end -->";
const AGENTS_WORKSPACE_GUIDANCE: &str = "Your workspace is this folder. Keep MEMORY.md up to date with what you learn about the business, ongoing work, and things to remember. Never delete files in this folder.";

static LOG_LOCK: Mutex<()> = Mutex::new(());
const LOG_VIEW_BYTES: u64 = 128 * 1024;
const MAX_DOCUMENT_BYTES: u64 = 2 * 1024 * 1024;

#[cfg(test)]
static TMP_COUNTER: AtomicU64 = AtomicU64::new(1);

#[derive(Debug, Clone)]
pub struct WorkspaceRoot {
    root: PathBuf,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct MinionMetadata {
    pub name: String,
    pub role_id: String,
    pub role_name: String,
    pub character_id: String,
    pub palette_id: String,
    pub created_at: i64,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct MinionInstructions {
    pub content: String,
    pub recreated: bool,
}

#[derive(Debug, Clone)]
pub struct RunLogEntry {
    pub thread_title: String,
    pub provider_label: String,
    pub model: Option<String>,
    pub status: String,
    pub user_prompt: String,
    pub summary: String,
}

impl WorkspaceRoot {
    pub fn new(root: PathBuf) -> Result<Self, String> {
        fs::create_dir_all(&root)
            .map_err(|e| format!("Failed to prepare workspace root {}: {e}", root.display()))?;
        Ok(Self { root })
    }

    #[cfg(test)]
    pub fn path(&self) -> &Path {
        &self.root
    }

    pub(crate) fn canonical_root(&self) -> Result<PathBuf, String> {
        fs::create_dir_all(&self.root).map_err(|e| {
            format!(
                "Failed to create workspace root {}: {e}",
                self.root.display()
            )
        })?;
        fs::canonicalize(&self.root).map_err(|e| {
            format!(
                "Failed to resolve workspace root {}: {e}",
                self.root.display()
            )
        })
    }

    pub fn allocate_unique_folder(
        &self,
        name: &str,
        existing_db_folders: &HashSet<String>,
    ) -> Result<String, String> {
        let base = slugify_name(name);
        let canonical_root = self.canonical_root()?;

        let mut suffix: u32 = 1;
        loop {
            let candidate = if suffix == 1 {
                base.clone()
            } else {
                let suffix_str = format!("-{suffix}");
                let max_base = MAX_FOLDER_LEN.saturating_sub(suffix_str.len());
                let trimmed_base = base
                    .chars()
                    .take(max_base)
                    .collect::<String>()
                    .trim_end_matches('-')
                    .to_string();
                let prefix = if trimmed_base.is_empty() {
                    "minion".to_string()
                } else {
                    trimmed_base
                };
                format!("{prefix}{suffix_str}")
            };

            let disk_exists = canonical_root.join(&candidate).exists();
            if !existing_db_folders.contains(&candidate) && !disk_exists {
                validate_folder_name(&candidate)?;
                return Ok(candidate);
            }

            suffix = suffix
                .checked_add(1)
                .ok_or_else(|| "Unable to allocate a unique workspace folder name.".to_string())?;
        }
    }

    pub fn resolve_minion_dir(&self, folder: &str) -> Result<PathBuf, String> {
        validate_folder_name(folder)?;
        let canonical_root = self.canonical_root()?;
        let candidate = canonical_root.join(folder);

        if let Ok(meta) = fs::symlink_metadata(&candidate) {
            if !meta.is_dir() || is_link(&meta) {
                return Err("Workspace folder cannot be a symbolic link.".to_string());
            }
            let canonical_target = fs::canonicalize(&candidate)
                .map_err(|e| format!("Failed to resolve workspace folder: {e}"))?;
            if !canonical_target.starts_with(&canonical_root) || canonical_target == canonical_root
            {
                return Err("Resolved workspace path escapes workspace root.".to_string());
            }
            return Ok(canonical_target);
        }

        if candidate.parent() != Some(canonical_root.as_path()) {
            return Err("Resolved workspace path escapes workspace root.".to_string());
        }
        Ok(candidate)
    }

    fn resolve_file_in_dir(&self, minion_dir: &Path, filename: &str) -> Result<PathBuf, String> {
        let canonical_root = self.canonical_root()?;
        let canonical_dir = fs::canonicalize(minion_dir)
            .map_err(|e| format!("Failed to resolve minion folder: {e}"))?;
        if !canonical_dir.starts_with(&canonical_root) || canonical_dir == canonical_root {
            return Err("Minion folder escapes workspace root.".to_string());
        }

        let target = canonical_dir.join(filename);
        if let Ok(meta) = fs::symlink_metadata(&target) {
            if !meta.is_file() || is_link(&meta) {
                return Err(format!("Refusing to access symbolic link '{filename}'."));
            }
            let canonical_file = fs::canonicalize(&target)
                .map_err(|e| format!("Failed to resolve '{filename}': {e}"))?;
            if !canonical_file.starts_with(&canonical_dir) {
                return Err(format!("File '{filename}' escapes minion folder."));
            }
            return Ok(canonical_file);
        }

        if target.parent() != Some(canonical_dir.as_path()) {
            return Err(format!("File '{filename}' escapes minion folder."));
        }
        Ok(target)
    }

    pub fn create_minion_workspace(
        &self,
        folder: &str,
        metadata: &MinionMetadata,
        role_purpose: &str,
        instructions_body: &str,
        created_dirs: &mut Vec<PathBuf>,
    ) -> Result<(), String> {
        let dir = self.resolve_minion_dir(folder)?;
        fs::create_dir(&dir).map_err(|e| format!("Failed to create workspace folder: {e}"))?;

        created_dirs.push(dir.clone());
        let agents_path = self.resolve_file_in_dir(&dir, AGENTS_FILENAME)?;
        let memory_path = self.resolve_file_in_dir(&dir, MEMORY_FILENAME)?;
        let meta_path = self.resolve_file_in_dir(&dir, METADATA_FILENAME)?;

        let agents_content = render_agents_md(
            &metadata.name,
            &metadata.role_name,
            role_purpose,
            instructions_body,
        );
        let memory_content = render_memory_md(&metadata.name);
        let meta_json = serde_json::to_string_pretty(metadata)
            .map_err(|e| format!("Failed to serialize minion metadata: {e}"))?
            + "\n";

        atomic_write_file(&agents_path, agents_content.as_bytes())?;
        atomic_write_file(&memory_path, memory_content.as_bytes())?;
        atomic_write_file(&meta_path, meta_json.as_bytes())?;

        Ok(())
    }

    pub fn update_minion_metadata(
        &self,
        folder: &str,
        metadata: &MinionMetadata,
    ) -> Result<(), String> {
        let dir = self.resolve_minion_dir(folder)?;
        if !dir.exists() {
            return Ok(());
        }
        let meta_path = self.resolve_file_in_dir(&dir, METADATA_FILENAME)?;
        let meta_json = serde_json::to_string_pretty(metadata)
            .map_err(|e| format!("Failed to serialize minion metadata: {e}"))?
            + "\n";
        atomic_write_file(&meta_path, meta_json.as_bytes())
    }

    pub fn read_or_recreate_instructions(
        &self,
        folder: &str,
        minion_name: &str,
        role_name: &str,
        role_purpose: &str,
        role_instructions: &str,
    ) -> Result<MinionInstructions, String> {
        let dir = self.resolve_minion_dir(folder)?;
        if !dir.exists() {
            fs::create_dir_all(&dir)
                .map_err(|e| format!("Failed to recreate workspace folder: {e}"))?;
        }

        let agents_path = self.resolve_file_in_dir(&dir, AGENTS_FILENAME)?;
        if agents_path.exists() {
            let raw = read_document(&agents_path)
                .map_err(|e| format!("Failed to read instructions file: {e}"))?;
            return Ok(MinionInstructions {
                content: extract_agents_body(&raw),
                recreated: false,
            });
        }

        let regenerated =
            render_agents_md(minion_name, role_name, role_purpose, role_instructions);
        atomic_write_file(&agents_path, regenerated.as_bytes())?;
        Ok(MinionInstructions {
            content: role_instructions.to_string(),
            recreated: true,
        })
    }

    pub fn write_instructions(
        &self,
        folder: &str,
        minion_name: &str,
        role_name: &str,
        role_purpose: &str,
        body: &str,
    ) -> Result<(), String> {
        let dir = self.resolve_minion_dir(folder)?;
        if !dir.exists() {
            fs::create_dir_all(&dir)
                .map_err(|e| format!("Failed to create workspace folder: {e}"))?;
        }
        let agents_path = self.resolve_file_in_dir(&dir, AGENTS_FILENAME)?;
        let rendered = render_agents_md(minion_name, role_name, role_purpose, body);
        atomic_write_file(&agents_path, rendered.as_bytes())
    }

    pub fn refresh_minion_instructions_header(
        &self,
        folder: &str,
        minion_name: &str,
        role_name: &str,
        role_purpose: &str,
    ) -> Result<(), String> {
        let dir = self.resolve_minion_dir(folder)?;
        if !dir.exists() {
            return Ok(());
        }
        let agents_path = self.resolve_file_in_dir(&dir, AGENTS_FILENAME)?;
        if !agents_path.exists() {
            return Ok(());
        }
        let raw = read_document(&agents_path)
            .map_err(|e| format!("Failed to read instructions file: {e}"))?;
        let updated = refresh_agents_header(&raw, minion_name, role_name, role_purpose);
        atomic_write_file(&agents_path, updated.as_bytes())
    }

    pub fn ensure_folder_exists(&self, folder: &str) -> Result<PathBuf, String> {
        let dir = self.resolve_minion_dir(folder)?;
        if !dir.exists() {
            fs::create_dir_all(&dir)
                .map_err(|e| format!("Failed to create workspace folder: {e}"))?;
        }
        self.resolve_minion_dir(folder)
    }

    pub fn read_agents_raw(
        &self,
        folder: &str,
        minion_name: &str,
        role_name: &str,
        role_purpose: &str,
        role_instructions: &str,
    ) -> Result<String, String> {
        let dir = self.ensure_folder_exists(folder)?;
        let agents_path = self.resolve_file_in_dir(&dir, AGENTS_FILENAME)?;
        if agents_path.exists() {
            return read_document(&agents_path)
                .map_err(|e| format!("Failed to read instructions file: {e}"));
        }
        let rendered =
            render_agents_md(minion_name, role_name, role_purpose, role_instructions);
        atomic_write_file(&agents_path, rendered.as_bytes())?;
        Ok(rendered)
    }

    pub fn read_or_recreate_memory(
        &self,
        folder: &str,
        minion_name: &str,
    ) -> Result<String, String> {
        let dir = self.ensure_folder_exists(folder)?;
        let memory_path = self.resolve_file_in_dir(&dir, MEMORY_FILENAME)?;
        if memory_path.exists() {
            return read_document(&memory_path)
                .map_err(|e| format!("Failed to read memory file: {e}"));
        }
        let starter = render_memory_md(minion_name);
        atomic_write_file(&memory_path, starter.as_bytes())?;
        Ok(starter)
    }

    pub fn write_memory(&self, folder: &str, content: &str) -> Result<(), String> {
        let dir = self.ensure_folder_exists(folder)?;
        let memory_path = self.resolve_file_in_dir(&dir, MEMORY_FILENAME)?;
        atomic_write_file(&memory_path, content.as_bytes())
    }

    pub fn read_run_log(&self, folder: &str) -> Result<String, String> {
        let dir = self.resolve_minion_dir(folder)?;
        if !dir.exists() {
            return Ok(String::new());
        }
        let log_path = self.resolve_file_in_dir(&dir, RUN_LOG_FILENAME)?;
        if !log_path.exists() {
            return Ok(String::new());
        }
        let _guard = LOG_LOCK.lock().map_err(|_| "Activity log unavailable.")?;
        read_recent_log(&log_path).map_err(|e| format!("Failed to read activity: {e}"))
    }

    pub fn append_run_log(
        &self,
        folder: &str,
        minion_name: &str,
        entry: &RunLogEntry,
    ) -> Result<(), String> {
        let dir = self.ensure_folder_exists(folder)?;
        let log_path = self.resolve_file_in_dir(&dir, RUN_LOG_FILENAME)?;
        let _guard = LOG_LOCK.lock().map_err(|_| "Activity log unavailable.")?;
        let mut log = open_document(&log_path, true)
            .map_err(|e| format!("Failed to open activity log: {e}"))?;
        let header = if log.metadata().map_err(|e| e.to_string())?.len() == 0 {
            format!("# Activity Log — {minion_name}\n\n")
        } else {
            String::new()
        };

        let timestamp = Local::now().format("%Y-%m-%d %H:%M:%S").to_string();
        let model_part = entry
            .model
            .as_deref()
            .filter(|m| !m.trim().is_empty())
            .map(|m| format!(" · {m}"))
            .unwrap_or_default();
        let prompt_line = truncate_single_line(&entry.user_prompt, 160);
        let summary_line = truncate_single_line(&entry.summary, 280);

        let block = format!(
            "## {timestamp} — {} ({}{} · {})\n- **Request:** {}\n- **Result:** {}\n\n",
            entry.thread_title,
            entry.provider_label,
            model_part,
            entry.status,
            prompt_line,
            if summary_line.is_empty() {
                "(no text response)"
            } else {
                &summary_line
            }
        );

        log.write_all(format!("{header}{block}").as_bytes())
            .map_err(|e| format!("Failed to save activity: {e}"))
    }

    pub fn archive_minion_folder(&self, folder: &str) -> Result<Option<PathBuf>, String> {
        let source = self.resolve_minion_dir(folder)?;
        if !source.exists() {
            return Ok(None);
        }

        let canonical_root = self.canonical_root()?;
        let let_go_dir = canonical_root.join(LET_GO_DIR);
        fs::create_dir_all(&let_go_dir)
            .map_err(|e| format!("Failed to prepare archive folder: {e}"))?;

        let canonical_let_go = fs::canonicalize(&let_go_dir)
            .map_err(|e| format!("Failed to resolve archive folder: {e}"))?;
        if !canonical_let_go.starts_with(&canonical_root) {
            return Err("Archive folder escapes workspace root.".to_string());
        }

        let stamp = current_local_archive_timestamp();
        let mut suffix: u32 = 1;
        let dest = loop {
            let name = if suffix == 1 {
                format!("{folder}-{stamp}")
            } else {
                format!("{folder}-{stamp}-{suffix}")
            };
            let candidate = canonical_let_go.join(name);
            if !candidate.exists() {
                break candidate;
            }
            suffix = suffix
                .checked_add(1)
                .ok_or_else(|| "Unable to choose archive destination name.".to_string())?;
        };

        fs::rename(&source, &dest)
            .map_err(|e| format!("Failed to move workspace folder to archive: {e}"))?;
        Ok(Some(dest))
    }
}

pub fn slugify_name(name: &str) -> String {
    let mut slug = String::with_capacity(name.len().min(MAX_FOLDER_LEN));
    let mut last_dash = false;

    for ch in name.chars() {
        let lower = ch.to_ascii_lowercase();
        if lower.is_ascii_lowercase() || lower.is_ascii_digit() {
            slug.push(lower);
            last_dash = false;
        } else if !last_dash && !slug.is_empty() {
            slug.push('-');
            last_dash = true;
        }
    }

    let trimmed = slug.trim_matches('-');
    let truncated: String = trimmed.chars().take(MAX_FOLDER_LEN).collect();
    let final_slug = truncated.trim_end_matches('-');

    // Windows device names are reserved even when followed by an extension.
    if matches!(final_slug, "con" | "prn" | "aux" | "nul")
        || matches!(final_slug.as_bytes(), [b'c', b'o', b'm', b'1'..=b'9'] | [b'l', b'p', b't', b'1'..=b'9'])
    {
        return format!("minion-{final_slug}");
    }
    if final_slug.is_empty() {
        "minion".to_string()
    } else {
        final_slug.to_string()
    }
}

pub fn validate_folder_name(folder: &str) -> Result<(), String> {
    if folder.is_empty() || folder.len() > MAX_FOLDER_LEN {
        return Err("Invalid workspace folder name.".to_string());
    }
    if folder.starts_with('.') || folder.starts_with('-') || folder.ends_with('-') {
        return Err("Invalid workspace folder name.".to_string());
    }
    if folder.contains("..") || folder.contains('/') || folder.contains('\\') || folder.contains('\0')
    {
        return Err("Workspace folder name contains forbidden path characters.".to_string());
    }
    if !folder
        .chars()
        .all(|c| c.is_ascii_lowercase() || c.is_ascii_digit() || c == '-')
    {
        return Err("Workspace folder name must use lowercase ASCII letters, digits, or hyphens.".to_string());
    }
    Ok(())
}

pub fn render_agents_header(minion_name: &str, role_name: &str, role_purpose: &str) -> String {
    format!(
        "{HEADER_START_MARKER}\n# {minion_name}\n**Role:** {role_name}\n**Purpose:** {role_purpose}\n\n{AGENTS_WORKSPACE_GUIDANCE}\n{HEADER_END_MARKER}"
    )
}

pub fn render_agents_md(
    minion_name: &str,
    role_name: &str,
    role_purpose: &str,
    body: &str,
) -> String {
    let header = render_agents_header(minion_name, role_name, role_purpose);
    if body.is_empty() {
        format!("{header}\n")
    } else {
        format!("{header}\n\n{body}\n")
    }
}

pub fn extract_agents_body(raw: &str) -> String {
    if let Some(start_idx) = raw.find(HEADER_START_MARKER) {
        let after_start = start_idx + HEADER_START_MARKER.len();
        if let Some(end_rel) = raw[after_start..].find(HEADER_END_MARKER) {
            let after_end = after_start + end_rel + HEADER_END_MARKER.len();
            let rest = &raw[after_end..];
            let without_sep = rest
                .strip_prefix("\r\n\r\n")
                .or_else(|| rest.strip_prefix("\n\n"))
                .or_else(|| rest.strip_prefix("\r\n"))
                .or_else(|| rest.strip_prefix('\n'))
                .unwrap_or(rest);
            let without_trailing_nl = without_sep
                .strip_suffix("\r\n")
                .or_else(|| without_sep.strip_suffix('\n'))
                .unwrap_or(without_sep);
            return without_trailing_nl.to_string();
        }
    }
    raw.to_string()
}

pub fn refresh_agents_header(
    raw: &str,
    minion_name: &str,
    role_name: &str,
    role_purpose: &str,
) -> String {
    let header = render_agents_header(minion_name, role_name, role_purpose);
    if let Some(start_idx) = raw.find(HEADER_START_MARKER) {
        let after_start = start_idx + HEADER_START_MARKER.len();
        if let Some(end_rel) = raw[after_start..].find(HEADER_END_MARKER) {
            let end_idx = after_start + end_rel + HEADER_END_MARKER.len();
            let tail = &raw[end_idx..];
            return format!("{header}{tail}");
        }
    }
    if raw.is_empty() {
        format!("{header}\n")
    } else if raw.ends_with('\n') {
        format!("{header}\n\n{raw}")
    } else {
        format!("{header}\n\n{raw}\n")
    }
}

pub fn render_memory_md(minion_name: &str) -> String {
    format!(
        "# Memory — {minion_name}\n\n## About the business\n\n## Ongoing work\n\n## Things to remember\n"
    )
}

pub fn truncate_single_line(input: &str, max_chars: usize) -> String {
    let collapsed = input
        .lines()
        .flat_map(|line| line.trim_start().trim_start_matches('#').split_whitespace())
        .take(max_chars + 1)
        .collect::<Vec<_>>()
        .join(" ");
    let count = collapsed.chars().count();
    if count <= max_chars {
        collapsed
    } else {
        let trimmed: String = collapsed.chars().take(max_chars.saturating_sub(1)).collect();
        format!("{trimmed}…")
    }
}

pub(crate) fn is_link(metadata: &fs::Metadata) -> bool {
    #[cfg(windows)]
    {
        use std::os::windows::fs::MetadataExt;
        metadata.file_attributes() & 0x400 != 0 // FILE_ATTRIBUTE_REPARSE_POINT
    }
    #[cfg(not(windows))]
    metadata.file_type().is_symlink()
}

pub(crate) fn open_document(path: &Path, append: bool) -> std::io::Result<File> {
    let mut options = fs::OpenOptions::new();
    options.read(!append).append(append).create(append);
    #[cfg(unix)]
    {
        use std::os::unix::fs::OpenOptionsExt;
        options
            .custom_flags(libc::O_NOFOLLOW | libc::O_NONBLOCK)
            .mode(0o600);
    }
    #[cfg(windows)]
    {
        use std::os::windows::fs::OpenOptionsExt;
        options.custom_flags(0x0020_0000); // FILE_FLAG_OPEN_REPARSE_POINT
    }
    let file = options.open(path)?;
    let metadata = file.metadata()?;
    if !metadata.is_file() || is_link(&metadata) {
        return Err(std::io::Error::other("Choose a regular workspace file."));
    }
    #[cfg(unix)]
    {
        use std::os::unix::fs::MetadataExt;
        if metadata.nlink() != 1 {
            return Err(std::io::Error::other("Linked files are not supported."));
        }
    }
    #[cfg(windows)]
    {
        use std::os::windows::io::AsRawHandle;
        use windows_sys::Win32::Storage::FileSystem::{
            GetFileInformationByHandle, BY_HANDLE_FILE_INFORMATION,
        };
        let mut info = std::mem::MaybeUninit::<BY_HANDLE_FILE_INFORMATION>::uninit();
        // SAFETY: file owns the live handle and Windows initializes info on success.
        let links = unsafe {
            if GetFileInformationByHandle(file.as_raw_handle(), info.as_mut_ptr()) == 0 {
                return Err(std::io::Error::last_os_error());
            }
            info.assume_init().nNumberOfLinks
        };
        if links != 1 {
            return Err(std::io::Error::other("Linked files are not supported."));
        }
    }
    Ok(file)
}

fn read_document(path: &Path) -> std::io::Result<String> {
    let mut text = String::new();
    open_document(path, false)?
        .take(MAX_DOCUMENT_BYTES + 1)
        .read_to_string(&mut text)?;
    if text.len() as u64 > MAX_DOCUMENT_BYTES {
        return Err(std::io::Error::other("Keep workspace notes under 2 MB."));
    }
    Ok(text)
}

fn read_recent_log(path: &Path) -> std::io::Result<String> {
    let mut file = open_document(path, false)?;
    let offset = file.metadata()?.len().saturating_sub(LOG_VIEW_BYTES);
    file.seek(SeekFrom::Start(offset))?;
    let mut bytes = Vec::new();
    file.take(LOG_VIEW_BYTES).read_to_end(&mut bytes)?;
    let text = String::from_utf8_lossy(&bytes);
    if offset > 0 {
        let recent = text.split_once("\n## ").map_or("", |(_, entries)| entries);
        return Ok(format!(
            "Showing recent activity. Older entries are in the workspace.\n\n## {recent}"
        ));
    }
    Ok(text.into_owned())
}

pub fn atomic_write_file(path: &Path, bytes: &[u8]) -> Result<(), String> {
    if bytes.len() as u64 > MAX_DOCUMENT_BYTES {
        return Err("Keep workspace notes under 2 MB.".to_string());
    }
    let parent = path.parent().ok_or("Missing workspace folder.")?;
    let mut temp = tempfile::NamedTempFile::new_in(parent)
        .map_err(|e| format!("Failed to prepare workspace update: {e}"))?;
    temp.write_all(bytes)
        .and_then(|_| temp.as_file().sync_all())
        .map_err(|e| format!("Failed to write workspace update: {e}"))?;
    temp.persist(path)
        .map_err(|e| format!("Failed to save workspace update: {e}"))?;
    Ok(())
}

/// Formats a `DateTime` in its own timezone (e.g. `Local` or `FixedOffset`) as `YYYYMMDD-HHMMSS`.
pub fn format_archive_timestamp<Tz: TimeZone>(dt: DateTime<Tz>) -> String
where
    Tz::Offset: std::fmt::Display,
{
    dt.format("%Y%m%d-%H%M%S").to_string()
}

/// Returns the current local wall-clock timestamp as `YYYYMMDD-HHMMSS`.
pub fn current_local_archive_timestamp() -> String {
    format_archive_timestamp(Local::now())
}

#[cfg(test)]
mod tests {
    use super::*;
    use chrono::FixedOffset;
    use std::time::{SystemTime, UNIX_EPOCH};

    fn make_temp_root(label: &str) -> (PathBuf, WorkspaceRoot) {
        let unique = SystemTime::now()
            .duration_since(UNIX_EPOCH)
            .expect("time")
            .as_nanos();
        let seq = TMP_COUNTER.fetch_add(1, Ordering::Relaxed);
        let dir = std::env::temp_dir().join(format!("mbots-ws-{label}-{unique}-{seq}"));
        let root = WorkspaceRoot::new(dir.clone()).expect("create temp workspace root");
        (dir, root)
    }

    #[test]
    fn slugify_normalizes_and_truncates() {
        assert_eq!(slugify_name("Ada Lovelace"), "ada-lovelace");
        assert_eq!(slugify_name("  CEO & Ops!!  "), "ceo-ops");
        assert_eq!(slugify_name("🚀✨"), "minion");
        assert_eq!(slugify_name("NUL"), "minion-nul");
        assert_eq!(slugify_name("Com1"), "minion-com1");
        assert_eq!(slugify_name("LPT9"), "minion-lpt9");
        let long = slugify_name("A very long minion name that definitely exceeds forty characters");
        assert!(long.len() <= MAX_FOLDER_LEN);
        assert!(!long.ends_with('-'));
    }

    #[test]
    fn archive_timestamp_uses_timezone_local_wall_clock_time() {
        // Same UTC instant: 2026-12-12 05:30:45 UTC (unix 1_797_053_445)
        let utc_secs = 1_797_053_445;

        // UTC+05:30 -> 2026-12-12 11:00:45 local
        let plus_530 = FixedOffset::east_opt(5 * 3600 + 30 * 60).expect("offset +05:30");
        let dt_plus = plus_530.timestamp_opt(utc_secs, 0).single().expect("valid dt");
        assert_eq!(format_archive_timestamp(dt_plus), "20261212-110045");

        // UTC-06:00 -> 2026-12-11 23:30:45 local (previous calendar day!)
        let minus_600 = FixedOffset::west_opt(6 * 3600).expect("offset -06:00");
        let dt_minus = minus_600.timestamp_opt(utc_secs, 0).single().expect("valid dt");
        assert_eq!(format_archive_timestamp(dt_minus), "20261211-233045");

        // Current local timestamp matches YYYYMMDD-HHMMSS shape and local wall-clock date/time
        let before = Local::now();
        let stamp = current_local_archive_timestamp();
        let after = Local::now();
        assert_eq!(stamp.len(), 15);
        assert_eq!(&stamp[8..9], "-");
        assert!(stamp.bytes().enumerate().all(|(i, b)| i == 8 || b.is_ascii_digit()));
        let before_str = format_archive_timestamp(before);
        let after_str = format_archive_timestamp(after);
        assert!(
            stamp >= before_str && stamp <= after_str,
            "expected local stamp '{stamp}' between '{before_str}' and '{after_str}'"
        );
    }

    #[cfg(unix)]
    #[test]
    fn workspace_documents_reject_links_and_special_files() {
        let (dir, root) = make_temp_root("documents");
        let folder = root.ensure_folder_exists("cobalt").unwrap();
        let outside = dir.join("private");
        fs::write(&outside, "private").unwrap();
        for filename in [
            AGENTS_FILENAME,
            MEMORY_FILENAME,
            RUN_LOG_FILENAME,
            METADATA_FILENAME,
        ] {
            let target = folder.join(filename);
            std::os::unix::fs::symlink(&outside, &target).unwrap();
            assert!(root.resolve_file_in_dir(&folder, filename).is_err());
            fs::remove_file(&target).unwrap();
            fs::hard_link(&outside, &target).unwrap();
            assert!(open_document(&target, false).is_err());
            assert!(open_document(&target, true).is_err());
            fs::remove_file(&target).unwrap();
            fs::create_dir(&target).unwrap();
            assert!(root.resolve_file_in_dir(&folder, filename).is_err());
        }
        assert_eq!(fs::read_to_string(outside).unwrap(), "private");
        fs::remove_dir_all(dir).unwrap();
    }

    #[test]
    fn path_escape_attempts_are_rejected() {
        let (dir, root) = make_temp_root("escape");

        for bad in [
            "../outside",
            "../../etc",
            "foo/bar",
            "foo\\bar",
            ".let-go",
            ".hidden",
            "",
            "-leading",
            "trailing-",
            "UPPER",
            "with space",
        ] {
            assert!(
                root.resolve_minion_dir(bad).is_err(),
                "expected '{bad}' to be rejected"
            );
        }

        #[cfg(unix)]
        {
            use std::os::unix::fs::symlink;
            let outside = dir.with_file_name(format!(
                "{}-outside",
                dir.file_name().unwrap().to_string_lossy()
            ));
            fs::create_dir_all(&outside).expect("create outside dir");
            let link_path = root.path().join("sneaky");
            symlink(&outside, &link_path).expect("create symlink");
            assert!(
                root.resolve_minion_dir("sneaky").is_err(),
                "expected symlink pointing outside root to be rejected"
            );
            let _ = fs::remove_dir_all(&outside);
        }

        let _ = fs::remove_dir_all(&dir);
    }
}
