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

pub const LATEST_SCHEMA_VERSION: u32 = 2;
pub const MAX_PINNED_MINIONS: i64 = 3;
pub const PIN_LIMIT_ERROR: &str = "You can pin up to 3 minions. Unpin one first.";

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
    pub created_at: i64,
    pub updated_at: i64,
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

pub struct Database {
    conn: Mutex<Connection>,
}

impl Database {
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
        let (name, purpose, instructions, tone) =
            validate_role_fields(name, purpose, instructions, tone)?;
        let conn = self.lock_conn()?;
        let now = now_unix_ms();
        let id = generate_id();
        let next_sort: i64 = conn
            .query_row(
                "SELECT COALESCE(MAX(sort), 0) + 1 FROM roles",
                [],
                |row| row.get(0),
            )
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
        let mut stmt = conn
            .prepare(
                "SELECT id, name, role_id, character_id, palette_id, folder, pinned_at, created_at, updated_at
                 FROM minions
                 ORDER BY created_at DESC, rowid DESC",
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

    pub fn get_minion(&self, id: &str) -> Result<Minion, String> {
        let conn = self.lock_conn()?;
        get_minion_with_conn(&conn, id)
    }

    pub fn minion_count(&self) -> Result<i64, String> {
        let conn = self.lock_conn()?;
        conn.query_row("SELECT COUNT(*) FROM minions", [], |row| row.get(0))
            .map_err(|e| format!("Failed to count minions: {e}"))
    }

    pub fn list_minion_folders(&self) -> Result<HashSet<String>, String> {
        let conn = self.lock_conn()?;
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

    pub fn insert_minion(
        &self,
        name: &str,
        role_id: &str,
        character_id: &str,
        palette_id: &str,
        folder: &str,
        created_at: i64,
    ) -> Result<Minion, String> {
        let (name, character_id, palette_id) =
            validate_minion_fields(name, character_id, palette_id)?;
        let conn = self.lock_conn()?;
        // Ensure role exists
        let _ = get_role_with_conn(&conn, role_id)?;

        let id = generate_id();
        conn.execute(
            "INSERT INTO minions (id, name, role_id, character_id, palette_id, folder, pinned_at, created_at, updated_at)
             VALUES (?1, ?2, ?3, ?4, ?5, ?6, NULL, ?7, ?7)",
            params![id, name, role_id, character_id, palette_id, folder, created_at],
        )
        .map_err(|e| format!("Failed to save minion: {e}"))?;

        Ok(Minion {
            id,
            name,
            role_id: role_id.to_string(),
            character_id,
            palette_id,
            folder: folder.to_string(),
            pinned_at: None,
            created_at,
            updated_at: created_at,
        })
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
            created_at: existing.created_at,
            updated_at: now,
        })
    }

    pub fn set_minion_pinned(&self, id: &str, pinned: bool) -> Result<Minion, String> {
        let conn = self.lock_conn()?;
        let existing = get_minion_with_conn(&conn, id)?;
        let now = now_unix_ms();

        let next_pinned_at = if pinned {
            if existing.pinned_at.is_some() {
                return Ok(existing);
            }
            let pinned_count: i64 = conn
                .query_row(
                    "SELECT COUNT(*) FROM minions WHERE pinned_at IS NOT NULL",
                    [],
                    |row| row.get(0),
                )
                .map_err(|e| format!("Failed to count pinned minions: {e}"))?;
            if pinned_count >= MAX_PINNED_MINIONS {
                return Err(PIN_LIMIT_ERROR.to_string());
            }
            Some(now)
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

    pub fn delete_minion(&self, id: &str) -> Result<Minion, String> {
        let conn = self.lock_conn()?;
        let existing = get_minion_with_conn(&conn, id)?;
        conn.execute("DELETE FROM minions WHERE id = ?1", params![id])
            .map_err(|e| format!("Failed to remove minion from database: {e}"))?;
        Ok(existing)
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
        created_at: row.get(7)?,
        updated_at: row.get(8)?,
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
        "SELECT id, name, role_id, character_id, palette_id, folder, pinned_at, created_at, updated_at
         FROM minions
         WHERE id = ?1",
        params![id],
        map_minion_row,
    )
    .optional()
    .map_err(|e| format!("Failed to load minion '{id}': {e}"))?
    .ok_or_else(|| format!("Minion '{id}' was not found."))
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

    debug_assert_eq!(version, LATEST_SCHEMA_VERSION);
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

        // Opening via Database::open upgrades 1 -> 2 cleanly
        {
            let db = Database::open(&db_path).expect("upgrade db");
            assert_eq!(db.schema_version().expect("version"), 2);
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
