use crate::roles::{
    find_builtin_role, is_builtin_role_modified, validate_role_fields, Role, BUILTIN_ROLES,
};
use rusqlite::{params, Connection, OptionalExtension};
use serde::{Deserialize, Serialize};
use std::collections::hash_map::RandomState;
use std::collections::HashSet;
use std::hash::{BuildHasher, Hasher};
use std::path::Path;
use std::sync::atomic::{AtomicU64, Ordering};
use std::sync::Mutex;
use std::time::{SystemTime, UNIX_EPOCH};

pub const LATEST_SCHEMA_VERSION: u32 = 3;
pub const MAX_PINNED_MINIONS: i64 = 3;
pub const PIN_LIMIT_ERROR: &str = "You can pin up to 3 minions. Unpin one first.";
pub const DEFAULT_PERMISSION_LEVEL: &str = "full";
pub const VALID_PERMISSION_LEVELS: &[&str] = &["full", "auto_edits", "ask"];
pub const VALID_PROVIDER_IDS: &[&str] = &["opencode", "claude", "codex", "antigravity"];

static ID_COUNTER: AtomicU64 = AtomicU64::new(1);

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Minion {
    pub id: String,
    pub name: String,
    pub role_id: String,
    pub character_id: String,
    pub palette_id: String,
    pub folder: String,
    pub pinned_at: Option<i64>,
    pub provider_id: Option<String>,
    pub model_id: Option<String>,
    pub permission_level: String,
    pub last_message_preview: Option<String>,
    pub last_message_at: Option<i64>,
    pub created_at: i64,
    pub updated_at: i64,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Thread {
    pub id: String,
    pub minion_id: String,
    pub title: String,
    pub is_main: bool,
    pub cli_provider: Option<String>,
    pub cli_session_id: Option<String>,
    pub message_count: i64,
    pub created_at: i64,
    pub updated_at: i64,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ToolEvent {
    pub id: String,
    pub name: String,
    pub summary: String,
    pub status: String,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ChatMessage {
    pub id: String,
    pub thread_id: String,
    pub role: String,
    pub content: String,
    pub thinking: Option<String>,
    pub tool_events: Vec<ToolEvent>,
    pub status: String,
    pub provider_id: Option<String>,
    pub model_id: Option<String>,
    pub error_text: Option<String>,
    pub created_at: i64,
    pub completed_at: Option<i64>,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct MessagePage {
    pub messages: Vec<ChatMessage>,
    pub has_more: bool,
    pub next_before_id: Option<String>,
}

pub fn now_unix_ms() -> i64 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|d| d.as_millis() as i64)
        .unwrap_or(0)
}

pub fn generate_id() -> String {
    let seq = ID_COUNTER.fetch_add(1, Ordering::Relaxed);
    let nanos = SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|d| d.as_nanos())
        .unwrap_or(0);
    let mut hasher = RandomState::new().build_hasher();
    hasher.write_u64(seq);
    hasher.write_u128(nanos);
    hasher.write_u32(std::process::id());
    format!("{:016x}", hasher.finish())
}

pub fn validate_minion_fields(
    name: &str,
    character_id: &str,
    palette_id: &str,
) -> Result<(String, String, String), String> {
    let name = name.trim();
    if name.is_empty() {
        return Err("Minion name is required.".to_string());
    }
    if name.chars().count() > 40 {
        return Err("Minion name must be 40 characters or fewer.".to_string());
    }

    let character_id = character_id.trim();
    if character_id.is_empty() || character_id.len() > 32 {
        return Err("Please choose a character for this minion.".to_string());
    }

    let palette_id = palette_id.trim();
    if palette_id.is_empty() || palette_id.len() > 32 {
        return Err("Please choose a color palette for this minion.".to_string());
    }

    Ok((
        name.to_string(),
        character_id.to_string(),
        palette_id.to_string(),
    ))
}

pub fn validate_permission_level(level: &str) -> Result<String, String> {
    let clean = level.trim();
    if VALID_PERMISSION_LEVELS.contains(&clean) {
        Ok(clean.to_string())
    } else {
        Err(format!(
            "Unsupported permission level '{clean}'. Expected full, auto_edits, or ask."
        ))
    }
}

pub fn validate_optional_provider(provider: Option<&str>) -> Result<Option<String>, String> {
    match provider.map(str::trim).filter(|s| !s.is_empty()) {
        None => Ok(None),
        Some(id) if VALID_PROVIDER_IDS.contains(&id) => Ok(Some(id.to_string())),
        Some(other) => Err(format!("Unsupported AI provider '{other}'.")),
    }
}

pub fn validate_optional_model(model: Option<&str>) -> Result<Option<String>, String> {
    match model.map(str::trim).filter(|s| !s.is_empty()) {
        None => Ok(None),
        Some(m)
            if m.starts_with('-')
                || !m
                    .chars()
                    .all(|c| c.is_ascii_alphanumeric() || "._:/@+#-".contains(c)) =>
        {
            Err("Enter a valid model name.".to_string())
        }
        Some(m) if m.len() <= 120 => Ok(Some(m.to_string())),
        Some(_) => Err("Model name must be 120 characters or fewer.".to_string()),
    }
}

pub fn validate_thread_title(title: &str) -> Result<String, String> {
    let trimmed = title.trim();
    if trimmed.is_empty() {
        return Err("Thread title is required.".to_string());
    }
    if trimmed.chars().any(char::is_control) {
        return Err("Keep the thread title on one line.".into());
    }
    if trimmed.chars().count() > 80 {
        return Err("Thread title must be 80 characters or fewer.".to_string());
    }
    Ok(trimmed.to_string())
}

pub fn preview_snippet(text: &str) -> String {
    let cleaned = text
        .replace("**", "")
        .replace("__", "")
        .replace('`', "")
        .replace("### ", "")
        .replace("## ", "")
        .replace("# ", "");
    let collapsed = cleaned.split_whitespace().collect::<Vec<_>>().join(" ");
    if collapsed.chars().count() <= 120 {
        collapsed
    } else {
        let head: String = collapsed.chars().take(119).collect();
        format!("{head}…")
    }
}

pub struct Database {
    conn: Mutex<Connection>,
}

pub(crate) struct HireTransaction<'a>(&'a Connection);

