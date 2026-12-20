use crate::cdp::base64_encode;
use crate::db::{generate_id, now_unix_ms, Database};
use crate::usage::sha256_hex;
use crate::workspace::{
    is_link, open_document, slugify_name, MinionMetadata, WorkspaceRoot, LET_GO_DIR,
    METADATA_FILENAME,
};
use rusqlite::{params, types::Value, Connection, OptionalExtension};
use serde::{Deserialize, Serialize};
use std::collections::{BTreeMap, HashMap, HashSet};
use std::fs;
use std::io::{Read, Write};
use std::path::{Component, Path, PathBuf};
use std::time::UNIX_EPOCH;

pub const LIBRARY_DIR: &str = ".library";
pub const LIBRARY_UPLOADS_DIR: &str = "uploads";
pub const LIBRARY_VERSIONS_DIR: &str = "versions";
pub const LIBRARY_REMOVED_DIR: &str = ".removed";
pub const MAX_LIBRARY_UPLOAD_BYTES: usize = 50 * 1024 * 1024; // 50 MiB
pub const MAX_TEXT_PREVIEW_BYTES: u64 = 512 * 1024; // 512 KiB
pub const MAX_KNOWLEDGE_READ_BYTES: u64 = 128 * 1024; // 128 KiB
pub const MAX_IMAGE_PREVIEW_BYTES: u64 = 10 * 1024 * 1024; // 10 MiB
pub const MAX_MEDIA_PREVIEW_BYTES: u64 = 10 * 1024 * 1024; // 10 MiB
pub const MAX_SNIPPET_READ_BYTES: u64 = 64 * 1024; // 64 KiB
pub const MAX_SNIPPET_CHARS: usize = 400;
pub const MAX_CSV_PREVIEW_ROWS: usize = 200;
pub const MAX_CSV_PREVIEW_COLS: usize = 50;
const MAX_SCAN_DEPTH: usize = 8;
const MAX_SCAN_FILES_PER_ROOT: usize = 2_000;

