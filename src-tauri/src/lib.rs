mod db;

use db::Database;
use std::path::Path;
use std::sync::Mutex;
use std::time::Instant;
use tauri::Manager;

struct StartupState {
    started_at: Instant,
    recorded_ms: Mutex<Option<u64>>,
}

impl StartupState {
    fn new(started_at: Instant) -> Self {
        Self {
            started_at,
            recorded_ms: Mutex::new(None),
        }
    }

    fn record_once(&self) -> Result<(u64, bool), String> {
        let mut guard = self
            .recorded_ms
            .lock()
            .map_err(|_| "startup state mutex poisoned".to_string())?;
        if let Some(ms) = *guard {
            return Ok((ms, false));
        }
        let elapsed = self.started_at.elapsed().as_millis() as u64;
        *guard = Some(elapsed);
        Ok((elapsed, true))
    }
}

fn write_perf_output(path: &Path, startup_ms: u64) -> Result<(), String> {
    if let Some(parent) = path.parent() {
        if !parent.as_os_str().is_empty() {
            std::fs::create_dir_all(parent)
                .map_err(|e| format!("failed to create perf output directory: {e}"))?;
        }
    }
    let payload = format!("{}\n", serde_json::json!({ "startup_ms": startup_ms }));
    std::fs::write(path, payload).map_err(|e| format!("failed to write perf output: {e}"))
}

#[tauri::command]
fn report_ready(
    app: tauri::AppHandle,
    state: tauri::State<'_, StartupState>,
) -> Result<u64, String> {
    let (startup_ms, first_call) = state.record_once()?;

    if first_call {
        if let Ok(perf_path) = std::env::var("MBOTS_PERF_OUT") {
            let trimmed = perf_path.trim();
            if !trimmed.is_empty() {
                write_perf_output(Path::new(trimmed), startup_ms)?;
            }
        }
        if std::env::var("MBOTS_PERF_EXIT").as_deref() == Ok("1") {
            app.exit(0);
        }
    }

    Ok(startup_ms)
}

#[tauri::command]
fn get_setting(key: String, db: tauri::State<'_, Database>) -> Result<Option<String>, String> {
    db.get_setting(&key)
}

#[tauri::command]
fn set_setting(
    key: String,
    value: String,
    db: tauri::State<'_, Database>,
) -> Result<(), String> {
    db.set_setting(&key, &value)
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run(started_at: Instant) {
    tauri::Builder::default()
        .manage(StartupState::new(started_at))
        .setup(|app| {
            let app_data_dir = app
                .path()
                .app_data_dir()
                .map_err(|e| format!("failed to resolve app data dir: {e}"))?;
            std::fs::create_dir_all(&app_data_dir)
                .map_err(|e| format!("failed to create app data dir: {e}"))?;

            let db_path = app_data_dir.join("mbots.db");
            let database = Database::open(&db_path)?;
            app.manage(database);

            if let Ok(home_dir) = app.path().home_dir() {
                let minions_root = home_dir.join("MBots");
                if let Err(err) = std::fs::create_dir_all(&minions_root) {
                    eprintln!(
                        "warning: failed to create minions root {}: {err}",
                        minions_root.display()
                    );
                }
            }

            Ok(())
        })
        .invoke_handler(tauri::generate_handler![
            report_ready,
            get_setting,
            set_setting
        ])
        .run(tauri::generate_context!())
        .expect("error while running M Bots");
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::time::{SystemTime, UNIX_EPOCH};

    #[test]
    fn write_perf_output_creates_valid_json() {
        let unique = SystemTime::now()
            .duration_since(UNIX_EPOCH)
            .expect("time")
            .as_nanos();
        let dir = std::env::temp_dir().join(format!("mbots-perf-test-{unique}"));
        let out_path = dir.join("nested").join("startup.json");

        write_perf_output(&out_path, 412).expect("write perf output");
        let raw = std::fs::read_to_string(&out_path).expect("read perf output");
        let parsed: serde_json::Value = serde_json::from_str(&raw).expect("valid json");
        assert_eq!(parsed["startup_ms"], 412);

        let _ = std::fs::remove_dir_all(&dir);
    }
}