impl HireTransaction<'_> {
    pub fn get_role(&self, id: &str) -> Result<Role, String> {
        get_role_with_conn(self.0, id)
    }

    pub fn list_roles(&self) -> Result<Vec<Role>, String> {
        let conn = self.0;
        let mut stmt = conn
            .prepare(
                "SELECT id, name, purpose, instructions, tone, builtin, sort, created_at, updated_at
                 FROM roles
                 ORDER BY sort ASC, created_at ASC",
            )
            .map_err(|e| format!("Failed to prepare role query: {e}"))?;

        let rows = stmt
            .query_map([], map_role_row)
            .map_err(|e| format!("Failed to load roles: {e}"))?;

        let mut roles = Vec::new();
        for row in rows {
            roles.push(row.map_err(|e| format!("Failed to read role row: {e}"))?);
        }
        Ok(roles)
    }

    pub fn create_role(
        &self,
        name: &str,
        purpose: &str,
        instructions: &str,
        tone: &str,
    ) -> Result<Role, String> {
        let (name, purpose, instructions, tone) =
            validate_role_fields(name, purpose, instructions, tone)?;
        let conn = self.0;
        let now = now_unix_ms();
        let id = generate_id();
        let next_sort: i64 = conn
            .query_row("SELECT COALESCE(MAX(sort), 0) + 1 FROM roles", [], |row| {
                row.get(0)
            })
            .map_err(|e| format!("Failed to calculate role order: {e}"))?;

        conn.execute(
            "INSERT INTO roles (id, name, purpose, instructions, tone, builtin, sort, created_at, updated_at)
             VALUES (?1, ?2, ?3, ?4, ?5, 0, ?6, ?7, ?8)",
            params![id, name, purpose, instructions, tone, next_sort, now, now],
        )
        .map_err(|e| format!("Failed to create role: {e}"))?;

        Ok(Role {
            id,
            name,
            purpose,
            instructions,
            tone,
            builtin: false,
            is_modified: false,
            sort: next_sort,
            created_at: now,
            updated_at: now,
        })
    }

    pub fn list_minions(&self) -> Result<Vec<Minion>, String> {
        let conn = self.0;
        let mut stmt = conn
            .prepare(
                "SELECT id, name, role_id, character_id, palette_id, folder, pinned_at,
                        provider_id, model_id, permission_level, last_message_preview,
                        last_message_at, created_at, updated_at
                 FROM minions
                 ORDER BY COALESCE(last_message_at, created_at) DESC, created_at DESC, rowid DESC",
            )
            .map_err(|e| format!("Failed to prepare minion query: {e}"))?;

        let rows = stmt
            .query_map([], map_minion_row)
            .map_err(|e| format!("Failed to load minions: {e}"))?;

        let mut minions = Vec::new();
        for row in rows {
            minions.push(row.map_err(|e| format!("Failed to read minion row: {e}"))?);
        }
        Ok(minions)
    }

    pub fn next_minion_created_at(&self) -> Result<i64, String> {
        let conn = self.0;
        let max_created_at: i64 = conn
            .query_row(
                "SELECT COALESCE(MAX(created_at), 0) FROM minions",
                [],
                |row| row.get(0),
            )
            .map_err(|e| format!("Failed to read minion timestamps: {e}"))?;
        Ok(now_unix_ms().max(max_created_at.checked_add(1).ok_or("Invalid creation time.")?))
    }

    pub fn list_minion_folders(&self) -> Result<HashSet<String>, String> {
        let conn = self.0;
        let mut stmt = conn
            .prepare("SELECT folder FROM minions")
            .map_err(|e| format!("Failed to query minion folders: {e}"))?;
        let rows = stmt
            .query_map([], |row| row.get::<_, String>(0))
            .map_err(|e| format!("Failed to read minion folders: {e}"))?;

        let mut set = HashSet::new();
        for row in rows {
            set.insert(row.map_err(|e| format!("Failed to read folder name: {e}"))?);
        }
        Ok(set)
    }

    #[allow(clippy::too_many_arguments)]
    pub fn insert_minion(
        &self,
        name: &str,
        role_id: &str,
        character_id: &str,
        palette_id: &str,
        folder: &str,
        created_at: i64,
        provider_id: Option<&str>,
        model_id: Option<&str>,
        permission_level: Option<&str>,
    ) -> Result<Minion, String> {
        let (name, character_id, palette_id) =
            validate_minion_fields(name, character_id, palette_id)?;
        let clean_provider = validate_optional_provider(provider_id)?;
        let clean_model = validate_optional_model(model_id)?;
        let clean_permission = match permission_level {
            Some(lvl) => validate_permission_level(lvl)?,
            None => DEFAULT_PERMISSION_LEVEL.to_string(),
        };

        let conn = self.0;
        // Ensure role exists
        let _ = get_role_with_conn(conn, role_id)?;

        let id = generate_id();
        let main_thread_id = generate_id();
        conn.execute(
            "INSERT INTO minions (id, name, role_id, character_id, palette_id, folder, pinned_at,
                                  provider_id, model_id, permission_level, last_message_preview,
                                  last_message_at, created_at, updated_at)
             VALUES (?1, ?2, ?3, ?4, ?5, ?6, NULL, ?7, ?8, ?9, NULL, NULL, ?10, ?10)",
            params![
                id,
                name,
                role_id,
                character_id,
                palette_id,
                folder,
                clean_provider,
                clean_model,
                clean_permission,
                created_at
            ],
        )
        .map_err(|e| format!("Failed to save minion: {e}"))?;

        conn.execute(
            "INSERT INTO threads (id, minion_id, title, is_main, cli_provider, cli_session_id, created_at, updated_at)
             VALUES (?1, ?2, 'Main chat', 1, NULL, NULL, ?3, ?3)",
            params![main_thread_id, id, created_at],
        )
        .map_err(|e| format!("Failed to create main chat thread: {e}"))?;

        Ok(Minion {
            id,
            name,
            role_id: role_id.to_string(),
            character_id,
            palette_id,
            folder: folder.to_string(),
            pinned_at: None,
            provider_id: clean_provider,
            model_id: clean_model,
            permission_level: clean_permission,
            last_message_preview: None,
            last_message_at: None,
            created_at,
            updated_at: created_at,
        })
    }

    pub fn set_minion_pinned(&self, id: &str, pinned: bool) -> Result<Minion, String> {
        let conn = self.0;
        let existing = get_minion_with_conn(conn, id)?;
        let now = now_unix_ms();

        let next_pinned_at = if pinned {
            if existing.pinned_at.is_some() {
                return Ok(existing);
            }
            let (pinned_count, max_pinned_at): (i64, i64) = conn
                .query_row(
                    "SELECT COUNT(*), COALESCE(MAX(pinned_at), 0) FROM minions WHERE pinned_at IS NOT NULL",
                    [],
                    |row| Ok((row.get(0)?, row.get(1)?)),
                )
                .map_err(|e| format!("Failed to count pinned minions: {e}"))?;
            if pinned_count >= MAX_PINNED_MINIONS {
                return Err(PIN_LIMIT_ERROR.to_string());
            }
            Some(now.max(max_pinned_at.checked_add(1).ok_or("Invalid pin time.")?))
        } else {
            if existing.pinned_at.is_none() {
                return Ok(existing);
            }
            None
        };

        conn.execute(
            "UPDATE minions SET pinned_at = ?1, updated_at = ?2 WHERE id = ?3",
            params![next_pinned_at, now, id],
        )
        .map_err(|e| format!("Failed to update pinned state: {e}"))?;

        Ok(Minion {
            pinned_at: next_pinned_at,
            updated_at: now,
            ..existing
        })
    }
}

impl Database {
    // Serialize allocation, role checks and pin limits across windows and processes.
    pub(crate) fn hire_transaction<T>(
        &self,
        work: impl FnOnce(&HireTransaction<'_>) -> Result<T, String>,
    ) -> Result<T, String> {
        let mut conn = self.lock_conn()?;
        let tx = conn.transaction_with_behavior(rusqlite::TransactionBehavior::Immediate)
            .map_err(|e| format!("Cannot begin hire: {e}"))?;
        let result = work(&HireTransaction(&tx))?;
        tx.commit().map_err(|e| format!("Cannot save hire: {e}"))?;
        Ok(result)
    }

    pub fn open(path: &Path) -> Result<Self, String> {
        if let Some(parent) = path.parent() {
            std::fs::create_dir_all(parent)
                .map_err(|e| format!("failed to create database directory: {e}"))?;
        }
        let mut conn =
            Connection::open(path).map_err(|e| format!("failed to open SQLite database: {e}"))?;
        configure_connection(&conn)?;
        run_migrations(&mut conn)?;
        Ok(Self {
            conn: Mutex::new(conn),
        })
    }

    #[cfg(test)]
    pub fn open_in_memory() -> Result<Self, String> {
        let mut conn = Connection::open_in_memory()
            .map_err(|e| format!("failed to open in-memory SQLite database: {e}"))?;
        configure_connection(&conn)?;
        run_migrations(&mut conn)?;
        Ok(Self {
            conn: Mutex::new(conn),
        })
    }

    #[cfg(test)]
    pub fn schema_version(&self) -> Result<u32, String> {
        let conn = self.lock_conn()?;
        read_user_version(&conn).map_err(|e| format!("failed to read user_version: {e}"))
    }

    fn lock_conn(&self) -> Result<std::sync::MutexGuard<'_, Connection>, String> {
        self.conn
            .lock()
            .map_err(|_| "database mutex poisoned".to_string())
    }