pub const VALID_LIBRARY_CATEGORIES: &[&str] = &[
    "document",
    "spreadsheet",
    "image",
    "code",
    "media",
    "other",
];
pub const VALID_LIBRARY_SOURCE_KINDS: &[&str] = &["upload", "bot_output"];
pub const VALID_LIBRARY_STORAGE_KINDS: &[&str] = &[
    "managed_upload",
    "minion_workspace",
    "archived_workspace",
];
pub const VALID_KNOWLEDGE_SCOPES: &[&str] = &["private", "selected", "team"];

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct LibraryFolder {
    pub id: String,
    pub name: String,
    pub parent_id: Option<String>,
    pub item_count: i64,
    pub created_at: i64,
    pub updated_at: i64,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct LibraryItem {
    pub id: String,
    pub title: String,
    pub filename: String,
    pub ext: String,
    pub file_category: String,
    pub mime_type: String,
    pub byte_size: i64,
    pub sha256: Option<String>,
    pub source_kind: String,
    pub storage_kind: String,
    pub rel_path: String,
    pub folder_id: Option<String>,
    pub folder_name: Option<String>,
    pub minion_id: Option<String>,
    pub minion_name_snapshot: Option<String>,
    pub minion_role_snapshot: Option<String>,
    pub minion_character_id: Option<String>,
    pub minion_palette_id: Option<String>,
    pub minion_archived: bool,
    pub thread_id: Option<String>,
    pub message_id: Option<String>,
    pub channel_id: Option<String>,
    pub automation_id: Option<String>,
    pub automation_name_snapshot: Option<String>,
    pub automation_run_id: Option<String>,
    pub workflow_id: Option<String>,
    pub workflow_name_snapshot: Option<String>,
    pub snippet: String,
    pub missing_on_disk: bool,
    #[serde(default = "default_version_one")]
    pub current_version: i64,
    #[serde(default = "default_private_scope")]
    pub knowledge_scope: String, // "private" | "selected" | "team"
    #[serde(default)]
    pub requires_isolation: bool,
    #[serde(default)]
    pub grants: Vec<LibraryAccessGrant>,
    pub created_at: i64,
    pub updated_at: i64,
    pub modified_at: i64,
}

fn default_version_one() -> i64 {
    1
}

fn default_private_scope() -> String {
    "private".to_string()
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct LibraryItemVersion {
    pub id: String,
    pub item_id: String,
    pub version_number: i64,
    pub filename: String,
    pub ext: String,
    pub file_category: String,
    pub mime_type: String,
    pub byte_size: i64,
    pub sha256: Option<String>,
    pub storage_kind: String,
    pub rel_path: String,
    pub snippet: String,
    pub change_note: String,
    pub restored_from_version: Option<i64>,
    pub created_by: String,
    pub created_at: i64,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct LibraryAccessGrant {
    pub id: String,
    pub item_id: String,
    pub grant_kind: String, // "role" | "minion"
    pub target_id: String,
    pub target_name: String,
    pub target_role_name: Option<String>,
    pub created_at: i64,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct LibraryAccessEvent {
    pub id: String,
    pub item_id: Option<String>,
    pub item_title_snapshot: Option<String>,
    pub version_number: Option<i64>,
    pub minion_id: Option<String>,
    pub minion_name_snapshot: Option<String>,
    pub role_name_snapshot: Option<String>,
    pub action: String, // "search" | "preview" | "read" | "answer" | "transfer" | "publish" | "revoke" | "replace" | "restore" | "blocked_provider"
    pub outcome: String, // "allowed" | "denied" | "blocked" | "recorded"
    pub provider_id: Option<String>,
    pub reason: String,
    pub thread_id: Option<String>,
    pub message_id: Option<String>,
    pub created_at: i64,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct KnowledgeCitation {
    pub item_id: String,
    pub title: String,
    pub filename: String,
    pub version_number: i64,
    pub restored_from_version: Option<i64>,
    pub sha256_prefix: Option<String>,
    pub knowledge_scope: String,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct LibraryItemKnowledgeDetail {
    pub item: LibraryItem,
    pub versions: Vec<LibraryItemVersion>,
    pub grants: Vec<LibraryAccessGrant>,
    pub recent_events: Vec<LibraryAccessEvent>,
    pub workspace_isolation_active: bool,
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct KnowledgeAccessDecision {
    pub permitted: bool,
    pub item: Option<LibraryItem>,
    pub reason: String,
}

#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ReplaceLibraryFileInput {
    pub item_id: String,
    pub filename: String,
    pub title: Option<String>,
    pub change_note: Option<String>,
    pub source_path: Option<String>,
    pub content_base64: Option<String>,
}

#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct SetLibraryAccessInput {
    pub item_id: String,
    pub knowledge_scope: String, // "private" | "selected" | "team"
    #[serde(default)]
    pub role_ids: Vec<String>,
    #[serde(default)]
    pub minion_ids: Vec<String>,
    pub requires_isolation: Option<bool>,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct LibraryBotFacet {
    pub key: String,
    pub minion_id: Option<String>,
    pub name: String,
    pub role_name: Option<String>,
    pub character_id: Option<String>,
    pub palette_id: Option<String>,
    pub archived: bool,
    pub item_count: i64,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct LibraryWorkflowFacet {
    pub key: String,
    pub kind: String, // "automation" | "workflow"
    pub label: String,
    pub item_count: i64,
}

#[derive(Debug, Clone, Default, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct LibraryCategoryCounts {
    pub all: i64,
    pub uploads: i64,
    pub bot_outputs: i64,
    pub archived: i64,
    #[serde(default)]
    pub shared_knowledge: i64,
    #[serde(default)]
    pub restricted: i64,
    #[serde(default)]
    pub private_only: i64,
    pub document: i64,
    pub spreadsheet: i64,
    pub image: i64,
    pub code: i64,
    pub media: i64,
    pub other: i64,
}

#[derive(Debug, Clone, Default, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct LibraryQuery {
    pub search: Option<String>,
    pub view: Option<String>,
    pub access_filter: Option<String>,
    pub folder_id: Option<String>,
    pub file_category: Option<String>,
    pub bot_key: Option<String>,
    pub recent_range: Option<String>,
    pub workflow_key: Option<String>,
    pub sort: Option<String>,
    pub limit: Option<i64>,
    pub offset: Option<i64>,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct LibraryPage {
    pub items: Vec<LibraryItem>,
    pub total_count: i64,
    pub has_more: bool,
    pub folders: Vec<LibraryFolder>,
    pub bots: Vec<LibraryBotFacet>,
    pub workflows: Vec<LibraryWorkflowFacet>,
    pub counts: LibraryCategoryCounts,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct LibraryPreview {
    pub item_id: String,
    pub kind: String, // "markdown" | "text" | "code" | "table" | "image" | "svg" | "audio" | "video" | "unsupported" | "missing"
    pub mime_type: String,
    pub byte_size: i64,
    pub truncated: bool,
    pub text: Option<String>,
    pub language: Option<String>,
    pub data_url: Option<String>,
    pub headers: Option<Vec<String>>,
    pub rows: Option<Vec<Vec<String>>>,
    pub total_rows: Option<usize>,
    pub total_cols: Option<usize>,
    pub truncated_rows: Option<bool>,
    pub truncated_cols: Option<bool>,
    pub notice: Option<String>,
    #[serde(default)]
    pub version_number: Option<i64>,
    #[serde(default)]
    pub current_version: Option<i64>,
    #[serde(default)]
    pub is_historical: bool,
    #[serde(default)]
    pub restored_from_version: Option<i64>,
}

#[derive(Debug, Clone, Default, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct LibrarySyncSummary {
    pub indexed_count: usize,
    pub new_count: usize,
    pub missing_count: usize,
}

#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct UploadLibraryFileInput {
    pub filename: String,
    pub title: Option<String>,
    pub folder_id: Option<String>,
    pub source_path: Option<String>,
    pub content_base64: Option<String>,
}

#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct SaveDeliverableInput {
    pub minion_id: String,
    pub title: String,
    pub content: String,
    pub filename: Option<String>,
    pub folder_id: Option<String>,
    pub thread_id: Option<String>,
    pub message_id: Option<String>,
    pub channel_id: Option<String>,
    pub automation_id: Option<String>,
    pub automation_name: Option<String>,
    pub automation_run_id: Option<String>,
    pub workflow_id: Option<String>,
    pub workflow_name: Option<String>,
}

#[derive(Debug, Clone)]
pub struct UpsertLibraryItemInput {
    pub id: Option<String>,
    pub title: String,
    pub filename: String,
    pub ext: String,
    pub file_category: String,
    pub mime_type: String,
    pub byte_size: i64,
    pub sha256: Option<String>,
    pub source_kind: String,
    pub storage_kind: String,
    pub rel_path: String,
    pub folder_id: Option<String>,
    pub minion_id: Option<String>,
    pub minion_name_snapshot: Option<String>,
    pub minion_role_snapshot: Option<String>,
    pub minion_archived: bool,
    pub thread_id: Option<String>,
    pub message_id: Option<String>,
    pub channel_id: Option<String>,
    pub automation_id: Option<String>,
    pub automation_name_snapshot: Option<String>,
    pub automation_run_id: Option<String>,
    pub workflow_id: Option<String>,
    pub workflow_name_snapshot: Option<String>,
    pub snippet: String,
    pub modified_at: i64,
}

#[derive(Debug, Clone, Default)]
pub struct LibraryTurnContext<'a> {
    pub thread_id: Option<&'a str>,
    pub message_id: Option<&'a str>,
    pub channel_id: Option<&'a str>,
    pub automation_id: Option<&'a str>,
    pub automation_name: Option<&'a str>,
    pub automation_run_id: Option<&'a str>,
    pub workflow_id: Option<&'a str>,
    pub workflow_name: Option<&'a str>,
    pub turn_started_at: Option<i64>,
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct ParsedTable {
    pub headers: Vec<String>,
    pub rows: Vec<Vec<String>>,
    pub total_rows: usize,
    pub total_cols: usize,
    pub truncated_rows: bool,
    pub truncated_cols: bool,
}

// ---- Validation, Exclusion & Classification ----

pub fn validate_library_folder_name(name: &str) -> Result<String, String> {
    let trimmed = name.trim();
    if trimmed.is_empty() {
        return Err("Folder name is required.".to_string());
    }
    if trimmed.chars().any(char::is_control) {
        return Err("Keep the folder name on one line.".to_string());
    }
    if trimmed.chars().count() > 80 {
        return Err("Folder name must be 80 characters or fewer.".to_string());
    }
    if trimmed == "." || trimmed == ".." || trimmed.contains('/') || trimmed.contains('\\') {
        return Err("Folder name cannot contain path separators.".to_string());
    }
    Ok(trimmed.to_string())
}

pub fn validate_library_item_title(title: &str) -> Result<String, String> {
    let trimmed = title.trim();
    if trimmed.is_empty() {
        return Err("Title is required.".to_string());
    }
    if trimmed.chars().any(char::is_control) {
        return Err("Keep the title on one line.".to_string());
    }
    if trimmed.chars().count() > 140 {
        return Err("Title must be 140 characters or fewer.".to_string());
    }
    Ok(trimmed.to_string())
}

pub fn is_excluded_dir_name(name: &str) -> bool {
    let lower = name.trim().to_ascii_lowercase();
    if lower.is_empty() || lower.starts_with('.') {
        return true;
    }
    matches!(
        lower.as_str(),
        "node_modules"
            | "__pycache__"
            | "target"
            | "browser-profile"
            | "browser_profile"
            | "user-data"
            | "userdata"
            | "chromium-profile"
    )
}

pub fn is_excluded_filename(name: &str) -> bool {
    let trimmed = name.trim();
    if trimmed.is_empty() || trimmed.starts_with('.') {
        return true;
    }
    let lower = trimmed.to_ascii_lowercase();
    if matches!(
        lower.as_str(),
        "agents.md"
            | "memory.md"
            | "run-log.md"
            | "minion.json"
            | "mbots.db"
            | "mbots.db-wal"
            | "mbots.db-shm"
            | "thumbs.db"
            | "desktop.ini"
            | "cookies"
            | "cookies-journal"
            | "login data"
            | "web data"
            | "local state"
            | "auth.json"
            | "token.json"
            | "tokens.json"
            | "credentials"
            | "credentials.json"
            | "credentials.yml"
            | "credentials.yaml"
            | "credentials.toml"
            | "credentials.txt"
            | "secrets.json"
            | "secrets.yml"
            | "secrets.yaml"
            | "secrets.env"
            | "service-account.json"
            | "service_account.json"
            | "id_rsa"
            | "id_rsa.pub"
            | "id_ed25519"
            | "id_ed25519.pub"
            | "id_ecdsa"
            | "id_ecdsa.pub"
            | "id_dsa"
            | "id_dsa.pub"
            | "known_hosts"
            | "authorized_keys"
    ) {
        return true;
    }
    if lower.starts_with("client_secret") && lower.ends_with(".json") {
        return true;
    }
    for suffix in [
        ".pem",
        ".key",
        ".p12",
        ".pfx",
        ".kdbx",
        ".jks",
        ".keystore",
        ".sqlite",
        ".sqlite3",
        ".db-wal",
        ".db-shm",
    ] {
        if lower.ends_with(suffix) {
            return true;
        }
    }
    false
}

pub fn sanitize_upload_filename(raw: &str) -> Result<String, String> {
    let base = raw
        .trim()
        .rsplit(['/', '\\'])
        .next()
        .unwrap_or("")
        .trim();
    if base.is_empty() {
        return Err("Choose a file with a valid filename.".to_string());
    }
    if base.starts_with('.') {
        return Err("Hidden system files cannot be uploaded to Library.".to_string());
    }
    if is_excluded_filename(base) {
        return Err(
            "Internal system or credential files cannot be uploaded to Library.".to_string(),
        );
    }

    let mut clean = String::with_capacity(base.len().min(120));
    for ch in base.chars() {
        if ch.is_control() || matches!(ch, '<' | '>' | ':' | '"' | '/' | '\\' | '|' | '?' | '*') {
            clean.push('-');
        } else {
            clean.push(ch);
        }
    }
    let clean = clean.trim().trim_matches('.').to_string();
    if clean.is_empty() || is_excluded_filename(&clean) {
        return Err("Choose a file with a valid filename.".to_string());
    }

    // Split stem and extension to handle Windows reserved device names and 120-char cap.
    let (stem, ext) = match clean.rsplit_once('.') {
        Some((s, e)) if !s.is_empty() && !e.is_empty() && e.len() <= 16 => (s, Some(e)),
        _ => (clean.as_str(), None),
    };
    let lower_stem = stem.to_ascii_lowercase();
    let safe_stem = if matches!(lower_stem.as_str(), "con" | "prn" | "aux" | "nul")
        || matches!(
            lower_stem.as_bytes(),
            [b'c', b'o', b'm', b'1'..=b'9'] | [b'l', b'p', b't', b'1'..=b'9']
        ) {
        format!("file-{stem}")
    } else {
        stem.to_string()
    };

    let final_name = match ext {
        Some(e) => {
            let max_stem = 120usize.saturating_sub(e.len() + 1).max(8);
            let trimmed_stem: String = safe_stem.chars().take(max_stem).collect();
            format!("{}.{e}", trimmed_stem.trim_end_matches([' ', '.']))
        }
        None => safe_stem
            .chars()
            .take(120)
            .collect::<String>()
            .trim_end_matches([' ', '.'])
            .to_string(),
    };

    if final_name.is_empty() || is_excluded_filename(&final_name) {
        return Err("Choose a file with a valid filename.".to_string());
    }
    Ok(final_name)
}

pub fn validate_rel_path(storage_kind: &str, rel_path: &str) -> Result<String, String> {
    if !VALID_LIBRARY_STORAGE_KINDS.contains(&storage_kind) {
        return Err("Unsupported Library storage location.".to_string());
    }
    let trimmed = rel_path.trim();
    if trimmed.is_empty()
        || trimmed.starts_with('/')
        || trimmed.contains('\\')
        || trimmed.contains('\0')
        || trimmed.contains(':')
        || trimmed.chars().any(char::is_control)
    {
        return Err("Invalid Library file path.".to_string());
    }

    let parts: Vec<&str> = trimmed.split('/').collect();
    if parts.is_empty() {
        return Err("Invalid Library file path.".to_string());
    }
    for part in &parts {
        if part.is_empty() || *part == "." || *part == ".." {
            return Err("Library file path cannot traverse outside workspace.".to_string());
        }
    }

    match storage_kind {
        "managed_upload" => {
            let is_upload = parts.len() == 4
                && parts[0] == LIBRARY_DIR
                && parts[1] == LIBRARY_UPLOADS_DIR
                && !parts[2].starts_with('.');
            let is_version = parts.len() == 5
                && parts[0] == LIBRARY_DIR
                && parts[1] == LIBRARY_VERSIONS_DIR
                && !parts[2].starts_with('.')
                && parts[3]
                    .strip_prefix('v')
                    .is_some_and(|n| !n.is_empty() && n.chars().all(|c| c.is_ascii_digit()));
            if !is_upload && !is_version {
                return Err("Uploaded file must stay inside the managed Library folder.".to_string());
            }
            let filename_part = parts[parts.len() - 1];
            if is_excluded_filename(filename_part) {
                return Err("Internal or credential files are excluded from Library.".to_string());
            }
        }
        "minion_workspace" => {
            if parts.len() < 2 {
                return Err("Bot deliverable must be inside a bot workspace folder.".to_string());
            }
            if parts[0].starts_with('.') {
                return Err("Hidden top-level directories are excluded from Library.".to_string());
            }
            for dir_part in &parts[1..parts.len() - 1] {
                if is_excluded_dir_name(dir_part) {
                    return Err("Hidden or system subdirectories are excluded from Library.".to_string());
                }
            }
            if is_excluded_filename(parts[parts.len() - 1]) {
                return Err("Internal bot files are excluded from Library.".to_string());
            }
        }
        "archived_workspace" => {
            if parts.len() < 3 || parts[0] != LET_GO_DIR {
                return Err("Archived deliverable must be inside .let-go archive.".to_string());
            }
            if parts[1].starts_with('.') {
                return Err("Invalid archived bot folder path.".to_string());
            }
            for dir_part in &parts[2..parts.len() - 1] {
                if is_excluded_dir_name(dir_part) {
                    return Err("Hidden or system subdirectories are excluded from Library.".to_string());
                }
            }
            if is_excluded_filename(parts[parts.len() - 1]) {
                return Err("Internal bot files are excluded from Library.".to_string());
            }
        }
        _ => return Err("Unsupported Library storage location.".to_string()),
    }

    Ok(trimmed.to_string())
}

pub fn extract_extension(filename: &str) -> String {
    match filename.rsplit_once('.') {
        Some((stem, ext)) if !stem.is_empty() && !ext.is_empty() && ext.len() <= 16 => {
            ext.to_ascii_lowercase()
        }
        _ => String::new(),
    }
}

pub fn classify_file(filename: &str) -> (String, &'static str, &'static str) {
    let ext = extract_extension(filename);
    let (category, mime) = match ext.as_str() {
        "md" | "markdown" => ("document", "text/markdown"),
        "txt" | "log" => ("document", "text/plain"),
        "rtf" => ("document", "application/rtf"),
        "pdf" => ("document", "application/pdf"),
        "doc" => ("document", "application/msword"),
        "docx" => (
            "document",
            "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
        ),
        "odt" => ("document", "application/vnd.oasis.opendocument.text"),
        "pages" => ("document", "application/vnd.apple.pages"),

        "csv" => ("spreadsheet", "text/csv"),
        "tsv" => ("spreadsheet", "text/tab-separated-values"),
        "xlsx" => (
            "spreadsheet",
            "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
        ),
        "xls" => ("spreadsheet", "application/vnd.ms-excel"),
        "ods" => ("spreadsheet", "application/vnd.oasis.opendocument.spreadsheet"),
        "numbers" => ("spreadsheet", "application/vnd.apple.numbers"),

        "png" => ("image", "image/png"),
        "jpg" | "jpeg" => ("image", "image/jpeg"),
        "webp" => ("image", "image/webp"),
        "gif" => ("image", "image/gif"),
        "bmp" => ("image", "image/bmp"),
        "svg" => ("image", "image/svg+xml"),
        "ico" => ("image", "image/x-icon"),
        "avif" => ("image", "image/avif"),

        "json" | "jsonl" => ("code", "application/json"),
        "yaml" | "yml" => ("code", "text/yaml"),
        "toml" => ("code", "application/toml"),
        "xml" => ("code", "application/xml"),
        "html" | "htm" => ("code", "text/html"),
        "css" | "scss" => ("code", "text/css"),
        "js" | "mjs" | "cjs" | "jsx" => ("code", "text/javascript"),
        "ts" | "tsx" => ("code", "text/typescript"),
        "py" => ("code", "text/x-python"),
        "rs" => ("code", "text/x-rust"),
        "go" => ("code", "text/x-go"),
        "java" => ("code", "text/x-java"),
        "c" | "h" | "cpp" | "hpp" => ("code", "text/x-c"),
        "cs" => ("code", "text/x-csharp"),
        "rb" => ("code", "text/x-ruby"),
        "php" => ("code", "text/x-php"),
        "sh" | "ps1" => ("code", "text/plain"),
        "sql" => ("code", "application/sql"),
        "graphql" => ("code", "application/graphql"),

        "mp3" => ("media", "audio/mpeg"),
        "wav" => ("media", "audio/wav"),
        "ogg" => ("media", "audio/ogg"),
        "m4a" => ("media", "audio/mp4"),
        "flac" => ("media", "audio/flac"),
        "mp4" => ("media", "video/mp4"),
        "webm" => ("media", "video/webm"),
        "mov" => ("media", "video/quicktime"),
        "mkv" => ("media", "video/x-matroska"),

        _ => ("other", "application/octet-stream"),
    };
    (ext, category, mime)
}

pub fn default_title_from_filename(filename: &str) -> String {
    let stem = match filename.rsplit_once('.') {
        Some((s, e)) if !s.is_empty() && !e.is_empty() && e.len() <= 16 => s,
        _ => filename,
    };
    let clean = stem
        .replace(['_', '-'], " ")
        .split_whitespace()
        .collect::<Vec<_>>()
        .join(" ");
    if clean.is_empty() {
        filename.chars().take(140).collect()
    } else {
        clean.chars().take(140).collect()
    }
}

pub fn extract_text_snippet(ext: &str, bytes: &[u8]) -> String {
    let is_textual = matches!(
        ext,
        "md" | "markdown"
            | "txt"
            | "log"
            | "csv"
            | "tsv"
            | "json"
            | "jsonl"
            | "yaml"
            | "yml"
            | "toml"
            | "xml"
            | "html"
            | "htm"
            | "css"
            | "scss"
            | "js"
            | "mjs"
            | "cjs"
            | "jsx"
            | "ts"
            | "tsx"
            | "py"
            | "rs"
            | "go"
            | "java"
            | "c"
            | "h"
            | "cpp"
            | "hpp"
            | "cs"
            | "rb"
            | "php"
            | "sh"
            | "ps1"
            | "sql"
            | "graphql"
    );
    if !is_textual || bytes.is_empty() {
        return String::new();
    }
    let slice = &bytes[..bytes.len().min(MAX_SNIPPET_READ_BYTES as usize)];
    // Skip obvious binary payloads with NUL bytes.
    if slice.contains(&0) {
        return String::new();
    }
    let raw = String::from_utf8_lossy(slice);
    let cleaned = raw
        .trim_start_matches('\u{feff}')
        .replace("**", "")
        .replace("__", "")
        .replace('`', "")
        .replace("### ", "")
        .replace("## ", "")
        .replace("# ", "");
    let collapsed = cleaned.split_whitespace().collect::<Vec<_>>().join(" ");
    if collapsed.chars().count() <= MAX_SNIPPET_CHARS {
        collapsed
    } else {
        let head: String = collapsed.chars().take(MAX_SNIPPET_CHARS - 1).collect();
        let trimmed = head
            .rsplit_once(' ')
            .map_or(head.as_str(), |(prefix, _)| prefix);
        format!("{trimmed}…")
    }
}

/// Zero-dependency RFC-4180 delimited table parser (CSV / TSV) with hard row/column caps.
pub fn parse_delimited_table(text: &str, delimiter: char) -> ParsedTable {
    let clean = text.strip_prefix('\u{feff}').unwrap_or(text);
    let mut all_rows: Vec<Vec<String>> = Vec::new();
    let mut current_row: Vec<String> = Vec::new();
    let mut field = String::new();
    let mut in_quotes = false;
    let mut chars = clean.chars().peekable();

    while let Some(ch) = chars.next() {
        if in_quotes {
            if ch == '"' {
                if chars.peek() == Some(&'"') {
                    chars.next();
                    field.push('"');
                } else {
                    in_quotes = false;
                }
            } else {
                field.push(ch);
            }
        } else if ch == '"' && field.is_empty() {
            in_quotes = true;
        } else if ch == delimiter {
            current_row.push(std::mem::take(&mut field));
        } else if ch == '\r' {
            if chars.peek() == Some(&'\n') {
                chars.next();
            }
            current_row.push(std::mem::take(&mut field));
            all_rows.push(std::mem::take(&mut current_row));
        } else if ch == '\n' {
            current_row.push(std::mem::take(&mut field));
            all_rows.push(std::mem::take(&mut current_row));
        } else {
            field.push(ch);
        }
    }
    if !field.is_empty() || !current_row.is_empty() {
        current_row.push(field);
        all_rows.push(current_row);
    }
    // Drop trailing completely empty row caused by final newline.
    while all_rows
        .last()
        .is_some_and(|r| r.iter().all(|c| c.trim().is_empty()))
    {
        all_rows.pop();
    }

    if all_rows.is_empty() {
        return ParsedTable {
            headers: Vec::new(),
            rows: Vec::new(),
            total_rows: 0,
            total_cols: 0,
            truncated_rows: false,
            truncated_cols: false,
        };
    }

    let total_cols = all_rows.iter().map(Vec::len).max().unwrap_or(0);
    let truncated_cols = total_cols > MAX_CSV_PREVIEW_COLS;
    let keep_cols = total_cols.min(MAX_CSV_PREVIEW_COLS);

    let mut iter = all_rows.into_iter();
    let raw_headers = iter.next().unwrap_or_default();
    let mut headers: Vec<String> = raw_headers
        .into_iter()
        .take(keep_cols)
        .enumerate()
        .map(|(i, h)| {
            let trimmed = h.trim();
            if trimmed.is_empty() {
                format!("Column {}", i + 1)
            } else {
                trimmed.to_string()
            }
        })
        .collect();
    while headers.len() < keep_cols {
        headers.push(format!("Column {}", headers.len() + 1));
    }

    let remaining: Vec<Vec<String>> = iter.collect();
    let total_rows = remaining.len();
    let truncated_rows = total_rows > MAX_CSV_PREVIEW_ROWS;
    let rows: Vec<Vec<String>> = remaining
        .into_iter()
        .take(MAX_CSV_PREVIEW_ROWS)
        .map(|r| {
            let mut clipped: Vec<String> = r.into_iter().take(keep_cols).collect();
            while clipped.len() < keep_cols {
                clipped.push(String::new());
            }
            clipped
        })
        .collect();

    ParsedTable {
        headers,
        rows,
        total_rows,
        total_cols,
        truncated_rows,
        truncated_cols,
    }
}

pub fn base64_decode_bounded(input: &str, max_bytes: usize) -> Result<Vec<u8>, String> {
    let cleaned: Vec<u8> = input
        .bytes()
        .filter(|b| !b.is_ascii_whitespace())
        .collect();
    if cleaned.is_empty() {
        return Ok(Vec::new());
    }
    if !cleaned.len().is_multiple_of(4) {
        return Err("Invalid uploaded file encoding.".to_string());
    }
    let estimated = (cleaned.len() / 4) * 3;
    if estimated > max_bytes + 3 {
        return Err("Keep uploaded files under 50 MB.".to_string());
    }
    let mut out = Vec::with_capacity(estimated);
    for chunk in cleaned.as_chunks::<4>().0 {
        let mut vals = [0u8; 4];
        let mut pad = 0usize;
        for (i, &b) in chunk.iter().enumerate() {
            if b == b'=' {
                if i < 2 {
                    return Err("Invalid uploaded file encoding.".to_string());
                }
                pad += 1;
                vals[i] = 0;
            } else if pad > 0 {
                return Err("Invalid uploaded file encoding.".to_string());
            } else {
                vals[i] = match b {
                    b'A'..=b'Z' => b - b'A',
                    b'a'..=b'z' => b - b'a' + 26,
                    b'0'..=b'9' => b - b'0' + 52,
                    b'+' => 62,
                    b'/' => 63,
                    _ => return Err("Invalid uploaded file encoding.".to_string()),
                };
            }
        }
        out.push((vals[0] << 2) | (vals[1] >> 4));
        if pad < 2 {
            out.push((vals[1] << 4) | (vals[2] >> 2));
        }
        if pad == 0 {
            out.push((vals[2] << 6) | vals[3]);
        }
        if out.len() > max_bytes {
            return Err("Keep uploaded files under 50 MB.".to_string());
        }
    }
    Ok(out)
}

fn atomic_write_library_file(path: &Path, bytes: &[u8]) -> Result<(), String> {
    if bytes.len() > MAX_LIBRARY_UPLOAD_BYTES {
        return Err("Keep uploaded files under 50 MB.".to_string());
    }
    let parent = path.parent().ok_or("Missing destination folder.")?;
    fs::create_dir_all(parent).map_err(|e| format!("Failed to prepare Library folder: {e}"))?;
    let mut temp = tempfile::NamedTempFile::new_in(parent)
        .map_err(|e| format!("Failed to prepare Library file write: {e}"))?;
    temp.write_all(bytes)
        .and_then(|_| temp.as_file().sync_all())
        .map_err(|e| format!("Failed to write Library file: {e}"))?;
    temp.persist(path)
        .map_err(|e| format!("Failed to save Library file: {e}"))?;
    Ok(())
}

// ---- Workspace Path Resolution & File Operations ----

pub fn resolve_safe_rel_path(
    workspace: &WorkspaceRoot,
    storage_kind: &str,
    rel_path: &str,
) -> Result<PathBuf, String> {
    let clean_rel = validate_rel_path(storage_kind, rel_path)?;
    let canonical_root = workspace.canonical_root()?;

    let mut current = canonical_root.clone();
    for segment in clean_rel.split('/') {
        current = current.join(segment);
        if let Ok(meta) = fs::symlink_metadata(&current) {
            if is_link(&meta) {
                return Err("Refusing to follow symbolic link inside workspace.".to_string());
            }
        }
    }

    let meta = fs::symlink_metadata(&current)
        .map_err(|_| "This file could not be found on disk.".to_string())?;
    if !meta.is_file() || is_link(&meta) {
        return Err("Refusing to access symbolic link or non-regular file.".to_string());
    }

    let canonical_target = fs::canonicalize(&current)
        .map_err(|e| format!("Failed to resolve Library file path: {e}"))?;
    if !canonical_target.starts_with(&canonical_root) || canonical_target == canonical_root {
        return Err("Library file escapes workspace root.".to_string());
    }
    Ok(canonical_target)
}

fn read_upload_bytes(
    source_path: Option<&str>,
    content_base64: Option<&str>,
) -> Result<Vec<u8>, String> {
    match (source_path, content_base64) {
        (Some(raw_path), _) if !raw_path.trim().is_empty() => {
            let src = Path::new(raw_path.trim());
            if !src.is_absolute()
                || src
                    .components()
                    .any(|c| matches!(c, Component::ParentDir))
            {
                return Err("Choose a valid local file to upload.".to_string());
            }
            let meta = fs::symlink_metadata(src)
                .map_err(|_| "Could not read the selected file.".to_string())?;
            if !meta.is_file() || is_link(&meta) {
                return Err("Choose a regular file (symbolic links are not supported).".to_string());
            }
            if meta.len() as usize > MAX_LIBRARY_UPLOAD_BYTES {
                return Err("Keep uploaded files under 50 MB.".to_string());
            }
            let file = open_document(src, false)
                .map_err(|e| format!("Could not open the selected file: {e}"))?;
            let mut buf = Vec::with_capacity((meta.len() as usize).min(1024 * 1024));
            file.take((MAX_LIBRARY_UPLOAD_BYTES + 1) as u64)
                .read_to_end(&mut buf)
                .map_err(|e| format!("Could not read the selected file: {e}"))?;
            if buf.len() > MAX_LIBRARY_UPLOAD_BYTES {
                return Err("Keep uploaded files under 50 MB.".to_string());
            }
            Ok(buf)
        }
        (_, Some(b64)) => base64_decode_bounded(b64, MAX_LIBRARY_UPLOAD_BYTES),
        _ => Err("Provide a file to upload.".to_string()),
    }
}

fn write_version_snapshot_file(
    workspace: &WorkspaceRoot,
    item_id: &str,
    version_number: i64,
    safe_filename: &str,
    bytes: &[u8],
) -> Result<String, String> {
    if version_number < 1 {
        return Err("Invalid Library version number.".to_string());
    }
    let canonical_root = workspace.canonical_root()?;
    let rel_path =
        format!("{LIBRARY_DIR}/{LIBRARY_VERSIONS_DIR}/{item_id}/v{version_number}/{safe_filename}");
    validate_rel_path("managed_upload", &rel_path)?;

    let ver_dir = canonical_root
        .join(LIBRARY_DIR)
        .join(LIBRARY_VERSIONS_DIR)
        .join(item_id)
        .join(format!("v{version_number}"));
    fs::create_dir_all(&ver_dir)
        .map_err(|e| format!("Failed to prepare Library version folder: {e}"))?;
    let canonical_ver_dir = fs::canonicalize(&ver_dir)
        .map_err(|e| format!("Failed to resolve Library version folder: {e}"))?;
    if !canonical_ver_dir.starts_with(&canonical_root) {
        return Err("Library version folder escapes workspace root.".to_string());
    }
    let dest_path = canonical_ver_dir.join(safe_filename);
    atomic_write_library_file(&dest_path, bytes)?;
    Ok(rel_path)
}

fn ensure_current_version_snapshotted(
    db: &Database,
    workspace: &WorkspaceRoot,
    item: &LibraryItem,
) -> Result<(), String> {
    let current_ver = item.current_version.max(1);
    let existing_ver = db.get_library_item_version(&item.id, current_ver).ok();
    let expected_prefix = format!("{LIBRARY_DIR}/{LIBRARY_VERSIONS_DIR}/{}/v{current_ver}/", item.id);
    if let Some(ref v) = existing_ver {
        if v.storage_kind == "managed_upload" && v.rel_path.starts_with(&expected_prefix) {
            return Ok(());
        }
    }
    // Snapshot the existing current file into immutable .library/versions/<id>/v<N>/ so replacing
    // or restoring never loses prior versions even for pre-B.10 uploads or workspace deliverables.
    if let Ok(path) = resolve_safe_rel_path(workspace, &item.storage_kind, &item.rel_path) {
        if let Ok(file) = open_document(&path, false) {
            let mut buf = Vec::new();
            if file
                .take((MAX_LIBRARY_UPLOAD_BYTES + 1) as u64)
                .read_to_end(&mut buf)
                .is_ok()
                && buf.len() <= MAX_LIBRARY_UPLOAD_BYTES
            {
                let safe_name = sanitize_upload_filename(&item.filename)
                    .unwrap_or_else(|_| format!("version-{current_ver}"));
                if let Ok(snap_rel) =
                    write_version_snapshot_file(workspace, &item.id, current_ver, &safe_name, &buf)
                {
                    let _ = db.update_library_version_location(
                        &item.id,
                        current_ver,
                        "managed_upload",
                        &snap_rel,
                    );
                }
            }
        }
    }
    Ok(())
}

pub fn upload_library_file_impl(
    db: &Database,
    workspace: &WorkspaceRoot,
    input: UploadLibraryFileInput,
) -> Result<LibraryItem, String> {
    if let Some(ref fid) = input.folder_id {
        if !fid.trim().is_empty() {
            let folders = db.list_library_folders()?;
            if !folders.iter().any(|f| f.id == fid.trim()) {
                return Err("Selected Library folder does not exist.".to_string());
            }
        }
    }

    let safe_filename = sanitize_upload_filename(&input.filename)?;
    let bytes = read_upload_bytes(input.source_path.as_deref(), input.content_base64.as_deref())?;

    let item_id = generate_id();
    let rel_path = write_version_snapshot_file(workspace, &item_id, 1, &safe_filename, &bytes)?;

    let (ext, file_category, mime_type) = classify_file(&safe_filename);
    let title = match input.title.as_deref().map(str::trim).filter(|s| !s.is_empty()) {
        Some(t) => validate_library_item_title(t)?,
        None => default_title_from_filename(&safe_filename),
    };
    let hash = sha256_hex(&bytes);
    let snippet = extract_text_snippet(&ext, &bytes);
    let now = now_unix_ms();

    let clean_folder = input
        .folder_id
        .as_deref()
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .map(str::to_string);

    db.upsert_library_item(&UpsertLibraryItemInput {
        id: Some(item_id),
        title,
        filename: safe_filename,
        ext,
        file_category: file_category.to_string(),
        mime_type: mime_type.to_string(),
        byte_size: bytes.len() as i64,
        sha256: Some(hash),
        source_kind: "upload".to_string(),
        storage_kind: "managed_upload".to_string(),
        rel_path,
        folder_id: clean_folder,
        minion_id: None,
        minion_name_snapshot: None,
        minion_role_snapshot: None,
        minion_archived: false,
        thread_id: None,
        message_id: None,
        channel_id: None,
        automation_id: None,
        automation_name_snapshot: None,
        automation_run_id: None,
        workflow_id: None,
        workflow_name_snapshot: None,
        snippet,
        modified_at: now,
    })
}

pub fn replace_library_file_impl(
    db: &Database,
    workspace: &WorkspaceRoot,
    input: ReplaceLibraryFileInput,
) -> Result<LibraryItemKnowledgeDetail, String> {
    let existing = db.get_library_item(&input.item_id)?;
    let safe_filename = sanitize_upload_filename(&input.filename)?;
    let bytes = read_upload_bytes(input.source_path.as_deref(), input.content_base64.as_deref())?;

    ensure_current_version_snapshotted(db, workspace, &existing)?;

    let next_version = db.next_library_version_number(&existing.id)?;
    let rel_path =
        write_version_snapshot_file(workspace, &existing.id, next_version, &safe_filename, &bytes)?;

    let (ext, file_category, mime_type) = classify_file(&safe_filename);
    let next_title = match input.title.as_deref().map(str::trim).filter(|s| !s.is_empty()) {
        Some(t) => Some(validate_library_item_title(t)?),
        None => None,
    };
    let clean_note: String = input
        .change_note
        .as_deref()
        .map(str::trim)
        .unwrap_or("")
        .chars()
        .filter(|c| !c.is_control())
        .take(240)
        .collect();
    let hash = sha256_hex(&bytes);
    let snippet = extract_text_snippet(&ext, &bytes);

    db.commit_library_version(
        &existing.id,
        next_version,
        next_title.as_deref(),
        &safe_filename,
        &ext,
        file_category,
        mime_type,
        bytes.len() as i64,
        Some(&hash),
        "managed_upload",
        &rel_path,
        &snippet,
        &clean_note,
        None,
        "owner",
        "replace",
    )?;

    get_library_item_knowledge_detail_impl(db, &existing.id)
}

pub fn restore_library_version_impl(
    db: &Database,
    workspace: &WorkspaceRoot,
    item_id: &str,
    target_version: i64,
    change_note: Option<&str>,
) -> Result<LibraryItemKnowledgeDetail, String> {
    if target_version < 1 {
        return Err("Select a valid version to restore.".to_string());
    }
    let existing = db.get_library_item(item_id)?;
    let source_ver = db.get_library_item_version(item_id, target_version)?;
    let source_path =
        resolve_safe_rel_path(workspace, &source_ver.storage_kind, &source_ver.rel_path)
            .map_err(|_| "That version's file could not be found on disk.".to_string())?;
    let file = open_document(&source_path, false)
        .map_err(|_| "Refusing to restore symbolic link or unreadable version.".to_string())?;
    let mut bytes = Vec::new();
    file.take((MAX_LIBRARY_UPLOAD_BYTES + 1) as u64)
        .read_to_end(&mut bytes)
        .map_err(|e| format!("Failed to read version v{target_version}: {e}"))?;
    if bytes.len() > MAX_LIBRARY_UPLOAD_BYTES {
        return Err("Version file exceeds the 50 MB size limit.".to_string());
    }

    ensure_current_version_snapshotted(db, workspace, &existing)?;

    let next_version = db.next_library_version_number(&existing.id)?;
    let safe_filename = sanitize_upload_filename(&source_ver.filename)?;
    let rel_path =
        write_version_snapshot_file(workspace, &existing.id, next_version, &safe_filename, &bytes)?;

    let (ext, file_category, mime_type) = classify_file(&safe_filename);
    let hash = sha256_hex(&bytes);
    let snippet = extract_text_snippet(&ext, &bytes);
    let note: String = match change_note.map(str::trim).filter(|s| !s.is_empty()) {
        Some(custom) => custom.chars().filter(|c| !c.is_control()).take(240).collect(),
        None => format!("Restored from v{target_version}"),
    };

    db.commit_library_version(
        &existing.id,
        next_version,
        None,
        &safe_filename,
        &ext,
        file_category,
        mime_type,
        bytes.len() as i64,
        Some(&hash),
        "managed_upload",
        &rel_path,
        &snippet,
        &note,
        Some(target_version),
        "owner",
        "restore",
    )?;

    get_library_item_knowledge_detail_impl(db, &existing.id)
}

pub fn get_library_item_knowledge_detail_impl(
    db: &Database,
    item_id: &str,
) -> Result<LibraryItemKnowledgeDetail, String> {
    let item = db.get_library_item(item_id)?;
    let versions = db.list_library_item_versions(item_id)?;
    let grants = db.list_library_item_grants(item_id)?;
    let recent_events = db.list_library_access_events(Some(item_id), 30)?;
    let workspace_isolation_active = db.workspace_requires_knowledge_isolation()?;
    Ok(LibraryItemKnowledgeDetail {
        item,
        versions,
        grants,
        recent_events,
        workspace_isolation_active,
    })
}

pub fn read_knowledge_content_for_minion_impl(
    db: &Database,
    workspace: &WorkspaceRoot,
    minion_id: &str,
    item_id: &str,
    thread_id: Option<&str>,
    message_id: Option<&str>,
    provider_id: Option<&str>,
) -> Result<(KnowledgeCitation, String), String> {
    let decision = db.check_library_access_for_minion(
        minion_id,
        item_id,
        "read",
        thread_id,
        message_id,
        provider_id,
        true,
    )?;
    if !decision.permitted {
        return Err("Access denied: you do not have permission to read this Library document.".to_string());
    }
    let item = decision.item.ok_or_else(|| {
        "Access denied: you do not have permission to read this Library document.".to_string()
    })?;
    let current_ver = db.get_library_item_version(&item.id, item.current_version).ok();
    let restored_from = current_ver.as_ref().and_then(|v| v.restored_from_version);

    let path = resolve_safe_rel_path(workspace, &item.storage_kind, &item.rel_path)
        .map_err(|_| "This Library file is currently unavailable on disk.".to_string())?;
    let mut file = open_document(&path, false)
        .map_err(|_| "Refusing to read symbolic link or unreadable Library file.".to_string())?;
    let actual_size = file
        .metadata()
        .map(|m| m.len())
        .unwrap_or(item.byte_size.max(0) as u64);

    let ext = item.ext.as_str();
    let is_readable_text = matches!(
        ext,
        "md" | "markdown"
            | "txt"
            | "log"
            | "csv"
            | "tsv"
            | "json"
            | "yaml"
            | "yml"
            | "toml"
            | "xml"
            | "html"
            | "css"
            | "js"
            | "jsx"
            | "ts"
            | "tsx"
            | "py"
            | "rs"
            | "go"
            | "java"
            | "c"
            | "h"
            | "cpp"
            | "hpp"
            | "cs"
            | "rb"
            | "php"
            | "sh"
            | "ps1"
            | "sql"
            | "graphql"
    );

    let body = if is_readable_text {
        let (bytes, truncated) = read_bounded_bytes(&mut file, actual_size, MAX_KNOWLEDGE_READ_BYTES)?;
        if bytes.contains(&0) {
            format!(
                "[Binary file metadata only: {} ({}, {} bytes)]",
                item.filename, item.mime_type, actual_size
            )
        } else {
            let text = String::from_utf8_lossy(&bytes).into_owned();
            if truncated {
                format!("{text}\n\n[Truncated at 128 KB]")
            } else {
                text
            }
        }
    } else {
        format!(
            "[Non-text file metadata only: {} ({}, {} bytes). Ask the owner to upload a text/CSV/Markdown version if you need its contents.]",
            item.filename, item.mime_type, actual_size
        )
    };

    let version_label = match restored_from {
        Some(orig) => format!("v{} (restored from v{orig})", item.current_version),
        None => format!("v{}", item.current_version),
    };
    let citation = KnowledgeCitation {
        item_id: item.id.clone(),
        title: item.title.clone(),
        filename: item.filename.clone(),
        version_number: item.current_version,
        restored_from_version: restored_from,
        sha256_prefix: item.sha256.as_deref().map(|h| h.chars().take(12).collect()),
        knowledge_scope: item.knowledge_scope.clone(),
    };
    let formatted = format!(
        "[Company Knowledge Source: \"{}\" ({}) · {} · id={}]\n\
         Always cite this document title and version ({}) in your answer when using facts from it.\n\
         ---\n\
         {}",
        item.title, item.filename, version_label, item.id, version_label, body
    );
    Ok((citation, formatted))
}

pub fn save_deliverable_to_library_impl(
    db: &Database,
    workspace: &WorkspaceRoot,
    input: SaveDeliverableInput,
) -> Result<LibraryItem, String> {
    let title = validate_library_item_title(&input.title)?;
    let content = input.content.trim();
    if content.is_empty() {
        return Err("Cannot save an empty deliverable to Library.".to_string());
    }
    if content.len() > MAX_LIBRARY_UPLOAD_BYTES {
        return Err("Deliverable exceeds the 50 MB size limit.".to_string());
    }
    let minion = db.get_minion(&input.minion_id)?;
    let role_name = db
        .get_role(&minion.role_id)
        .map(|r| r.name)
        .unwrap_or_else(|_| minion.role_id.clone());

    let minion_dir = workspace.ensure_folder_exists(&minion.folder)?;
    let deliverables_dir = minion_dir.join("deliverables");
    fs::create_dir_all(&deliverables_dir)
        .map_err(|e| format!("Failed to prepare deliverables folder: {e}"))?;
    let canonical_root = workspace.canonical_root()?;
    let canonical_deliv = fs::canonicalize(&deliverables_dir)
        .map_err(|e| format!("Failed to resolve deliverables folder: {e}"))?;
    if !canonical_deliv.starts_with(&canonical_root) {
        return Err("Deliverables folder escapes workspace root.".to_string());
    }

    let requested_name = match input
        .filename
        .as_deref()
        .map(str::trim)
        .filter(|s| !s.is_empty())
    {
        Some(raw) => sanitize_upload_filename(raw)?,
        None => format!("{}.md", slugify_name(&title)),
    };

    let (stem, ext_opt) = match requested_name.rsplit_once('.') {
        Some((s, e)) if !s.is_empty() && !e.is_empty() => (s.to_string(), Some(e.to_string())),
        _ => (requested_name.clone(), Some("md".to_string())),
    };

    let mut suffix = 1u32;
    let final_filename = loop {
        let candidate = match (suffix, &ext_opt) {
            (1, Some(e)) => format!("{stem}.{e}"),
            (n, Some(e)) => format!("{stem}-{n}.{e}"),
            (1, None) => stem.clone(),
            (n, None) => format!("{stem}-{n}"),
        };
        if !canonical_deliv.join(&candidate).exists() {
            break candidate;
        }
        suffix = suffix
            .checked_add(1)
            .ok_or_else(|| "Unable to allocate a unique deliverable filename.".to_string())?;
    };

    let dest_path = canonical_deliv.join(&final_filename);
    let payload = if content.ends_with('\n') {
        content.as_bytes().to_vec()
    } else {
        format!("{content}\n").into_bytes()
    };
    atomic_write_library_file(&dest_path, &payload)?;

    let rel_path = format!("{}/deliverables/{final_filename}", minion.folder);
    validate_rel_path("minion_workspace", &rel_path)?;
    let (ext, file_category, mime_type) = classify_file(&final_filename);
    let hash = sha256_hex(&payload);
    let snippet = extract_text_snippet(&ext, &payload);
    let now = now_unix_ms();

    let clean_opt = |s: Option<String>| s.map(|v| v.trim().to_string()).filter(|v| !v.is_empty());

    let mut automation_name = clean_opt(input.automation_name);
    let automation_id = clean_opt(input.automation_id);
    let mut workflow_id = clean_opt(input.workflow_id);
    let mut workflow_name = clean_opt(input.workflow_name);

    if let Some(ref aid) = automation_id {
        if automation_name.is_none() || workflow_id.is_none() {
            if let Ok(auto) = db.get_automation(aid) {
                if automation_name.is_none() {
                    automation_name = Some(auto.name);
                }
                if workflow_id.is_none() {
                    workflow_id = auto.workflow_id;
                }
            }
        }
    }
    if let Some(ref wid) = workflow_id {
        if workflow_name.is_none() {
            if let Ok(wf) = db.get_browser_workflow(wid) {
                workflow_name = Some(wf.name);
            }
        }
    }

    db.upsert_library_item(&UpsertLibraryItemInput {
        id: None,
        title,
        filename: final_filename,
        ext,
        file_category: file_category.to_string(),
        mime_type: mime_type.to_string(),
        byte_size: payload.len() as i64,
        sha256: Some(hash),
        source_kind: "bot_output".to_string(),
        storage_kind: "minion_workspace".to_string(),
        rel_path,
        folder_id: clean_opt(input.folder_id),
        minion_id: Some(minion.id),
        minion_name_snapshot: Some(minion.name),
        minion_role_snapshot: Some(role_name),
        minion_archived: false,
        thread_id: clean_opt(input.thread_id),
        message_id: clean_opt(input.message_id),
        channel_id: clean_opt(input.channel_id),
        automation_id,
        automation_name_snapshot: automation_name,
        automation_run_id: clean_opt(input.automation_run_id),
        workflow_id,
        workflow_name_snapshot: workflow_name,
        snippet,
        modified_at: now,
    })
}

pub fn delete_library_item_impl(
    db: &Database,
    workspace: &WorkspaceRoot,
    id: &str,
) -> Result<(), String> {
    let item = db.delete_library_item(id)?;
    let Ok(canonical_root) = workspace.canonical_root() else {
        return Ok(());
    };
    // Remove any versioned snapshots stored under .library/versions/<id>/
    let versions_root = canonical_root.join(LIBRARY_DIR).join(LIBRARY_VERSIONS_DIR);
    let item_versions_dir = versions_root.join(&item.id);
    if let Ok(meta) = fs::symlink_metadata(&item_versions_dir) {
        if meta.is_dir() && !is_link(&meta) {
            if let Ok(canon_dir) = fs::canonicalize(&item_versions_dir) {
                if canon_dir.starts_with(&versions_root) && canon_dir != versions_root {
                    let _ = fs::remove_dir_all(&canon_dir);
                }
            }
        }
    }

    let Ok(path) = resolve_safe_rel_path(workspace, &item.storage_kind, &item.rel_path) else {
        return Ok(());
    };

    if item.storage_kind == "managed_upload" {
        let uploads_root = canonical_root.join(LIBRARY_DIR).join(LIBRARY_UPLOADS_DIR);
        if path.starts_with(&uploads_root) {
            let _ = fs::remove_file(&path);
            if let Some(parent) = path.parent() {
                if parent != uploads_root && parent.starts_with(&uploads_root) {
                    let _ = fs::remove_dir(parent);
                }
            }
        }
    } else {
        // Move workspace deliverable into hidden .library/.removed/<id>/ so Library Refresh
        // will not re-index it while avoiding irreversible destruction of owner files.
        let removed_dir = canonical_root
            .join(LIBRARY_DIR)
            .join(LIBRARY_REMOVED_DIR)
            .join(&item.id);
        if fs::create_dir_all(&removed_dir).is_ok() {
            let dest = removed_dir.join(&item.filename);
            if fs::rename(&path, &dest).is_err() {
                let _ = fs::remove_file(&path);
            }
        }
    }
    Ok(())
}

pub fn read_library_item_preview_impl(
    db: &Database,
    workspace: &WorkspaceRoot,
    item_id: &str,
) -> Result<LibraryPreview, String> {
    read_library_version_preview_impl(db, workspace, item_id, None)
}

pub fn read_library_version_preview_impl(
    db: &Database,
    workspace: &WorkspaceRoot,
    item_id: &str,
    version_number: Option<i64>,
) -> Result<LibraryPreview, String> {
    let item = db.get_library_item(item_id)?;
    let target_ver_num = version_number.unwrap_or(item.current_version);
    let version_row = db.get_library_item_version(&item.id, target_ver_num).ok();
    if version_number.is_some() && version_row.is_none() {
        return Err(format!("Version v{target_ver_num} was not found."));
    }

    let (storage_kind, rel_path, ext_str, file_category, mime_type, byte_size, restored_from) =
        if let Some(ref v) = version_row {
            (
                v.storage_kind.clone(),
                v.rel_path.clone(),
                v.ext.clone(),
                v.file_category.clone(),
                v.mime_type.clone(),
                v.byte_size,
                v.restored_from_version,
            )
        } else {
            (
                item.storage_kind.clone(),
                item.rel_path.clone(),
                item.ext.clone(),
                item.file_category.clone(),
                item.mime_type.clone(),
                item.byte_size,
                None,
            )
        };
    let is_historical = target_ver_num != item.current_version;

    let mut preview = read_preview_from_disk(
        workspace,
        &item.id,
        &storage_kind,
        &rel_path,
        &ext_str,
        &file_category,
        &mime_type,
        byte_size,
    )?;
    preview.version_number = Some(target_ver_num);
    preview.current_version = Some(item.current_version);
    preview.is_historical = is_historical;
    preview.restored_from_version = restored_from;
    Ok(preview)
}

#[allow(clippy::too_many_arguments)]
fn read_preview_from_disk(
    workspace: &WorkspaceRoot,
    item_id: &str,
    storage_kind: &str,
    rel_path: &str,
    ext: &str,
    file_category: &str,
    mime_type: &str,
    recorded_byte_size: i64,
) -> Result<LibraryPreview, String> {
    let path = match resolve_safe_rel_path(workspace, storage_kind, rel_path) {
        Ok(p) => p,
        Err(_) => {
            return Ok(LibraryPreview {
                item_id: item_id.to_string(),
                kind: "missing".to_string(),
                mime_type: mime_type.to_string(),
                byte_size: recorded_byte_size,
                truncated: false,
                text: None,
                language: None,
                data_url: None,
                headers: None,
                rows: None,
                total_rows: None,
                total_cols: None,
                truncated_rows: None,
                truncated_cols: None,
                notice: Some(
                    "This file was moved or removed on disk. You can remove the entry from Library or restore the file in its folder."
                        .to_string(),
                ),
                version_number: None,
                current_version: None,
                is_historical: false,
                restored_from_version: None,
            });
        }
    };

    let mut file = open_document(&path, false)
        .map_err(|_| "Refusing to preview symbolic link or unreadable file.".to_string())?;
    let actual_size = file
        .metadata()
        .map(|m| m.len())
        .unwrap_or(recorded_byte_size.max(0) as u64);

    match ext {
        "md" | "markdown" => {
            let (bytes, truncated) = read_bounded_bytes(&mut file, actual_size, MAX_TEXT_PREVIEW_BYTES)?;
            let text = String::from_utf8_lossy(&bytes).into_owned();
            Ok(LibraryPreview {
                item_id: item_id.to_string(),
                kind: "markdown".to_string(),
                mime_type: mime_type.to_string(),
                byte_size: actual_size as i64,
                truncated,
                text: Some(text),
                language: Some("markdown".to_string()),
                data_url: None,
                headers: None,
                rows: None,
                total_rows: None,
                total_cols: None,
                truncated_rows: None,
                truncated_cols: None,
                notice: truncated.then(|| {
                    "Showing the first 512 KB of this document. Open in your default app to view the full file."
                        .to_string()
                }),
                version_number: None,
                current_version: None,
                is_historical: false,
                restored_from_version: None,
            })
        }
        "txt" | "log" => {
            let (bytes, truncated) = read_bounded_bytes(&mut file, actual_size, MAX_TEXT_PREVIEW_BYTES)?;
            let text = String::from_utf8_lossy(&bytes).into_owned();
            Ok(LibraryPreview {
                item_id: item_id.to_string(),
                kind: "text".to_string(),
                mime_type: mime_type.to_string(),
                byte_size: actual_size as i64,
                truncated,
                text: Some(text),
                language: None,
                data_url: None,
                headers: None,
                rows: None,
                total_rows: None,
                total_cols: None,
                truncated_rows: None,
                truncated_cols: None,
                notice: truncated.then(|| {
                    "Showing the first 512 KB of this text file. Open in your default app to view the full file."
                        .to_string()
                }),
                version_number: None,
                current_version: None,
                is_historical: false,
                restored_from_version: None,
            })
        }
        "csv" | "tsv" => {
            let (bytes, truncated) = read_bounded_bytes(&mut file, actual_size, MAX_TEXT_PREVIEW_BYTES)?;
            let text = String::from_utf8_lossy(&bytes);
            let delimiter = if ext == "tsv" { '\t' } else { ',' };
            let parsed = parse_delimited_table(&text, delimiter);
            let notice = if truncated || parsed.truncated_rows || parsed.truncated_cols {
                Some(format!(
                    "Showing up to {} rows and {} columns ({} data rows × {} columns parsed). Open in your default app for the complete sheet.",
                    MAX_CSV_PREVIEW_ROWS,
                    MAX_CSV_PREVIEW_COLS,
                    parsed.total_rows,
                    parsed.total_cols
                ))
            } else {
                None
            };
            Ok(LibraryPreview {
                item_id: item_id.to_string(),
                kind: "table".to_string(),
                mime_type: mime_type.to_string(),
                byte_size: actual_size as i64,
                truncated: truncated || parsed.truncated_rows || parsed.truncated_cols,
                text: None,
                language: None,
                data_url: None,
                headers: Some(parsed.headers),
                rows: Some(parsed.rows),
                total_rows: Some(parsed.total_rows),
                total_cols: Some(parsed.total_cols),
                truncated_rows: Some(parsed.truncated_rows),
                truncated_cols: Some(parsed.truncated_cols),
                notice,
                version_number: None,
                current_version: None,
                is_historical: false,
                restored_from_version: None,
            })
        }
        "png" | "jpg" | "jpeg" | "webp" | "gif" | "bmp" | "ico" | "avif" => {
            if actual_size > MAX_IMAGE_PREVIEW_BYTES {
                return Ok(unsupported_preview(
                    item_id,
                    mime_type,
                    actual_size as i64,
                    "This image is larger than 10 MB. Open it in your default app to inspect at full resolution.",
                ));
            }
            let (bytes, _) = read_bounded_bytes(&mut file, actual_size, MAX_IMAGE_PREVIEW_BYTES)?;
            let data_url = format!("data:{mime_type};base64,{}", base64_encode(&bytes));
            Ok(LibraryPreview {
                item_id: item_id.to_string(),
                kind: "image".to_string(),
                mime_type: mime_type.to_string(),
                byte_size: actual_size as i64,
                truncated: false,
                text: None,
                language: None,
                data_url: Some(data_url),
                headers: None,
                rows: None,
                total_rows: None,
                total_cols: None,
                truncated_rows: None,
                truncated_cols: None,
                notice: None,
                version_number: None,
                current_version: None,
                is_historical: false,
                restored_from_version: None,
            })
        }
        "svg" => {
            if actual_size > MAX_TEXT_PREVIEW_BYTES {
                return Ok(unsupported_preview(
                    item_id,
                    mime_type,
                    actual_size as i64,
                    "This SVG graphic is larger than 512 KB. Open it in your default app to inspect it.",
                ));
            }
            let (bytes, _) = read_bounded_bytes(&mut file, actual_size, MAX_TEXT_PREVIEW_BYTES)?;
            let data_url = format!("data:image/svg+xml;base64,{}", base64_encode(&bytes));
            let source = String::from_utf8_lossy(&bytes).into_owned();
            Ok(LibraryPreview {
                item_id: item_id.to_string(),
                kind: "svg".to_string(),
                mime_type: "image/svg+xml".to_string(),
                byte_size: actual_size as i64,
                truncated: false,
                text: Some(source),
                language: Some("xml".to_string()),
                data_url: Some(data_url),
                headers: None,
                rows: None,
                total_rows: None,
                total_cols: None,
                truncated_rows: None,
                truncated_cols: None,
                notice: Some(
                    "Rendered safely as a static image with scripts disabled.".to_string(),
                ),
                version_number: None,
                current_version: None,
                is_historical: false,
                restored_from_version: None,
            })
        }
        _ if file_category == "code" => {
            let (bytes, truncated) = read_bounded_bytes(&mut file, actual_size, MAX_TEXT_PREVIEW_BYTES)?;
            let text = String::from_utf8_lossy(&bytes).into_owned();
            Ok(LibraryPreview {
                item_id: item_id.to_string(),
                kind: "code".to_string(),
                mime_type: mime_type.to_string(),
                byte_size: actual_size as i64,
                truncated,
                text: Some(text),
                language: Some(ext.to_string()),
                data_url: None,
                headers: None,
                rows: None,
                total_rows: None,
                total_cols: None,
                truncated_rows: None,
                truncated_cols: None,
                notice: truncated.then(|| {
                    "Showing the first 512 KB of this source file. Open in your default app to view all lines."
                        .to_string()
                }),
                version_number: None,
                current_version: None,
                is_historical: false,
                restored_from_version: None,
            })
        }
        "mp3" | "wav" | "ogg" | "m4a" | "flac" => {
            if actual_size > MAX_MEDIA_PREVIEW_BYTES {
                return Ok(unsupported_preview(
                    item_id,
                    mime_type,
                    actual_size as i64,
                    "This audio file is larger than 10 MB. Open it in your default app to play.",
                ));
            }
            let (bytes, _) = read_bounded_bytes(&mut file, actual_size, MAX_MEDIA_PREVIEW_BYTES)?;
            Ok(LibraryPreview {
                item_id: item_id.to_string(),
                kind: "audio".to_string(),
                mime_type: mime_type.to_string(),
                byte_size: actual_size as i64,
                truncated: false,
                text: None,
                language: None,
                data_url: Some(format!("data:{mime_type};base64,{}", base64_encode(&bytes))),
                headers: None,
                rows: None,
                total_rows: None,
                total_cols: None,
                truncated_rows: None,
                truncated_cols: None,
                notice: None,
                version_number: None,
                current_version: None,
                is_historical: false,
                restored_from_version: None,
            })
        }
        "mp4" | "webm" => {
            if actual_size > MAX_MEDIA_PREVIEW_BYTES {
                return Ok(unsupported_preview(
                    item_id,
                    mime_type,
                    actual_size as i64,
                    "This video is larger than 10 MB. Open it in your default app to play.",
                ));
            }
            let (bytes, _) = read_bounded_bytes(&mut file, actual_size, MAX_MEDIA_PREVIEW_BYTES)?;
            Ok(LibraryPreview {
                item_id: item_id.to_string(),
                kind: "video".to_string(),
                mime_type: mime_type.to_string(),
                byte_size: actual_size as i64,
                truncated: false,
                text: None,
                language: None,
                data_url: Some(format!("data:{mime_type};base64,{}", base64_encode(&bytes))),
                headers: None,
                rows: None,
                total_rows: None,
                total_cols: None,
                truncated_rows: None,
                truncated_cols: None,
                notice: None,
                version_number: None,
                current_version: None,
                is_historical: false,
                restored_from_version: None,
            })
        }
        _ => {
            let label = match ext {
                "pdf" => "Built-in preview isn’t available for PDF documents. Open in your default app or reveal it in its folder.",
                "xlsx" | "xls" | "ods" | "numbers" => {
                    "Built-in table preview supports CSV and TSV sheets. Open this binary spreadsheet in your default app."
                }
                "doc" | "docx" | "odt" | "pages" => {
                    "Built-in preview isn’t available for Word/Office documents. Open in your default app or reveal it in its folder."
                }
                _ => {
                    "Built-in preview isn’t available for this file format. Open in your default app or show it in its folder."
                }
            };
            Ok(unsupported_preview(item_id, mime_type, actual_size as i64, label))
        }
    }
}

fn unsupported_preview(item_id: &str, mime_type: &str, byte_size: i64, notice: &str) -> LibraryPreview {
    LibraryPreview {
        item_id: item_id.to_string(),
        kind: "unsupported".to_string(),
        mime_type: mime_type.to_string(),
        byte_size,
        truncated: false,
        text: None,
        language: None,
        data_url: None,
        headers: None,
        rows: None,
        total_rows: None,
        total_cols: None,
        truncated_rows: None,
        truncated_cols: None,
        notice: Some(notice.to_string()),
        version_number: None,
        current_version: None,
        is_historical: false,
        restored_from_version: None,
    }
}

fn read_bounded_bytes(
    file: &mut fs::File,
    actual_size: u64,
    limit: u64,
) -> Result<(Vec<u8>, bool), String> {
    let mut buf = Vec::with_capacity((actual_size.min(limit) as usize).min(512 * 1024));
    file.take(limit)
        .read_to_end(&mut buf)
        .map_err(|e| format!("Failed to read file for preview: {e}"))?;
    Ok((buf, actual_size > limit))
}

// ---- Workspace Scanning & Auto-Indexing ----

#[derive(Debug, Clone)]
struct ScannedFile {
    rel_path: String,
    filename: String,
    full_path: PathBuf,
    byte_size: i64,
    modified_at: i64,
}

fn collect_deliverables_under(
    canonical_root: &Path,
    dir: &Path,
    rel_prefix: &str,
    depth: usize,
    out: &mut Vec<ScannedFile>,
) {
    if depth > MAX_SCAN_DEPTH || out.len() >= MAX_SCAN_FILES_PER_ROOT {
        return;
    }
    let Ok(entries) = fs::read_dir(dir) else {
        return;
    };
    for entry in entries.flatten() {
        if out.len() >= MAX_SCAN_FILES_PER_ROOT {
            break;
        }
        let path = entry.path();
        let Ok(meta) = fs::symlink_metadata(&path) else {
            continue;
        };
        if is_link(&meta) {
            continue;
        }
        let Some(name_os) = path.file_name() else {
            continue;
        };
        let Some(name) = name_os.to_str() else {
            continue;
        };
        if meta.is_dir() {
            if is_excluded_dir_name(name) {
                continue;
            }
            let Ok(canonical_sub) = fs::canonicalize(&path) else {
                continue;
            };
            if !canonical_sub.starts_with(canonical_root) {
                continue;
            }
            let next_rel = format!("{rel_prefix}/{name}");
            collect_deliverables_under(canonical_root, &canonical_sub, &next_rel, depth + 1, out);
        } else if meta.is_file() {
            if is_excluded_filename(name) {
                continue;
            }
            let Ok(canonical_file) = fs::canonicalize(&path) else {
                continue;
            };
            if !canonical_file.starts_with(canonical_root) {
                continue;
            }
            let modified_at = meta
                .modified()
                .ok()
                .and_then(|t| t.duration_since(UNIX_EPOCH).ok())
                .map(|d| d.as_millis() as i64)
                .unwrap_or_else(now_unix_ms);
            out.push(ScannedFile {
                rel_path: format!("{rel_prefix}/{name}"),
                filename: name.to_string(),
                full_path: canonical_file,
                byte_size: meta.len() as i64,
                modified_at,
            });
        }
    }
}

fn read_snippet_and_hash_for_scan(path: &Path, ext: &str, byte_size: i64) -> (Option<String>, String) {
    let Ok(mut file) = open_document(path, false) else {
        return (None, String::new());
    };
    let mut head = Vec::new();
    let _ = (&mut file)
        .take(MAX_SNIPPET_READ_BYTES)
        .read_to_end(&mut head);
    let snippet = extract_text_snippet(ext, &head);
    // Compute SHA-256 cheaply for files <= 4 MiB during background scan.
    let hash = if byte_size <= 4 * 1024 * 1024 {
        let mut rest = head;
        if file.read_to_end(&mut rest).is_ok() {
            Some(sha256_hex(&rest))
        } else {
            None
        }
    } else {
        None
    };
    (hash, snippet)
}

fn read_archived_bot_metadata(archive_dir: &Path, archive_folder_name: &str) -> (String, Option<String>) {
    let meta_path = archive_dir.join(METADATA_FILENAME);
    if let Ok(meta) = fs::symlink_metadata(&meta_path) {
        if meta.is_file() && !is_link(&meta) {
            if let Ok(f) = open_document(&meta_path, false) {
                let mut raw = String::new();
                if f.take(64 * 1024).read_to_string(&mut raw).is_ok() {
                    if let Ok(parsed) = serde_json::from_str::<MinionMetadata>(&raw) {
                        return (parsed.name, Some(parsed.role_name));
                    }
                }
            }
        }
    }
    // Fall back to stripping `-YYYYMMDD-HHMMSS` suffix from archived folder name.
    let mut stem = archive_folder_name;
    let parts: Vec<&str> = archive_folder_name.rsplitn(3, '-').collect();
    if parts.len() == 3
        && parts[0].len() == 6
        && parts[0].chars().all(|c| c.is_ascii_digit())
        && parts[1].len() == 8
        && parts[1].chars().all(|c| c.is_ascii_digit())
    {
        stem = parts[2];
    }
    (default_title_from_filename(stem), None)
}

pub fn sync_minion_workspace_after_turn(
    db: &Database,
    workspace: &WorkspaceRoot,
    minion_id: &str,
    ctx: LibraryTurnContext<'_>,
) -> Result<usize, String> {
    let minion = db.get_minion(minion_id)?;
    let role_name = db
        .get_role(&minion.role_id)
        .map(|r| r.name)
        .unwrap_or_else(|_| minion.role_id.clone());
    let canonical_root = workspace.canonical_root()?;
    let Ok(minion_dir) = workspace.resolve_minion_dir(&minion.folder) else {
        return Ok(0);
    };
    if !minion_dir.exists() {
        return Ok(0);
    }

    let existing_sigs = db.library_item_signatures("minion_workspace", Some(&format!("{}/", minion.folder)))?;
    let mut scanned = Vec::new();
    collect_deliverables_under(&canonical_root, &minion_dir, &minion.folder, 0, &mut scanned);

    let mut seen_rel = HashSet::with_capacity(scanned.len());
    let mut indexed = 0usize;
    let turn_cutoff = ctx.turn_started_at.map(|ts| ts.saturating_sub(2_000));

    for file in scanned {
        seen_rel.insert(file.rel_path.clone());
        let prev = existing_sigs.get(&file.rel_path);
        let unchanged = prev.is_some_and(|(sz, mt, missing)| {
            *sz == file.byte_size && *mt == file.modified_at && !*missing
        });
        if unchanged {
            continue;
        }
        let attach_turn = match turn_cutoff {
            Some(cutoff) => prev.is_some() || file.modified_at >= cutoff,
            None => true,
        };
        let (ext, file_category, mime_type) = classify_file(&file.filename);
        let (hash, snippet) = read_snippet_and_hash_for_scan(&file.full_path, &ext, file.byte_size);
        let title = default_title_from_filename(&file.filename);
        db.upsert_library_item(&UpsertLibraryItemInput {
            id: None,
            title,
            filename: file.filename,
            ext,
            file_category: file_category.to_string(),
            mime_type: mime_type.to_string(),
            byte_size: file.byte_size,
            sha256: hash,
            source_kind: "bot_output".to_string(),
            storage_kind: "minion_workspace".to_string(),
            rel_path: file.rel_path,
            folder_id: None,
            minion_id: Some(minion.id.clone()),
            minion_name_snapshot: Some(minion.name.clone()),
            minion_role_snapshot: Some(role_name.clone()),
            minion_archived: false,
            thread_id: attach_turn.then_some(ctx.thread_id).flatten().map(str::to_string),
            message_id: attach_turn.then_some(ctx.message_id).flatten().map(str::to_string),
            channel_id: attach_turn.then_some(ctx.channel_id).flatten().map(str::to_string),
            automation_id: attach_turn.then_some(ctx.automation_id).flatten().map(str::to_string),
            automation_name_snapshot: attach_turn
                .then_some(ctx.automation_name)
                .flatten()
                .map(str::to_string),
            automation_run_id: attach_turn
                .then_some(ctx.automation_run_id)
                .flatten()
                .map(str::to_string),
            workflow_id: attach_turn.then_some(ctx.workflow_id).flatten().map(str::to_string),
            workflow_name_snapshot: attach_turn
                .then_some(ctx.workflow_name)
                .flatten()
                .map(str::to_string),
            snippet,
            modified_at: file.modified_at,
        })?;
        indexed += 1;
    }

    let _ = db.mark_missing_library_items(
        "minion_workspace",
        Some(&format!("{}/", minion.folder)),
        &seen_rel,
    );
    Ok(indexed)
}

pub fn sync_workspace_library_impl(
    db: &Database,
    workspace: &WorkspaceRoot,
) -> Result<LibrarySyncSummary, String> {
    let canonical_root = workspace.canonical_root()?;
    let mut summary = LibrarySyncSummary::default();

    // 1. Verify managed uploads still exist on disk.
    let managed_sigs = db.library_item_signatures("managed_upload", None)?;
    let mut seen_uploads = HashSet::new();
    for rel_path in managed_sigs.keys() {
        if resolve_safe_rel_path(workspace, "managed_upload", rel_path).is_ok() {
            seen_uploads.insert(rel_path.clone());
            summary.indexed_count += 1;
        }
    }
    summary.missing_count += db.mark_missing_library_items("managed_upload", None, &seen_uploads)?;

    // 2. Scan active bot workspaces.
    let roles: HashMap<String, String> = db
        .list_roles()?
        .into_iter()
        .map(|r| (r.id, r.name))
        .collect();
    let active_sigs = db.library_item_signatures("minion_workspace", None)?;
    let mut seen_active = HashSet::new();

    for minion in db.list_minions()? {
        let Ok(minion_dir) = workspace.resolve_minion_dir(&minion.folder) else {
            continue;
        };
        if !minion_dir.exists() {
            continue;
        }
        let role_name = roles
            .get(&minion.role_id)
            .cloned()
            .unwrap_or_else(|| minion.role_id.clone());
        let mut scanned = Vec::new();
        collect_deliverables_under(&canonical_root, &minion_dir, &minion.folder, 0, &mut scanned);
        for file in scanned {
            seen_active.insert(file.rel_path.clone());
            summary.indexed_count += 1;
            let prev = active_sigs.get(&file.rel_path);
            let unchanged = prev.is_some_and(|(sz, mt, missing)| {
                *sz == file.byte_size && *mt == file.modified_at && !*missing
            });
            if unchanged {
                continue;
            }
            if prev.is_none() {
                summary.new_count += 1;
            }
            let (ext, file_category, mime_type) = classify_file(&file.filename);
            let (hash, snippet) =
                read_snippet_and_hash_for_scan(&file.full_path, &ext, file.byte_size);
            db.upsert_library_item(&UpsertLibraryItemInput {
                id: None,
                title: default_title_from_filename(&file.filename),
                filename: file.filename,
                ext,
                file_category: file_category.to_string(),
                mime_type: mime_type.to_string(),
                byte_size: file.byte_size,
                sha256: hash,
                source_kind: "bot_output".to_string(),
                storage_kind: "minion_workspace".to_string(),
                rel_path: file.rel_path,
                folder_id: None,
                minion_id: Some(minion.id.clone()),
                minion_name_snapshot: Some(minion.name.clone()),
                minion_role_snapshot: Some(role_name.clone()),
                minion_archived: false,
                thread_id: None,
                message_id: None,
                channel_id: None,
                automation_id: None,
                automation_name_snapshot: None,
                automation_run_id: None,
                workflow_id: None,
                workflow_name_snapshot: None,
                snippet,
                modified_at: file.modified_at,
            })?;
        }
    }
    summary.missing_count +=
        db.mark_missing_library_items("minion_workspace", None, &seen_active)?;

    // 3. Scan archived bot folders under MBots/.let-go/ so pre-existing archived work is discoverable.
    let archived_sigs = db.library_item_signatures("archived_workspace", None)?;
    let mut seen_archived = HashSet::new();
    let let_go_dir = canonical_root.join(LET_GO_DIR);
    if let Ok(meta) = fs::symlink_metadata(&let_go_dir) {
        if meta.is_dir() && !is_link(&meta) {
            if let Ok(canonical_let_go) = fs::canonicalize(&let_go_dir) {
                if canonical_let_go.starts_with(&canonical_root) {
                    if let Ok(entries) = fs::read_dir(&canonical_let_go) {
                        for entry in entries.flatten() {
                            let path = entry.path();
                            let Ok(entry_meta) = fs::symlink_metadata(&path) else {
                                continue;
                            };
                            if !entry_meta.is_dir() || is_link(&entry_meta) {
                                continue;
                            }
                            let Some(folder_name) = path.file_name().and_then(|n| n.to_str()) else {
                                continue;
                            };
                            if folder_name.starts_with('.') {
                                continue;
                            }
                            let Ok(canonical_arch) = fs::canonicalize(&path) else {
                                continue;
                            };
                            if !canonical_arch.starts_with(&canonical_let_go) {
                                continue;
                            }
                            let (bot_name, bot_role) =
                                read_archived_bot_metadata(&canonical_arch, folder_name);
                            let rel_prefix = format!("{LET_GO_DIR}/{folder_name}");
                            let mut scanned = Vec::new();
                            collect_deliverables_under(
                                &canonical_root,
                                &canonical_arch,
                                &rel_prefix,
                                0,
                                &mut scanned,
                            );
                            for file in scanned {
                                seen_archived.insert(file.rel_path.clone());
                                summary.indexed_count += 1;
                                let prev = archived_sigs.get(&file.rel_path);
                                let unchanged = prev.is_some_and(|(sz, mt, missing)| {
                                    *sz == file.byte_size && *mt == file.modified_at && !*missing
                                });
                                if unchanged {
                                    continue;
                                }
                                if prev.is_none() {
                                    summary.new_count += 1;
                                }
                                let (ext, file_category, mime_type) = classify_file(&file.filename);
                                let (hash, snippet) = read_snippet_and_hash_for_scan(
                                    &file.full_path,
                                    &ext,
                                    file.byte_size,
                                );
                                db.upsert_library_item(&UpsertLibraryItemInput {
                                    id: None,
                                    title: default_title_from_filename(&file.filename),
                                    filename: file.filename,
                                    ext,
                                    file_category: file_category.to_string(),
                                    mime_type: mime_type.to_string(),
                                    byte_size: file.byte_size,
                                    sha256: hash,
                                    source_kind: "bot_output".to_string(),
                                    storage_kind: "archived_workspace".to_string(),
                                    rel_path: file.rel_path,
                                    folder_id: None,
                                    minion_id: None,
                                    minion_name_snapshot: Some(bot_name.clone()),
                                    minion_role_snapshot: bot_role.clone(),
                                    minion_archived: true,
                                    thread_id: None,
                                    message_id: None,
                                    channel_id: None,
                                    automation_id: None,
                                    automation_name_snapshot: None,
                                    automation_run_id: None,
                                    workflow_id: None,
                                    workflow_name_snapshot: None,
                                    snippet,
                                    modified_at: file.modified_at,
                                })?;
                            }
                        }
                    }
                }
            }
        }
    }
    summary.missing_count +=
        db.mark_missing_library_items("archived_workspace", None, &seen_archived)?;

    Ok(summary)
}

// ---- SQLite Connection Helpers (invoked by Database wrappers in db.rs) ----

fn escape_like(input: &str) -> String {
    let mut out = String::with_capacity(input.len() + 8);
    for ch in input.chars() {
        match ch {
            '\\' => out.push_str("\\\\"),
            '%' => out.push_str("\\%"),
            '_' => out.push_str("\\_"),
            other => out.push(other),
        }
    }
    out
}

fn map_library_folder_row(row: &rusqlite::Row<'_>) -> Result<LibraryFolder, rusqlite::Error> {
    Ok(LibraryFolder {
        id: row.get(0)?,
        name: row.get(1)?,
        parent_id: row.get(2)?,
        item_count: row.get(3)?,
        created_at: row.get(4)?,
        updated_at: row.get(5)?,
    })
}

fn map_library_item_row(row: &rusqlite::Row<'_>) -> Result<LibraryItem, rusqlite::Error> {
    Ok(LibraryItem {
        id: row.get(0)?,
        title: row.get(1)?,
        filename: row.get(2)?,
        ext: row.get(3)?,
        file_category: row.get(4)?,
        mime_type: row.get(5)?,
        byte_size: row.get(6)?,
        sha256: row.get(7)?,
        source_kind: row.get(8)?,
        storage_kind: row.get(9)?,
        rel_path: row.get(10)?,
        folder_id: row.get(11)?,
        folder_name: row.get(12)?,
        minion_id: row.get(13)?,
        minion_name_snapshot: row.get(14)?,
        minion_role_snapshot: row.get(15)?,
        minion_character_id: row.get(16)?,
        minion_palette_id: row.get(17)?,
        minion_archived: row.get::<_, i64>(18)? != 0,
        thread_id: row.get(19)?,
        message_id: row.get(20)?,
        channel_id: row.get(21)?,
        automation_id: row.get(22)?,
        automation_name_snapshot: row.get(23)?,
        automation_run_id: row.get(24)?,
        workflow_id: row.get(25)?,
        workflow_name_snapshot: row.get(26)?,
        snippet: row.get(27)?,
        missing_on_disk: row.get::<_, i64>(28)? != 0,
        current_version: row.get(29)?,
        knowledge_scope: row.get(30)?,
        requires_isolation: row.get::<_, i64>(31)? != 0,
        grants: Vec::new(),
        created_at: row.get(32)?,
        updated_at: row.get(33)?,
        modified_at: row.get(34)?,
    })
}

const LIBRARY_ITEM_SELECT_SQL: &str = "
    SELECT
        li.id,
        li.title,
        li.filename,
        li.ext,
        li.file_category,
        li.mime_type,
        li.byte_size,
        li.sha256,
        li.source_kind,
        li.storage_kind,
        li.rel_path,
        li.folder_id,
        lf.name AS folder_name,
        li.minion_id,
        COALESCE(m.name, li.minion_name_snapshot) AS minion_name_snapshot,
        COALESCE(r.name, li.minion_role_snapshot) AS minion_role_snapshot,
        m.character_id AS minion_character_id,
        m.palette_id AS minion_palette_id,
        li.minion_archived,
        li.thread_id,
        li.message_id,
        li.channel_id,
        li.automation_id,
        COALESCE(a.name, li.automation_name_snapshot) AS automation_name_snapshot,
        li.automation_run_id,
        li.workflow_id,
        COALESCE(bw.name, li.workflow_name_snapshot) AS workflow_name_snapshot,
        li.snippet,
        li.missing_on_disk,
        li.current_version,
        li.knowledge_scope,
        li.requires_isolation,
        li.created_at,
        li.updated_at,
        li.modified_at
    FROM library_items li
    LEFT JOIN library_folders lf ON lf.id = li.folder_id
    LEFT JOIN minions m ON m.id = li.minion_id
    LEFT JOIN roles r ON r.id = m.role_id
    LEFT JOIN automations a ON a.id = li.automation_id
    LEFT JOIN browser_workflows bw ON bw.id = li.workflow_id
";

pub(crate) fn list_library_folders_with_conn(conn: &Connection) -> Result<Vec<LibraryFolder>, String> {
    let mut stmt = conn
        .prepare(
            "SELECT
                lf.id,
                lf.name,
                lf.parent_id,
                (SELECT COUNT(*) FROM library_items li WHERE li.folder_id = lf.id) AS item_count,
                lf.created_at,
                lf.updated_at
             FROM library_folders lf
             ORDER BY LOWER(lf.name) ASC, lf.created_at ASC",
        )
        .map_err(|e| format!("Failed to prepare Library folder query: {e}"))?;
    let rows = stmt
        .query_map([], map_library_folder_row)
        .map_err(|e| format!("Failed to load Library folders: {e}"))?;
    rows.collect::<Result<Vec<_>, _>>()
        .map_err(|e| format!("Failed to read Library folders: {e}"))
}

pub(crate) fn create_library_folder_with_conn(
    conn: &Connection,
    name: &str,
    parent_id: Option<&str>,
) -> Result<LibraryFolder, String> {
    let clean_name = validate_library_folder_name(name)?;
    let clean_parent = parent_id.map(str::trim).filter(|s| !s.is_empty());
    if let Some(pid) = clean_parent {
        let exists: i64 = conn
            .query_row(
                "SELECT COUNT(*) FROM library_folders WHERE id = ?1",
                params![pid],
                |r| r.get(0),
            )
            .map_err(|e| format!("Failed to check parent folder: {e}"))?;
        if exists == 0 {
            return Err("Parent folder does not exist.".to_string());
        }
    }

    let dup: i64 = conn
        .query_row(
            "SELECT COUNT(*) FROM library_folders
             WHERE LOWER(name) = LOWER(?1)
               AND ((parent_id IS NULL AND ?2 IS NULL) OR parent_id = ?2)",
            params![clean_name, clean_parent],
            |r| r.get(0),
        )
        .map_err(|e| format!("Failed to check duplicate folder: {e}"))?;
    if dup > 0 {
        return Err(format!("A folder named '{clean_name}' already exists."));
    }

    let id = generate_id();
    let now = now_unix_ms();
    conn.execute(
        "INSERT INTO library_folders (id, name, parent_id, created_at, updated_at)
         VALUES (?1, ?2, ?3, ?4, ?4)",
        params![id, clean_name, clean_parent, now],
    )
    .map_err(|e| format!("Failed to create Library folder: {e}"))?;

    Ok(LibraryFolder {
        id,
        name: clean_name,
        parent_id: clean_parent.map(str::to_string),
        item_count: 0,
        created_at: now,
        updated_at: now,
    })
}

pub(crate) fn rename_library_folder_with_conn(
    conn: &Connection,
    id: &str,
    name: &str,
) -> Result<LibraryFolder, String> {
    let clean_name = validate_library_folder_name(name)?;
    let parent_id: Option<String> = conn
        .query_row(
            "SELECT parent_id FROM library_folders WHERE id = ?1",
            params![id],
            |r| r.get(0),
        )
        .optional()
        .map_err(|e| format!("Failed to load folder: {e}"))?
        .ok_or_else(|| "Folder was not found.".to_string())?;

    let dup: i64 = conn
        .query_row(
            "SELECT COUNT(*) FROM library_folders
             WHERE id != ?1 AND LOWER(name) = LOWER(?2)
               AND ((parent_id IS NULL AND ?3 IS NULL) OR parent_id = ?3)",
            params![id, clean_name, parent_id],
            |r| r.get(0),
        )
        .map_err(|e| format!("Failed to check duplicate folder: {e}"))?;
    if dup > 0 {
        return Err(format!("A folder named '{clean_name}' already exists."));
    }

    let now = now_unix_ms();
    conn.execute(
        "UPDATE library_folders SET name = ?2, updated_at = ?3 WHERE id = ?1",
        params![id, clean_name, now],
    )
    .map_err(|e| format!("Failed to rename Library folder: {e}"))?;

    conn.query_row(
        "SELECT lf.id, lf.name, lf.parent_id,
                (SELECT COUNT(*) FROM library_items li WHERE li.folder_id = lf.id),
                lf.created_at, lf.updated_at
         FROM library_folders lf
         WHERE lf.id = ?1",
        params![id],
        map_library_folder_row,
    )
    .map_err(|e| format!("Failed to reload renamed folder: {e}"))
}

pub(crate) fn delete_library_folder_with_conn(conn: &Connection, id: &str) -> Result<(), String> {
    let changed = conn
        .execute("DELETE FROM library_folders WHERE id = ?1", params![id])
        .map_err(|e| format!("Failed to delete Library folder: {e}"))?;
    if changed == 0 {
        return Err("Folder was not found.".to_string());
    }
    Ok(())
}

pub(crate) fn get_library_item_with_conn(conn: &Connection, id: &str) -> Result<LibraryItem, String> {
    let sql = format!("{LIBRARY_ITEM_SELECT_SQL} WHERE li.id = ?1");
    let mut item = conn
        .query_row(&sql, params![id], map_library_item_row)
        .optional()
        .map_err(|e| format!("Failed to read Library item: {e}"))?
        .ok_or_else(|| "Library item was not found.".to_string())?;
    item.grants = list_library_item_grants_with_conn(conn, &item.id)?;
    Ok(item)
}

pub(crate) fn upsert_library_item_with_conn(
    conn: &Connection,
    input: &UpsertLibraryItemInput,
) -> Result<LibraryItem, String> {
    let clean_title = validate_library_item_title(&input.title)?;
    let clean_rel = validate_rel_path(&input.storage_kind, &input.rel_path)?;
    if !VALID_LIBRARY_CATEGORIES.contains(&input.file_category.as_str()) {
        return Err("Unsupported Library file category.".to_string());
    }
    if !VALID_LIBRARY_SOURCE_KINDS.contains(&input.source_kind.as_str()) {
        return Err("Unsupported Library source kind.".to_string());
    }

    let now = now_unix_ms();
    let existing_id: Option<String> = conn
        .query_row(
            "SELECT id FROM library_items WHERE storage_kind = ?1 AND rel_path = ?2",
            params![input.storage_kind, clean_rel],
            |r| r.get(0),
        )
        .optional()
        .map_err(|e| format!("Failed to look up Library item: {e}"))?;

    if let Some(id) = existing_id {
        conn.execute(
            "UPDATE library_items
             SET filename = ?2,
                 ext = ?3,
                 file_category = ?4,
                 mime_type = ?5,
                 byte_size = ?6,
                 sha256 = COALESCE(?7, sha256),
                 folder_id = COALESCE(?8, folder_id),
                 minion_id = COALESCE(?9, minion_id),
                 minion_name_snapshot = COALESCE(?10, minion_name_snapshot),
                 minion_role_snapshot = COALESCE(?11, minion_role_snapshot),
                 minion_archived = ?12,
                 thread_id = COALESCE(?13, thread_id),
                 message_id = COALESCE(?14, message_id),
                 channel_id = COALESCE(?15, channel_id),
                 automation_id = COALESCE(?16, automation_id),
                 automation_name_snapshot = COALESCE(?17, automation_name_snapshot),
                 automation_run_id = COALESCE(?18, automation_run_id),
                 workflow_id = COALESCE(?19, workflow_id),
                 workflow_name_snapshot = COALESCE(?20, workflow_name_snapshot),
                 snippet = ?21,
                 missing_on_disk = 0,
                 updated_at = ?22,
                 modified_at = ?23
             WHERE id = ?1",
            params![
                id,
                input.filename,
                input.ext,
                input.file_category,
                input.mime_type,
                input.byte_size.max(0),
                input.sha256,
                input.folder_id,
                input.minion_id,
                input.minion_name_snapshot,
                input.minion_role_snapshot,
                i64::from(input.minion_archived),
                input.thread_id,
                input.message_id,
                input.channel_id,
                input.automation_id,
                input.automation_name_snapshot,
                input.automation_run_id,
                input.workflow_id,
                input.workflow_name_snapshot,
                input.snippet,
                now,
                input.modified_at,
            ],
        )
        .map_err(|e| format!("Failed to update Library item: {e}"))?;
        return get_library_item_with_conn(conn, &id);
    }

    let id = input.id.clone().unwrap_or_else(generate_id);
    conn.execute(
        "INSERT INTO library_items (
            id, title, filename, ext, file_category, mime_type, byte_size, sha256,
            source_kind, storage_kind, rel_path, folder_id,
            minion_id, minion_name_snapshot, minion_role_snapshot, minion_archived,
            thread_id, message_id, channel_id,
            automation_id, automation_name_snapshot, automation_run_id,
            workflow_id, workflow_name_snapshot,
            snippet, missing_on_disk, created_at, updated_at, modified_at
        ) VALUES (
            ?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8,
            ?9, ?10, ?11, ?12,
            ?13, ?14, ?15, ?16,
            ?17, ?18, ?19,
            ?20, ?21, ?22,
            ?23, ?24,
            ?25, 0, ?26, ?26, ?27
        )",
        params![
            id,
            clean_title,
            input.filename,
            input.ext,
            input.file_category,
            input.mime_type,
            input.byte_size.max(0),
            input.sha256,
            input.source_kind,
            input.storage_kind,
            clean_rel,
            input.folder_id,
            input.minion_id,
            input.minion_name_snapshot,
            input.minion_role_snapshot,
            i64::from(input.minion_archived),
            input.thread_id,
            input.message_id,
            input.channel_id,
            input.automation_id,
            input.automation_name_snapshot,
            input.automation_run_id,
            input.workflow_id,
            input.workflow_name_snapshot,
            input.snippet,
            now,
            input.modified_at,
        ],
    )
    .map_err(|e| format!("Failed to insert Library item: {e}"))?;

    let ver_id = generate_id();
    let created_by = if input.source_kind == "bot_output" {
        input
            .minion_name_snapshot
            .as_deref()
            .filter(|s| !s.trim().is_empty())
            .unwrap_or("bot")
    } else {
        "owner"
    };
    conn.execute(
        "INSERT OR IGNORE INTO library_item_versions (
            id, item_id, version_number, filename, ext, file_category, mime_type,
            byte_size, sha256, storage_kind, rel_path, snippet, change_note,
            restored_from_version, created_by, created_at
        ) VALUES (
            ?1, ?2, 1, ?3, ?4, ?5, ?6,
            ?7, ?8, ?9, ?10, ?11, 'Initial version',
            NULL, ?12, ?13
        )",
        params![
            ver_id,
            id,
            input.filename,
            input.ext,
            input.file_category,
            input.mime_type,
            input.byte_size.max(0),
            input.sha256,
            input.storage_kind,
            clean_rel,
            input.snippet,
            created_by,
            now,
        ],
    )
    .map_err(|e| format!("Failed to record initial Library version: {e}"))?;

    get_library_item_with_conn(conn, &id)
}

pub(crate) fn update_library_item_with_conn(
    conn: &Connection,
    id: &str,
    title: Option<&str>,
    folder_id: Option<Option<&str>>,
) -> Result<LibraryItem, String> {
    let existing = get_library_item_with_conn(conn, id)?;
    let next_title = match title {
        Some(t) => validate_library_item_title(t)?,
        None => existing.title,
    };
    let next_folder = match folder_id {
        Some(Some(raw)) if !raw.trim().is_empty() => {
            let trimmed = raw.trim();
            let exists: i64 = conn
                .query_row(
                    "SELECT COUNT(*) FROM library_folders WHERE id = ?1",
                    params![trimmed],
                    |r| r.get(0),
                )
                .map_err(|e| format!("Failed to validate Library folder: {e}"))?;
            if exists == 0 {
                return Err("Selected Library folder does not exist.".to_string());
            }
            Some(trimmed.to_string())
        }
        Some(_) => None,
        None => existing.folder_id,
    };
    let now = now_unix_ms();
    conn.execute(
        "UPDATE library_items SET title = ?2, folder_id = ?3, updated_at = ?4 WHERE id = ?1",
        params![id, next_title, next_folder, now],
    )
    .map_err(|e| format!("Failed to update Library item: {e}"))?;

    get_library_item_with_conn(conn, id)
}

pub(crate) fn delete_library_item_with_conn(conn: &Connection, id: &str) -> Result<LibraryItem, String> {
    let existing = get_library_item_with_conn(conn, id)?;
    conn.execute("DELETE FROM library_items WHERE id = ?1", params![id])
        .map_err(|e| format!("Failed to remove Library item: {e}"))?;
    Ok(existing)
}

pub(crate) fn library_item_signatures_with_conn(
    conn: &Connection,
    storage_kind: &str,
    rel_prefix: Option<&str>,
) -> Result<HashMap<String, (i64, i64, bool)>, String> {
    let mut map = HashMap::new();
    if let Some(prefix) = rel_prefix {
        let like_pattern = format!("{}%", escape_like(prefix));
        let mut stmt = conn
            .prepare(
                "SELECT rel_path, byte_size, modified_at, missing_on_disk
                 FROM library_items
                 WHERE storage_kind = ?1 AND rel_path LIKE ?2 ESCAPE '\\'",
            )
            .map_err(|e| format!("Failed to inspect Library index: {e}"))?;
        let rows = stmt
            .query_map(params![storage_kind, like_pattern], |r| {
                Ok((
                    r.get::<_, String>(0)?,
                    r.get::<_, i64>(1)?,
                    r.get::<_, i64>(2)?,
                    r.get::<_, i64>(3)? != 0,
                ))
            })
            .map_err(|e| format!("Failed to read Library index: {e}"))?;
        for row in rows {
            let (rel, sz, mt, missing) =
                row.map_err(|e| format!("Failed to read Library signature: {e}"))?;
            map.insert(rel, (sz, mt, missing));
        }
    } else {
        let mut stmt = conn
            .prepare(
                "SELECT rel_path, byte_size, modified_at, missing_on_disk
                 FROM library_items
                 WHERE storage_kind = ?1",
            )
            .map_err(|e| format!("Failed to inspect Library index: {e}"))?;
        let rows = stmt
            .query_map(params![storage_kind], |r| {
                Ok((
                    r.get::<_, String>(0)?,
                    r.get::<_, i64>(1)?,
                    r.get::<_, i64>(2)?,
                    r.get::<_, i64>(3)? != 0,
                ))
            })
            .map_err(|e| format!("Failed to read Library index: {e}"))?;
        for row in rows {
            let (rel, sz, mt, missing) =
                row.map_err(|e| format!("Failed to read Library signature: {e}"))?;
            map.insert(rel, (sz, mt, missing));
        }
    }
    Ok(map)
}

pub(crate) fn mark_missing_library_items_with_conn(
    conn: &Connection,
    storage_kind: &str,
    rel_prefix: Option<&str>,
    seen_rel_paths: &HashSet<String>,
) -> Result<usize, String> {
    let existing = library_item_signatures_with_conn(conn, storage_kind, rel_prefix)?;
    let now = now_unix_ms();
    let mut missing_count = 0usize;
    for (rel_path, (_, _, already_missing)) in existing {
        if !seen_rel_paths.contains(&rel_path) {
            missing_count += 1;
            if !already_missing {
                conn.execute(
                    "UPDATE library_items
                     SET missing_on_disk = 1, updated_at = ?3
                     WHERE storage_kind = ?1 AND rel_path = ?2",
                    params![storage_kind, rel_path, now],
                )
                .map_err(|e| format!("Failed to mark missing Library file: {e}"))?;
            }
        }
    }
    Ok(missing_count)
}

pub(crate) fn archive_minion_library_items_in_tx(
    conn: &Connection,
    minion_id: &str,
    old_folder: &str,
    archived_rel_prefix: Option<&str>,
    minion_name: &str,
    role_name: &str,
) -> Result<usize, String> {
    let folder_prefix = format!("{old_folder}/");
    let like_pattern = format!("{}%", escape_like(&folder_prefix));
    struct ArchiveCandidate {
        id: String,
        storage_kind: String,
        rel_path: String,
        existing_name: Option<String>,
        existing_role: Option<String>,
    }

    let mut stmt = conn
        .prepare(
            "SELECT id, storage_kind, rel_path, minion_name_snapshot, minion_role_snapshot
             FROM library_items
             WHERE minion_id = ?1
                OR (storage_kind = 'minion_workspace' AND rel_path LIKE ?2 ESCAPE '\\')",
        )
        .map_err(|e| format!("Failed to query bot deliverables for archival: {e}"))?;
    let rows: Vec<ArchiveCandidate> = stmt
        .query_map(params![minion_id, like_pattern], |r| {
            Ok(ArchiveCandidate {
                id: r.get(0)?,
                storage_kind: r.get(1)?,
                rel_path: r.get(2)?,
                existing_name: r.get(3)?,
                existing_role: r.get(4)?,
            })
        })
        .map_err(|e| format!("Failed to read bot deliverables for archival: {e}"))?
        .collect::<Result<Vec<_>, _>>()
        .map_err(|e| format!("Failed to collect bot deliverables for archival: {e}"))?;

    let now = now_unix_ms();
    let mut updated = 0usize;
    for ArchiveCandidate {
        id,
        storage_kind,
        rel_path,
        existing_name,
        existing_role,
    } in rows
    {
        let name_snap = existing_name
            .filter(|s| !s.trim().is_empty())
            .unwrap_or_else(|| minion_name.to_string());
        let role_snap = existing_role
            .filter(|s| !s.trim().is_empty())
            .unwrap_or_else(|| role_name.to_string());

        let (next_storage, next_rel) = if storage_kind == "minion_workspace" {
            if let (Some(arch_prefix), Some(rest)) =
                (archived_rel_prefix, rel_path.strip_prefix(&folder_prefix))
            {
                ("archived_workspace".to_string(), format!("{arch_prefix}/{rest}"))
            } else {
                (storage_kind, rel_path)
            }
        } else {
            (storage_kind, rel_path)
        };

        conn.execute(
            "UPDATE library_items
             SET minion_id = NULL,
                 minion_archived = 1,
                 minion_name_snapshot = ?2,
                 minion_role_snapshot = ?3,
                 storage_kind = ?4,
                 rel_path = ?5,
                 updated_at = ?6
             WHERE id = ?1",
            params![id, name_snap, role_snap, next_storage, next_rel, now],
        )
        .map_err(|e| format!("Failed to preserve archived bot deliverable: {e}"))?;

        if let Some(arch_prefix) = archived_rel_prefix {
            let mut vstmt = conn
                .prepare(
                    "SELECT id, rel_path FROM library_item_versions
                     WHERE item_id = ?1 AND storage_kind = 'minion_workspace'",
                )
                .map_err(|e| format!("Failed to inspect version paths for archival: {e}"))?;
            let vrows: Vec<(String, String)> = vstmt
                .query_map(params![id], |r| Ok((r.get(0)?, r.get(1)?)))
                .map_err(|e| format!("Failed to read version paths for archival: {e}"))?
                .collect::<Result<Vec<_>, _>>()
                .map_err(|e| format!("Failed to collect version paths for archival: {e}"))?;
            for (vid, vrel) in vrows {
                if let Some(rest) = vrel.strip_prefix(&folder_prefix) {
                    let archived_vrel = format!("{arch_prefix}/{rest}");
                    conn.execute(
                        "UPDATE library_item_versions
                         SET storage_kind = 'archived_workspace', rel_path = ?2
                         WHERE id = ?1",
                        params![vid, archived_vrel],
                    )
                    .map_err(|e| format!("Failed to remap archived version path: {e}"))?;
                }
            }
        }
        updated += 1;
    }
    conn.execute(
        "DELETE FROM library_item_grants WHERE grant_kind = 'minion' AND target_id = ?1",
        params![minion_id],
    )
    .map_err(|e| format!("Failed to clean up archived bot Library grants: {e}"))?;
    Ok(updated)
}

pub(crate) fn list_library_items_with_conn(
    conn: &Connection,
    query: &LibraryQuery,
) -> Result<LibraryPage, String> {
    let mut clauses: Vec<String> = Vec::new();
    let mut bound: Vec<Value> = Vec::new();

    if let Some(search) = query.search.as_deref().map(str::trim).filter(|s| !s.is_empty()) {
        let pattern = format!("%{}%", escape_like(&search.to_ascii_lowercase()));
        let p = bound.len() + 1;
        bound.push(Value::Text(pattern));
        clauses.push(format!(
            "(LOWER(li.title) LIKE ?{p} ESCAPE '\\'
              OR LOWER(li.filename) LIKE ?{p} ESCAPE '\\'
              OR LOWER(li.snippet) LIKE ?{p} ESCAPE '\\'
              OR LOWER(COALESCE(m.name, li.minion_name_snapshot, '')) LIKE ?{p} ESCAPE '\\'
              OR LOWER(COALESCE(r.name, li.minion_role_snapshot, '')) LIKE ?{p} ESCAPE '\\'
              OR LOWER(COALESCE(lf.name, '')) LIKE ?{p} ESCAPE '\\'
              OR LOWER(COALESCE(a.name, li.automation_name_snapshot, '')) LIKE ?{p} ESCAPE '\\'
              OR LOWER(COALESCE(bw.name, li.workflow_name_snapshot, '')) LIKE ?{p} ESCAPE '\\')"
        ));
    }

    match query.view.as_deref().unwrap_or("all") {
        "uploads" => clauses.push("li.source_kind = 'upload'".to_string()),
        "bot_outputs" => clauses.push("li.source_kind = 'bot_output'".to_string()),
        "archived" => clauses.push("li.minion_archived = 1".to_string()),
        "shared" => clauses.push("li.knowledge_scope IN ('selected', 'team')".to_string()),
        "restricted" => clauses.push("(li.knowledge_scope = 'selected' OR li.requires_isolation = 1)".to_string()),
        "private" => clauses.push("li.knowledge_scope = 'private'".to_string()),
        _ => {}
    }

    match query.access_filter.as_deref().unwrap_or("all") {
        "shared" => clauses.push("li.knowledge_scope IN ('selected', 'team')".to_string()),
        "restricted" => clauses.push("(li.knowledge_scope = 'selected' OR li.requires_isolation = 1)".to_string()),
        "team" => clauses.push("li.knowledge_scope = 'team'".to_string()),
        "private" => clauses.push("li.knowledge_scope = 'private'".to_string()),
        _ => {}
    }

    if let Some(fid) = query.folder_id.as_deref().map(str::trim).filter(|s| !s.is_empty()) {
        if fid == "__unfiled__" {
            clauses.push("li.folder_id IS NULL".to_string());
        } else {
            let p = bound.len() + 1;
            bound.push(Value::Text(fid.to_string()));
            clauses.push(format!("li.folder_id = ?{p}"));
        }
    }

    if let Some(cat) = query
        .file_category
        .as_deref()
        .map(str::trim)
        .filter(|s| !s.is_empty() && *s != "all")
    {
        let p = bound.len() + 1;
        bound.push(Value::Text(cat.to_string()));
        clauses.push(format!("li.file_category = ?{p}"));
    }

    if let Some(bot_key) = query
        .bot_key
        .as_deref()
        .map(str::trim)
        .filter(|s| !s.is_empty() && *s != "all")
    {
        if bot_key == "__owner__" {
            clauses.push("li.source_kind = 'upload' AND li.minion_id IS NULL AND li.minion_archived = 0".to_string());
        } else if let Some(mid) = bot_key.strip_prefix("active:") {
            let p = bound.len() + 1;
            bound.push(Value::Text(mid.to_string()));
            clauses.push(format!("li.minion_id = ?{p} AND li.minion_archived = 0"));
        } else if let Some(arch_name) = bot_key.strip_prefix("archived:") {
            let p = bound.len() + 1;
            bound.push(Value::Text(arch_name.to_ascii_lowercase()));
            clauses.push(format!(
                "li.minion_archived = 1 AND LOWER(COALESCE(li.minion_name_snapshot, '')) = ?{p}"
            ));
        } else {
            let p = bound.len() + 1;
            bound.push(Value::Text(bot_key.to_string()));
            clauses.push(format!("li.minion_id = ?{p}"));
        }
    }

    if let Some(range) = query
        .recent_range
        .as_deref()
        .map(str::trim)
        .filter(|s| !s.is_empty() && *s != "all")
    {
        let delta_ms: Option<i64> = match range {
            "24h" => Some(86_400_000),
            "7d" => Some(7 * 86_400_000),
            "30d" => Some(30 * 86_400_000),
            _ => None,
        };
        if let Some(ms) = delta_ms {
            let cutoff = now_unix_ms().saturating_sub(ms);
            let p = bound.len() + 1;
            bound.push(Value::Integer(cutoff));
            clauses.push(format!("li.modified_at >= ?{p}"));
        }
    }

    if let Some(wf_key) = query
        .workflow_key
        .as_deref()
        .map(str::trim)
        .filter(|s| !s.is_empty() && *s != "all")
    {
        if let Some(aid) = wf_key.strip_prefix("automation:") {
            let p = bound.len() + 1;
            bound.push(Value::Text(aid.to_string()));
            clauses.push(format!("li.automation_id = ?{p}"));
        } else if let Some(wid) = wf_key.strip_prefix("workflow:") {
            let p = bound.len() + 1;
            bound.push(Value::Text(wid.to_string()));
            clauses.push(format!("li.workflow_id = ?{p}"));
        } else if let Some(aname) = wf_key.strip_prefix("automation_name:") {
            let p = bound.len() + 1;
            bound.push(Value::Text(aname.to_ascii_lowercase()));
            clauses.push(format!(
                "LOWER(COALESCE(a.name, li.automation_name_snapshot, '')) = ?{p}"
            ));
        } else if let Some(wname) = wf_key.strip_prefix("workflow_name:") {
            let p = bound.len() + 1;
            bound.push(Value::Text(wname.to_ascii_lowercase()));
            clauses.push(format!(
                "LOWER(COALESCE(bw.name, li.workflow_name_snapshot, '')) = ?{p}"
            ));
        } else {
            let p = bound.len() + 1;
            bound.push(Value::Text(wf_key.to_string()));
            clauses.push(format!("(li.automation_id = ?{p} OR li.workflow_id = ?{p})"));
        }
    }

    let where_sql = if clauses.is_empty() {
        String::new()
    } else {
        format!(" WHERE {}", clauses.join(" AND "))
    };

    let order_sql = match query.sort.as_deref().unwrap_or("updated_desc") {
        "name_asc" => " ORDER BY LOWER(li.title) ASC, li.modified_at DESC, li.rowid DESC",
        "size_desc" => " ORDER BY li.byte_size DESC, li.modified_at DESC, li.rowid DESC",
        _ => " ORDER BY li.modified_at DESC, li.updated_at DESC, li.rowid DESC",
    };

    let limit = query.limit.unwrap_or(50).clamp(1, 200);
    let offset = query.offset.unwrap_or(0).max(0);

    let count_sql = format!(
        "SELECT COUNT(*)
         FROM library_items li
         LEFT JOIN library_folders lf ON lf.id = li.folder_id
         LEFT JOIN minions m ON m.id = li.minion_id
         LEFT JOIN roles r ON r.id = m.role_id
         LEFT JOIN automations a ON a.id = li.automation_id
         LEFT JOIN browser_workflows bw ON bw.id = li.workflow_id
         {where_sql}"
    );
    let total_count: i64 = conn
        .query_row(&count_sql, rusqlite::params_from_iter(bound.iter()), |r| r.get(0))
        .map_err(|e| format!("Failed to count Library items: {e}"))?;

    let mut page_params = bound;
    let limit_idx = page_params.len() + 1;
    let offset_idx = page_params.len() + 2;
    page_params.push(Value::Integer(limit));
    page_params.push(Value::Integer(offset));

    let items_sql = format!(
        "{LIBRARY_ITEM_SELECT_SQL} {where_sql} {order_sql} LIMIT ?{limit_idx} OFFSET ?{offset_idx}"
    );
    let mut stmt = conn
        .prepare(&items_sql)
        .map_err(|e| format!("Failed to prepare Library query: {e}"))?;
    let rows = stmt
        .query_map(rusqlite::params_from_iter(page_params.iter()), map_library_item_row)
        .map_err(|e| format!("Failed to load Library items: {e}"))?;
    let mut items: Vec<LibraryItem> = rows
        .collect::<Result<Vec<_>, _>>()
        .map_err(|e| format!("Failed to collect Library items: {e}"))?;

    hydrate_grants_for_items_with_conn(conn, &mut items)?;

    let has_more = offset + (items.len() as i64) < total_count;
    let folders = list_library_folders_with_conn(conn)?;
    let (counts, bots, workflows) = build_library_facets_with_conn(conn)?;

    Ok(LibraryPage {
        items,
        total_count,
        has_more,
        folders,
        bots,
        workflows,
        counts,
    })
}

fn build_library_facets_with_conn(
    conn: &Connection,
) -> Result<(LibraryCategoryCounts, Vec<LibraryBotFacet>, Vec<LibraryWorkflowFacet>), String> {
    let counts = conn
        .query_row(
            "SELECT
                COUNT(*),
                COALESCE(SUM(CASE WHEN source_kind = 'upload' THEN 1 ELSE 0 END), 0),
                COALESCE(SUM(CASE WHEN source_kind = 'bot_output' THEN 1 ELSE 0 END), 0),
                COALESCE(SUM(CASE WHEN minion_archived = 1 THEN 1 ELSE 0 END), 0),
                COALESCE(SUM(CASE WHEN knowledge_scope IN ('selected', 'team') THEN 1 ELSE 0 END), 0),
                COALESCE(SUM(CASE WHEN knowledge_scope = 'selected' OR requires_isolation = 1 THEN 1 ELSE 0 END), 0),
                COALESCE(SUM(CASE WHEN knowledge_scope = 'private' THEN 1 ELSE 0 END), 0),
                COALESCE(SUM(CASE WHEN file_category = 'document' THEN 1 ELSE 0 END), 0),
                COALESCE(SUM(CASE WHEN file_category = 'spreadsheet' THEN 1 ELSE 0 END), 0),
                COALESCE(SUM(CASE WHEN file_category = 'image' THEN 1 ELSE 0 END), 0),
                COALESCE(SUM(CASE WHEN file_category = 'code' THEN 1 ELSE 0 END), 0),
                COALESCE(SUM(CASE WHEN file_category = 'media' THEN 1 ELSE 0 END), 0),
                COALESCE(SUM(CASE WHEN file_category = 'other' THEN 1 ELSE 0 END), 0)
             FROM library_items",
            [],
            |r| {
                Ok(LibraryCategoryCounts {
                    all: r.get(0)?,
                    uploads: r.get(1)?,
                    bot_outputs: r.get(2)?,
                    archived: r.get(3)?,
                    shared_knowledge: r.get(4)?,
                    restricted: r.get(5)?,
                    private_only: r.get(6)?,
                    document: r.get(7)?,
                    spreadsheet: r.get(8)?,
                    image: r.get(9)?,
                    code: r.get(10)?,
                    media: r.get(11)?,
                    other: r.get(12)?,
                })
            },
        )
        .map_err(|e| format!("Failed to summarize Library counts: {e}"))?;

    let mut bots_map: BTreeMap<(bool, String), LibraryBotFacet> = BTreeMap::new();
    {
        let mut stmt = conn
            .prepare(
                "SELECT
                    li.minion_id,
                    COALESCE(m.name, li.minion_name_snapshot) AS bname,
                    COALESCE(r.name, li.minion_role_snapshot) AS brole,
                    m.character_id,
                    m.palette_id,
                    li.minion_archived
                 FROM library_items li
                 LEFT JOIN minions m ON m.id = li.minion_id
                 LEFT JOIN roles r ON r.id = m.role_id
                 WHERE li.minion_id IS NOT NULL OR li.minion_archived = 1 OR li.minion_name_snapshot IS NOT NULL",
            )
            .map_err(|e| format!("Failed to prepare Library bot facets: {e}"))?;
        let rows = stmt
            .query_map([], |r| {
                Ok((
                    r.get::<_, Option<String>>(0)?,
                    r.get::<_, Option<String>>(1)?,
                    r.get::<_, Option<String>>(2)?,
                    r.get::<_, Option<String>>(3)?,
                    r.get::<_, Option<String>>(4)?,
                    r.get::<_, i64>(5)? != 0,
                ))
            })
            .map_err(|e| format!("Failed to load Library bot facets: {e}"))?;
        for row in rows {
            let (mid, name_opt, role_opt, char_id, pal_id, archived) =
                row.map_err(|e| format!("Failed to read Library bot facet: {e}"))?;
            let Some(name) = name_opt.filter(|s| !s.trim().is_empty()) else {
                continue;
            };
            let is_archived = archived || mid.is_none();
            let key = if let Some(id) = mid.as_ref().filter(|_| !is_archived) {
                format!("active:{id}")
            } else {
                format!("archived:{}", name.to_ascii_lowercase())
            };
            let sort_key = (is_archived, name.to_ascii_lowercase());
            bots_map
                .entry(sort_key)
                .and_modify(|f| f.item_count += 1)
                .or_insert(LibraryBotFacet {
                    key,
                    minion_id: if is_archived { None } else { mid },
                    name,
                    role_name: role_opt,
                    character_id: char_id,
                    palette_id: pal_id,
                    archived: is_archived,
                    item_count: 1,
                });
        }
    }

    let mut wf_map: BTreeMap<String, LibraryWorkflowFacet> = BTreeMap::new();
    {
        let mut stmt = conn
            .prepare(
                "SELECT
                    li.automation_id,
                    COALESCE(a.name, li.automation_name_snapshot) AS aname,
                    li.workflow_id,
                    COALESCE(bw.name, li.workflow_name_snapshot) AS wname
                 FROM library_items li
                 LEFT JOIN automations a ON a.id = li.automation_id
                 LEFT JOIN browser_workflows bw ON bw.id = li.workflow_id
                 WHERE li.automation_id IS NOT NULL
                    OR li.automation_name_snapshot IS NOT NULL
                    OR li.workflow_id IS NOT NULL
                    OR li.workflow_name_snapshot IS NOT NULL",
            )
            .map_err(|e| format!("Failed to prepare Library workflow facets: {e}"))?;
        let rows = stmt
            .query_map([], |r| {
                Ok((
                    r.get::<_, Option<String>>(0)?,
                    r.get::<_, Option<String>>(1)?,
                    r.get::<_, Option<String>>(2)?,
                    r.get::<_, Option<String>>(3)?,
                ))
            })
            .map_err(|e| format!("Failed to load Library workflow facets: {e}"))?;
        for row in rows {
            let (aid, aname, wid, wname) =
                row.map_err(|e| format!("Failed to read Library workflow facet: {e}"))?;
            if let Some(label) = aname.filter(|s| !s.trim().is_empty()) {
                let key = match aid {
                    Some(id) => format!("automation:{id}"),
                    None => format!("automation_name:{}", label.to_ascii_lowercase()),
                };
                wf_map
                    .entry(key.clone())
                    .and_modify(|f| f.item_count += 1)
                    .or_insert(LibraryWorkflowFacet {
                        key,
                        kind: "automation".to_string(),
                        label,
                        item_count: 1,
                    });
            }
            if let Some(label) = wname.filter(|s| !s.trim().is_empty()) {
                let key = match wid {
                    Some(id) => format!("workflow:{id}"),
                    None => format!("workflow_name:{}", label.to_ascii_lowercase()),
                };
                wf_map
                    .entry(key.clone())
                    .and_modify(|f| f.item_count += 1)
                    .or_insert(LibraryWorkflowFacet {
                        key,
                        kind: "workflow".to_string(),
                        label,
                        item_count: 1,
                    });
            }
        }
    }

    let mut workflows: Vec<LibraryWorkflowFacet> = wf_map.into_values().collect();
    workflows.sort_by(|a, b| {
        a.label
            .to_ascii_lowercase()
            .cmp(&b.label.to_ascii_lowercase())
    });

    Ok((counts, bots_map.into_values().collect(), workflows))
}

// ---- Bucket B.10 · Versions, Shared Company Knowledge & Live Access Control ----

fn map_library_version_row(
    row: &rusqlite::Row<'_>,
) -> Result<LibraryItemVersion, rusqlite::Error> {
    Ok(LibraryItemVersion {
        id: row.get(0)?,
        item_id: row.get(1)?,
        version_number: row.get(2)?,
        filename: row.get(3)?,
        ext: row.get(4)?,
        file_category: row.get(5)?,
        mime_type: row.get(6)?,
        byte_size: row.get(7)?,
        sha256: row.get(8)?,
        storage_kind: row.get(9)?,
        rel_path: row.get(10)?,
        snippet: row.get(11)?,
        change_note: row.get(12)?,
        restored_from_version: row.get(13)?,
        created_by: row.get(14)?,
        created_at: row.get(15)?,
    })
}

fn map_library_grant_row(row: &rusqlite::Row<'_>) -> Result<LibraryAccessGrant, rusqlite::Error> {
    Ok(LibraryAccessGrant {
        id: row.get(0)?,
        item_id: row.get(1)?,
        grant_kind: row.get(2)?,
        target_id: row.get(3)?,
        target_name: row.get(4)?,
        target_role_name: row.get(5)?,
        created_at: row.get(6)?,
    })
}

fn map_library_access_event_row(
    row: &rusqlite::Row<'_>,
) -> Result<LibraryAccessEvent, rusqlite::Error> {
    Ok(LibraryAccessEvent {
        id: row.get(0)?,
        item_id: row.get(1)?,
        item_title_snapshot: row.get(2)?,
        version_number: row.get(3)?,
        minion_id: row.get(4)?,
        minion_name_snapshot: row.get(5)?,
        role_name_snapshot: row.get(6)?,
        action: row.get(7)?,
        outcome: row.get(8)?,
        provider_id: row.get(9)?,
        reason: row.get(10)?,
        thread_id: row.get(11)?,
        message_id: row.get(12)?,
        created_at: row.get(13)?,
    })
}

pub(crate) fn list_library_item_grants_with_conn(
    conn: &Connection,
    item_id: &str,
) -> Result<Vec<LibraryAccessGrant>, String> {
    let mut stmt = conn
        .prepare(
            "SELECT
                g.id,
                g.item_id,
                g.grant_kind,
                g.target_id,
                CASE
                    WHEN g.grant_kind = 'role' THEN COALESCE(r.name, g.target_id)
                    ELSE COALESCE(m.name, g.target_id)
                END AS target_name,
                CASE
                    WHEN g.grant_kind = 'minion' THEN mr.name
                    ELSE NULL
                END AS target_role_name,
                g.created_at
             FROM library_item_grants g
             LEFT JOIN roles r ON g.grant_kind = 'role' AND r.id = g.target_id
             LEFT JOIN minions m ON g.grant_kind = 'minion' AND m.id = g.target_id
             LEFT JOIN roles mr ON mr.id = m.role_id
             WHERE g.item_id = ?1
             ORDER BY g.grant_kind DESC, LOWER(target_name) ASC",
        )
        .map_err(|e| format!("Failed to prepare Library grants query: {e}"))?;
    let rows = stmt
        .query_map(params![item_id], map_library_grant_row)
        .map_err(|e| format!("Failed to load Library grants: {e}"))?;
    rows.collect::<Result<Vec<_>, _>>()
        .map_err(|e| format!("Failed to read Library grants: {e}"))
}

fn hydrate_grants_for_items_with_conn(
    conn: &Connection,
    items: &mut [LibraryItem],
) -> Result<(), String> {
    if items.is_empty() {
        return Ok(());
    }
    let mut grants_by_item: HashMap<String, Vec<LibraryAccessGrant>> = HashMap::new();
    let mut stmt = conn
        .prepare(
            "SELECT
                g.id,
                g.item_id,
                g.grant_kind,
                g.target_id,
                CASE
                    WHEN g.grant_kind = 'role' THEN COALESCE(r.name, g.target_id)
                    ELSE COALESCE(m.name, g.target_id)
                END AS target_name,
                CASE
                    WHEN g.grant_kind = 'minion' THEN mr.name
                    ELSE NULL
                END AS target_role_name,
                g.created_at
             FROM library_item_grants g
             LEFT JOIN roles r ON g.grant_kind = 'role' AND r.id = g.target_id
             LEFT JOIN minions m ON g.grant_kind = 'minion' AND m.id = g.target_id
             LEFT JOIN roles mr ON mr.id = m.role_id
             ORDER BY g.grant_kind DESC, LOWER(target_name) ASC",
        )
        .map_err(|e| format!("Failed to prepare Library grants batch query: {e}"))?;
    let rows = stmt
        .query_map([], map_library_grant_row)
        .map_err(|e| format!("Failed to load Library grants batch: {e}"))?;
    for row in rows {
        let g = row.map_err(|e| format!("Failed to read Library grant: {e}"))?;
        grants_by_item.entry(g.item_id.clone()).or_default().push(g);
    }
    for item in items.iter_mut() {
        if let Some(grants) = grants_by_item.remove(&item.id) {
            item.grants = grants;
        }
    }
    Ok(())
}

pub(crate) fn list_library_item_versions_with_conn(
    conn: &Connection,
    item_id: &str,
) -> Result<Vec<LibraryItemVersion>, String> {
    let mut stmt = conn
        .prepare(
            "SELECT id, item_id, version_number, filename, ext, file_category, mime_type,
                    byte_size, sha256, storage_kind, rel_path, snippet, change_note,
                    restored_from_version, created_by, created_at
             FROM library_item_versions
             WHERE item_id = ?1
             ORDER BY version_number DESC",
        )
        .map_err(|e| format!("Failed to prepare Library versions query: {e}"))?;
    let rows = stmt
        .query_map(params![item_id], map_library_version_row)
        .map_err(|e| format!("Failed to load Library versions: {e}"))?;
    rows.collect::<Result<Vec<_>, _>>()
        .map_err(|e| format!("Failed to read Library versions: {e}"))
}

pub(crate) fn get_library_item_version_with_conn(
    conn: &Connection,
    item_id: &str,
    version_number: i64,
) -> Result<LibraryItemVersion, String> {
    conn.query_row(
        "SELECT id, item_id, version_number, filename, ext, file_category, mime_type,
                byte_size, sha256, storage_kind, rel_path, snippet, change_note,
                restored_from_version, created_by, created_at
         FROM library_item_versions
         WHERE item_id = ?1 AND version_number = ?2",
        params![item_id, version_number],
        map_library_version_row,
    )
    .optional()
    .map_err(|e| format!("Failed to load Library version: {e}"))?
    .ok_or_else(|| format!("Version v{version_number} was not found."))
}

pub(crate) fn next_library_version_number_with_conn(
    conn: &Connection,
    item_id: &str,
) -> Result<i64, String> {
    let max_ver: i64 = conn
        .query_row(
            "SELECT MAX(v) FROM (
                SELECT COALESCE(MAX(version_number), 0) AS v FROM library_item_versions WHERE item_id = ?1
                UNION ALL
                SELECT COALESCE(current_version, 1) AS v FROM library_items WHERE id = ?1
            )",
            params![item_id],
            |r| r.get::<_, Option<i64>>(0),
        )
        .map_err(|e| format!("Failed to determine next Library version: {e}"))?
        .unwrap_or(1);
    Ok(max_ver.max(1) + 1)
}

