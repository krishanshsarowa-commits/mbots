use rusqlite::{params, Connection, OptionalExtension};
use std::path::Path;
use std::sync::Mutex;

pub const LATEST_SCHEMA_VERSION: u32 = 1;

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
        let conn = self
            .conn
            .lock()
            .map_err(|_| "database mutex poisoned".to_string())?;
        read_user_version(&conn).map_err(|e| format!("failed to read user_version: {e}"))
    }

    pub fn get_setting(&self, key: &str) -> Result<Option<String>, String> {
        let conn = self
            .conn
            .lock()
            .map_err(|_| "database mutex poisoned".to_string())?;
        conn.query_row(
            "SELECT value FROM settings WHERE key = ?1",
            params![key],
            |row| row.get::<_, String>(0),
        )
        .optional()
        .map_err(|e| format!("failed to read setting '{key}': {e}"))
    }

    pub fn set_setting(&self, key: &str, value: &str) -> Result<(), String> {
        let conn = self
            .conn
            .lock()
            .map_err(|_| "database mutex poisoned".to_string())?;
        conn.execute(
            "INSERT INTO settings (key, value) VALUES (?1, ?2)
             ON CONFLICT(key) DO UPDATE SET value = excluded.value",
            params![key, value],
        )
        .map_err(|e| format!("failed to write setting '{key}': {e}"))?;
        Ok(())
    }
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

    debug_assert_eq!(version, LATEST_SCHEMA_VERSION);
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::time::{SystemTime, UNIX_EPOCH};

    #[test]
    fn fresh_database_migrates_to_latest_version() {
        let mut conn = Connection::open_in_memory().expect("open memory db");
        assert_eq!(read_user_version(&conn).expect("initial version"), 0);

        run_migrations(&mut conn).expect("run migrations");
        assert_eq!(
            read_user_version(&conn).expect("migrated version"),
            LATEST_SCHEMA_VERSION
        );

        // Running migrations again is a safe no-op.
        run_migrations(&mut conn).expect("rerun migrations");
        assert_eq!(
            read_user_version(&conn).expect("still latest"),
            LATEST_SCHEMA_VERSION
        );
    }

    #[test]
    fn settings_crud_round_trip() {
        let db = Database::open_in_memory().expect("open db");
        assert_eq!(db.schema_version().expect("version"), 1);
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
            assert_eq!(db.schema_version().expect("version"), 1);
            assert_eq!(
                db.get_setting("theme").expect("reload theme"),
                Some("system".to_string())
            );
        }

        let _ = std::fs::remove_dir_all(&dir);
    }
}