    pub fn get_setting(&self, key: &str) -> Result<Option<String>, String> {
        let conn = self.lock_conn()?;
        conn.query_row(
            "SELECT value FROM settings WHERE key = ?1",
            params![key],
            |row| row.get::<_, String>(0),
        )
        .optional()
        .map_err(|e| format!("failed to read setting '{key}': {e}"))
    }

    pub fn set_setting(&self, key: &str, value: &str) -> Result<(), String> {
        let conn = self.lock_conn()?;
        conn.execute(
            "INSERT INTO settings (key, value) VALUES (?1, ?2)
             ON CONFLICT(key) DO UPDATE SET value = excluded.value",
            params![key, value],
        )
        .map_err(|e| format!("failed to write setting '{key}': {e}"))?;
        Ok(())
    }

    // ---- Roles ----

    pub fn list_roles(&self) -> Result<Vec<Role>, String> {
        let conn = self.lock_conn()?;
        HireTransaction(&conn).list_roles()
    }

    pub fn get_role(&self, id: &str) -> Result<Role, String> {
        let conn = self.lock_conn()?;
        get_role_with_conn(&conn, id)
    }

    pub fn create_role(
        &self,
        name: &str,
        purpose: &str,
        instructions: &str,
        tone: &str,
    ) -> Result<Role, String> {
        self.hire_transaction(|tx| tx.create_role(name, purpose, instructions, tone))
    }

    pub fn update_role(
        &self,
        id: &str,
        name: &str,
        purpose: &str,
        instructions: &str,
        tone: &str,
    ) -> Result<Role, String> {
        let (name, purpose, instructions, tone) =
            validate_role_fields(name, purpose, instructions, tone)?;
        let conn = self.lock_conn()?;
        let existing = get_role_with_conn(&conn, id)?;
        let now = now_unix_ms();

        conn.execute(
            "UPDATE roles
             SET name = ?1, purpose = ?2, instructions = ?3, tone = ?4, updated_at = ?5
             WHERE id = ?6",
            params![name, purpose, instructions, tone, now, id],
        )
        .map_err(|e| format!("Failed to update role: {e}"))?;

        let is_modified = if existing.builtin {
            is_builtin_role_modified(id, &name, &purpose, &instructions, &tone)
        } else {
            false
        };

        Ok(Role {
            id: existing.id,
            name,
            purpose,
            instructions,
            tone,
            builtin: existing.builtin,
            is_modified,
            sort: existing.sort,
            created_at: existing.created_at,
            updated_at: now,
        })
    }

    pub fn reset_role(&self, id: &str) -> Result<Role, String> {
        let template = find_builtin_role(id)
            .ok_or_else(|| "Only built-in roles can be reset to their defaults.".to_string())?;
        let conn = self.lock_conn()?;
        let existing = get_role_with_conn(&conn, id)?;
        if !existing.builtin {
            return Err("Only built-in roles can be reset to their defaults.".to_string());
        }

        let now = now_unix_ms();
        conn.execute(
            "UPDATE roles
             SET name = ?1, purpose = ?2, instructions = ?3, tone = ?4, updated_at = ?5
             WHERE id = ?6",
            params![
                template.name,
                template.purpose,
                template.instructions,
                template.tone,
                now,
                id
            ],
        )
        .map_err(|e| format!("Failed to reset role: {e}"))?;

        Ok(Role {
            id: existing.id,
            name: template.name.to_string(),
            purpose: template.purpose.to_string(),
            instructions: template.instructions.to_string(),
            tone: template.tone.to_string(),
            builtin: true,
            is_modified: false,
            sort: existing.sort,
            created_at: existing.created_at,
            updated_at: now,
        })
    }

    pub fn delete_role(&self, id: &str) -> Result<(), String> {
        let conn = self.lock_conn()?;
        let existing = get_role_with_conn(&conn, id)?;
        if existing.builtin {
            return Err("Built-in roles cannot be deleted.".to_string());
        }

        let assigned_count: i64 = conn
            .query_row(
                "SELECT COUNT(*) FROM minions WHERE role_id = ?1",
                params![id],
                |row| row.get(0),
            )
            .map_err(|e| format!("Failed to check minions using role: {e}"))?;

        if assigned_count > 0 {
            return Err(format!(
                "Cannot delete role '{}' because {} {} currently assigned to it.",
                existing.name,
                assigned_count,
                if assigned_count == 1 {
                    "minion is"
                } else {
                    "minions are"
                }
            ));
        }

        conn.execute("DELETE FROM roles WHERE id = ?1", params![id])
            .map_err(|e| format!("Failed to delete role: {e}"))?;
        Ok(())
    }

    // ---- Minions ----

    pub fn list_minions(&self) -> Result<Vec<Minion>, String> {
        let conn = self.lock_conn()?;
        HireTransaction(&conn).list_minions()
    }

    pub fn get_minion(&self, id: &str) -> Result<Minion, String> {
        let conn = self.lock_conn()?;
        get_minion_with_conn(&conn, id)
    }

    pub fn minion_count(&self) -> Result<i64, String> {
        let conn = self.lock_conn()?;
        conn.query_row("SELECT COUNT(*) FROM minions", [], |row| row.get(0))
            .map_err(|e| format!("Failed to count minions: {e}"))
    }

    pub fn update_minion(
        &self,
        id: &str,
        name: &str,
        role_id: &str,
        character_id: &str,
        palette_id: &str,
    ) -> Result<Minion, String> {
        let (name, character_id, palette_id) =
            validate_minion_fields(name, character_id, palette_id)?;
        let conn = self.lock_conn()?;
        let existing = get_minion_with_conn(&conn, id)?;
        let _ = get_role_with_conn(&conn, role_id)?;
        let now = now_unix_ms();

        conn.execute(
            "UPDATE minions
             SET name = ?1, role_id = ?2, character_id = ?3, palette_id = ?4, updated_at = ?5
             WHERE id = ?6",
            params![name, role_id, character_id, palette_id, now, id],
        )
        .map_err(|e| format!("Failed to update minion: {e}"))?;

        Ok(Minion {
            id: existing.id,
            name,
            role_id: role_id.to_string(),
            character_id,
            palette_id,
            folder: existing.folder,
            pinned_at: existing.pinned_at,
            provider_id: existing.provider_id,
            model_id: existing.model_id,
            permission_level: existing.permission_level,
            last_message_preview: existing.last_message_preview,
            last_message_at: existing.last_message_at,
            created_at: existing.created_at,
            updated_at: now,
        })
    }