pub(crate) fn update_library_version_location_with_conn(
    conn: &Connection,
    item_id: &str,
    version_number: i64,
    storage_kind: &str,
    rel_path: &str,
) -> Result<(), String> {
    let clean_rel = validate_rel_path(storage_kind, rel_path)?;
    conn.execute(
        "UPDATE library_item_versions
         SET storage_kind = ?3, rel_path = ?4
         WHERE item_id = ?1 AND version_number = ?2",
        params![item_id, version_number, storage_kind, clean_rel],
    )
    .map_err(|e| format!("Failed to update Library version snapshot path: {e}"))?;
    Ok(())
}

pub(crate) fn invalidate_threads_for_library_item_with_conn(
    conn: &Connection,
    item_id: &str,
) -> Result<usize, String> {
    // Clear cached vendor CLI sessions on any thread that previously accessed this item
    // so revoked bots or updated/restored versions cannot answer from stale resumed context.
    let changed = conn
        .execute(
            "UPDATE threads
             SET cli_session_id = NULL
             WHERE id IN (
                 SELECT DISTINCT thread_id FROM library_access_events
                 WHERE item_id = ?1 AND outcome = 'allowed' AND thread_id IS NOT NULL
             )
             OR minion_id IN (
                 SELECT DISTINCT minion_id FROM library_access_events
                 WHERE item_id = ?1 AND outcome = 'allowed' AND minion_id IS NOT NULL
             )",
            params![item_id],
        )
        .map_err(|e| format!("Failed to invalidate cached sessions for Library item: {e}"))?;
    Ok(changed)
}

