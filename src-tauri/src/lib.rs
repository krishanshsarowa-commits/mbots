mod architect;
mod cli;
mod db;
mod roles;
mod service;
mod team;
mod workspace;

use architect::{
    ArchitectProposal, ArchitectProposalInput, HireArchitectTeamInput, HireArchitectTeamResult,
    ARCHITECT_RUN_KEY,
};

use cli::{
    detect_providers, ChatRuntime, CliProviderStatus, ParsedCliEvent,
};
use db::{
    Channel, ChannelMessage, ChannelMessagePage, ChatMessage, Database, DelegationRecord,
    MessagePage, Minion, Thread, ToolEvent,
};
use team::{
    pick_initial_channel_responders, resolve_minion_provider_and_model, run_channel_turn,
    run_manager_turn_with_delegation, CHANNEL_EVENT_NAME, TEAM_DELEGATION_EVENT_NAME,
};
use roles::Role;
use serde::{Deserialize, Serialize};
use std::path::{Path, PathBuf};
use std::sync::{Arc, Mutex};
use std::thread;
use std::time::Instant;
use tauri::{Emitter, Manager};
use tauri_plugin_opener::OpenerExt;
use workspace::{MinionInstructions, RunLogEntry, WorkspaceRoot};

const CHAT_EVENT_NAME: &str = "chat:event";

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

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
struct SendMessageAck {
    user_message: ChatMessage,
    assistant_message: ChatMessage,
    provider_id: String,
    model_id: Option<String>,
}

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
struct CreateChannelInput {
    name: String,
    description: Option<String>,
    member_ids: Vec<String>,
}

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
struct UpdateChannelInput {
    id: String,
    name: String,
    description: Option<String>,
    member_ids: Vec<String>,
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
struct SendChannelMessageAck {
    user_message: ChannelMessage,
    target_minion_ids: Vec<String>,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
struct ChatStreamEvent {
    kind: String, // "delta" | "thinking" | "tool" | "done" | "error"
    thread_id: String,
    minion_id: String,
    message_id: String,
    delta: Option<String>,
    tool_event: Option<ToolEvent>,
    message: Option<ChatMessage>,
    error: Option<String>,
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
fn get_setting(key: String, db: tauri::State<'_, Arc<Database>>) -> Result<Option<String>, String> {
    db.get_setting(&key)
}

#[tauri::command]
fn set_setting(
    key: String,
    value: String,
    db: tauri::State<'_, Arc<Database>>,
) -> Result<(), String> {
    if key.starts_with("default_model:") {
        db::validate_optional_model(Some(&value))?;
    }
    db.set_setting(&key, &value)
}

#[tauri::command]
fn list_roles(db: tauri::State<'_, Arc<Database>>) -> Result<Vec<Role>, String> {
    db.list_roles()
}

#[tauri::command]
fn create_role(
    input: CreateRoleInput,
    db: tauri::State<'_, Arc<Database>>,
) -> Result<Role, String> {
    let tone = input.tone.as_deref().unwrap_or("neutral");
    db.create_role(&input.name, &input.purpose, &input.instructions, tone)
}

#[tauri::command]
fn update_role(
    input: UpdateRoleInput,
    db: tauri::State<'_, Arc<Database>>,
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
fn reset_role(id: String, db: tauri::State<'_, Arc<Database>>) -> Result<Role, String> {
    db.reset_role(&id)
}

#[tauri::command]
fn delete_role(id: String, db: tauri::State<'_, Arc<Database>>) -> Result<(), String> {
    db.delete_role(&id)
}

#[tauri::command]
fn list_minions(db: tauri::State<'_, Arc<Database>>) -> Result<Vec<Minion>, String> {
    db.list_minions()
}

#[tauri::command]
fn create_minion(
    input: CreateMinionInput,
    db: tauri::State<'_, Arc<Database>>,
    workspace: tauri::State<'_, Arc<WorkspaceRoot>>,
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
    db: tauri::State<'_, Arc<Database>>,
    workspace: tauri::State<'_, Arc<WorkspaceRoot>>,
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
fn set_minion_permission(
    id: String,
    permission_level: String,
    db: tauri::State<'_, Arc<Database>>,
) -> Result<Minion, String> {
    db.set_minion_permission(&id, &permission_level)
}

#[tauri::command]
fn set_minion_provider(
    id: String,
    provider_id: Option<String>,
    model_id: Option<String>,
    db: tauri::State<'_, Arc<Database>>,
) -> Result<Minion, String> {
    db.set_minion_provider(&id, provider_id.as_deref(), model_id.as_deref())
}

#[tauri::command]
fn get_minion_instructions(
    id: String,
    db: tauri::State<'_, Arc<Database>>,
    workspace: tauri::State<'_, Arc<WorkspaceRoot>>,
) -> Result<MinionInstructions, String> {
    service::get_minion_instructions_impl(&db, &workspace, &id)
}

#[tauri::command]
fn set_minion_instructions(
    id: String,
    content: String,
    db: tauri::State<'_, Arc<Database>>,
    workspace: tauri::State<'_, Arc<WorkspaceRoot>>,
) -> Result<(), String> {
    service::set_minion_instructions_impl(&db, &workspace, &id, &content)
}

#[tauri::command]
fn get_minion_memory(
    id: String,
    db: tauri::State<'_, Arc<Database>>,
    workspace: tauri::State<'_, Arc<WorkspaceRoot>>,
) -> Result<String, String> {
    service::get_minion_memory_impl(&db, &workspace, &id)
}

#[tauri::command]
fn set_minion_memory(
    id: String,
    content: String,
    db: tauri::State<'_, Arc<Database>>,
    workspace: tauri::State<'_, Arc<WorkspaceRoot>>,
) -> Result<(), String> {
    service::set_minion_memory_impl(&db, &workspace, &id, &content)
}

#[tauri::command]
fn get_minion_run_log(
    id: String,
    db: tauri::State<'_, Arc<Database>>,
    workspace: tauri::State<'_, Arc<WorkspaceRoot>>,
) -> Result<String, String> {
    service::get_minion_run_log_impl(&db, &workspace, &id)
}

#[tauri::command]
fn set_minion_pinned(
    id: String,
    pinned: bool,
    db: tauri::State<'_, Arc<Database>>,
) -> Result<Minion, String> {
    db.set_minion_pinned(&id, pinned)
}

fn team_error(message: String) -> String {
    // Only pass known validation feedback through the command boundary.
    if [
        "Channel name",
        "Channel topic",
        "Keep the channel",
        "Channel was not found.",
        "A minion cannot",
        "That would create",
        "Check your team",
        "Add at least",
        "Keep at least",
        "Open AI Providers",
        "Choose a connected",
    ]
    .iter()
    .any(|prefix| message.starts_with(prefix))
    {
        message
    } else {
        "Could not update your team. Check your selections and try again.".into()
    }
}

#[tauri::command]
fn set_minion_manager(
    minion_id: String,
    manager_id: Option<String>,
    db: tauri::State<'_, Arc<Database>>,
) -> Result<Minion, String> {
    db.set_minion_manager(&minion_id, manager_id.as_deref())
        .map_err(team_error)
}

#[tauri::command]
fn auto_organize_team(db: tauri::State<'_, Arc<Database>>) -> Result<Vec<Minion>, String> {
    db.auto_organize_team().map_err(team_error)
}

#[tauri::command]
fn list_thread_delegations(
    thread_id: String,
    message_ids: Vec<String>,
    db: tauri::State<'_, Arc<Database>>,
) -> Result<Vec<DelegationRecord>, String> {
    db.list_thread_delegations(&thread_id, &message_ids)
        .map_err(team_error)
}

#[tauri::command]
fn list_channels(db: tauri::State<'_, Arc<Database>>) -> Result<Vec<Channel>, String> {
    db.list_channels().map_err(team_error)
}

#[tauri::command]
fn create_channel(
    input: CreateChannelInput,
    db: tauri::State<'_, Arc<Database>>,
) -> Result<Channel, String> {
    db.create_channel(
        &input.name,
        input.description.as_deref().unwrap_or(""),
        &input.member_ids,
    )
    .map_err(team_error)
}

#[tauri::command]
fn update_channel(
    input: UpdateChannelInput,
    runtime: tauri::State<'_, Arc<ChatRuntime>>,
    db: tauri::State<'_, Arc<Database>>,
) -> Result<Channel, String> {
    let before = db.get_channel(&input.id).map_err(team_error)?;
    let updated = db
        .update_channel(
            &input.id,
            &input.name,
            input.description.as_deref().unwrap_or(""),
            &input.member_ids,
        )
        .map_err(team_error)?;
    if before
        .member_ids
        .iter()
        .any(|id| !updated.member_ids.contains(id))
    {
        runtime.cancel_thread(&format!("channel:{}", input.id));
    }
    Ok(updated)
}

#[tauri::command]
fn delete_channel(
    id: String,
    db: tauri::State<'_, Arc<Database>>,
    runtime: tauri::State<'_, Arc<ChatRuntime>>,
) -> Result<(), String> {
    runtime.cancel_thread(&format!("channel:{id}"));
    db.delete_channel(&id).map_err(team_error)
}

#[tauri::command]
fn list_channel_messages(
    channel_id: String,
    limit: Option<usize>,
    before_id: Option<String>,
    db: tauri::State<'_, Arc<Database>>,
) -> Result<ChannelMessagePage, String> {
    db.list_channel_messages(&channel_id, limit.unwrap_or(50), before_id.as_deref())
        .map_err(team_error)
}

#[tauri::command]
fn stop_channel_generation(
    channel_id: String,
    runtime: tauri::State<'_, Arc<ChatRuntime>>,
) -> Result<bool, String> {
    Ok(runtime.cancel_thread(&format!("channel:{channel_id}")))
}

#[tauri::command]
fn send_channel_message(
    channel_id: String,
    content: String,
    detected_default: Option<String>,
    app: tauri::AppHandle,
    db: tauri::State<'_, Arc<Database>>,
    workspace: tauri::State<'_, Arc<WorkspaceRoot>>,
    runtime: tauri::State<'_, Arc<ChatRuntime>>,
) -> Result<SendChannelMessageAck, String> {
    let trimmed = content.trim();
    if trimmed.len() > 128 * 1024 || trimmed.contains('\0') {
        return Err("Shorten your message and remove unusual characters.".into());
    }
    if trimmed.is_empty() {
        return Err("Please write a message first.".to_string());
    }
    let channel = db.get_channel(&channel_id).map_err(team_error)?;
    let all_minions = db.list_minions().map_err(team_error)?;
    let members: Vec<Minion> = channel
        .member_ids
        .iter()
        .filter_map(|mid| all_minions.iter().find(|m| &m.id == mid).cloned())
        .collect();
    if members.is_empty() {
        return Err("Add at least one teammate to this channel first.".to_string());
    }

    let reservation = runtime
        .inner()
        .reserve(&format!("channel:{channel_id}"))
        .map_err(|_| "Teammates are still replying in this channel.".to_string())?;
    let initial = pick_initial_channel_responders(trimmed, &members);
    let target_minion_ids: Vec<String> = initial.iter().map(|m| m.id.clone()).collect();
    let user_message = db
        .insert_channel_user_message(&channel_id, trimmed)
        .map_err(team_error)?;

    let db_arc = Arc::clone(db.inner());
    let ws_arc = Arc::clone(workspace.inner());
    let app_handle = app.clone();
    let user_msg_clone = user_message.clone();

    thread::spawn(move || {
        run_channel_turn(
            &db_arc,
            &ws_arc,
            &reservation,
            &channel,
            &user_msg_clone,
            &members,
            detected_default.as_deref(),
            &|ev| {
                let _ = app_handle.emit(CHANNEL_EVENT_NAME, ev);
            },
        );
    });

    Ok(SendChannelMessageAck {
        user_message,
        target_minion_ids,
    })
}

#[tauri::command]
fn let_go_minion(
    id: String,
    db: tauri::State<'_, Arc<Database>>,
    workspace: tauri::State<'_, Arc<WorkspaceRoot>>,
    runtime: tauri::State<'_, Arc<ChatRuntime>>,
) -> Result<(), String> {
    if let Ok(threads) = db.list_threads(&id) {
        for thread in threads {
            runtime.cancel_thread(&thread.id);
        }
    }
    // Stop current work, then catch any tasks registered while moving the folder.
    runtime.cancel_teammate(&id);
    service::let_go_minion_impl(&db, &workspace, &id)?;
    runtime.cancel_teammate(&id);
    Ok(())
}

#[tauri::command]
fn open_minion_folder(
    id: String,
    app: tauri::AppHandle,
    db: tauri::State<'_, Arc<Database>>,
    workspace: tauri::State<'_, Arc<WorkspaceRoot>>,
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

// ---- Providers & Chat Commands ----

#[tauri::command]
async fn detect_cli_providers(
    runtime: tauri::State<'_, Arc<ChatRuntime>>,
) -> Result<Vec<CliProviderStatus>, String> {
    let runtime = runtime.inner().clone();
    tauri::async_runtime::spawn_blocking(move || detect_providers(&runtime))
        .await
        .map_err(|e| format!("Failed to detect installed AI providers: {e}"))
}

#[tauri::command]
fn list_threads(
    minion_id: String,
    db: tauri::State<'_, Arc<Database>>,
) -> Result<Vec<Thread>, String> {
    db.list_threads(&minion_id)
}

#[tauri::command]
fn create_thread(
    minion_id: String,
    title: String,
    db: tauri::State<'_, Arc<Database>>,
) -> Result<Thread, String> {
    db.create_thread(&minion_id, &title)
}

#[tauri::command]
fn rename_thread(
    thread_id: String,
    title: String,
    db: tauri::State<'_, Arc<Database>>,
) -> Result<Thread, String> {
    db.rename_thread(&thread_id, &title)
}

#[tauri::command]
fn delete_thread(
    thread_id: String,
    db: tauri::State<'_, Arc<Database>>,
    runtime: tauri::State<'_, Arc<ChatRuntime>>,
) -> Result<Minion, String> {
    if db.get_thread(&thread_id)?.is_main {
        return Err("The Main chat cannot be deleted.".into());
    }
    runtime.cancel_thread(&thread_id);
    db.delete_thread(&thread_id)
}

#[tauri::command]
fn list_messages(
    thread_id: String,
    limit: Option<usize>,
    before_id: Option<String>,
    db: tauri::State<'_, Arc<Database>>,
) -> Result<MessagePage, String> {
    db.list_messages(&thread_id, limit.unwrap_or(50), before_id.as_deref())
}

#[tauri::command]
fn stop_generation(
    thread_id: String,
    runtime: tauri::State<'_, Arc<ChatRuntime>>,
) -> Result<bool, String> {
    Ok(runtime.cancel_thread(&thread_id))
}

#[tauri::command]
async fn propose_architect_team(
    input: ArchitectProposalInput,
    db: tauri::State<'_, Arc<Database>>,
    runtime: tauri::State<'_, Arc<ChatRuntime>>,
) -> Result<ArchitectProposal, String> {
    let db_arc = Arc::clone(db.inner());
    // Register before scheduling any blocking work so Cancel also covers a queued task.
    let reservation = runtime.inner().reserve(ARCHITECT_RUN_KEY)
        .map_err(|_| "The Architect is still finishing up. Please try again.")?;
    tauri::async_runtime::spawn_blocking(move || {
        architect::propose_architect_team_impl(&db_arc, &reservation, &input)
    })
    .await
    .map_err(|_| "Could not prepare your team. Please try again.")?
}

#[tauri::command]
fn cancel_architect_proposal(runtime: tauri::State<'_, Arc<ChatRuntime>>) -> Result<bool, String> {
    Ok(runtime.cancel_thread(ARCHITECT_RUN_KEY))
}

#[tauri::command]
async fn hire_architect_team(
    input: HireArchitectTeamInput,
    db: tauri::State<'_, Arc<Database>>,
    workspace: tauri::State<'_, Arc<WorkspaceRoot>>,
) -> Result<HireArchitectTeamResult, String> {
    let db = Arc::clone(db.inner());
    let workspace = Arc::clone(workspace.inner());
    tauri::async_runtime::spawn_blocking(move || {
        architect::hire_architect_team_impl(&db, &workspace, &input)
    }).await.map_err(|_| "Could not hire your team. Please try again.")?
        .map_err(|_| "Could not save your team. Check the names and available space, then try again.".into())
}

#[tauri::command]
fn send_message(
    thread_id: String,
    content: String,
    detected_default: Option<String>,
    app: tauri::AppHandle,
    db: tauri::State<'_, Arc<Database>>,
    workspace: tauri::State<'_, Arc<WorkspaceRoot>>,
    runtime: tauri::State<'_, Arc<ChatRuntime>>,
) -> Result<SendMessageAck, String> {
    let trimmed = content.trim();
    if trimmed.len() > 128 * 1024 || trimmed.contains('\0') {
        return Err("Shorten your message and remove unusual characters.".into());
    }
    if trimmed.is_empty() {
        return Err("Please write a message first.".to_string());
    }
    let reservation = runtime.inner().reserve(&thread_id)?;
    let thread_record = db.get_thread(&thread_id).map_err(team_error)?;
    let minion = db
        .get_minion(&thread_record.minion_id)
        .map_err(team_error)?;
    let (provider, model) =
        resolve_minion_provider_and_model(&db, &minion, detected_default.as_deref())
            .map_err(team_error)?;
    let (workspace_dir, agents_md, memory_md) =
        service::read_minion_grounding_impl(&db, &workspace, &minion.id)
            .map_err(|_| "Could not open this teammate’s work. Please try again.")?;

    let resume_session_id = if thread_record.cli_provider.as_deref() == Some(provider.as_str()) {
        thread_record.cli_session_id.clone()
    } else {
        None
    };

    let (user_message, assistant_message) = db
        .begin_turn(&thread_id, trimmed, provider.as_str(), model.as_deref())
        .map_err(|_| "Could not save your message. Check available space and try again.")?;

    let db_arc = Arc::clone(db.inner());
    let ws_arc = Arc::clone(workspace.inner());
    let app_handle = app.clone();

    let minion_id = minion.id.clone();
    let thread_title = thread_record.title.clone();
    let assistant_id = assistant_message.id.clone();
    let prompt_text = trimmed.to_string();
    let model_clone = model.clone();

    thread::spawn(move || {
        let outcome_res = run_manager_turn_with_delegation(
            &db_arc,
            &ws_arc,
            &reservation,
            &thread_id,
            &assistant_id,
            &minion,
            provider,
            model_clone.as_deref(),
            detected_default.as_deref(),
            workspace_dir,
            agents_md,
            memory_md,
            &prompt_text,
            resume_session_id,
            &|ev| match ev {
                ParsedCliEvent::SessionId(sid) => {
                    let _ =
                        db_arc.update_thread_session(&thread_id, Some(provider.as_str()), Some(&sid));
                }
                ParsedCliEvent::TextDelta(delta) => {
                    let _ = app_handle.emit(
                        CHAT_EVENT_NAME,
                        ChatStreamEvent {
                            kind: "delta".into(),
                            thread_id: thread_id.clone(),
                            minion_id: minion_id.clone(),
                            message_id: assistant_id.clone(),
                            delta: Some(delta),
                            tool_event: None,
                            message: None,
                            error: None,
                        },
                    );
                }
                ParsedCliEvent::TextSnapshot(delta) => {
                    let _ = app_handle.emit(
                        CHAT_EVENT_NAME,
                        ChatStreamEvent {
                            kind: "snapshot".into(),
                            thread_id: thread_id.clone(),
                            minion_id: minion_id.clone(),
                            message_id: assistant_id.clone(),
                            delta: Some(delta),
                            tool_event: None,
                            message: None,
                            error: None,
                        },
                    );
                }
                ParsedCliEvent::ThinkingDelta(delta) => {
                    let _ = app_handle.emit(
                        CHAT_EVENT_NAME,
                        ChatStreamEvent {
                            kind: "thinking".to_string(),
                            thread_id: thread_id.clone(),
                            minion_id: minion_id.clone(),
                            message_id: assistant_id.clone(),
                            delta: Some(delta),
                            tool_event: None,
                            message: None,
                            error: None,
                        },
                    );
                }
                ParsedCliEvent::ToolUpdate(te) => {
                    let _ = app_handle.emit(
                        CHAT_EVENT_NAME,
                        ChatStreamEvent {
                            kind: "tool".to_string(),
                            thread_id: thread_id.clone(),
                            minion_id: minion_id.clone(),
                            message_id: assistant_id.clone(),
                            delta: None,
                            tool_event: Some(te),
                            message: None,
                            error: None,
                        },
                    );
                }
                ParsedCliEvent::Error(_) => {}
            },
            &|del_ev| {
                let _ = app_handle.emit(TEAM_DELEGATION_EVENT_NAME, del_ev);
            },
        );

        match outcome_res {
            Ok(outcome) => {
                if let Some(ref sid) = outcome.session_id {
                    let _ = db_arc.update_thread_session(
                        &thread_id,
                        Some(provider.as_str()),
                        Some(sid),
                    );
                }

                let finalized = db_arc.finalize_message(
                    &assistant_id,
                    &outcome.content,
                    outcome.thinking.as_deref(),
                    &outcome.tool_events,
                    &outcome.status,
                    Some(provider.as_str()),
                    model_clone.as_deref(),
                    outcome.error_text.as_deref(),
                );

                let summary = if !outcome.content.is_empty() {
                    outcome.content.clone()
                } else if let Some(ref err) = outcome.error_text {
                    format!("Error: {err}")
                } else {
                    format!("Turn {}", outcome.status)
                };
                let _ = service::append_minion_run_log_impl(
                    &db_arc,
                    &ws_arc,
                    &minion_id,
                    &RunLogEntry {
                        thread_title,
                        provider_label: provider.display_name().to_string(),
                        model: model_clone.clone(),
                        status: outcome.status.clone(),
                        user_prompt: prompt_text,
                        summary,
                    },
                );

                match finalized {
                    Ok(msg) => {
                        let kind = if msg.status == "error" { "error" } else { "done" };
                        let _ = app_handle.emit(
                            CHAT_EVENT_NAME,
                            ChatStreamEvent {
                                kind: kind.to_string(),
                                thread_id,
                                minion_id,
                                message_id: assistant_id,
                                delta: None,
                                tool_event: None,
                                error: msg.error_text.clone(),
                                message: Some(msg),
                            },
                        );
                    }
                    Err(_) => {
                        let err = "Could not save this reply. Check available space and try again."
                            .to_string();
                        let _ = app_handle.emit(
                            CHAT_EVENT_NAME,
                            ChatStreamEvent {
                                kind: "error".to_string(),
                                thread_id,
                                minion_id,
                                message_id: assistant_id,
                                delta: None,
                                tool_event: None,
                                message: None,
                                error: Some(err),
                            },
                        );
                    }
                }
            }
            Err(_) => {
                let err =
                    "Could not finish this reply. Check AI Providers and try again.".to_string();
                let finalized = db_arc.finalize_message(
                    &assistant_id,
                    "",
                    None,
                    &[],
                    "error",
                    Some(provider.as_str()),
                    model_clone.as_deref(),
                    Some(&err),
                );
                let _ = service::append_minion_run_log_impl(
                    &db_arc,
                    &ws_arc,
                    &minion_id,
                    &RunLogEntry {
                        thread_title,
                        provider_label: provider.display_name().to_string(),
                        model: model_clone,
                        status: "error".to_string(),
                        user_prompt: prompt_text,
                        summary: format!("Error: {err}"),
                    },
                );
                let _ = app_handle.emit(
                    CHAT_EVENT_NAME,
                    ChatStreamEvent {
                        kind: "error".to_string(),
                        thread_id,
                        minion_id,
                        message_id: assistant_id,
                        delta: None,
                        tool_event: None,
                        message: finalized.ok(),
                        error: Some(err),
                    },
                );
            }
        }
    });

    Ok(SendMessageAck {
        user_message,
        assistant_message,
        provider_id: provider.as_str().to_string(),
        model_id: model,
    })
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run(started_at: Instant) {
    let app = tauri::Builder::default()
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

            // One-time automatic migration from legacy B0/B1 identifier `com.mbots.app` -> `com.mbots.desktop`.
            if data_dir_override.is_none() {
                service::migrate_legacy_data_dir_if_needed(&app_data_dir)?;
            }

            std::fs::create_dir_all(&app_data_dir)
                .map_err(|e| format!("failed to create app data dir: {e}"))?;

            let db_path = app_data_dir.join("mbots.db");
            let database = Database::open(&db_path)?;
            database.mark_interrupted_streams_stopped()?;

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

            app.manage(Arc::new(database));
            app.manage(Arc::new(workspace_root));
            app.manage(Arc::new(ChatRuntime::new()));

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
            set_minion_permission,
            set_minion_provider,
            get_minion_instructions,
            set_minion_instructions,
            get_minion_memory,
            set_minion_memory,
            get_minion_run_log,
            set_minion_pinned,
            set_minion_manager,
            auto_organize_team,
            let_go_minion,
            open_minion_folder,
            detect_cli_providers,
            list_threads,
            create_thread,
            rename_thread,
            delete_thread,
            list_messages,
            list_thread_delegations,
            send_message,
            stop_generation,
            list_channels,
            create_channel,
            update_channel,
            delete_channel,
            list_channel_messages,
            send_channel_message,
            stop_channel_generation,
            propose_architect_team,
            cancel_architect_proposal,
            hire_architect_team
        ])
        .build(tauri::generate_context!())
        .expect("error while building M Bots");

    app.run(|app_handle, event| {
        if let tauri::RunEvent::Exit = event {
            if let Some(runtime) = app_handle.try_state::<Arc<ChatRuntime>>() {
                runtime.cancel_all();
            }
        }
    });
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