    pub fn set_minion_permission(&self, id: &str, permission_level: &str) -> Result<Minion, String> {
        let clean_level = validate_permission_level(permission_level)?;
        let conn = self.lock_conn()?;
        let existing = get_minion_with_conn(&conn, id)?;
        let now = now_unix_ms();

        conn.execute(
            "UPDATE minions SET permission_level = ?1, updated_at = ?2 WHERE id = ?3",
            params![clean_level, now, id],
        )
        .map_err(|e| format!("Failed to update permission level: {e}"))?;

        Ok(Minion {
            permission_level: clean_level,
            updated_at: now,
            ..existing
        })
    }

    pub fn set_minion_provider(
        &self,
        id: &str,
        provider_id: Option<&str>,
        model_id: Option<&str>,
    ) -> Result<Minion, String> {
        let clean_provider = validate_optional_provider(provider_id)?;
        let clean_model = validate_optional_model(model_id)?;
        let conn = self.lock_conn()?;
        let existing = get_minion_with_conn(&conn, id)?;
        let now = now_unix_ms();

        conn.execute(
            "UPDATE minions SET provider_id = ?1, model_id = ?2, updated_at = ?3 WHERE id = ?4",
            params![clean_provider, clean_model, now, id],
        )
        .map_err(|e| format!("Failed to update minion AI provider: {e}"))?;

        Ok(Minion {
            provider_id: clean_provider,
            model_id: clean_model,
            updated_at: now,
            ..existing
        })
    }

    pub fn set_minion_pinned(&self, id: &str, pinned: bool) -> Result<Minion, String> {
        self.hire_transaction(|tx| tx.set_minion_pinned(id, pinned))
    }

    pub fn delete_minion(&self, id: &str) -> Result<Minion, String> {
        let conn = self.lock_conn()?;
        let existing = get_minion_with_conn(&conn, id)?;
        conn.execute("DELETE FROM minions WHERE id = ?1", params![id])
            .map_err(|e| format!("Failed to remove minion from database: {e}"))?;
        Ok(existing)
    }

    // ---- Threads & Messages ----

    pub fn list_threads(&self, minion_id: &str) -> Result<Vec<Thread>, String> {
        let conn = self.lock_conn()?;
        let _ = get_minion_with_conn(&conn, minion_id)?;

        // Ensure a main chat thread always exists for this minion.
        let main_exists: i64 = conn
            .query_row(
                "SELECT COUNT(*) FROM threads WHERE minion_id = ?1 AND is_main = 1",
                params![minion_id],
                |row| row.get(0),
            )
            .map_err(|e| format!("Failed to check main thread: {e}"))?;

        if main_exists == 0 {
            let now = now_unix_ms();
            let id = generate_id();
            conn.execute(
                "INSERT INTO threads (id, minion_id, title, is_main, cli_provider, cli_session_id, created_at, updated_at)
                 VALUES (?1, ?2, 'Main chat', 1, NULL, NULL, ?3, ?3)",
                params![id, minion_id, now],
            )
            .map_err(|e| format!("Failed to initialize main chat thread: {e}"))?;
        }

        let mut stmt = conn
            .prepare(
                "SELECT t.id, t.minion_id, t.title, t.is_main, t.cli_provider, t.cli_session_id,
                        (SELECT COUNT(*) FROM messages m WHERE m.thread_id = t.id) AS message_count,
                        t.created_at, t.updated_at
                 FROM threads t
                 WHERE t.minion_id = ?1
                 ORDER BY t.is_main DESC, t.updated_at DESC, t.rowid DESC",
            )
            .map_err(|e| format!("Failed to prepare thread query: {e}"))?;

        let rows = stmt
            .query_map(params![minion_id], map_thread_row)
            .map_err(|e| format!("Failed to load threads: {e}"))?;

        let mut threads = Vec::new();
        for row in rows {
            threads.push(row.map_err(|e| format!("Failed to read thread row: {e}"))?);
        }
        Ok(threads)
    }

    pub fn get_thread(&self, thread_id: &str) -> Result<Thread, String> {
        let conn = self.lock_conn()?;
        get_thread_with_conn(&conn, thread_id)
    }

    pub fn create_thread(&self, minion_id: &str, title: &str) -> Result<Thread, String> {
        let clean_title = validate_thread_title(title)?;
        let conn = self.lock_conn()?;
        let _ = get_minion_with_conn(&conn, minion_id)?;
        let id = generate_id();
        let now = now_unix_ms();

        conn.execute(
            "INSERT INTO threads (id, minion_id, title, is_main, cli_provider, cli_session_id, created_at, updated_at)
             VALUES (?1, ?2, ?3, 0, NULL, NULL, ?4, ?4)",
            params![id, minion_id, clean_title, now],
        )
        .map_err(|e| format!("Failed to create thread: {e}"))?;

        Ok(Thread {
            id,
            minion_id: minion_id.to_string(),
            title: clean_title,
            is_main: false,
            cli_provider: None,
            cli_session_id: None,
            message_count: 0,
            created_at: now,
            updated_at: now,
        })
    }

    pub fn rename_thread(&self, thread_id: &str, title: &str) -> Result<Thread, String> {
        let clean_title = validate_thread_title(title)?;
        let conn = self.lock_conn()?;
        let existing = get_thread_with_conn(&conn, thread_id)?;
        if existing.is_main {
            return Err("The Main chat cannot be renamed.".to_string());
        }
        let now = now_unix_ms();
        conn.execute(
            "UPDATE threads SET title = ?1, updated_at = ?2 WHERE id = ?3",
            params![clean_title, now, thread_id],
        )
        .map_err(|e| format!("Failed to rename thread: {e}"))?;

        Ok(Thread {
            title: clean_title,
            updated_at: now,
            ..existing
        })
    }

    pub fn delete_thread(&self, thread_id: &str) -> Result<Minion, String> {
        let mut conn = self.lock_conn()?;
        let tx = conn.transaction().map_err(|e| e.to_string())?;
        let existing = get_thread_with_conn(&tx, thread_id)?;
        if existing.is_main {
            return Err("The Main chat cannot be deleted.".to_string());
        }
        tx.execute("DELETE FROM threads WHERE id = ?1", params![thread_id])
            .map_err(|e| format!("Failed to delete thread: {e}"))?;
        // A removed conversation must not remain visible in the team list.
        let latest = tx
            .query_row(
                "SELECT m.content, COALESCE(m.completed_at,m.created_at) AS activity
             FROM messages m JOIN threads t ON t.id = m.thread_id
             WHERE t.minion_id = ?1 AND m.content <> ''
             ORDER BY activity DESC, m.rowid DESC LIMIT 1",
                [&existing.minion_id],
                |row| Ok((row.get::<_, String>(0)?, row.get::<_, i64>(1)?)),
            )
            .optional()
            .map_err(|e| e.to_string())?;
        tx.execute(
            "UPDATE minions SET last_message_preview = ?1, last_message_at = ?2 WHERE id = ?3",
            params![
                latest.as_ref().map(|(s, _)| preview_snippet(s)),
                latest.map(|(_, at)| at),
                existing.minion_id
            ],
        )
        .map_err(|e| e.to_string())?;
        let updated = get_minion_with_conn(&tx, &existing.minion_id)?;
        tx.commit().map_err(|e| e.to_string())?;
        Ok(updated)
    }

    pub fn update_thread_session(
        &self,
        thread_id: &str,
        cli_provider: Option<&str>,
        cli_session_id: Option<&str>,
    ) -> Result<(), String> {
        let conn = self.lock_conn()?;
        let now = now_unix_ms();
        conn.execute(
            "UPDATE threads SET cli_provider = ?1, cli_session_id = ?2, updated_at = ?3 WHERE id = ?4",
            params![cli_provider, cli_session_id, now, thread_id],
        )
        .map_err(|e| format!("Failed to update thread session: {e}"))?;
        Ok(())
    }