#[allow(clippy::too_many_arguments)]
pub(crate) fn commit_library_version_with_conn(
    conn: &mut Connection,
    item_id: &str,
    version_number: i64,
    next_title: Option<&str>,
    filename: &str,
    ext: &str,
    file_category: &str,
    mime_type: &str,
    byte_size: i64,
    sha256: Option<&str>,
    storage_kind: &str,
    rel_path: &str,
    snippet: &str,
    change_note: &str,
    restored_from_version: Option<i64>,
    created_by: &str,
    audit_action: &str,
) -> Result<LibraryItem, String> {
    let clean_rel = validate_rel_path(storage_kind, rel_path)?;
    let tx = conn
        .transaction_with_behavior(rusqlite::TransactionBehavior::Immediate)
        .map_err(|e| format!("Failed to start Library version transaction: {e}"))?;
    let existing = get_library_item_with_conn(&tx, item_id)?;
    let now = now_unix_ms();
    let final_title = match next_title {
        Some(t) => validate_library_item_title(t)?,
        None => existing.title.clone(),
    };
    let ver_id = generate_id();

    tx.execute(
        "INSERT INTO library_item_versions (
            id, item_id, version_number, filename, ext, file_category, mime_type,
            byte_size, sha256, storage_kind, rel_path, snippet, change_note,
            restored_from_version, created_by, created_at
        ) VALUES (
            ?1, ?2, ?3, ?4, ?5, ?6, ?7,
            ?8, ?9, ?10, ?11, ?12, ?13,
            ?14, ?15, ?16
        )",
        params![
            ver_id,
            item_id,
            version_number,
            filename,
            ext,
            file_category,
            mime_type,
            byte_size.max(0),
            sha256,
            storage_kind,
            clean_rel,
            snippet,
            change_note,
            restored_from_version,
            created_by,
            now,
        ],
    )
    .map_err(|e| format!("Failed to record Library version v{version_number}: {e}"))?;

    tx.execute(
        "UPDATE library_items
         SET title = ?2,
             filename = ?3,
             ext = ?4,
             file_category = ?5,
             mime_type = ?6,
             byte_size = ?7,
             sha256 = ?8,
             storage_kind = ?9,
             rel_path = ?10,
             snippet = ?11,
             missing_on_disk = 0,
             current_version = ?12,
             updated_at = ?13,
             modified_at = ?13
         WHERE id = ?1",
        params![
            item_id,
            final_title,
            filename,
            ext,
            file_category,
            mime_type,
            byte_size.max(0),
            sha256,
            storage_kind,
            clean_rel,
            snippet,
            version_number,
            now,
        ],
    )
    .map_err(|e| format!("Failed to advance Library item to v{version_number}: {e}"))?;

    let reason = if let Some(orig) = restored_from_version {
        format!("Restored version v{orig} as v{version_number}")
    } else if change_note.trim().is_empty() {
        format!("Uploaded replacement version v{version_number}")
    } else {
        format!("Uploaded v{version_number}: {}", change_note.trim())
    };
    record_library_access_event_with_conn(
        &tx,
        Some(item_id),
        Some(&final_title),
        Some(version_number),
        None,
        None,
        None,
        audit_action,
        "recorded",
        None,
        &reason,
        None,
        None,
    )?;

    let _ = invalidate_threads_for_library_item_with_conn(&tx, item_id);
    let updated = get_library_item_with_conn(&tx, item_id)?;
    tx.commit()
        .map_err(|e| format!("Failed to commit Library version v{version_number}: {e}"))?;
    Ok(updated)
}

