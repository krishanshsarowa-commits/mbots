mod db;
mod roles;
mod service;
mod workspace;

use db::{Database, Minion};
use roles::Role;
use serde::Deserialize;
use std::path::{Path, PathBuf};
use std::sync::Mutex;
use std::time::Instant;
use tauri::Manager;
use tauri_plugin_opener::OpenerExt;
use workspace::{MinionInstructions, WorkspaceRoot};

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

fn non_empty_env_path(key: &str) -> Option<PathBuf> {
    std::env::var(key)
        .ok()
        .map(|v| v.trim().to_string())
        .filter(|v| !v.is_empty())
        .map(PathBuf::from)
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

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
struct CreateRoleInput {
    name: String,
    purpose: String,
    instructions: String,
    tone: Option<String>,
}

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
struct UpdateRoleInput {
    id: String,
    name: String,
    purpose: String,
    instructions: String,
    tone: Option<String>,
}

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
struct CreateMinionInput {
    name: String,
    role_id: String,
    character_id: String,
    palette_id: String,
    instructions: Option<String>,
}

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
struct UpdateMinionInput {
    id: String,
    name: String,
    role_id: String,
    character_id: String,
    palette_id: String,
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

#[tauri::command]
fn list_roles(db: tauri::State<'_, Database>) -> Result<Vec<Role>, String> {
    db.list_roles()
}

#[tauri::command]
fn create_role(
    input: CreateRoleInput,
    db: tauri::State<'_, Database>,
) -> Result<Role, String> {
    let tone = input.tone.as_deref().unwrap_or("neutral");
    db.create_role(&input.name, &input.purpose, &input.instructions, tone)
}

#[tauri::command]
fn update_role(
    input: UpdateRoleInput,
    db: tauri::State<'_, Database>,
) -> Result<Role, String> {
    let tone = match input.tone.as_deref() {
        Some(t) => t.to_string(),
        None => db.get_role(&input.id)?.tone,
    };
    db.update_role(
        &input.id,
        &input.name,
        &input.purpose,
        &input.instructions,
        &tone,
    )
}

#[tauri::command]
fn reset_role(id: String, db: tauri::State<'_, Database>) -> Result<Role, String> {
    db.reset_role(&id)
}

#[tauri::command]
fn delete_role(id: String, db: tauri::State<'_, Database>) -> Result<(), String> {
    db.delete_role(&id)
}

#[tauri::command]
fn list_minions(db: tauri::State<'_, Database>) -> Result<Vec<Minion>, String> {
    db.list_minions()
}

#[tauri::command]
fn create_minion(
    input: CreateMinionInput,
    db: tauri::State<'_, Database>,
    workspace: tauri::State<'_, WorkspaceRoot>,
) -> Result<Minion, String> {
    service::create_minion_impl(
        &db,
        &workspace,
        &input.name,
        &input.role_id,
        &input.character_id,
        &input.palette_id,
        input.instructions.as_deref(),
    )
}

#[tauri::command]
fn update_minion(
    input: UpdateMinionInput,
    db: tauri::State<'_, Database>,
    workspace: tauri::State<'_, WorkspaceRoot>,
) -> Result<Minion, String> {
    service::update_minion_impl(
        &db,
        &workspace,
        &input.id,
        &input.name,
        &input.role_id,
        &input.character_id,
        &input.palette_id,
    )
}

#[tauri::command]
fn get_minion_instructions(
    id: String,
    db: tauri::State<'_, Database>,
    workspace: tauri::State<'_, WorkspaceRoot>,
) -> Result<MinionInstructions, String> {
    service::get_minion_instructions_impl(&db, &workspace, &id)
}

#[tauri::command]
fn set_minion_instructions(
    id: String,
    content: String,
    db: tauri::State<'_, Database>,
    workspace: tauri::State<'_, WorkspaceRoot>,
) -> Result<(), String> {
    service::set_minion_instructions_impl(&db, &workspace, &id, &content)
}

#[tauri::command]
fn set_minion_pinned(
    id: String,
    pinned: bool,
    db: tauri::State<'_, Database>,
) -> Result<Minion, String> {
    db.set_minion_pinned(&id, pinned)
}

#[tauri::command]
fn let_go_minion(
    id: String,
    db: tauri::State<'_, Database>,
    workspace: tauri::State<'_, WorkspaceRoot>,
) -> Result<(), String> {
    service::let_go_minion_impl(&db, &workspace, &id)?;
    Ok(())
}

#[tauri::command]
fn open_minion_folder(
    id: String,
    app: tauri::AppHandle,
    db: tauri::State<'_, Database>,
    workspace: tauri::State<'_, WorkspaceRoot>,
) -> Result<(), String> {
    let dir = service::resolve_minion_folder_for_open(&db, &workspace, &id)?;
    let raw_path = dir
        .to_str()
        .ok_or_else(|| "Workspace folder path contains invalid UTF-8.".to_string())?;
    // Strip Windows verbatim prefix (\\?\) from canonicalized paths for File Explorer compatibility.
    #[cfg(windows)]
    let open_target = raw_path.strip_prefix(r"\\?\").unwrap_or(raw_path);
    #[cfg(not(windows))]
    let open_target = raw_path;

    app.opener()
        .open_path(open_target, None::<&str>)
        .map_err(|e| format!("Failed to open workspace folder: {e}"))
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run(started_at: Instant) {
    tauri::Builder::default()
        .plugin(tauri_plugin_opener::init())
        .manage(StartupState::new(started_at))
        .setup(|app| {
            let data_dir_override = non_empty_env_path("MBOTS_DATA_DIR");
            let minions_root_override = non_empty_env_path("MBOTS_MINIONS_ROOT");

            let app_data_dir = match &data_dir_override {
                Some(dir) => dir.clone(),
                None => app
                    .path()
                    .app_data_dir()
                    .map_err(|e| format!("failed to resolve app data dir: {e}"))?,
            };
            std::fs::create_dir_all(&app_data_dir)
                .map_err(|e| format!("failed to create app data dir: {e}"))?;

            let db_path = app_data_dir.join("mbots.db");
            let database = Database::open(&db_path)?;

            let minions_root_path = match &minions_root_override {
                Some(dir) => dir.clone(),
                None => app
                    .path()
                    .home_dir()
                    .map_err(|e| format!("failed to resolve home dir: {e}"))?
                    .join("MBots"),
            };
            let workspace_root = WorkspaceRoot::new(minions_root_path)?;

            // Dev/perf seeding is only allowed when isolated temp overrides are explicitly set.
            if data_dir_override.is_some() && minions_root_override.is_some() {
                if let Ok(raw) = std::env::var("MBOTS_DEV_SEED_MINIONS") {
                    if let Ok(count) = raw.trim().parse::<usize>() {
                        if count > 0 {
                            service::seed_dev_minions(&database, &workspace_root, count)?;
                        }
                    }
                }
            }

            app.manage(database);
            app.manage(workspace_root);

            Ok(())
        })
        .invoke_handler(tauri::generate_handler![
            report_ready,
            get_setting,
            set_setting,
            list_roles,
            create_role,
            update_role,
            reset_role,
            delete_role,
            list_minions,
            create_minion,
            update_minion,
            get_minion_instructions,
            set_minion_instructions,
            set_minion_pinned,
            let_go_minion,
            open_minion_folder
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