    pub fn list_messages(
        &self,
        thread_id: &str,
        limit: usize,
        before_id: Option<&str>,
    ) -> Result<MessagePage, String> {
        let conn = self.lock_conn()?;
        conn.query_row("SELECT 1 FROM threads WHERE id = ?1", [thread_id], |_| {
            Ok(())
        })
        .map_err(|_| "Conversation could not be found.".to_string())?;
        let page_size = limit.clamp(1, 200) as i64;
        let fetch_limit = page_size + 1;

        let mut messages = Vec::new();
        if let Some(cursor_id) = before_id.map(str::trim).filter(|s| !s.is_empty()) {
            let before_rowid: Option<i64> = conn
                .query_row(
                    "SELECT rowid FROM messages WHERE id = ?1 AND thread_id = ?2",
                    params![cursor_id, thread_id],
                    |row| row.get(0),
                )
                .optional()
                .map_err(|e| format!("Failed to resolve pagination cursor: {e}"))?;

            if let Some(rowid) = before_rowid {
                let mut stmt = conn
                    .prepare(
                        "SELECT id, thread_id, role, content, thinking, tool_events_json,
                                status, provider_id, model_id, error_text, created_at, completed_at
                         FROM messages
                         WHERE thread_id = ?1 AND rowid < ?2
                         ORDER BY rowid DESC
                         LIMIT ?3",
                    )
                    .map_err(|e| format!("Failed to prepare message page query: {e}"))?;
                let rows = stmt
                    .query_map(params![thread_id, rowid, fetch_limit], map_message_row)
                    .map_err(|e| format!("Failed to load messages: {e}"))?;
                for row in rows {
                    messages.push(row.map_err(|e| format!("Failed to read message row: {e}"))?);
                }
            }
        } else {
            let mut stmt = conn
                .prepare(
                    "SELECT id, thread_id, role, content, thinking, tool_events_json,
                            status, provider_id, model_id, error_text, created_at, completed_at
                     FROM messages
                     WHERE thread_id = ?1
                     ORDER BY rowid DESC
                     LIMIT ?2",
                )
                .map_err(|e| format!("Failed to prepare message query: {e}"))?;
            let rows = stmt
                .query_map(params![thread_id, fetch_limit], map_message_row)
                .map_err(|e| format!("Failed to load messages: {e}"))?;
            for row in rows {
                messages.push(row.map_err(|e| format!("Failed to read message row: {e}"))?);
            }
        }

        let has_more = (messages.len() as i64) > page_size;
        if has_more {
            messages.truncate(page_size as usize);
        }
        messages.reverse();
        let next_before_id = if has_more {
            messages.first().map(|m| m.id.clone())
        } else {
            None
        };

        Ok(MessagePage {
            messages,
            has_more,
            next_before_id,
        })
    }

    pub fn begin_turn(
        &self,
        thread_id: &str,
        content: &str,
        provider: &str,
        model: Option<&str>,
    ) -> Result<(ChatMessage, ChatMessage), String> {
        let mut conn = self.lock_conn()?;
        let tx = conn.transaction().map_err(|e| e.to_string())?;
        let user = Self::insert_message(&tx, thread_id, "user", content, "completed", None, None)?;
        let assistant = Self::insert_message(
            &tx,
            thread_id,
            "assistant",
            "",
            "streaming",
            Some(provider),
            model,
        )?;
        tx.commit()
            .map_err(|e| format!("Failed to save conversation: {e}"))?;
        Ok((user, assistant))
    }

    fn insert_message(
        conn: &Connection,
        thread_id: &str,
        role: &str,
        content: &str,
        status: &str,
        provider_id: Option<&str>,
        model_id: Option<&str>,
    ) -> Result<ChatMessage, String> {
        let thread = get_thread_with_conn(conn, thread_id)?;
        let id = generate_id();
        let now = now_unix_ms();
        let completed_at = if status == "streaming" {
            None
        } else {
            Some(now)
        };

        conn.execute(
            "INSERT INTO messages
             (id, thread_id, role, content, thinking, tool_events_json, status, provider_id, model_id, error_text, created_at, completed_at)
             VALUES (?1, ?2, ?3, ?4, NULL, '[]', ?5, ?6, ?7, NULL, ?8, ?9)",
            params![id, thread_id, role, content, status, provider_id, model_id, now, completed_at],
        )
        .map_err(|e| format!("Failed to save message: {e}"))?;

        conn.execute(
            "UPDATE threads SET updated_at = ?1 WHERE id = ?2",
            params![now, thread_id],
        )
        .map_err(|e| format!("Failed to update thread timestamp: {e}"))?;

        if !content.trim().is_empty() {
            let preview = preview_snippet(content);
            conn.execute(
                "UPDATE minions SET last_message_preview = ?1, last_message_at = ?2, updated_at = ?2 WHERE id = ?3",
                params![preview, now, thread.minion_id],
            )
            .map_err(|e| format!("Failed to update minion preview: {e}"))?;
        }

        Ok(ChatMessage {
            id,
            thread_id: thread_id.to_string(),
            role: role.to_string(),
            content: content.to_string(),
            thinking: None,
            tool_events: Vec::new(),
            status: status.to_string(),
            provider_id: provider_id.map(str::to_string),
            model_id: model_id.map(str::to_string),
            error_text: None,
            created_at: now,
            completed_at,
        })
    }

    #[allow(clippy::too_many_arguments)]
    pub fn finalize_message(
        &self,
        message_id: &str,
        content: &str,
        thinking: Option<&str>,
        tool_events: &[ToolEvent],
        status: &str,
        provider_id: Option<&str>,
        model_id: Option<&str>,
        error_text: Option<&str>,
    ) -> Result<ChatMessage, String> {
        let conn = self.lock_conn()?;
        let now = now_unix_ms();
        let events_json = serde_json::to_string(tool_events)
            .map_err(|e| format!("Failed to serialize tool events: {e}"))?;
        let clean_thinking = thinking.filter(|t| !t.trim().is_empty());

        conn.execute(
            "UPDATE messages
             SET content = ?1, thinking = ?2, tool_events_json = ?3, status = ?4,
                 provider_id = COALESCE(?5, provider_id), model_id = COALESCE(?6, model_id),
                 error_text = ?7, completed_at = ?8
             WHERE id = ?9",
            params![
                content,
                clean_thinking,
                events_json,
                status,
                provider_id,
                model_id,
                error_text,
                now,
                message_id
            ],
        )
        .map_err(|e| format!("Failed to update message: {e}"))?;

        let msg = get_message_with_conn(&conn, message_id)?;
        let thread = get_thread_with_conn(&conn, &msg.thread_id)?;

        conn.execute(
            "UPDATE threads SET updated_at = ?1 WHERE id = ?2",
            params![now, thread.id],
        )
        .map_err(|e| format!("Failed to update thread timestamp: {e}"))?;

        if !content.trim().is_empty() {
            let preview = preview_snippet(content);
            conn.execute(
                "UPDATE minions SET last_message_preview = ?1, last_message_at = ?2, updated_at = ?2 WHERE id = ?3",
                params![preview, now, thread.minion_id],
            )
            .map_err(|e| format!("Failed to update minion last message: {e}"))?;
        }

        Ok(msg)
    }