#[allow(clippy::too_many_arguments)]
pub(crate) fn record_library_access_event_with_conn(
    conn: &Connection,
    item_id: Option<&str>,
    item_title_snapshot: Option<&str>,
    version_number: Option<i64>,
    minion_id: Option<&str>,
    minion_name_snapshot: Option<&str>,
    role_name_snapshot: Option<&str>,
    action: &str,
    outcome: &str,
    provider_id: Option<&str>,
    reason: &str,
    thread_id: Option<&str>,
    message_id: Option<&str>,
) -> Result<LibraryAccessEvent, String> {
    let id = generate_id();
    let now = now_unix_ms();
    let clean_reason: String = reason
        .trim()
        .chars()
        .filter(|c| !c.is_control())
        .take(300)
        .collect();
    conn.execute(
        "INSERT INTO library_access_events (
            id, item_id, item_title_snapshot, version_number,
            minion_id, minion_name_snapshot, role_name_snapshot,
            action, outcome, provider_id, reason, thread_id, message_id, created_at
        ) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11, ?12, ?13, ?14)",
        params![
            id,
            item_id,
            item_title_snapshot,
            version_number,
            minion_id,
            minion_name_snapshot,
            role_name_snapshot,
            action,
            outcome,
            provider_id,
            clean_reason,
            thread_id,
            message_id,
            now,
        ],
    )
    .map_err(|e| format!("Failed to record Library access event: {e}"))?;

    Ok(LibraryAccessEvent {
        id,
        item_id: item_id.map(str::to_string),
        item_title_snapshot: item_title_snapshot.map(str::to_string),
        version_number,
        minion_id: minion_id.map(str::to_string),
        minion_name_snapshot: minion_name_snapshot.map(str::to_string),
        role_name_snapshot: role_name_snapshot.map(str::to_string),
        action: action.to_string(),
        outcome: outcome.to_string(),
        provider_id: provider_id.map(str::to_string),
        reason: clean_reason,
        thread_id: thread_id.map(str::to_string),
        message_id: message_id.map(str::to_string),
        created_at: now,
    })
}

pub(crate) fn list_library_access_events_with_conn(
    conn: &Connection,
    item_id: Option<&str>,
    limit: usize,
) -> Result<Vec<LibraryAccessEvent>, String> {
    let cap = limit.clamp(1, 200) as i64;
    if let Some(iid) = item_id {
        let mut stmt = conn
            .prepare(
                "SELECT id, item_id, item_title_snapshot, version_number,
                        minion_id, minion_name_snapshot, role_name_snapshot,
                        action, outcome, provider_id, reason, thread_id, message_id, created_at
                 FROM library_access_events
                 WHERE item_id = ?1
                    OR (item_id IS NULL AND outcome = 'blocked' AND EXISTS (
                        SELECT 1 FROM library_items li
                        WHERE li.id = ?1 AND (li.knowledge_scope = 'selected' OR li.requires_isolation = 1)
                    ))
                 ORDER BY created_at DESC, rowid DESC
                 LIMIT ?2",
            )
            .map_err(|e| format!("Failed to prepare Library access events query: {e}"))?;
        let rows = stmt
            .query_map(params![iid, cap], map_library_access_event_row)
            .map_err(|e| format!("Failed to load Library access events: {e}"))?;
        rows.collect::<Result<Vec<_>, _>>()
            .map_err(|e| format!("Failed to read Library access events: {e}"))
    } else {
        let mut stmt = conn
            .prepare(
                "SELECT id, item_id, item_title_snapshot, version_number,
                        minion_id, minion_name_snapshot, role_name_snapshot,
                        action, outcome, provider_id, reason, thread_id, message_id, created_at
                 FROM library_access_events
                 ORDER BY created_at DESC, rowid DESC
                 LIMIT ?1",
            )
            .map_err(|e| format!("Failed to prepare recent Library access events query: {e}"))?;
        let rows = stmt
            .query_map(params![cap], map_library_access_event_row)
            .map_err(|e| format!("Failed to load recent Library access events: {e}"))?;
        rows.collect::<Result<Vec<_>, _>>()
            .map_err(|e| format!("Failed to read recent Library access events: {e}"))
    }
}