    pub fn mark_interrupted_streams_stopped(&self) -> Result<(), String> {
        let conn = self.lock_conn()?;
        let now = now_unix_ms();
        conn.execute(
            "UPDATE messages
             SET status = 'stopped', completed_at = COALESCE(completed_at, ?1)
             WHERE status = 'streaming'",
            params![now],
        )
        .map_err(|e| format!("Failed to finalize interrupted streams: {e}"))?;
        Ok(())
    }
}

fn map_role_row(row: &rusqlite::Row<'_>) -> Result<Role, rusqlite::Error> {
    let id: String = row.get(0)?;
    let name: String = row.get(1)?;
    let purpose: String = row.get(2)?;
    let instructions: String = row.get(3)?;
    let tone: String = row.get(4)?;
    let builtin_int: i64 = row.get(5)?;
    let builtin = builtin_int != 0;
    let is_modified = if builtin {
        is_builtin_role_modified(&id, &name, &purpose, &instructions, &tone)
    } else {
        false
    };

    Ok(Role {
        id,
        name,
        purpose,
        instructions,
        tone,
        builtin,
        is_modified,
        sort: row.get(6)?,
        created_at: row.get(7)?,
        updated_at: row.get(8)?,
    })
}

fn map_minion_row(row: &rusqlite::Row<'_>) -> Result<Minion, rusqlite::Error> {
    Ok(Minion {
        id: row.get(0)?,
        name: row.get(1)?,
        role_id: row.get(2)?,
        character_id: row.get(3)?,
        palette_id: row.get(4)?,
        folder: row.get(5)?,
        pinned_at: row.get(6)?,
        provider_id: row.get(7)?,
        model_id: row.get(8)?,
        permission_level: row.get(9)?,
        last_message_preview: row.get(10)?,
        last_message_at: row.get(11)?,
        created_at: row.get(12)?,
        updated_at: row.get(13)?,
    })
}

fn map_thread_row(row: &rusqlite::Row<'_>) -> Result<Thread, rusqlite::Error> {
    let is_main_int: i64 = row.get(3)?;
    Ok(Thread {
        id: row.get(0)?,
        minion_id: row.get(1)?,
        title: row.get(2)?,
        is_main: is_main_int != 0,
        cli_provider: row.get(4)?,
        cli_session_id: row.get(5)?,
        message_count: row.get(6)?,
        created_at: row.get(7)?,
        updated_at: row.get(8)?,
    })
}

fn map_message_row(row: &rusqlite::Row<'_>) -> Result<ChatMessage, rusqlite::Error> {
    let raw_events: Option<String> = row.get(5)?;
    let tool_events = raw_events
        .as_deref()
        .and_then(|json| serde_json::from_str::<Vec<ToolEvent>>(json).ok())
        .unwrap_or_default();
    Ok(ChatMessage {
        id: row.get(0)?,
        thread_id: row.get(1)?,
        role: row.get(2)?,
        content: row.get(3)?,
        thinking: row.get(4)?,
        tool_events,
        status: row.get(6)?,
        provider_id: row.get(7)?,
        model_id: row.get(8)?,
        error_text: row.get(9)?,
        created_at: row.get(10)?,
        completed_at: row.get(11)?,
    })
}

fn get_role_with_conn(conn: &Connection, id: &str) -> Result<Role, String> {
    conn.query_row(
        "SELECT id, name, purpose, instructions, tone, builtin, sort, created_at, updated_at
         FROM roles
         WHERE id = ?1",
        params![id],
        map_role_row,
    )
    .optional()
    .map_err(|e| format!("Failed to load role '{id}': {e}"))?
    .ok_or_else(|| format!("Role '{id}' was not found."))
}

fn get_minion_with_conn(conn: &Connection, id: &str) -> Result<Minion, String> {
    conn.query_row(
        "SELECT id, name, role_id, character_id, palette_id, folder, pinned_at,
                provider_id, model_id, permission_level, last_message_preview,
                last_message_at, created_at, updated_at
         FROM minions
         WHERE id = ?1",
        params![id],
        map_minion_row,
    )
    .optional()
    .map_err(|e| format!("Failed to load minion '{id}': {e}"))?
    .ok_or_else(|| format!("Minion '{id}' was not found."))
}

fn get_thread_with_conn(conn: &Connection, id: &str) -> Result<Thread, String> {
    conn.query_row(
        "SELECT t.id, t.minion_id, t.title, t.is_main, t.cli_provider, t.cli_session_id,
                (SELECT COUNT(*) FROM messages m WHERE m.thread_id = t.id) AS message_count,
                t.created_at, t.updated_at
         FROM threads t
         WHERE t.id = ?1",
        params![id],
        map_thread_row,
    )
    .optional()
    .map_err(|e| format!("Failed to load thread '{id}': {e}"))?
    .ok_or_else(|| format!("Thread '{id}' was not found."))
}

fn get_message_with_conn(conn: &Connection, id: &str) -> Result<ChatMessage, String> {
    conn.query_row(
        "SELECT id, thread_id, role, content, thinking, tool_events_json,
                status, provider_id, model_id, error_text, created_at, completed_at
         FROM messages
         WHERE id = ?1",
        params![id],
        map_message_row,
    )
    .optional()
    .map_err(|e| format!("Failed to load message '{id}': {e}"))?
    .ok_or_else(|| format!("Message '{id}' was not found."))
}

fn configure_connection(conn: &Connection) -> Result<(), String> {
    conn.execute_batch(
        "PRAGMA journal_mode = WAL;
         PRAGMA foreign_keys = ON;
         PRAGMA busy_timeout = 5000;",
    )
    .map_err(|e| format!("failed to configure SQLite pragmas: {e}"))
}

fn read_user_version(conn: &Connection) -> Result<u32, rusqlite::Error> {
    conn.query_row("PRAGMA user_version", [], |row| row.get(0))
}