pub(crate) fn set_library_item_access_with_conn(
    conn: &mut Connection,
    input: &SetLibraryAccessInput,
) -> Result<LibraryItem, String> {
    let scope = input.knowledge_scope.trim().to_ascii_lowercase();
    if !VALID_KNOWLEDGE_SCOPES.contains(&scope.as_str()) {
        return Err("Choose Owner only, Selected roles & bots, or All bots.".to_string());
    }

    let mut clean_roles: Vec<String> = input
        .role_ids
        .iter()
        .map(|s| s.trim().to_string())
        .filter(|s| !s.is_empty())
        .collect();
    clean_roles.sort();
    clean_roles.dedup();

    let mut clean_minions: Vec<String> = input
        .minion_ids
        .iter()
        .map(|s| s.trim().to_string())
        .filter(|s| !s.is_empty())
        .collect();
    clean_minions.sort();
    clean_minions.dedup();

    if scope == "selected" && clean_roles.is_empty() && clean_minions.is_empty() {
        return Err(
            "Choose at least one role or teammate to share with, or switch access to Owner only."
                .to_string(),
        );
    }

    let tx = conn
        .transaction_with_behavior(rusqlite::TransactionBehavior::Immediate)
        .map_err(|e| format!("Failed to begin Library access update: {e}"))?;
    let existing = get_library_item_with_conn(&tx, &input.item_id)?;

    let mut role_labels = Vec::new();
    if scope == "selected" {
        for rid in &clean_roles {
            let name: Option<String> = tx
                .query_row("SELECT name FROM roles WHERE id = ?1", params![rid], |r| r.get(0))
                .optional()
                .map_err(|e| format!("Failed to verify role grant: {e}"))?;
            let Some(rname) = name else {
                return Err(format!("Role '{rid}' was not found."));
            };
            role_labels.push(rname);
        }
        for mid in &clean_minions {
            let name: Option<String> = tx
                .query_row("SELECT name FROM minions WHERE id = ?1", params![mid], |r| r.get(0))
                .optional()
                .map_err(|e| format!("Failed to verify teammate grant: {e}"))?;
            let Some(mname) = name else {
                return Err(format!("Teammate '{mid}' was not found."));
            };
            role_labels.push(mname);
        }
    }

    let next_requires_isolation = match scope.as_str() {
        "selected" => true,
        "team" => input.requires_isolation.unwrap_or(false),
        _ => {
            // Revoking from 'selected' keeps isolation ON by default so an unrestricted local
            // CLI cannot read a newly revoked file off disk unless the owner explicitly lowers it.
            match input.requires_isolation {
                Some(explicit) => explicit,
                None => existing.knowledge_scope == "selected" || existing.requires_isolation,
            }
        }
    };

    let now = now_unix_ms();
    tx.execute(
        "DELETE FROM library_item_grants WHERE item_id = ?1",
        params![existing.id],
    )
    .map_err(|e| format!("Failed to clear old Library grants: {e}"))?;

    if scope == "selected" {
        for rid in &clean_roles {
            tx.execute(
                "INSERT INTO library_item_grants (id, item_id, grant_kind, target_id, created_at)
                 VALUES (?1, ?2, 'role', ?3, ?4)",
                params![generate_id(), existing.id, rid, now],
            )
            .map_err(|e| format!("Failed to save role access grant: {e}"))?;
        }
        for mid in &clean_minions {
            tx.execute(
                "INSERT INTO library_item_grants (id, item_id, grant_kind, target_id, created_at)
                 VALUES (?1, ?2, 'minion', ?3, ?4)",
                params![generate_id(), existing.id, mid, now],
            )
            .map_err(|e| format!("Failed to save teammate access grant: {e}"))?;
        }
    }

    tx.execute(
        "UPDATE library_items
         SET knowledge_scope = ?2,
             requires_isolation = ?3,
             updated_at = ?4
         WHERE id = ?1",
        params![
            existing.id,
            scope,
            i64::from(next_requires_isolation),
            now
        ],
    )
    .map_err(|e| format!("Failed to update Library access policy: {e}"))?;

    let (action, reason) = match scope.as_str() {
        "private" => {
            let was_shared = existing.knowledge_scope != "private";
            (
                if was_shared { "revoke" } else { "publish" },
                if was_shared {
                    if next_requires_isolation {
                        "Revoked bot access (owner-only, protected from unrestricted providers)"
                            .to_string()
                    } else {
                        "Revoked bot access (owner-only)".to_string()
                    }
                } else if next_requires_isolation {
                    "Marked private file protected from unrestricted providers".to_string()
                } else {
                    "Set access to Owner only".to_string()
                },
            )
        }
        "team" => (
            "publish",
            "Published to all active teammates (company-wide knowledge)".to_string(),
        ),
        _ => (
            "publish",
            format!("Published to {}", role_labels.join(", ")),
        ),
    };

    record_library_access_event_with_conn(
        &tx,
        Some(&existing.id),
        Some(&existing.title),
        Some(existing.current_version),
        None,
        None,
        None,
        action,
        "recorded",
        None,
        &reason,
        None,
        None,
    )?;

    // Invalidate cached provider sessions whenever access tightens, changes, or is revoked.
    let _ = invalidate_threads_for_library_item_with_conn(&tx, &existing.id);

    let updated = get_library_item_with_conn(&tx, &existing.id)?;
    tx.commit()
        .map_err(|e| format!("Failed to commit Library access update: {e}"))?;
    Ok(updated)
}

pub(crate) fn revoke_library_item_access_with_conn(
    conn: &mut Connection,
    item_id: &str,
) -> Result<LibraryItem, String> {
    set_library_item_access_with_conn(
        conn,
        &SetLibraryAccessInput {
            item_id: item_id.to_string(),
            knowledge_scope: "private".to_string(),
            role_ids: Vec::new(),
            minion_ids: Vec::new(),
            requires_isolation: Some(true),
        },
    )
}

pub(crate) fn cleanup_role_grants_with_conn(conn: &Connection, role_id: &str) -> Result<(), String> {
    conn.execute(
        "DELETE FROM library_item_grants WHERE grant_kind = 'role' AND target_id = ?1",
        params![role_id],
    )
    .map_err(|e| format!("Failed to clean up role Library grants: {e}"))?;
    Ok(())
}

pub(crate) fn workspace_requires_knowledge_isolation_with_conn(
    conn: &Connection,
) -> Result<bool, String> {
    let exists: i64 = conn
        .query_row(
            "SELECT EXISTS(
                SELECT 1 FROM library_items
                WHERE knowledge_scope = 'selected' OR requires_isolation = 1
            )",
            [],
            |r| r.get(0),
        )
        .map_err(|e| format!("Failed to check Library isolation state: {e}"))?;
    Ok(exists != 0)
}

pub(crate) fn workspace_has_knowledge_tools_with_conn(conn: &Connection) -> Result<bool, String> {
    let exists: i64 = conn
        .query_row(
            "SELECT EXISTS(
                SELECT 1 FROM library_items
                WHERE knowledge_scope IN ('selected', 'team') OR requires_isolation = 1
            )",
            [],
            |r| r.get(0),
        )
        .map_err(|e| format!("Failed to check shared Library knowledge: {e}"))?;
    Ok(exists != 0)
}

#[allow(clippy::too_many_arguments)]
pub(crate) fn check_library_access_for_minion_with_conn(
    conn: &Connection,
    minion_id: &str,
    item_id: &str,
    action: &str,
    thread_id: Option<&str>,
    message_id: Option<&str>,
    provider_id: Option<&str>,
    record_audit: bool,
) -> Result<KnowledgeAccessDecision, String> {
    let minion_info: Option<(String, String, String)> = conn
        .query_row(
            "SELECT m.name, m.role_id, COALESCE(r.name, m.role_id)
             FROM minions m
             LEFT JOIN roles r ON r.id = m.role_id
             WHERE m.id = ?1",
            params![minion_id],
            |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?)),
        )
        .optional()
        .map_err(|e| format!("Failed to verify teammate identity: {e}"))?;
    let Some((minion_name, role_id, role_name)) = minion_info else {
        return Ok(KnowledgeAccessDecision {
            permitted: false,
            item: None,
            reason: "Teammate does not exist.".to_string(),
        });
    };

    let item = match get_library_item_with_conn(conn, item_id) {
        Ok(it) => it,
        Err(_) => {
            if record_audit {
                let _ = record_library_access_event_with_conn(
                    conn,
                    None,
                    None,
                    None,
                    Some(minion_id),
                    Some(&minion_name),
                    Some(&role_name),
                    action,
                    "denied",
                    provider_id,
                    "Requested Library item was not found or not shared",
                    thread_id,
                    message_id,
                );
            }
            return Ok(KnowledgeAccessDecision {
                permitted: false,
                item: None,
                reason: "Access denied.".to_string(),
            });
        }
    };

    let (permitted, reason) = match item.knowledge_scope.as_str() {
        "team" => (true, "Permitted (published to all teammates)".to_string()),
        "selected" => {
            let matched: i64 = conn
                .query_row(
                    "SELECT EXISTS(
                        SELECT 1 FROM library_item_grants
                        WHERE item_id = ?1
                          AND ((grant_kind = 'role' AND target_id = ?2)
                            OR (grant_kind = 'minion' AND target_id = ?3))
                    )",
                    params![item.id, role_id, minion_id],
                    |r| r.get(0),
                )
                .map_err(|e| format!("Failed to evaluate Library access grant: {e}"))?;
            if matched != 0 {
                (
                    true,
                    format!("Permitted for {minion_name} ({role_name})"),
                )
            } else {
                (
                    false,
                    format!("{minion_name} ({role_name}) does not have access to this restricted document"),
                )
            }
        }
        _ => (
            false,
            "This file is Owner only and not shared with teammates".to_string(),
        ),
    };

    if record_audit {
        let _ = record_library_access_event_with_conn(
            conn,
            Some(&item.id),
            Some(&item.title),
            Some(item.current_version),
            Some(minion_id),
            Some(&minion_name),
            Some(&role_name),
            action,
            if permitted { "allowed" } else { "denied" },
            provider_id,
            &reason,
            thread_id,
            message_id,
        );
    }

    Ok(KnowledgeAccessDecision {
        permitted,
        item: if permitted { Some(item) } else { None },
        reason,
    })
}

pub(crate) fn list_permitted_knowledge_for_minion_with_conn(
    conn: &Connection,
    minion_id: &str,
    search: Option<&str>,
    limit: usize,
) -> Result<Vec<LibraryItem>, String> {
    let role_id: Option<String> = conn
        .query_row(
            "SELECT role_id FROM minions WHERE id = ?1",
            params![minion_id],
            |r| r.get(0),
        )
        .optional()
        .map_err(|e| format!("Failed to look up teammate role: {e}"))?;
    let Some(role_id) = role_id else {
        return Ok(Vec::new());
    };

    let cap = limit.clamp(1, 100) as i64;
    let mut clauses = vec![
        "li.missing_on_disk = 0".to_string(),
        "(li.knowledge_scope = 'team'
          OR (li.knowledge_scope = 'selected'
              AND EXISTS (
                  SELECT 1 FROM library_item_grants g
                  WHERE g.item_id = li.id
                    AND ((g.grant_kind = 'role' AND g.target_id = ?1)
                      OR (g.grant_kind = 'minion' AND g.target_id = ?2))
              )))"
        .to_string(),
    ];
    let mut bound: Vec<Value> = vec![Value::Text(role_id), Value::Text(minion_id.to_string())];

    if let Some(q) = search.map(str::trim).filter(|s| !s.is_empty()) {
        let pattern = format!("%{}%", escape_like(&q.to_ascii_lowercase()));
        let p = bound.len() + 1;
        bound.push(Value::Text(pattern));
        clauses.push(format!(
            "(LOWER(li.title) LIKE ?{p} ESCAPE '\\'
              OR LOWER(li.filename) LIKE ?{p} ESCAPE '\\'
              OR LOWER(li.snippet) LIKE ?{p} ESCAPE '\\'
              OR LOWER(COALESCE(lf.name, '')) LIKE ?{p} ESCAPE '\\')"
        ));
    }

    let limit_idx = bound.len() + 1;
    bound.push(Value::Integer(cap));

    let sql = format!(
        "{LIBRARY_ITEM_SELECT_SQL}
         WHERE {}
         ORDER BY li.modified_at DESC, li.updated_at DESC
         LIMIT ?{limit_idx}",
        clauses.join(" AND ")
    );
    let mut stmt = conn
        .prepare(&sql)
        .map_err(|e| format!("Failed to prepare permitted knowledge query: {e}"))?;
    let rows = stmt
        .query_map(rusqlite::params_from_iter(bound.iter()), map_library_item_row)
        .map_err(|e| format!("Failed to load permitted knowledge: {e}"))?;
    let mut items: Vec<LibraryItem> = rows
        .collect::<Result<Vec<_>, _>>()
        .map_err(|e| format!("Failed to collect permitted knowledge: {e}"))?;
    hydrate_grants_for_items_with_conn(conn, &mut items)?;
    Ok(items)
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::service::{create_minion_impl, let_go_minion_impl};
    use crate::workspace::{AGENTS_FILENAME, MEMORY_FILENAME, RUN_LOG_FILENAME};

    fn test_env() -> (tempfile::TempDir, Database, WorkspaceRoot) {
        let dir = tempfile::tempdir().expect("tempdir");
        let db = Database::open(&dir.path().join("data").join("mbots.db")).expect("db");
        let ws = WorkspaceRoot::new(dir.path().join("minions")).expect("ws");
        (dir, db, ws)
    }

    #[test]
    fn rfc4180_csv_and_tsv_parser_handles_quotes_newlines_and_caps() {
        let csv = "\u{feff}Account,\"Notes, Q4\",Amount\r\nAcme,\"Line 1\n\"\"Quoted\"\"\",1200\r\nBeta,Plain,850\r\n";
        let parsed = parse_delimited_table(csv, ',');
        assert_eq!(parsed.headers, vec!["Account", "Notes, Q4", "Amount"]);
        assert_eq!(parsed.total_rows, 2);
        assert_eq!(parsed.total_cols, 3);
        assert!(!parsed.truncated_rows);
        assert!(!parsed.truncated_cols);
        assert_eq!(parsed.rows[0][1], "Line 1\n\"Quoted\"");
        assert_eq!(parsed.rows[1], vec!["Beta", "Plain", "850"]);

        // Cap enforcement at 200 rows × 50 cols
        let mut wide = String::new();
        let header: Vec<String> = (1..=60).map(|i| format!("Col{i}")).collect();
        wide.push_str(&header.join("\t"));
        wide.push('\n');
        for r in 1..=250 {
            let cells: Vec<String> = (1..=60).map(|c| format!("r{r}c{c}")).collect();
            wide.push_str(&cells.join("\t"));
            wide.push('\n');
        }
        let big = parse_delimited_table(&wide, '\t');
        assert_eq!(big.headers.len(), MAX_CSV_PREVIEW_COLS);
        assert_eq!(big.rows.len(), MAX_CSV_PREVIEW_ROWS);
        assert_eq!(big.total_rows, 250);
        assert_eq!(big.total_cols, 60);
        assert!(big.truncated_rows);
        assert!(big.truncated_cols);
    }

    #[test]
    fn exclusions_reject_internal_files_dotfiles_credentials_and_path_escapes() {
        for bad in [
            "AGENTS.md",
            "agents.md",
            "MEMORY.md",
            "RUN-LOG.md",
            "minion.json",
            ".env",
            ".env.local",
            ".DS_Store",
            "credentials.json",
            "auth.json",
            "id_rsa",
            "cert.pem",
            "private.key",
            "mbots.db",
        ] {
            assert!(is_excluded_filename(bad), "expected excluded: {bad}");
            assert!(sanitize_upload_filename(bad).is_err(), "upload must reject: {bad}");
        }

        assert!(!is_excluded_filename("Q4-Client-Proposal.md"));
        assert!(!is_excluded_filename("revenue-forecast.csv"));
        assert!(!is_excluded_filename("secret-launch-deck.md"));

        assert!(validate_rel_path("minion_workspace", "../escape.md").is_err());
        assert!(validate_rel_path("minion_workspace", "bramble/AGENTS.md").is_err());
        assert!(validate_rel_path("minion_workspace", "bramble/.hidden/notes.md").is_err());
        assert!(validate_rel_path("minion_workspace", "bramble/deliverables/proposal.md").is_ok());
        assert!(validate_rel_path("archived_workspace", ".let-go/bramble-20261220-120000/proposal.md").is_ok());
        assert!(validate_rel_path("archived_workspace", ".let-go/bramble-20261220-120000/MEMORY.md").is_err());
    }

    #[test]
    fn upload_save_filter_preview_and_archived_bot_preservation_roundtrip() {
        let (_dir, db, ws) = test_env();
        let sales_bot = create_minion_impl(&db, &ws, "Bramble", "sales", "bramble", "sky", None)
            .expect("hire bot");
        let thread = db.list_threads(&sales_bot.id).unwrap().remove(0);

        // Create a folder and upload a CSV sheet
        let folder = db.create_library_folder("Q4 Deals", None).unwrap();
        let csv_bytes = b"Region,Pipeline,Owner\nEMEA,48000,Bramble\nNA,92000,Mochi\n";
        let uploaded = upload_library_file_impl(
            &db,
            &ws,
            UploadLibraryFileInput {
                filename: "q4-pipeline-sheet.csv".into(),
                title: Some("Q4 Pipeline Sheet".into()),
                folder_id: Some(folder.id.clone()),
                source_path: None,
                content_base64: Some(base64_encode(csv_bytes)),
            },
        )
        .expect("upload csv");
        assert_eq!(uploaded.source_kind, "upload");
        assert_eq!(uploaded.file_category, "spreadsheet");
        assert_eq!(uploaded.folder_id.as_deref(), Some(folder.id.as_str()));
        assert!(uploaded.snippet.contains("EMEA"));

        // Save a bot deliverable linked to chat + workflow
        let wf = db
            .create_browser_workflow(
                &sales_bot.id,
                "Weekly Proposal Prep",
                "Collect account metrics",
                "https://example.com",
                &[crate::db::BrowserWorkflowStep {
                    id: "step-1".into(),
                    kind: "navigate".into(),
                    label: "Open metrics portal".into(),
                    selector: None,
                    role: None,
                    target_name: None,
                    url: Some("https://example.com/metrics".into()),
                    value: None,
                    key: None,
                    sensitive: false,
                }],
            )
            .unwrap();
        let proposal = save_deliverable_to_library_impl(
            &db,
            &ws,
            SaveDeliverableInput {
                minion_id: sales_bot.id.clone(),
                title: "Acme Expansion Proposal".into(),
                content: "# Acme Proposal\n\nProjected ARR: $140,000.".into(),
                filename: Some("acme-expansion-proposal.md".into()),
                folder_id: Some(folder.id.clone()),
                thread_id: Some(thread.id.clone()),
                message_id: Some("msg-1".into()),
                channel_id: None,
                automation_id: None,
                automation_name: None,
                automation_run_id: None,
                workflow_id: Some(wf.id.clone()),
                workflow_name: Some(wf.name.clone()),
            },
        )
        .expect("save proposal");
        assert_eq!(proposal.source_kind, "bot_output");
        assert_eq!(proposal.file_category, "document");
        assert_eq!(proposal.thread_id.as_deref(), Some(thread.id.as_str()));
        assert_eq!(proposal.workflow_id.as_deref(), Some(wf.id.as_str()));

        // Drop internal + hidden files inside bot workspace and run sync -> must NEVER appear
        let bot_dir = ws.resolve_minion_dir(&sales_bot.folder).unwrap();
        fs::write(bot_dir.join(RUN_LOG_FILENAME), "# Activity").unwrap();
        fs::write(bot_dir.join(".env"), "API_KEY=secret").unwrap();
        fs::create_dir_all(bot_dir.join(".browser")).unwrap();
        fs::write(bot_dir.join(".browser").join("Cookies"), "secret").unwrap();

        let sync = sync_workspace_library_impl(&db, &ws).unwrap();
        assert_eq!(sync.indexed_count, 2);

        let all_page = db.list_library_items(&LibraryQuery::default()).unwrap();
        assert_eq!(all_page.total_count, 2);
        assert!(all_page.items.iter().all(|i| {
            i.filename != AGENTS_FILENAME
                && i.filename != MEMORY_FILENAME
                && i.filename != RUN_LOG_FILENAME
                && i.filename != METADATA_FILENAME
                && !i.filename.starts_with('.')
        }));

        // Preview CSV and Markdown
        let csv_preview = read_library_item_preview_impl(&db, &ws, &uploaded.id).unwrap();
        assert_eq!(csv_preview.kind, "table");
        assert_eq!(csv_preview.headers.as_deref(), Some(&["Region".to_string(), "Pipeline".to_string(), "Owner".to_string()][..]));
        assert_eq!(csv_preview.total_rows, Some(2));

        let md_preview = read_library_item_preview_impl(&db, &ws, &proposal.id).unwrap();
        assert_eq!(md_preview.kind, "markdown");
        assert!(md_preview.text.as_deref().unwrap().contains("Projected ARR"));

        // SVG preview serves safe base64 image data URL
        let svg_item = upload_library_file_impl(
            &db,
            &ws,
            UploadLibraryFileInput {
                filename: "logo.svg".into(),
                title: None,
                folder_id: None,
                source_path: None,
                content_base64: Some(base64_encode(b"<svg><script>alert(1)</script></svg>")),
            },
        )
        .unwrap();
        let svg_preview = read_library_item_preview_impl(&db, &ws, &svg_item.id).unwrap();
        assert_eq!(svg_preview.kind, "svg");
        assert!(svg_preview
            .data_url
            .as_deref()
            .unwrap()
            .starts_with("data:image/svg+xml;base64,"));

        // Filter by workflow, search, folder, file_category, recent_range
        let wf_page = db
            .list_library_items(&LibraryQuery {
                workflow_key: Some(format!("workflow:{}", wf.id)),
                ..Default::default()
            })
            .unwrap();
        assert_eq!(wf_page.total_count, 1);
        assert_eq!(wf_page.items[0].id, proposal.id);

        // Let go the bot -> deliverable MUST remain searchable, previewable, and marked archived!
        let_go_minion_impl(&db, &ws, &sales_bot.id).expect("let go bot");
        let archived_page = db
            .list_library_items(&LibraryQuery {
                view: Some("archived".into()),
                ..Default::default()
            })
            .unwrap();
        assert_eq!(archived_page.total_count, 1);
        let arch_item = &archived_page.items[0];
        assert_eq!(arch_item.id, proposal.id);
        assert!(arch_item.minion_archived);
        assert_eq!(arch_item.minion_id, None);
        assert_eq!(arch_item.minion_name_snapshot.as_deref(), Some("Bramble"));
        assert_eq!(arch_item.storage_kind, "archived_workspace");
        assert!(arch_item.rel_path.starts_with(".let-go/bramble-"));

        // Archived deliverable still previews cleanly from its moved .let-go path!
        let arch_preview = read_library_item_preview_impl(&db, &ws, &proposal.id).unwrap();
        assert_eq!(arch_preview.kind, "markdown");
        assert!(arch_preview.text.as_deref().unwrap().contains("$140,000"));

        // Deleting folder unfiles items without deleting files on disk
        db.delete_library_folder(&folder.id).unwrap();
        let still_there = db.get_library_item(&uploaded.id).unwrap();
        assert_eq!(still_there.folder_id, None);
        assert!(resolve_safe_rel_path(&ws, &still_there.storage_kind, &still_there.rel_path).is_ok());
    }

    #[test]
    fn symlink_deliverable_is_ignored_by_sync_and_rejected_on_preview() {
        let (_dir, db, ws) = test_env();
        let bot = create_minion_impl(&db, &ws, "Kip", "ops", "kip", "mint", None).unwrap();
        let outside = _dir.path().join("outside-secret.txt");
        fs::write(&outside, "TOP SECRET").unwrap();

        let bot_dir = ws.resolve_minion_dir(&bot.folder).unwrap();
        let link_path = bot_dir.join("escape-link.txt");
        #[cfg(unix)]
        let linked = std::os::unix::fs::symlink(&outside, &link_path).is_ok();
        #[cfg(windows)]
        let linked = std::os::windows::fs::symlink_file(&outside, &link_path).is_ok();

        if linked {
            let sync = sync_workspace_library_impl(&db, &ws).unwrap();
            assert_eq!(sync.indexed_count, 0);
            assert!(resolve_safe_rel_path(&ws, "minion_workspace", &format!("{}/escape-link.txt", bot.folder)).is_err());
        }
    }

    #[test]
    fn sync_discovers_preexisting_let_go_deliverables_and_delete_prevents_reindex() {
        let (_dir, db, ws) = test_env();
        let bot = create_minion_impl(&db, &ws, "Saffron", "cfo", "saffron", "amber", None).unwrap();

        // Simulate a deliverable written during an active turn + an older unrelated file.
        let bot_dir = ws.resolve_minion_dir(&bot.folder).unwrap();
        let report_path = bot_dir.join("q4-margin-report.md");
        fs::write(&report_path, "# Q4 Margin Report\n\nGross margin improved to 64%.").unwrap();

        let indexed = sync_minion_workspace_after_turn(
            &db,
            &ws,
            &bot.id,
            LibraryTurnContext {
                automation_id: Some("auto-margin"),
                automation_name: Some("Weekly Margin Check"),
                ..Default::default()
            },
        )
        .unwrap();
        assert_eq!(indexed, 1);

        let page = db.list_library_items(&LibraryQuery::default()).unwrap();
        assert_eq!(page.total_count, 1);
        assert_eq!(
            page.items[0].automation_name_snapshot.as_deref(),
            Some("Weekly Margin Check")
        );

        // Pre-existing archived folder inside .let-go/ with both a valid deliverable and internal files
        let pre_arch = ws
            .canonical_root()
            .unwrap()
            .join(LET_GO_DIR)
            .join("opal-20261115-090000");
        fs::create_dir_all(&pre_arch).unwrap();
        fs::write(
            pre_arch.join(METADATA_FILENAME),
            r#"{"name":"Opal","roleId":"marketing","roleName":"Marketing","characterId":"opal","paletteId":"coral","createdAt":1000}"#,
        )
        .unwrap();
        fs::write(pre_arch.join(AGENTS_FILENAME), "# Secret internal prompt").unwrap();
        fs::write(pre_arch.join(MEMORY_FILENAME), "# Secret internal memory").unwrap();
        fs::write(pre_arch.join("launch-brief.md"), "# Q3 Launch Brief\n\nCampaign plan.").unwrap();

        let sync = sync_workspace_library_impl(&db, &ws).unwrap();
        assert_eq!(sync.indexed_count, 2);
        let archived_only = db
            .list_library_items(&LibraryQuery {
                view: Some("archived".into()),
                ..Default::default()
            })
            .unwrap();
        assert_eq!(archived_only.total_count, 1);
        assert_eq!(archived_only.items[0].filename, "launch-brief.md");
        assert_eq!(
            archived_only.items[0].minion_name_snapshot.as_deref(),
            Some("Opal")
        );
        assert_eq!(
            archived_only.items[0].minion_role_snapshot.as_deref(),
            Some("Marketing")
        );

        // Deleting a workspace deliverable prevents re-indexing on subsequent Refresh
        delete_library_item_impl(&db, &ws, &page.items[0].id).unwrap();
        let after_resync = sync_workspace_library_impl(&db, &ws).unwrap();
        assert_eq!(after_resync.indexed_count, 1);
        assert_eq!(
            db.list_library_items(&LibraryQuery::default())
                .unwrap()
                .total_count,
            1
        );
    }

    #[test]
    fn b10_versions_replace_restore_publish_deny_revoke_and_session_invalidation() {
        let (_dir, db, ws) = test_env();
        let sales_bot = create_minion_impl(&db, &ws, "Bramble", "sales", "bramble", "sky", None)
            .expect("hire sales bot");
        let finance_bot = create_minion_impl(&db, &ws, "Mochi", "cfo", "mochi", "lilac", None)
            .expect("hire finance bot");
        let sales_thread = db.list_threads(&sales_bot.id).unwrap().remove(0);

        // 1. Upload v1 price sheet (starts Owner only, workspace isolation inactive)
        assert!(!db.workspace_requires_knowledge_isolation().unwrap());
        let v1_csv = b"Plan,Annual Price\nStarter,4800\nEnterprise,18000\n";
        let item = upload_library_file_impl(
            &db,
            &ws,
            UploadLibraryFileInput {
                filename: "northstar-price-sheet.csv".into(),
                title: Some("Northstar Price Sheet".into()),
                folder_id: None,
                source_path: None,
                content_base64: Some(base64_encode(v1_csv)),
            },
        )
        .expect("upload v1");
        assert_eq!(item.current_version, 1);
        assert_eq!(item.knowledge_scope, "private");
        assert!(!item.requires_isolation);
        assert!(db
            .list_permitted_knowledge_for_minion(&sales_bot.id, None, 20)
            .unwrap()
            .is_empty());

        // 2. Publish to Sales role only -> activates workspace isolation
        let published = db
            .set_library_item_access(&SetLibraryAccessInput {
                item_id: item.id.clone(),
                knowledge_scope: "selected".into(),
                role_ids: vec!["sales".into()],
                minion_ids: vec![],
                requires_isolation: None,
            })
            .expect("publish to sales");
        assert_eq!(published.knowledge_scope, "selected");
        assert!(published.requires_isolation);
        assert!(db.workspace_requires_knowledge_isolation().unwrap());

        // 3. Permitted Sales bot can search & read v1; denied Finance bot sees nothing & read fails
        let sales_list = db
            .list_permitted_knowledge_for_minion(&sales_bot.id, Some("Northstar"), 20)
            .unwrap();
        assert_eq!(sales_list.len(), 1);
        assert_eq!(sales_list[0].current_version, 1);

        let (cite_v1, text_v1) = read_knowledge_content_for_minion_impl(
            &db,
            &ws,
            &sales_bot.id,
            &item.id,
            Some(&sales_thread.id),
            None,
            Some("claude"),
        )
        .expect("sales reads v1");
        assert_eq!(cite_v1.version_number, 1);
        assert_eq!(cite_v1.restored_from_version, None);
        assert!(text_v1.contains("18000"));
        assert!(text_v1.contains("v1"));

        assert!(db
            .list_permitted_knowledge_for_minion(&finance_bot.id, None, 20)
            .unwrap()
            .is_empty());
        let denied = read_knowledge_content_for_minion_impl(
            &db,
            &ws,
            &finance_bot.id,
            &item.id,
            None,
            None,
            Some("claude"),
        );
        assert!(denied.is_err());
        assert!(denied.unwrap_err().contains("Access denied"));

        // Transfer check to unpermitted Finance bot is denied & audited
        let transfer_check = db
            .check_library_access_for_minion(
                &finance_bot.id,
                &item.id,
                "transfer",
                Some(&sales_thread.id),
                None,
                Some("claude"),
                true,
            )
            .unwrap();
        assert!(!transfer_check.permitted);

        // 4. Persist a cached CLI session on Sales thread, then Replace file -> v2 invalidates session
        db.update_thread_account_session(
            &sales_thread.id,
            Some("claude"),
            None,
            Some("sess-v1-cached"),
        )
        .unwrap();
        let v2_csv = b"Plan,Annual Price\nStarter,5400\nEnterprise,22000\n";
        let detail_v2 = replace_library_file_impl(
            &db,
            &ws,
            ReplaceLibraryFileInput {
                item_id: item.id.clone(),
                filename: "northstar-price-sheet.csv".into(),
                title: None,
                change_note: Some("Q1 2027 rate update".into()),
                source_path: None,
                content_base64: Some(base64_encode(v2_csv)),
            },
        )
        .expect("replace with v2");
        assert_eq!(detail_v2.item.current_version, 2);
        assert_eq!(detail_v2.versions.len(), 2);
        assert_eq!(
            db.get_thread(&sales_thread.id).unwrap().cli_session_id,
            None,
            "replacing a cited file must invalidate cached vendor CLI sessions"
        );

        // Historical preview of v1 still shows 18000 while current v2 shows 22000
        let prev_v1 = read_library_version_preview_impl(&db, &ws, &item.id, Some(1)).unwrap();
        assert!(prev_v1.is_historical);
        assert_eq!(prev_v1.version_number, Some(1));
        assert_eq!(prev_v1.current_version, Some(2));
        assert_eq!(prev_v1.rows.unwrap()[1][1], "18000");

        let (cite_v2, text_v2) = read_knowledge_content_for_minion_impl(
            &db,
            &ws,
            &sales_bot.id,
            &item.id,
            Some(&sales_thread.id),
            None,
            Some("claude"),
        )
        .expect("sales reads v2");
        assert_eq!(cite_v2.version_number, 2);
        assert!(text_v2.contains("22000"));

        // 5. Restore v1 -> creates immutable v3 (restored from v1), keeps v2 intact
        let detail_v3 =
            restore_library_version_impl(&db, &ws, &item.id, 1, None).expect("restore v1");
        assert_eq!(detail_v3.item.current_version, 3);
        assert_eq!(detail_v3.versions.len(), 3);
        assert_eq!(detail_v3.versions[0].version_number, 3);
        assert_eq!(detail_v3.versions[0].restored_from_version, Some(1));

        let (cite_v3, text_v3) = read_knowledge_content_for_minion_impl(
            &db,
            &ws,
            &sales_bot.id,
            &item.id,
            Some(&sales_thread.id),
            None,
            Some("claude"),
        )
        .expect("sales reads restored v3");
        assert_eq!(cite_v3.version_number, 3);
        assert_eq!(cite_v3.restored_from_version, Some(1));
        assert!(text_v3.contains("18000"));
        assert!(text_v3.contains("v3 (restored from v1)"));

        // 6. Revoke access -> Sales immediately denied, session cleared, isolation stays ON
        db.update_thread_account_session(
            &sales_thread.id,
            Some("claude"),
            None,
            Some("sess-v3-cached"),
        )
        .unwrap();
        let revoked = db.revoke_library_item_access(&item.id).expect("revoke");
        assert_eq!(revoked.knowledge_scope, "private");
        assert!(
            revoked.requires_isolation,
            "revoked confidential file must remain protected from unrestricted CLIs"
        );
        assert!(db.workspace_requires_knowledge_isolation().unwrap());
        assert_eq!(db.get_thread(&sales_thread.id).unwrap().cli_session_id, None);
        assert!(read_knowledge_content_for_minion_impl(
            &db,
            &ws,
            &sales_bot.id,
            &item.id,
            Some(&sales_thread.id),
            None,
            Some("claude"),
        )
        .is_err());

        // Audit trail captured publish, allowed, denied, transfer, replace, restore, revoke
        let events = db.list_library_access_events(Some(&item.id), 50).unwrap();
        let actions: HashSet<&str> = events.iter().map(|e| e.action.as_str()).collect();
        for expected in ["publish", "read", "transfer", "replace", "restore", "revoke"] {
            assert!(actions.contains(expected), "missing audit action {expected}");
        }
        assert!(events.iter().any(|e| e.action == "read" && e.outcome == "denied"));
        assert!(events.iter().any(|e| e.action == "transfer" && e.outcome == "denied"));
    }
}