pub fn run_migrations(conn: &mut Connection) -> Result<(), String> {
    let mut version =
        read_user_version(conn).map_err(|e| format!("failed to read schema version: {e}"))?;

    if version < 1 {
        let tx = conn
            .transaction()
            .map_err(|e| format!("failed to begin migration 1: {e}"))?;
        tx.execute_batch(
            "CREATE TABLE IF NOT EXISTS settings (
                 key TEXT PRIMARY KEY,
                 value TEXT NOT NULL
             );
             PRAGMA user_version = 1;",
        )
        .map_err(|e| format!("failed to apply migration 1: {e}"))?;
        tx.commit()
            .map_err(|e| format!("failed to commit migration 1: {e}"))?;
        version = 1;
    }

    if version < 2 {
        let tx = conn
            .transaction()
            .map_err(|e| format!("failed to begin migration 2: {e}"))?;
        tx.execute_batch(
            "CREATE TABLE IF NOT EXISTS roles (
                 id TEXT PRIMARY KEY,
                 name TEXT NOT NULL,
                 purpose TEXT NOT NULL,
                 instructions TEXT NOT NULL,
                 tone TEXT NOT NULL,
                 builtin INTEGER NOT NULL,
                 sort INTEGER NOT NULL,
                 created_at INTEGER NOT NULL,
                 updated_at INTEGER NOT NULL
             );
             CREATE TABLE IF NOT EXISTS minions (
                 id TEXT PRIMARY KEY,
                 name TEXT NOT NULL,
                 role_id TEXT NOT NULL REFERENCES roles(id),
                 character_id TEXT NOT NULL,
                 palette_id TEXT NOT NULL,
                 folder TEXT NOT NULL UNIQUE,
                 pinned_at INTEGER,
                 created_at INTEGER NOT NULL,
                 updated_at INTEGER NOT NULL
             );",
        )
        .map_err(|e| format!("failed to apply migration 2 schema: {e}"))?;

        let now = now_unix_ms();
        for role in BUILTIN_ROLES {
            tx.execute(
                "INSERT OR IGNORE INTO roles
                 (id, name, purpose, instructions, tone, builtin, sort, created_at, updated_at)
                 VALUES (?1, ?2, ?3, ?4, ?5, 1, ?6, ?7, ?7)",
                params![
                    role.id,
                    role.name,
                    role.purpose,
                    role.instructions,
                    role.tone,
                    role.sort,
                    now
                ],
            )
            .map_err(|e| format!("failed to seed built-in role '{}': {e}", role.id))?;
        }

        tx.execute_batch("PRAGMA user_version = 2;")
            .map_err(|e| format!("failed to bump user_version to 2: {e}"))?;
        tx.commit()
            .map_err(|e| format!("failed to commit migration 2: {e}"))?;
        version = 2;
    }

    if version < 3 {
        let tx = conn
            .transaction()
            .map_err(|e| format!("failed to begin migration 3: {e}"))?;
        tx.execute_batch(
            "ALTER TABLE minions ADD COLUMN provider_id TEXT;
             ALTER TABLE minions ADD COLUMN model_id TEXT;
             ALTER TABLE minions ADD COLUMN permission_level TEXT NOT NULL DEFAULT 'full';
             ALTER TABLE minions ADD COLUMN last_message_preview TEXT;
             ALTER TABLE minions ADD COLUMN last_message_at INTEGER;

             CREATE TABLE IF NOT EXISTS threads (
                 id TEXT PRIMARY KEY,
                 minion_id TEXT NOT NULL REFERENCES minions(id) ON DELETE CASCADE,
                 title TEXT NOT NULL,
                 is_main INTEGER NOT NULL DEFAULT 0,
                 cli_provider TEXT,
                 cli_session_id TEXT,
                 created_at INTEGER NOT NULL,
                 updated_at INTEGER NOT NULL
             );
             CREATE INDEX IF NOT EXISTS idx_threads_minion_updated
                 ON threads(minion_id, is_main DESC, updated_at DESC);

             CREATE TABLE IF NOT EXISTS messages (
                 id TEXT PRIMARY KEY,
                 thread_id TEXT NOT NULL REFERENCES threads(id) ON DELETE CASCADE,
                 role TEXT NOT NULL,
                 content TEXT NOT NULL,
                 thinking TEXT,
                 tool_events_json TEXT,
                 status TEXT NOT NULL DEFAULT 'completed',
                 provider_id TEXT,
                 model_id TEXT,
                 error_text TEXT,
                 created_at INTEGER NOT NULL,
                 completed_at INTEGER
             );
             CREATE INDEX IF NOT EXISTS idx_messages_thread ON messages(thread_id);",
        )
        .map_err(|e| format!("failed to apply migration 3 schema: {e}"))?;

        let existing_minions: Vec<(String, i64)> = {
            let mut stmt = tx
                .prepare("SELECT id, created_at FROM minions")
                .map_err(|e| format!("failed to query existing minions in migration 3: {e}"))?;
            let rows = stmt
                .query_map([], |row| {
                    Ok((row.get::<_, String>(0)?, row.get::<_, i64>(1)?))
                })
                .map_err(|e| format!("failed to map existing minions in migration 3: {e}"))?;
            let mut list = Vec::new();
            for row in rows {
                list.push(row.map_err(|e| format!("failed to read minion id: {e}"))?);
            }
            list
        };

        for (minion_id, created_at) in existing_minions {
            let thread_id = generate_id();
            tx.execute(
                "INSERT INTO threads (id, minion_id, title, is_main, cli_provider, cli_session_id, created_at, updated_at)
                 VALUES (?1, ?2, 'Main chat', 1, NULL, NULL, ?3, ?3)",
                params![thread_id, minion_id, created_at],
            )
            .map_err(|e| format!("failed to seed main thread for minion '{minion_id}': {e}"))?;
        }

        tx.execute_batch("PRAGMA user_version = 3;")
            .map_err(|e| format!("failed to bump user_version to 3: {e}"))?;
        tx.commit()
            .map_err(|e| format!("failed to commit migration 3: {e}"))?;
        version = 3;
    }

    if version > LATEST_SCHEMA_VERSION {
        return Err("This data needs a newer version of M Bots.".into());
    }
    // SQLite appends rowid to this index, matching both pagination queries.
    conn.execute_batch(
        "CREATE INDEX IF NOT EXISTS idx_messages_thread ON messages(thread_id);
        CREATE UNIQUE INDEX IF NOT EXISTS idx_main_thread ON threads(minion_id) WHERE is_main = 1;",
    )
    .map_err(|e| format!("Failed to index conversations: {e}"))?;
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn fresh_database_migrates_to_latest_version_and_seeds_roles() {
        let mut conn = Connection::open_in_memory().expect("open memory db");
        assert_eq!(read_user_version(&conn).expect("initial version"), 0);

        run_migrations(&mut conn).expect("run migrations");
        assert_eq!(
            read_user_version(&conn).expect("migrated version"),
            LATEST_SCHEMA_VERSION
        );

        let role_count: i64 = conn
            .query_row("SELECT COUNT(*) FROM roles", [], |row| row.get(0))
            .expect("count roles");
        assert_eq!(role_count, 8);

        // Running migrations again is a safe no-op.
        run_migrations(&mut conn).expect("rerun migrations");
        assert_eq!(
            read_user_version(&conn).expect("still latest"),
            LATEST_SCHEMA_VERSION
        );
    }

    #[test]
    fn migration_1_to_2_preserves_settings_and_adds_roles_and_minions() {
        let unique = SystemTime::now()
            .duration_since(UNIX_EPOCH)
            .expect("time")
            .as_nanos();
        let dir = std::env::temp_dir().join(format!("mbots-mig12-test-{unique}"));
        std::fs::create_dir_all(&dir).expect("create temp dir");
        let db_path = dir.join("mbots.db");

        // Create a genuine B0 v1 database
        {
            let conn = Connection::open(&db_path).expect("open v1 db");
            conn.execute_batch(
                "CREATE TABLE settings (key TEXT PRIMARY KEY, value TEXT NOT NULL);
                 INSERT INTO settings (key, value) VALUES ('theme', 'dark');
                 PRAGMA user_version = 1;",
            )
            .expect("seed v1 schema");
        }

        // Opening via Database::open upgrades 1 -> 2 -> 3 cleanly
        {
            let db = Database::open(&db_path).expect("upgrade db");
            assert_eq!(db.schema_version().expect("version"), LATEST_SCHEMA_VERSION);
            assert_eq!(
                db.get_setting("theme").expect("read theme"),
                Some("dark".to_string())
            );
            let roles = db.list_roles().expect("list roles");
            assert_eq!(roles.len(), 8);
            let role_ids: Vec<&str> = roles.iter().map(|r| r.id.as_str()).collect();
            assert_eq!(
                role_ids,
                vec!["ceo", "cfo", "sales", "marketing", "hr", "support", "ops", "analyst"]
            );
            assert!(db.list_minions().expect("list minions").is_empty());
        }

        let _ = std::fs::remove_dir_all(&dir);
    }

    #[test]
    fn migration_2_to_3_preserves_minions_and_creates_main_threads() {
        let unique = SystemTime::now()
            .duration_since(UNIX_EPOCH)
            .expect("time")
            .as_nanos();
        let dir = std::env::temp_dir().join(format!("mbots-mig23-test-{unique}"));
        std::fs::create_dir_all(&dir).expect("create temp dir");
        let db_path = dir.join("mbots.db");

        // Build a genuine B1 v2 database with one minion
        {
            let conn = Connection::open(&db_path).expect("open v2 db");
            conn.execute_batch(
                "CREATE TABLE settings (key TEXT PRIMARY KEY, value TEXT NOT NULL);
                 CREATE TABLE roles (
                     id TEXT PRIMARY KEY, name TEXT NOT NULL, purpose TEXT NOT NULL,
                     instructions TEXT NOT NULL, tone TEXT NOT NULL, builtin INTEGER NOT NULL,
                     sort INTEGER NOT NULL, created_at INTEGER NOT NULL, updated_at INTEGER NOT NULL
                 );
                 CREATE TABLE minions (
                     id TEXT PRIMARY KEY, name TEXT NOT NULL, role_id TEXT NOT NULL REFERENCES roles(id),
                     character_id TEXT NOT NULL, palette_id TEXT NOT NULL, folder TEXT NOT NULL UNIQUE,
                     pinned_at INTEGER, created_at INTEGER NOT NULL, updated_at INTEGER NOT NULL
                 );
                 INSERT INTO roles VALUES ('ceo', 'CEO', 'Focus', 'Lead', 'accent', 1, 1, 1000, 1000);
                 INSERT INTO minions VALUES ('m1', 'Cobalt', 'ceo', 'cobalt', 'indigo', 'cobalt', NULL, 2000, 2000);
                 PRAGMA user_version = 2;",
            )
            .expect("seed v2 schema");
        }

        {
            let db = Database::open(&db_path).expect("upgrade v2 -> v3");
            assert_eq!(db.schema_version().expect("version"), 3);
            let minions = db.list_minions().expect("list minions");
            assert_eq!(minions.len(), 1);
            assert_eq!(minions[0].permission_level, "full");
            assert_eq!(minions[0].provider_id, None);

            let threads = db.list_threads("m1").expect("list threads");
            assert_eq!(threads.len(), 1);
            assert!(threads[0].is_main);
            assert_eq!(threads[0].title, "Main chat");
        }

        let _ = std::fs::remove_dir_all(&dir);
    }

    #[test]
    fn thread_crud_and_paginated_messages() {
        let db = Database::open_in_memory().expect("open db");
        let minion = db
            .hire_transaction(|tx| tx.insert_minion("Bramble", "ceo", "bramble", "amber", "bramble", 1000, None, None, None))
            .expect("insert minion");
        let threads = db.list_threads(&minion.id).expect("list threads");
        assert_eq!(threads.len(), 1);
        let main_id = threads[0].id.clone();

        // Main chat cannot be deleted or renamed
        assert!(db.delete_thread(&main_id).is_err());
        assert!(db.rename_thread(&main_id, "Other").is_err());

        // Side thread lifecycle
        let side = db.create_thread(&minion.id, "Q4 Planning").expect("create side");
        assert!(!side.is_main);
        let renamed = db.rename_thread(&side.id, "Q4 Budget").expect("rename side");
        assert_eq!(renamed.title, "Q4 Budget");

        // Insert 5 messages and paginate by 2
        for i in 1..=5 {
            Database::insert_message(
                &db.lock_conn().unwrap(),
                &main_id,
                "user",
                &format!("Message {i}"),
                "completed",
                None,
                None,
            )
            .expect("insert message");
        }
        let page1 = db.list_messages(&main_id, 2, None).expect("page 1");
        assert_eq!(page1.messages.len(), 2);
        assert_eq!(page1.messages[0].content, "Message 4");
        assert_eq!(page1.messages[1].content, "Message 5");
        assert!(page1.has_more);

        let page2 = db
            .list_messages(&main_id, 2, page1.next_before_id.as_deref())
            .expect("page 2");
        assert_eq!(page2.messages.len(), 2);
        assert_eq!(page2.messages[0].content, "Message 2");
        assert_eq!(page2.messages[1].content, "Message 3");
        assert!(page2.has_more);

        let page3 = db
            .list_messages(&main_id, 2, page2.next_before_id.as_deref())
            .expect("page 3");
        assert_eq!(page3.messages.len(), 1);
        assert_eq!(page3.messages[0].content, "Message 1");
        assert!(!page3.has_more);

        // Minion preview updated from latest message
        let refreshed = db.get_minion(&minion.id).expect("refreshed minion");
        assert_eq!(refreshed.last_message_preview.as_deref(), Some("Message 5"));

        let (_, reply) = db
            .begin_turn(&side.id, "Confidential", "codex", None)
            .unwrap();
        assert_eq!(reply.status, "streaming");
        let after_delete = db.delete_thread(&side.id).expect("delete side");
        assert_eq!(
            after_delete.last_message_preview.as_deref(),
            Some("Message 5")
        );
        assert_eq!(
            db.list_threads(&minion.id)
                .expect("list after delete")
                .len(),
            1
        );
    }

    #[test]
    fn failed_reply_insert_rolls_back_the_whole_turn() {
        let db = Database::open_in_memory().unwrap();
        let minion = db
            .hire_transaction(|tx| tx.insert_minion("Kip", "ceo", "kip", "sky", "kip", 1000, None, None, None))
            .unwrap();
        let main = db.list_threads(&minion.id).unwrap().remove(0);
        db.lock_conn()
            .unwrap()
            .execute_batch(
                "CREATE TRIGGER reject_reply BEFORE INSERT ON messages WHEN NEW.role = 'assistant'
             BEGIN SELECT RAISE(ABORT, 'test failure'); END;",
            )
            .unwrap();
        assert!(db.begin_turn(&main.id, "Hello", "codex", None).is_err());
        assert!(db
            .list_messages(&main.id, 10, None)
            .unwrap()
            .messages
            .is_empty());
        assert!(db
            .get_minion(&minion.id)
            .unwrap()
            .last_message_preview
            .is_none());
    }

    #[test]
    fn settings_crud_round_trip() {
        let db = Database::open_in_memory().expect("open db");
        assert_eq!(db.schema_version().expect("version"), LATEST_SCHEMA_VERSION);
        assert_eq!(db.get_setting("theme").expect("get missing"), None);

        db.set_setting("theme", "dark").expect("set theme");
        assert_eq!(
            db.get_setting("theme").expect("get theme"),
            Some("dark".to_string())
        );

        db.set_setting("theme", "light").expect("update theme");
        assert_eq!(
            db.get_setting("theme").expect("get updated"),
            Some("light".to_string())
        );
    }

    #[test]
    fn file_database_persists_across_reopen() {
        let unique = SystemTime::now()
            .duration_since(UNIX_EPOCH)
            .expect("time")
            .as_nanos();
        let dir = std::env::temp_dir().join(format!("mbots-db-test-{unique}"));
        let db_path = dir.join("mbots.db");

        {
            let db = Database::open(&db_path).expect("open file db");
            db.set_setting("theme", "system").expect("save theme");
        }

        {
            let db = Database::open(&db_path).expect("reopen file db");
            assert_eq!(db.schema_version().expect("version"), LATEST_SCHEMA_VERSION);
            assert_eq!(
                db.get_setting("theme").expect("reload theme"),
                Some("system".to_string())
            );
        }

        let _ = std::fs::remove_dir_all(&dir);
    }
}
