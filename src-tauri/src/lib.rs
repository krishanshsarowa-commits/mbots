mod apps;
mod architect;
mod browser;
mod cdp;
mod cli;
mod crm;
mod crm_followups;
mod crm_reports;
mod db;
mod lan_crypto;
mod lan_service;
mod mobile_gateway;
mod muse;
mod muse_messengers;
mod muse_spaces;
mod muse_voice;
mod remote_jobs;
mod remote_routes;
mod workload;
mod library;
mod mcp_gateway;
mod roles;
mod routing;
mod scheduler;
mod secrets;
mod service;
mod team;
mod usage;
mod usage_dashboard;
mod workspace;

#[doc(hidden)]
pub use mobile_gateway::run_mobile_gateway_test_harness;

use browser::{
    BrowserManager, BrowserUiEvent, DetectedBrowser, MinionBrowserStatus, WorkflowReplayResult,
    BROWSER_EVENT_NAME,
};

use apps::{
    app_env_secret_key, app_headers_secret_key, composio_status, initiate_composio_oauth,
    parse_key_value_map, save_secret_map, test_and_discover_app, validate_http_url,
    validate_stdio_command, verify_composio_api_key, ComposioAppConfig, ComposioConfigStatus,
    McpHttpConfig, McpStdioConfig, StarterAppCatalogItem, COMPOSIO_API_KEY_SECRET,
    STARTER_BUSINESS_APPS,
};
use architect::{
    ArchitectProposal, ArchitectProposalInput, HireArchitectTeamInput, HireArchitectTeamResult,
    ARCHITECT_RUN_KEY,
};

use cli::{
    detect_provider_accounts as probe_provider_accounts, detect_providers,
    detect_single_account as probe_single_account, ensure_isolated_profile_dir,
    list_provider_capabilities as read_provider_capabilities, remove_isolated_profile_dir,
    sign_in_run_key, sign_out_account as run_sign_out_account,
    start_account_sign_in as run_start_account_sign_in,
    test_provider_account as run_test_provider_account, validate_live_binary_override,
    AccountSignInResult, AccountTestResult, ChatRuntime, CliProviderId, CliProviderStatus,
    ParsedCliEvent, ProviderAccountStatus, ProviderAccountsRoot, ProviderCapabilities,
};
use db::{
    sanitize_app_slug, system_account_id, ActionApproval, Automation, AutomationRun,
    BrowserWorkflow, BrowserWorkflowStep, Channel, ChannelMessage, ChannelMessagePage, ChatMessage,
    ConnectedApp, Database, DelegationRecord, MessagePage, Minion, MinionAppPermission,
    MinionBrowserSettings, ProviderAccount, SaveAutomationInput, Thread, ToolEvent,
    LOCAL_COMPUTER_ID,
};
use mcp_gateway::{ActionApprovalEvent, ApprovalBroker, ACTIONS_EVENT_NAME};
use scheduler::{
    build_calendar_range, build_morning_briefing, compute_next_run_at,
    get_autostart_status as read_autostart_status, reconcile_schedule_clock_changes,
    set_autostart_enabled as write_autostart_enabled, AutomationUiEvent, AutostartStatus,
    CalendarRangeSnapshot, MorningBriefingSnapshot, SchedulerContext, SchedulerRuntime,
    StarterAutomationTemplate, AUTOMATIONS_EVENT_NAME, STARTER_AUTOMATION_TEMPLATES,
};
use secrets::SecretStore;
use std::collections::BTreeMap;
use team::{
    pick_initial_channel_responders, run_channel_turn,
    run_manager_turn_with_delegation_tagged, should_resume_thread_session, ActionRuntimeHooks,
    UsageRunTag, CHANNEL_EVENT_NAME, TEAM_DELEGATION_EVENT_NAME,
};
use usage::{
    build_usage_overview, import_provider_history_for_account, now_ms,
    refresh_provider_quota_for_account, remove_imported_history_for_account, HistoryImportResult,
    RemoveImportedResult, UsageOverview,
};
use usage_dashboard::{
    resolve_usage_window, BudgetAlert, BudgetInput, BudgetPatch, BudgetProgress, DashboardQuery,
    UsageDashboard,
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
    #[serde(default)]
    choice: Option<db::BotChoice>,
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

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
struct ConnectComposioAppInput {
    toolkit: String,
    name: String,
    category: Option<String>,
    icon_key: Option<String>,
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
struct ConnectComposioAppResult {
    app: ConnectedApp,
    sign_in_opened: bool,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct DirectMcpAppInput {
    id: Option<String>,
    kind: String, // "mcp_http" | "mcp_stdio"
    name: String,
    category: Option<String>,
    icon_key: Option<String>,
    url: Option<String>,
    headers: Option<BTreeMap<String, String>>,
    command: Option<String>,
    args: Option<Vec<String>>,
    env: Option<BTreeMap<String, String>>,
    replace_secrets: Option<bool>,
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
    db: tauri::State<'_, Arc<Database>>,
    lan: tauri::State<'_, Arc<lan_service::LanRuntime>>,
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
        } else {
            db.budget_gate()
                .flush_after_ready(Arc::clone(db.inner()), app.clone());
            let lan_bg = Arc::clone(lan.inner());
            let _ = thread::Builder::new()
                .name("mbots-lan-autostart".to_string())
                .spawn(move || {
                    lan_bg.start_if_previously_enabled();
                });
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
    if key.starts_with("default_model:")
        || key.starts_with("backup_model:")
        || key.starts_with("backup_model_account:")
    {
        db::validate_optional_model(Some(&value))?;
    }
    if key == "auto_cost_preference" {
        let pref = db::AutoCostPreference::parse_str(&value)
            .ok_or_else(|| "Choose Balanced, Save cost, or Best quality.".to_string())?;
        db.set_auto_cost_preference(pref)?;
        return Ok(());
    }
    if key == "backup_provider" {
        let valid = db::validate_optional_provider(Some(&value))?;
        db.set_setting(&key, &value)?;
        let acct_val = valid.as_deref().map(system_account_id).unwrap_or_default();
        return db.set_setting("backup_provider_account_id", &acct_val);
    }
    if key == "default_provider" {
        let valid = db::validate_optional_provider(Some(&value))?;
        db.set_setting(&key, &value)?;
        if let Some(ref p) = valid {
            let sys_id = system_account_id(p);
            if db.get_provider_account(&sys_id).is_ok() {
                db.set_setting("default_provider_account_id", &sys_id)?;
            }
        }
        return Ok(());
    }
    if key == "default_provider_account_id" && !value.trim().is_empty() {
        db.set_default_provider_account(value.trim())?;
        return Ok(());
    }
    if key == "backup_provider_account_id" {
        let trimmed = value.trim();
        if trimmed.is_empty() {
            db.set_backup_provider_account(None, None)?;
        } else {
            let existing_model = db
                .get_setting(&format!("backup_model_account:{trimmed}"))
                .ok()
                .flatten();
            db.set_backup_provider_account(Some(trimmed), existing_model.as_deref())?;
        }
        return Ok(());
    }
    if let Some(provider_id) = key.strip_prefix("default_model:") {
        let clean_model = db::validate_optional_model(Some(&value))?;
        db.set_setting(&key, clean_model.as_deref().unwrap_or(""))?;
        let sys_id = system_account_id(provider_id);
        if let Ok(acct) = db.get_provider_account(&sys_id) {
            let _ = db.update_provider_account(
                &acct.id,
                &acct.name,
                clean_model.as_deref(),
                acct.binary_override.as_deref(),
            );
        }
        return Ok(());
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
    service::create_minion_with_choice_impl(
        &db,
        &workspace,
        &input.name,
        &input.role_id,
        &input.character_id,
        &input.palette_id,
        input.instructions.as_deref(),
        input.choice.as_ref(),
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
fn set_minion_provider_account(
    id: String,
    selection_mode: Option<db::ModelSelectionMode>,
    account_id: Option<String>,
    model_id: Option<String>,
    reasoning_effort: Option<db::ReasoningEffort>,
    db: tauri::State<'_, Arc<Database>>,
) -> Result<Minion, String> {
    db.set_minion_primary_choice(
        &id,
        selection_mode.unwrap_or(db::ModelSelectionMode::Fixed),
        account_id.as_deref(),
        model_id.as_deref(),
        reasoning_effort,
    )
}

#[tauri::command]
fn set_minion_backup_provider(
    id: String,
    backup_provider_id: Option<String>,
    backup_model_id: Option<String>,
    db: tauri::State<'_, Arc<Database>>,
) -> Result<Minion, String> {
    db.set_minion_backup_provider(
        &id,
        backup_provider_id.as_deref(),
        backup_model_id.as_deref(),
    )
}

#[tauri::command]
fn set_minion_backup_provider_account(
    id: String,
    backup_account_id: Option<String>,
    backup_model_id: Option<String>,
    db: tauri::State<'_, Arc<Database>>,
) -> Result<Minion, String> {
    db.set_minion_backup_provider_account(
        &id,
        backup_account_id.as_deref(),
        backup_model_id.as_deref(),
    )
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
        "Custom CLI path",
        "Choose a direct executable",
        "Select an account on this computer",
        "Check the account profile",
        "Refused to use a linked",
        "Codex isolated account",
        "All Auto-eligible",
        "No Auto-eligible",
        "Auto chooses",
        "Protected knowledge",
    ]
    .iter()
    .any(|prefix| message.starts_with(prefix))
        || message.contains("is disabled. Re-enable it")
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
    broker: tauri::State<'_, Arc<ApprovalBroker>>,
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
        let key = format!("channel:{}", input.id);
        runtime.cancel_thread(&key);
        broker.cancel_run(&key);
    }
    Ok(updated)
}

#[tauri::command]
fn delete_channel(
    id: String,
    db: tauri::State<'_, Arc<Database>>,
    runtime: tauri::State<'_, Arc<ChatRuntime>>,
    broker: tauri::State<'_, Arc<ApprovalBroker>>,
) -> Result<(), String> {
    let key = format!("channel:{id}");
    runtime.cancel_thread(&key);
    broker.cancel_run(&key);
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
    broker: tauri::State<'_, Arc<ApprovalBroker>>,
) -> Result<bool, String> {
    let key = format!("channel:{channel_id}");
    let stopped = runtime.cancel_thread(&key);
    broker.cancel_run(&key);
    Ok(stopped)
}

#[allow(clippy::too_many_arguments)]
fn send_channel_message_core(
    channel_id: String,
    content: String,
    detected_default: Option<String>,
    app: Option<tauri::AppHandle>,
    mobile: Option<Arc<mobile_gateway::MobileGatewayRuntime>>,
    db: Arc<Database>,
    workspace: Arc<WorkspaceRoot>,
    accounts_root: Arc<ProviderAccountsRoot>,
    runtime: Arc<ChatRuntime>,
    secrets: Arc<SecretStore>,
    broker: Arc<ApprovalBroker>,
    browser: Arc<BrowserManager>,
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
        .reserve(&format!("channel:{channel_id}"))
        .map_err(|_| "Teammates are still replying in this channel.".to_string())?;
    let initial = pick_initial_channel_responders(trimmed, &members);
    let target_minion_ids: Vec<String> = initial.iter().map(|m| m.id.clone()).collect();
    let user_message = db
        .insert_channel_user_message(&channel_id, trimmed)
        .map_err(team_error)?;

    let user_msg_clone = user_message.clone();
    let approval_app = app.clone();
    let approval_mobile = mobile.clone();
    let app_handle = app;

    thread::spawn(move || {
        let hooks = ActionRuntimeHooks {
            secrets,
            broker,
            browser: Some(browser),
            fallback_fence: None,
            on_approval: Arc::new(move |ev: ActionApprovalEvent| {
                if let Some(ref a) = approval_app {
                    let _ = a.emit(ACTIONS_EVENT_NAME, &ev);
                }
                if let Some(ref mg) = approval_mobile {
                    let event_name = if ev.kind == "requested" {
                        "approval.requested"
                    } else {
                        "approval.resolved"
                    };
                    mg.broadcast_event(
                        event_name,
                        serde_json::json!({
                            "kind": ev.kind,
                            "targetKind": "action_approval",
                            "targetId": ev.approval.id,
                            "status": ev.approval.status,
                            "summary": ev.approval.action_title,
                            "approval": ev.approval,
                        }),
                    );
                }
            }),
        };
        run_channel_turn(
            &db,
            &workspace,
            Some(&accounts_root),
            &reservation,
            &channel,
            &user_msg_clone,
            &members,
            detected_default.as_deref(),
            Some(&hooks),
            &|ev| {
                if let Some(ref a) = app_handle {
                    let _ = a.emit(CHANNEL_EVENT_NAME, &ev);
                }
                if let Some(ref mg) = mobile {
                    match ev.kind.as_str() {
                        "start" => {
                            if let Some(ref msg) = ev.message {
                                if msg.handoff_from_name.is_some() {
                                    mg.broadcast_event(
                                        "channel.handoff",
                                        serde_json::json!({
                                            "channelId": ev.channel_id,
                                            "turnId": ev.turn_id,
                                            "messageId": ev.message_id,
                                            "minionId": ev.minion_id,
                                            "minionName": msg.sender_name,
                                            "handoffFromName": msg.handoff_from_name,
                                            "message": msg,
                                        }),
                                    );
                                }
                            }
                            if let Some(ref mid) = ev.minion_id {
                                mg.broadcast_event(
                                    "chat.status",
                                    serde_json::json!({
                                        "threadId": format!("channel:{}", ev.channel_id),
                                        "minionId": mid,
                                        "messageId": ev.message_id.clone().unwrap_or_default(),
                                        "expression": "working",
                                    }),
                                );
                            }
                        }
                        "delta" | "snapshot" => {
                            mg.broadcast_event(
                                "channel.delta",
                                serde_json::json!({
                                    "channelId": ev.channel_id,
                                    "turnId": ev.turn_id,
                                    "messageId": ev.message_id,
                                    "minionId": ev.minion_id,
                                    "delta": ev.delta,
                                    "replace": ev.kind == "snapshot",
                                }),
                            );
                        }
                        "done" => {
                            mg.broadcast_event(
                                "channel.done",
                                serde_json::json!({
                                    "channelId": ev.channel_id,
                                    "turnId": ev.turn_id,
                                    "messageId": ev.message_id,
                                    "minionId": ev.minion_id,
                                    "message": ev.message,
                                }),
                            );
                            if let Some(ref mid) = ev.minion_id {
                                mg.broadcast_event(
                                    "chat.status",
                                    serde_json::json!({
                                        "threadId": format!("channel:{}", ev.channel_id),
                                        "minionId": mid,
                                        "messageId": ev.message_id.clone().unwrap_or_default(),
                                        "expression": "idle",
                                    }),
                                );
                            }
                        }
                        "error" => {
                            mg.broadcast_event(
                                "channel.error",
                                serde_json::json!({
                                    "channelId": ev.channel_id,
                                    "turnId": ev.turn_id,
                                    "messageId": ev.message_id,
                                    "minionId": ev.minion_id,
                                    "message": ev.message,
                                    "error": ev.error,
                                }),
                            );
                            if let Some(ref mid) = ev.minion_id {
                                mg.broadcast_event(
                                    "chat.status",
                                    serde_json::json!({
                                        "threadId": format!("channel:{}", ev.channel_id),
                                        "minionId": mid,
                                        "messageId": ev.message_id.clone().unwrap_or_default(),
                                        "expression": "error",
                                    }),
                                );
                            }
                        }
                        _ => {}
                    }
                }
            },
        );
    });

    Ok(SendChannelMessageAck {
        user_message,
        target_minion_ids,
    })
}

#[tauri::command]
#[allow(clippy::too_many_arguments)]
fn send_channel_message(
    channel_id: String,
    content: String,
    detected_default: Option<String>,
    app: tauri::AppHandle,
    db: tauri::State<'_, Arc<Database>>,
    workspace: tauri::State<'_, Arc<WorkspaceRoot>>,
    accounts_root: tauri::State<'_, Arc<ProviderAccountsRoot>>,
    runtime: tauri::State<'_, Arc<ChatRuntime>>,
    secrets: tauri::State<'_, Arc<SecretStore>>,
    broker: tauri::State<'_, Arc<ApprovalBroker>>,
    browser: tauri::State<'_, Arc<BrowserManager>>,
    mobile: tauri::State<'_, Arc<mobile_gateway::MobileGatewayRuntime>>,
) -> Result<SendChannelMessageAck, String> {
    send_channel_message_core(
        channel_id,
        content,
        detected_default,
        Some(app),
        Some(Arc::clone(mobile.inner())),
        Arc::clone(db.inner()),
        Arc::clone(workspace.inner()),
        Arc::clone(accounts_root.inner()),
        Arc::clone(runtime.inner()),
        Arc::clone(secrets.inner()),
        Arc::clone(broker.inner()),
        Arc::clone(browser.inner()),
    )
}

#[tauri::command]
fn let_go_minion(
    id: String,
    db: tauri::State<'_, Arc<Database>>,
    workspace: tauri::State<'_, Arc<WorkspaceRoot>>,
    runtime: tauri::State<'_, Arc<ChatRuntime>>,
    broker: tauri::State<'_, Arc<ApprovalBroker>>,
    browser: tauri::State<'_, Arc<BrowserManager>>,
) -> Result<(), String> {
    if let Ok(threads) = db.list_threads(&id) {
        for thread in threads {
            runtime.cancel_thread(&thread.id);
            broker.cancel_run(&thread.id);
        }
    }
    // Stop current work, then catch any tasks registered while moving the folder.
    runtime.cancel_teammate(&id);
    db.get_minion(&id)?;
    browser.retire(&id, || {
        service::let_go_minion_impl(&db, &workspace, &id).map(|_| ())
    })?;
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

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
struct CreateProviderAccountInput {
    computer_id: Option<String>,
    provider_id: String,
    name: String,
    default_model: Option<String>,
    binary_override: Option<String>,
}

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
struct UpdateProviderAccountInput {
    id: String,
    name: String,
    default_model: Option<String>,
    binary_override: Option<String>,
}

fn build_affected_minion_counts(db: &Database) -> std::collections::HashMap<String, usize> {
    let mut counts = std::collections::HashMap::new();
    if let Ok(minions) = db.list_minions() {
        for m in minions {
            let mut seen = std::collections::HashSet::new();
            if let Some(ref aid) = m.provider_account_id {
                if seen.insert(aid.clone()) {
                    *counts.entry(aid.clone()).or_insert(0) += 1;
                }
            }
            if let Some(ref baid) = m.backup_provider_account_id {
                if seen.insert(baid.clone()) {
                    *counts.entry(baid.clone()).or_insert(0) += 1;
                }
            }
        }
    }
    counts
}

#[tauri::command]
fn list_provider_capabilities() -> Vec<ProviderCapabilities> {
    read_provider_capabilities()
}

#[tauri::command]
async fn detect_provider_accounts(
    computer_id: Option<String>,
    db: tauri::State<'_, Arc<Database>>,
    accounts_root: tauri::State<'_, Arc<ProviderAccountsRoot>>,
    scheduler: tauri::State<'_, Arc<SchedulerRuntime>>,
    runtime: tauri::State<'_, Arc<ChatRuntime>>,
) -> Result<Vec<ProviderAccountStatus>, String> {
    let db = Arc::clone(db.inner());
    let root = Arc::clone(accounts_root.inner());
    let scheduler = Arc::clone(scheduler.inner());
    let runtime = Arc::clone(runtime.inner());
    tauri::async_runtime::spawn_blocking(move || {
        let comp = computer_id
            .as_deref()
            .map(str::trim)
            .filter(|s| !s.is_empty())
            .unwrap_or(LOCAL_COMPUTER_ID);
        let accounts = db.list_provider_accounts(Some(comp))?;
        let counts = build_affected_minion_counts(&db);
        let statuses = probe_provider_accounts(&accounts, &counts, &root, &runtime);
        routing::update_cached_account_statuses(&statuses);
        scheduler.set_detected_provider(
            statuses
                .iter()
                .find(|s| s.enabled && s.ready)
                .map(|s| s.id.clone()),
        );
        Ok(statuses)
    })
    .await
    .map_err(|e| format!("Failed to check AI provider accounts: {e}"))?
}

#[tauri::command]
async fn create_provider_account(
    input: CreateProviderAccountInput,
    db: tauri::State<'_, Arc<Database>>,
    accounts_root: tauri::State<'_, Arc<ProviderAccountsRoot>>,
    runtime: tauri::State<'_, Arc<ChatRuntime>>,
) -> Result<ProviderAccountStatus, String> {
    let db = Arc::clone(db.inner());
    let root = Arc::clone(accounts_root.inner());
    let runtime = Arc::clone(runtime.inner());
    tauri::async_runtime::spawn_blocking(move || {
        let provider = CliProviderId::from_str_id(&input.provider_id)?;
        if !provider.supports_isolated_accounts() {
            return Err(format!(
                "{} {}",
                provider
                    .unsupported_isolation_reason()
                    .unwrap_or("This provider does not support multiple isolated accounts here."),
                provider.recovery_hint()
            ));
        }
        let validated_bin = validate_live_binary_override(input.binary_override.as_deref())?;
        let computer = input
            .computer_id
            .as_deref()
            .map(str::trim)
            .filter(|s| !s.is_empty())
            .unwrap_or(LOCAL_COMPUTER_ID);
        if computer != LOCAL_COMPUTER_ID {
            return Err("Select This computer to add an account.".to_string());
        }
        let created = db.create_provider_account(
            computer,
            provider.as_str(),
            &input.name,
            input.default_model.as_deref(),
            validated_bin.as_deref(),
        )?;
        let slug = created
            .profile_slug
            .as_deref()
            .ok_or_else(|| "Missing isolated profile identifier.".to_string())?;
        if let Err(dir_err) = ensure_isolated_profile_dir(&root, provider, slug) {
            let _ = db.delete_provider_account(&created.id);
            return Err(dir_err);
        }
        let status = probe_single_account(&created, 0, &root, &runtime);
        routing::update_cached_single_account_status(&status);
        Ok(status)
    })
    .await
    .map_err(|e| format!("Failed to create AI account: {e}"))?
}

#[tauri::command]
async fn update_provider_account(
    input: UpdateProviderAccountInput,
    db: tauri::State<'_, Arc<Database>>,
    accounts_root: tauri::State<'_, Arc<ProviderAccountsRoot>>,
    runtime: tauri::State<'_, Arc<ChatRuntime>>,
) -> Result<ProviderAccountStatus, String> {
    let db = Arc::clone(db.inner());
    let root = Arc::clone(accounts_root.inner());
    let runtime = Arc::clone(runtime.inner());
    tauri::async_runtime::spawn_blocking(move || {
        let validated_bin = validate_live_binary_override(input.binary_override.as_deref())?;
        let updated = db.update_provider_account(
            &input.id,
            &input.name,
            input.default_model.as_deref(),
            validated_bin.as_deref(),
        )?;
        let count = db
            .list_minions_using_account(&updated.id)
            .map(|v| v.len())
            .unwrap_or(0);
        let status = probe_single_account(&updated, count, &root, &runtime);
        routing::update_cached_single_account_status(&status);
        Ok(status)
    })
    .await
    .map_err(|e| format!("Failed to update AI account: {e}"))?
}

#[tauri::command]
async fn set_provider_account_auto_eligible(
    id: String,
    auto_eligible: bool,
    db: tauri::State<'_, Arc<Database>>,
    accounts_root: tauri::State<'_, Arc<ProviderAccountsRoot>>,
    runtime: tauri::State<'_, Arc<ChatRuntime>>,
) -> Result<ProviderAccountStatus, String> {
    let db = Arc::clone(db.inner());
    let root = Arc::clone(accounts_root.inner());
    let runtime = Arc::clone(runtime.inner());
    tauri::async_runtime::spawn_blocking(move || {
        let updated = db.set_provider_account_auto_eligible(&id, auto_eligible)?;
        let count = db
            .list_minions_using_account(&updated.id)
            .map(|v| v.len())
            .unwrap_or(0);
        let status = probe_single_account(&updated, count, &root, &runtime);
        routing::update_cached_single_account_status(&status);
        Ok(status)
    })
    .await
    .map_err(|e| format!("Failed to update Auto eligibility: {e}"))?
}

#[tauri::command]
fn preview_auto_model_selection(
    minion_id: Option<String>,
    role_id: Option<String>,
    turn_kind: Option<String>,
    db: tauri::State<'_, Arc<Database>>,
    accounts_root: tauri::State<'_, Arc<ProviderAccountsRoot>>,
) -> Result<routing::AutoSelectionPreview, String> {
    let kind = match turn_kind.as_deref() {
        Some("delegation") => routing::TurnKind::Delegation,
        Some("channel") => routing::TurnKind::Channel,
        Some("schedule") => routing::TurnKind::Schedule,
        Some("briefing_digest") => routing::TurnKind::BriefingDigest,
        _ => routing::TurnKind::Chat,
    };
    routing::preview_auto_model_selection(
        &db,
        Some(accounts_root.inner()),
        minion_id.as_deref(),
        role_id.as_deref(),
        kind,
    )
}

#[tauri::command]
async fn set_provider_account_enabled(
    id: String,
    enabled: bool,
    db: tauri::State<'_, Arc<Database>>,
    accounts_root: tauri::State<'_, Arc<ProviderAccountsRoot>>,
    runtime: tauri::State<'_, Arc<ChatRuntime>>,
) -> Result<ProviderAccountStatus, String> {
    let db = Arc::clone(db.inner());
    let root = Arc::clone(accounts_root.inner());
    let runtime = Arc::clone(runtime.inner());
    tauri::async_runtime::spawn_blocking(move || {
        if !enabled {
            runtime.cancel_thread(&sign_in_run_key(&id));
        }
        let updated = db.set_provider_account_enabled(&id, enabled)?;
        let count = db
            .list_minions_using_account(&updated.id)
            .map(|v| v.len())
            .unwrap_or(0);
        let status = probe_single_account(&updated, count, &root, &runtime);
        routing::update_cached_single_account_status(&status);
        Ok(status)
    })
    .await
    .map_err(|e| format!("Failed to update account state: {e}"))?
}

#[tauri::command]
async fn delete_provider_account(
    id: String,
    remove_profile_data: Option<bool>,
    db: tauri::State<'_, Arc<Database>>,
    accounts_root: tauri::State<'_, Arc<ProviderAccountsRoot>>,
    runtime: tauri::State<'_, Arc<ChatRuntime>>,
) -> Result<(), String> {
    let db = Arc::clone(db.inner());
    let root = Arc::clone(accounts_root.inner());
    let runtime = Arc::clone(runtime.inner());
    tauri::async_runtime::spawn_blocking(move || {
        runtime.cancel_thread(&sign_in_run_key(&id));
        db.delete_provider_account_with_cleanup(&id, |account| {
            if !remove_profile_data.unwrap_or(true) {
                return Ok(());
            }
            let provider = CliProviderId::from_str_id(&account.provider_id)?;
            let slug = account
                .profile_slug
                .as_deref()
                .ok_or_else(|| "Missing isolated profile identifier.".to_string())?;
            remove_isolated_profile_dir(&root, provider, slug)
        })?;
        routing::invalidate_cached_account_status(&id);
        Ok(())
    })
    .await
    .map_err(|e| format!("Failed to remove AI account: {e}"))?
}

#[tauri::command]
fn set_default_provider_account(
    account_id: String,
    db: tauri::State<'_, Arc<Database>>,
) -> Result<ProviderAccount, String> {
    db.set_default_provider_account(&account_id)
}

#[tauri::command]
fn set_backup_provider_account(
    account_id: Option<String>,
    backup_model: Option<String>,
    db: tauri::State<'_, Arc<Database>>,
) -> Result<Option<ProviderAccount>, String> {
    db.set_backup_provider_account(account_id.as_deref(), backup_model.as_deref())
}

#[tauri::command]
async fn test_provider_account(
    id: String,
    db: tauri::State<'_, Arc<Database>>,
    accounts_root: tauri::State<'_, Arc<ProviderAccountsRoot>>,
    runtime: tauri::State<'_, Arc<ChatRuntime>>,
) -> Result<AccountTestResult, String> {
    let db = Arc::clone(db.inner());
    let root = Arc::clone(accounts_root.inner());
    let runtime = Arc::clone(runtime.inner());
    tauri::async_runtime::spawn_blocking(move || {
        let acct = db.get_provider_account(&id)?;
        let count = db
            .list_minions_using_account(&acct.id)
            .map(|v| v.len())
            .unwrap_or(0);
        let res = run_test_provider_account(&acct, count, &root, &runtime);
        routing::update_cached_single_account_status(&res.status);
        Ok(res)
    })
    .await
    .map_err(|e| format!("Failed to test AI account: {e}"))?
}

#[tauri::command]
async fn start_account_sign_in(
    id: String,
    db: tauri::State<'_, Arc<Database>>,
    accounts_root: tauri::State<'_, Arc<ProviderAccountsRoot>>,
    runtime: tauri::State<'_, Arc<ChatRuntime>>,
) -> Result<AccountSignInResult, String> {
    let db = Arc::clone(db.inner());
    let root = Arc::clone(accounts_root.inner());
    let runtime = Arc::clone(runtime.inner());
    tauri::async_runtime::spawn_blocking(move || {
        let acct = db.get_provider_account(&id)?;
        let count = db
            .list_minions_using_account(&acct.id)
            .map(|v| v.len())
            .unwrap_or(0);
        let res = run_start_account_sign_in(&acct, count, &root, &runtime);
        routing::update_cached_single_account_status(&res.status);
        Ok(res)
    })
    .await
    .map_err(|e| format!("Failed to start sign-in: {e}"))?
}

#[tauri::command]
fn cancel_account_sign_in(
    id: String,
    runtime: tauri::State<'_, Arc<ChatRuntime>>,
) -> Result<bool, String> {
    Ok(runtime.cancel_thread(&sign_in_run_key(&id)))
}

#[tauri::command]
async fn sign_out_account(
    id: String,
    db: tauri::State<'_, Arc<Database>>,
    accounts_root: tauri::State<'_, Arc<ProviderAccountsRoot>>,
    runtime: tauri::State<'_, Arc<ChatRuntime>>,
) -> Result<ProviderAccountStatus, String> {
    let db = Arc::clone(db.inner());
    let root = Arc::clone(accounts_root.inner());
    let runtime = Arc::clone(runtime.inner());
    tauri::async_runtime::spawn_blocking(move || {
        runtime.cancel_thread(&sign_in_run_key(&id));
        let acct = db.get_provider_account(&id)?;
        db.clear_threads_for_account(&acct.id)?;
        let count = db
            .list_minions_using_account(&acct.id)
            .map(|v| v.len())
            .unwrap_or(0);
        let res = run_sign_out_account(&acct, count, &root, &runtime)?;
        routing::update_cached_single_account_status(&res);
        Ok(res)
    })
    .await
    .map_err(|e| format!("Failed to sign out account: {e}"))?
}

#[tauri::command]
async fn detect_cli_providers(
    scheduler: tauri::State<'_, Arc<SchedulerRuntime>>,
    runtime: tauri::State<'_, Arc<ChatRuntime>>,
) -> Result<Vec<CliProviderStatus>, String> {
    let runtime = runtime.inner().clone();
    let scheduler = scheduler.inner().clone();
    tauri::async_runtime::spawn_blocking(move || {
        let providers = detect_providers(&runtime);
        scheduler.set_detected_provider(providers.iter().find(|p| p.ready).map(|p| p.id.clone()));
        providers
    }).await.map_err(|e| format!("Failed to detect installed AI providers: {e}"))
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
    broker: tauri::State<'_, Arc<ApprovalBroker>>,
) -> Result<Minion, String> {
    if db.get_thread(&thread_id)?.is_main {
        return Err("The Main chat cannot be deleted.".into());
    }
    runtime.cancel_thread(&thread_id);
    broker.cancel_run(&thread_id);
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
    broker: tauri::State<'_, Arc<ApprovalBroker>>,
) -> Result<bool, String> {
    let stopped = runtime.cancel_thread(&thread_id);
    broker.cancel_run(&thread_id);
    Ok(stopped)
}

#[tauri::command]
async fn propose_architect_team(
    input: ArchitectProposalInput,
    db: tauri::State<'_, Arc<Database>>,
    accounts_root: tauri::State<'_, Arc<ProviderAccountsRoot>>,
    runtime: tauri::State<'_, Arc<ChatRuntime>>,
) -> Result<ArchitectProposal, String> {
    let db_arc = Arc::clone(db.inner());
    let accounts_arc = Arc::clone(accounts_root.inner());
    // Register before scheduling any blocking work so Cancel also covers a queued task.
    let reservation = runtime.inner().reserve(ARCHITECT_RUN_KEY)
        .map_err(|_| "The Architect is still finishing up. Please try again.")?;
    tauri::async_runtime::spawn_blocking(move || {
        architect::propose_architect_team_impl(&db_arc, Some(&accounts_arc), &reservation, &input)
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

#[allow(clippy::too_many_arguments)]
fn send_message_core(
    thread_id: String,
    content: String,
    detected_default: Option<String>,
    app: Option<tauri::AppHandle>,
    mobile: Option<Arc<mobile_gateway::MobileGatewayRuntime>>,
    db: Arc<Database>,
    workspace: Arc<WorkspaceRoot>,
    accounts_root: Arc<ProviderAccountsRoot>,
    runtime: Arc<ChatRuntime>,
    secrets: Arc<SecretStore>,
    broker: Arc<ApprovalBroker>,
    browser: Arc<BrowserManager>,
) -> Result<SendMessageAck, String> {
    let trimmed = content.trim();
    if trimmed.len() > 128 * 1024 || trimmed.contains('\0') {
        return Err("Shorten your message and remove unusual characters.".into());
    }
    if trimmed.is_empty() {
        return Err("Please write a message first.".to_string());
    }
    let reservation = runtime.reserve(&thread_id)?;
    let thread_record = db.get_thread(&thread_id).map_err(team_error)?;
    let minion = db
        .get_minion(&thread_record.minion_id)
        .map_err(team_error)?;
    let has_apps = !db
        .list_minion_app_permissions(&minion.id)
        .unwrap_or_default()
        .is_empty();
    let plan = routing::plan_minion_turn(
        &db,
        Some(&accounts_root),
        &minion,
        &minion.role_id,
        routing::TurnKind::Chat,
        trimmed,
        false,
        has_apps,
        detected_default.as_deref(),
    )
    .map_err(team_error)?;
    let primary_provider = plan.primary.resolved.provider;
    let primary_model = plan.primary.resolved.model.clone();
    let primary_account_id = plan.primary.resolved.account_id.clone();
    let (workspace_dir, agents_md, memory_md) =
        service::read_minion_grounding_impl(&db, &workspace, &minion.id)
            .map_err(|_| "Could not open this teammate’s work. Please try again.")?;

    let resume_session_id = should_resume_thread_session(
        &thread_record,
        primary_provider,
        primary_account_id.as_deref(),
    );

    let (user_message, assistant_message) = db
        .begin_turn(
            &thread_id,
            trimmed,
            primary_provider.as_str(),
            primary_model.as_deref(),
        )
        .map_err(|_| "Could not save your message. Check available space and try again.")?;

    let db_arc = db;
    let ws_arc = workspace;
    let accounts_arc = accounts_root;
    let secrets_arc = secrets;
    let broker_arc = broker;
    let browser_arc = browser;
    let approval_app = app.clone();
    let approval_mobile = mobile.clone();
    let app_handle = app;

    let minion_id = minion.id.clone();
    let thread_title = thread_record.title.clone();
    let assistant_id = assistant_message.id.clone();
    let prompt_text = trimmed.to_string();
    let turn_started_at = db::now_unix_ms();

    if let Some(ref mg) = mobile {
        mg.broadcast_event(
            "chat.status",
            serde_json::json!({
                "threadId": thread_id,
                "minionId": minion_id,
                "messageId": assistant_id,
                "expression": "thinking",
            }),
        );
    }

    thread::spawn(move || {
        let fence = routing::FallbackFence::new();
        let hooks = ActionRuntimeHooks {
            secrets: secrets_arc,
            broker: broker_arc,
            browser: Some(browser_arc),
            fallback_fence: Some(fence.clone()),
            on_approval: Arc::new(move |ev: ActionApprovalEvent| {
                if let Some(ref a) = approval_app {
                    let _ = a.emit(ACTIONS_EVENT_NAME, &ev);
                }
                if let Some(ref mg) = approval_mobile {
                    let event_name = if ev.kind == "requested" {
                        "approval.requested"
                    } else {
                        "approval.resolved"
                    };
                    mg.broadcast_event(
                        event_name,
                        serde_json::json!({
                            "kind": ev.kind,
                            "targetKind": "action_approval",
                            "targetId": ev.approval.id,
                            "status": ev.approval.status,
                            "summary": ev.approval.action_title,
                            "approval": ev.approval,
                        }),
                    );
                }
            }),
        };

        let emit_chat_ev = |ev: ChatStreamEvent| {
            if let Some(ref a) = app_handle {
                let _ = a.emit(CHAT_EVENT_NAME, &ev);
            }
            if let Some(ref mg) = mobile {
                match ev.kind.as_str() {
                    "delta" | "snapshot" => {
                        mg.broadcast_event(
                            "chat.delta",
                            serde_json::json!({
                                "threadId": ev.thread_id,
                                "minionId": ev.minion_id,
                                "messageId": ev.message_id,
                                "delta": ev.delta,
                                "replace": ev.kind == "snapshot",
                                "expression": "working",
                            }),
                        );
                    }
                    "thinking" => {
                        mg.broadcast_event(
                            "chat.status",
                            serde_json::json!({
                                "threadId": ev.thread_id,
                                "minionId": ev.minion_id,
                                "messageId": ev.message_id,
                                "expression": "thinking",
                            }),
                        );
                    }
                    "tool" => {
                        mg.broadcast_event(
                            "chat.status",
                            serde_json::json!({
                                "threadId": ev.thread_id,
                                "minionId": ev.minion_id,
                                "messageId": ev.message_id,
                                "expression": "working",
                            }),
                        );
                    }
                    "done" => {
                        mg.broadcast_event(
                            "chat.done",
                            serde_json::json!({
                                "threadId": ev.thread_id,
                                "minionId": ev.minion_id,
                                "messageId": ev.message_id,
                                "expression": "idle",
                                "message": ev.message,
                            }),
                        );
                    }
                    "error" => {
                        mg.broadcast_event(
                            "chat.error",
                            serde_json::json!({
                                "threadId": ev.thread_id,
                                "minionId": ev.minion_id,
                                "messageId": ev.message_id,
                                "expression": "error",
                                "message": ev.message,
                                "error": ev.error,
                            }),
                        );
                    }
                    _ => {}
                }
            }
        };

        let run_candidate = |cand: &routing::PlannedCandidate,
                             attempt_kind: &'static str,
                             attempt_number: i64,
                             resume_sid: Option<String>,
                             fb_state_opt: Option<&str>| {
            let prov = cand.resolved.provider;
            let acct_id_ev = cand.resolved.account_id.clone();
            run_manager_turn_with_delegation_tagged(
                &db_arc,
                &ws_arc,
                Some(&accounts_arc),
                &reservation,
                &thread_id,
                &assistant_id,
                &minion,
                prov,
                cand.resolved.model.as_deref(),
                cand.resolved.reasoning_effort,
                cand.resolved.exec_env.clone(),
                detected_default.as_deref(),
                workspace_dir.clone(),
                agents_md.clone(),
                memory_md.clone(),
                &prompt_text,
                resume_sid,
                Some(&hooks),
                Some(UsageRunTag {
                    account_id: cand.resolved.account_id.clone(),
                    account_name: cand.resolved.account_name.clone(),
                    attempt_kind,
                    attempt_number,
                    automation_run_id: None,
                    selection_mode: Some(plan.mode.as_str().to_string()),
                    selection_reason: cand.selection_reason.clone(),
                    fallback_state: fb_state_opt.map(str::to_string),
                }),
                &|ev| match ev {
                    ParsedCliEvent::SessionId(sid) => {
                        let _ = db_arc.update_thread_account_session(
                            &thread_id,
                            Some(prov.as_str()),
                            acct_id_ev.as_deref(),
                            Some(&sid),
                        );
                    }
                    ParsedCliEvent::TextDelta(delta) => {
                        emit_chat_ev(ChatStreamEvent {
                            kind: "delta".into(),
                            thread_id: thread_id.clone(),
                            minion_id: minion_id.clone(),
                            message_id: assistant_id.clone(),
                            delta: Some(delta),
                            tool_event: None,
                            message: None,
                            error: None,
                        });
                    }
                    ParsedCliEvent::TextSnapshot(delta) => {
                        emit_chat_ev(ChatStreamEvent {
                            kind: "snapshot".into(),
                            thread_id: thread_id.clone(),
                            minion_id: minion_id.clone(),
                            message_id: assistant_id.clone(),
                            delta: Some(delta),
                            tool_event: None,
                            message: None,
                            error: None,
                        });
                    }
                    ParsedCliEvent::ThinkingDelta(delta) => {
                        emit_chat_ev(ChatStreamEvent {
                            kind: "thinking".to_string(),
                            thread_id: thread_id.clone(),
                            minion_id: minion_id.clone(),
                            message_id: assistant_id.clone(),
                            delta: Some(delta),
                            tool_event: None,
                            message: None,
                            error: None,
                        });
                    }
                    ParsedCliEvent::ToolUpdate(te) => {
                        emit_chat_ev(ChatStreamEvent {
                            kind: "tool".to_string(),
                            thread_id: thread_id.clone(),
                            minion_id: minion_id.clone(),
                            message_id: assistant_id.clone(),
                            delta: None,
                            tool_event: Some(te),
                            message: None,
                            error: None,
                        });
                    }
                    ParsedCliEvent::Error(_) => {}
                },
                &|del_ev| {
                    if let Some(ref a) = app_handle {
                        let _ = a.emit(TEAM_DELEGATION_EVENT_NAME, del_ev);
                    }
                },
            )
        };

        let mut active_provider = plan.primary.resolved.provider;
        let mut active_model = plan.primary.resolved.model.clone();
        let mut active_account_id = plan.primary.resolved.account_id.clone();
        let mut active_selection_reason = plan.primary.selection_reason.clone();
        let mut active_fb_state: Option<String> = None;
        let mut active_fb_reason: Option<String> = None;

        let primary_res = run_candidate(&plan.primary, "chat", 1, resume_session_id, None);
        let outcome_res = match primary_res {
            Ok(ref o) if o.status == "completed" => {
                routing::record_provider_success(
                    plan.primary.resolved.account_id.as_deref(),
                    plan.primary.resolved.model.as_deref(),
                );
                primary_res
            }
            other => {
                let decision = fence.evaluate_after_failure(
                    reservation.is_cancelled(),
                    other.as_ref().ok(),
                );
                match (decision, plan.fallback.as_ref()) {
                    (routing::FallbackDecision::SafeToFallback, Some(fb)) => {
                        routing::record_clean_provider_failure(
                            plan.primary.resolved.account_id.as_deref(),
                            plan.primary.resolved.model.as_deref(),
                        );
                        emit_chat_ev(ChatStreamEvent {
                            kind: "snapshot".into(),
                            thread_id: thread_id.clone(),
                            minion_id: minion_id.clone(),
                            message_id: assistant_id.clone(),
                            delta: Some(String::new()),
                            tool_event: None,
                            message: None,
                            error: None,
                        });
                        active_provider = fb.resolved.provider;
                        active_model = fb.resolved.model.clone();
                        active_account_id = fb.resolved.account_id.clone();
                        if let Some(ref r) = fb.selection_reason {
                            active_selection_reason = Some(r.clone());
                        }
                        active_fb_state = fb.fallback_tag.map(str::to_string);
                        active_fb_reason = Some(routing::format_clean_fallback_reason(
                            &plan.primary.resolved,
                            fb,
                        ));
                        let fb_res =
                            run_candidate(fb, "chat_failover", 2, None, fb.fallback_tag);
                        if fb_res.as_ref().is_ok_and(|o| o.status == "completed") {
                            routing::record_provider_success(
                                fb.resolved.account_id.as_deref(),
                                fb.resolved.model.as_deref(),
                            );
                        }
                        fb_res
                    }
                    (routing::FallbackDecision::Blocked { owner_message, .. }, _) => {
                        active_fb_state = Some("blocked_after_action".into());
                        active_fb_reason = Some(owner_message.clone());
                        Ok(cli::CliTurnOutcome {
                            content: other
                                .as_ref()
                                .map(|o| o.content.clone())
                                .unwrap_or_default(),
                            thinking: other.as_ref().ok().and_then(|o| o.thinking.clone()),
                            tool_events: other
                                .as_ref()
                                .map(|o| o.tool_events.clone())
                                .unwrap_or_default(),
                            session_id: None,
                            status: "error".into(),
                            error_text: Some(owner_message),
                            usage: Default::default(),
                        })
                    }
                    (routing::FallbackDecision::SafeToFallback, None) => {
                        routing::record_clean_provider_failure(
                            plan.primary.resolved.account_id.as_deref(),
                            plan.primary.resolved.model.as_deref(),
                        );
                        other
                    }
                    (routing::FallbackDecision::Cancelled, _) => other,
                }
            }
        };

        let routing_meta = routing::build_routing_audit(
            plan.mode,
            active_selection_reason,
            active_fb_state.as_deref(),
            active_fb_reason,
        );

        match outcome_res {
            Ok(outcome) => {
                if let Some(ref sid) = outcome.session_id {
                    let _ = db_arc.update_thread_account_session(
                        &thread_id,
                        Some(active_provider.as_str()),
                        active_account_id.as_deref(),
                        Some(sid),
                    );
                }

                let finalized = db_arc.finalize_message_with_routing(
                    &assistant_id,
                    &outcome.content,
                    outcome.thinking.as_deref(),
                    &outcome.tool_events,
                    &outcome.status,
                    Some(active_provider.as_str()),
                    active_model.as_deref(),
                    outcome.error_text.as_deref(),
                    Some(&routing_meta),
                );

                let summary = if !outcome.content.is_empty() {
                    outcome.content.clone()
                } else if let Some(ref err) = outcome.error_text {
                    format!("Error: {err}")
                } else {
                    format!("Turn {}", outcome.status)
                };
                let provider_label = match active_fb_state.as_deref() {
                    Some("used_backup") => format!("{} (backup)", active_provider.display_name()),
                    Some("used_auto_fallback") => {
                        format!("{} (auto fallback)", active_provider.display_name())
                    }
                    _ if plan.mode == db::ModelSelectionMode::Auto => {
                        format!("{} (auto)", active_provider.display_name())
                    }
                    _ => active_provider.display_name().to_string(),
                };
                let _ = service::append_minion_run_log_impl(
                    &db_arc,
                    &ws_arc,
                    &minion_id,
                    &RunLogEntry {
                        thread_title,
                        provider_label,
                        model: active_model.clone(),
                        status: outcome.status.clone(),
                        user_prompt: prompt_text,
                        summary,
                    },
                );
                let _ = library::sync_minion_workspace_after_turn(
                    &db_arc,
                    &ws_arc,
                    &minion_id,
                    library::LibraryTurnContext {
                        thread_id: Some(&thread_id),
                        message_id: Some(&assistant_id),
                        turn_started_at: Some(turn_started_at),
                        ..Default::default()
                    },
                );

                match finalized {
                    Ok(msg) => {
                        let kind = if msg.status == "error" { "error" } else { "done" };
                        emit_chat_ev(ChatStreamEvent {
                            kind: kind.to_string(),
                            thread_id,
                            minion_id,
                            message_id: assistant_id,
                            delta: None,
                            tool_event: None,
                            error: msg.error_text.clone(),
                            message: Some(msg),
                        });
                    }
                    Err(_) => {
                        let err = "Could not save this reply. Check available space and try again."
                            .to_string();
                        emit_chat_ev(ChatStreamEvent {
                            kind: "error".to_string(),
                            thread_id,
                            minion_id,
                            message_id: assistant_id,
                            delta: None,
                            tool_event: None,
                            message: None,
                            error: Some(err),
                        });
                    }
                }
            }
            Err(_) => {
                let err =
                    "Could not finish this reply. Check AI Providers and try again.".to_string();
                let finalized = db_arc.finalize_message_with_routing(
                    &assistant_id,
                    "",
                    None,
                    &[],
                    "error",
                    Some(active_provider.as_str()),
                    active_model.as_deref(),
                    Some(&err),
                    Some(&routing_meta),
                );
                let _ = service::append_minion_run_log_impl(
                    &db_arc,
                    &ws_arc,
                    &minion_id,
                    &RunLogEntry {
                        thread_title,
                        provider_label: active_provider.display_name().to_string(),
                        model: active_model,
                        status: "error".to_string(),
                        user_prompt: prompt_text,
                        summary: format!("Error: {err}"),
                    },
                );
                emit_chat_ev(ChatStreamEvent {
                    kind: "error".to_string(),
                    thread_id,
                    minion_id,
                    message_id: assistant_id,
                    delta: None,
                    tool_event: None,
                    message: finalized.ok(),
                    error: Some(err),
                });
            }
        }
    });

    Ok(SendMessageAck {
        user_message,
        assistant_message,
        provider_id: primary_provider.as_str().to_string(),
        model_id: primary_model,
    })
}

#[tauri::command]
#[allow(clippy::too_many_arguments)]
fn send_message(
    thread_id: String,
    content: String,
    detected_default: Option<String>,
    app: tauri::AppHandle,
    db: tauri::State<'_, Arc<Database>>,
    workspace: tauri::State<'_, Arc<WorkspaceRoot>>,
    accounts_root: tauri::State<'_, Arc<ProviderAccountsRoot>>,
    runtime: tauri::State<'_, Arc<ChatRuntime>>,
    secrets: tauri::State<'_, Arc<SecretStore>>,
    broker: tauri::State<'_, Arc<ApprovalBroker>>,
    browser: tauri::State<'_, Arc<BrowserManager>>,
    mobile: tauri::State<'_, Arc<mobile_gateway::MobileGatewayRuntime>>,
) -> Result<SendMessageAck, String> {
    send_message_core(
        thread_id,
        content,
        detected_default,
        Some(app),
        Some(Arc::clone(mobile.inner())),
        Arc::clone(db.inner()),
        Arc::clone(workspace.inner()),
        Arc::clone(accounts_root.inner()),
        Arc::clone(runtime.inner()),
        Arc::clone(secrets.inner()),
        Arc::clone(broker.inner()),
        Arc::clone(browser.inner()),
    )
}

// A discovery response must never overwrite a newer endpoint or its credentials.
static APP_SETTINGS: std::sync::Mutex<()> = std::sync::Mutex::new(());
fn edit_app_settings() -> Result<std::sync::MutexGuard<'static, ()>, String> {
    APP_SETTINGS.try_lock()
        .map_err(|_| "Another app is being checked. Please try again shortly.".into())
}

#[tauri::command]
fn list_starter_apps() -> Vec<StarterAppCatalogItem> {
    STARTER_BUSINESS_APPS.to_vec()
}

#[tauri::command]
fn get_composio_status(
    secrets: tauri::State<'_, Arc<SecretStore>>,
) -> Result<ComposioConfigStatus, String> {
    composio_status(&secrets)
}

#[tauri::command]
async fn set_composio_api_key(
    api_key: String,
    db: tauri::State<'_, Arc<Database>>,
    secrets: tauri::State<'_, Arc<SecretStore>>,
) -> Result<ComposioConfigStatus, String> {
    let secrets = Arc::clone(secrets.inner());
    let db = Arc::clone(db.inner());
    tauri::async_runtime::spawn_blocking(move || {
        let _settings = edit_app_settings()?;
        let trimmed = api_key.trim().to_string();
        if !trimmed.is_empty() { verify_composio_api_key(&trimmed)?; }
        if secrets.get(COMPOSIO_API_KEY_SECRET)?.as_deref() != Some(&trimmed) {
            for app in db.list_connected_apps()?.iter().filter(|app| app.kind == "composio") {
                db.update_connected_app_discovery(&app.id, "needs_auth", &[], None)?;
            }
        }
        if trimmed.is_empty() {
            secrets.delete(COMPOSIO_API_KEY_SECRET)?;
            return composio_status(&secrets);
        }
        secrets.set(COMPOSIO_API_KEY_SECRET, &trimmed)?;
        composio_status(&secrets)
    })
    .await
    .map_err(|_| "Could not save your Composio API key. Try again.".to_string())?
}

#[tauri::command]
fn list_connected_apps(db: tauri::State<'_, Arc<Database>>) -> Result<Vec<ConnectedApp>, String> {
    db.list_connected_apps()
}

#[tauri::command]
async fn connect_composio_app(
    input: ConnectComposioAppInput,
    app_handle: tauri::AppHandle,
    db: tauri::State<'_, Arc<Database>>,
    secrets: tauri::State<'_, Arc<SecretStore>>,
) -> Result<ConnectComposioAppResult, String> {
    let db = Arc::clone(db.inner());
    let secrets = Arc::clone(secrets.inner());
    let result = tauri::async_runtime::spawn_blocking(move || {
        let _settings = edit_app_settings()?;
        let api_key = secrets
            .get(COMPOSIO_API_KEY_SECRET)?
            .ok_or_else(|| "Save your Composio API key first to connect starter business apps.".to_string())?;
        let toolkit = sanitize_app_slug(&input.toolkit).replace('-', "");
        if toolkit.is_empty() {
            return Err("Choose a valid Composio app.".into());
        }
        let slug = sanitize_app_slug(&input.name);
        let slug = if slug.is_empty() { toolkit.clone() } else { slug };
        let category = input.category.unwrap_or_else(|| "custom".into());
        let icon_key = input.icon_key.unwrap_or_else(|| "plug".into());

        // Check if already active in Composio before launching browser OAuth
        let (is_active, active_account_id, discovered_tools) =
            apps::sync_composio_toolkit(&api_key, &slug, &toolkit)
                .unwrap_or((false, None, Vec::new()));

        let (account_id, auth_url) = if is_active {
            (active_account_id, None)
        } else {
            let (pending_acc, url) = initiate_composio_oauth(&api_key, &toolkit)?;
            (pending_acc.or(active_account_id), Some(url))
        };

        let cfg = ComposioAppConfig {
            toolkit,
            connected_account_id: account_id,
        };
        let cfg_json = serde_json::to_string(&cfg).unwrap_or_else(|_| "{}".into());
        let status = if is_active { "connected" } else { "needs_auth" };
        let tested = Some(db::now_unix_ms());

        let app = if let Some(existing) = db.find_connected_app_by_slug(&slug)? {
            if existing.kind != "composio" {
                return Err("Another connected app already uses that name.".into());
            }
            db.update_connected_app(
                &existing.id,
                &input.name,
                &category,
                &icon_key,
                status,
                &cfg_json,
                &discovered_tools,
                tested,
                None,
            )?
        } else {
            db.create_connected_app(
                "composio",
                &slug,
                &input.name,
                &category,
                &icon_key,
                status,
                &cfg_json,
                &discovered_tools,
                tested,
                None,
            )?
        };
        Ok::<_, String>((app, auth_url))
    })
    .await
    .map_err(|_| "Could not start app connection. Try again.".to_string())??;

    let (app, auth_url) = result;
    let sign_in_opened = if let Some(url) = auth_url {
        if !url.starts_with("https://") { return Err("Invalid sign-in link.".into()); }
        app_handle.opener().open_url(url, None::<&str>).map_err(|_| "Could not open the sign-in page.")?;
        true
    } else { false };
    Ok(ConnectComposioAppResult { app, sign_in_opened })
}

#[tauri::command]
async fn save_direct_mcp_app(
    input: DirectMcpAppInput,
    db: tauri::State<'_, Arc<Database>>,
    secrets: tauri::State<'_, Arc<SecretStore>>,
) -> Result<ConnectedApp, String> {
    let db = Arc::clone(db.inner());
    let secrets = Arc::clone(secrets.inner());
    tauri::async_runtime::spawn_blocking(move || {
        let _settings = edit_app_settings()?;
        let kind = input.kind.trim().to_string();
        if kind != "mcp_http" && kind != "mcp_stdio" {
            return Err("Choose either a Remote MCP URL or Local MCP Command.".into());
        }
        let category = input.category.unwrap_or_else(|| "custom".into());
        let icon_key = input.icon_key.unwrap_or_else(|| "plug".into());
        let replace_secrets = input.replace_secrets.unwrap_or(input.id.is_none());

        let (cfg_json, headers_map, env_map) = if kind == "mcp_http" {
            let url = validate_http_url(input.url.as_deref().unwrap_or(""))?;
            let headers = parse_key_value_map(input.headers.as_ref())?;
            let existing_cfg = input
                .id
                .as_deref()
                .and_then(|id| db.get_connected_app(id).ok())
                .and_then(|a| serde_json::from_str::<McpHttpConfig>(&a.config_json).ok());
            let (has_secret_headers, header_names) = if replace_secrets {
                (!headers.is_empty(), headers.keys().cloned().collect())
            } else if let Some(prev) = existing_cfg {
                (prev.has_secret_headers, prev.header_names)
            } else {
                (false, vec![])
            };
            let cfg = McpHttpConfig {
                url,
                has_secret_headers,
                header_names,
            };
            (
                serde_json::to_string(&cfg).unwrap_or_else(|_| "{}".into()),
                Some(headers),
                None,
            )
        } else {
            let (cmd, args) = validate_stdio_command(
                input.command.as_deref().unwrap_or(""),
                input.args.as_deref().unwrap_or(&[]),
            )?;
            let env_vars = parse_key_value_map(input.env.as_ref())?;
            let existing_cfg = input
                .id
                .as_deref()
                .and_then(|id| db.get_connected_app(id).ok())
                .and_then(|a| serde_json::from_str::<McpStdioConfig>(&a.config_json).ok());
            let (has_secret_env, env_names) = if replace_secrets {
                (!env_vars.is_empty(), env_vars.keys().cloned().collect())
            } else if let Some(prev) = existing_cfg {
                (prev.has_secret_env, prev.env_names)
            } else {
                (false, vec![])
            };
            let cfg = McpStdioConfig {
                command: cmd,
                args,
                has_secret_env,
                env_names,
            };
            (
                serde_json::to_string(&cfg).unwrap_or_else(|_| "{}".into()),
                None,
                Some(env_vars),
            )
        };

        let saved = if let Some(ref existing_id) = input.id {
            let prev = db.get_connected_app(existing_id)?;
            if prev.kind != kind {
                return Err("Add a new server to change the connection type.".into());
            }
            if !replace_secrets && prev.config_json != cfg_json {
                return Err("Enter credentials again or clear them when changing the server.".into());
            }
            // Invalidate the old destination before rotating credentials.
            // Even a failed save cannot reuse the old secret at the new address.
            if replace_secrets {
                db.update_connected_app_discovery(existing_id, "needs_auth", &[], None)?;
                secrets.delete_prefix(&format!("app:{existing_id}:"))?;
            }
            db.update_connected_app(
                existing_id,
                &input.name,
                &category,
                &icon_key,
                "needs_auth",
                &cfg_json,
                &[],
                None,
                None,
            )?
        } else {
            let slug = apps::direct_mcp_slug(&db, &input.name)?;
            db.create_connected_app(
                &kind,
                &slug,
                &input.name,
                &category,
                &icon_key,
                "needs_auth",
                &cfg_json,
                &[],
                None,
                None,
            )?
        };

        if replace_secrets {
            if let Some(ref h) = headers_map {
                save_secret_map(&secrets, &app_headers_secret_key(&saved.id), h)?;
            }
            if let Some(ref e) = env_map {
                save_secret_map(&secrets, &app_env_secret_key(&saved.id), e)?;
            }
        }

        match test_and_discover_app(&secrets, &saved) {
            Ok((status, next_cfg, tools)) => db.update_connected_app(
                &saved.id,
                &saved.name,
                &saved.category,
                &saved.icon_key,
                &status,
                &next_cfg,
                &tools,
                Some(db::now_unix_ms()),
                None,
            ),
            Err(err) => db.update_connected_app_discovery(&saved.id, "error", &[], Some(&err)),
        }
    })
    .await
    .map_err(|_| "Could not save this MCP server. Try again.".to_string())?
}

#[tauri::command]
async fn test_connected_app(
    app_id: String,
    db: tauri::State<'_, Arc<Database>>,
    secrets: tauri::State<'_, Arc<SecretStore>>,
) -> Result<ConnectedApp, String> {
    let db = Arc::clone(db.inner());
    let secrets = Arc::clone(secrets.inner());
    tauri::async_runtime::spawn_blocking(move || {
        let _settings = edit_app_settings()?;
        let app = db.get_connected_app(&app_id)?;
        match test_and_discover_app(&secrets, &app) {
            Ok((status, next_cfg, tools)) => db.update_connected_app(
                &app.id,
                &app.name,
                &app.category,
                &app.icon_key,
                &status,
                &next_cfg,
                &tools,
                Some(db::now_unix_ms()),
                None,
            ),
            Err(err) => db.update_connected_app_discovery(&app.id, "error", &app.tools, Some(&err)),
        }
    })
    .await
    .map_err(|_| "Could not test this connected app. Try again.".to_string())?
}

#[tauri::command]
fn delete_connected_app(
    app_id: String,
    db: tauri::State<'_, Arc<Database>>,
    secrets: tauri::State<'_, Arc<SecretStore>>,
) -> Result<(), String> {
    let _settings = edit_app_settings()?;
    secrets.delete_prefix(&format!("app:{app_id}:"))?;
    db.delete_connected_app(&app_id)
}

#[tauri::command]
fn list_all_minion_app_permissions(
    db: tauri::State<'_, Arc<Database>>,
) -> Result<Vec<MinionAppPermission>, String> {
    db.list_all_minion_app_permissions()
}

#[tauri::command]
fn list_minion_app_permissions(
    minion_id: String,
    db: tauri::State<'_, Arc<Database>>,
) -> Result<Vec<MinionAppPermission>, String> {
    db.list_minion_app_permissions(&minion_id)
}

#[tauri::command]
fn set_minion_app_permission(
    minion_id: String,
    app_id: String,
    access_mode: String,
    db: tauri::State<'_, Arc<Database>>,
) -> Result<Option<MinionAppPermission>, String> {
    db.set_minion_app_permission(&minion_id, &app_id, &access_mode)
}

#[tauri::command]
fn list_thread_approvals(
    thread_id: String,
    db: tauri::State<'_, Arc<Database>>,
) -> Result<Vec<ActionApproval>, String> {
    db.list_thread_approvals(&thread_id)
}

#[tauri::command]
fn list_channel_approvals(
    channel_id: String,
    db: tauri::State<'_, Arc<Database>>,
) -> Result<Vec<ActionApproval>, String> {
    db.list_channel_approvals(&channel_id)
}

#[tauri::command]
fn list_pending_approvals(
    db: tauri::State<'_, Arc<Database>>,
) -> Result<Vec<ActionApproval>, String> {
    db.list_pending_approvals()
}

#[tauri::command]
fn decide_action_approval(
    approval_id: String,
    approved: bool,
    note: Option<String>,
    db: tauri::State<'_, Arc<Database>>,
    broker: tauri::State<'_, Arc<ApprovalBroker>>,
    mobile: tauri::State<'_, Arc<mobile_gateway::MobileGatewayRuntime>>,
) -> Result<ActionApproval, String> {
    let delivered = broker.decide(&approval_id, approved, note)?;
    let card = db.get_action_approval(&approval_id)?;
    if !delivered && card.status == "pending" {
        return Err("This approval request is no longer waiting.".into());
    }
    mobile.broadcast_event(
        "approval.resolved",
        serde_json::json!({
            "kind": "resolved",
            "targetKind": "action_approval",
            "targetId": card.id,
            "status": card.status,
            "approval": card,
        }),
    );
    Ok(card)
}

// ---- Minion Browser & Show Me Workflow Commands (B6) ----

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
struct SetBrowserSettingsInput {
    minion_id: String,
    access_mode: String,
    headless: bool,
    start_url: Option<String>,
}

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
struct SaveWorkflowInput {
    id: Option<String>,
    minion_id: String,
    name: String,
    description: Option<String>,
    start_url: Option<String>,
    steps: Vec<BrowserWorkflowStep>,
}

#[tauri::command]
fn detect_browsers(
    db: tauri::State<'_, Arc<Database>>,
    browser: tauri::State<'_, Arc<BrowserManager>>,
) -> Result<Vec<DetectedBrowser>, String> {
    let custom = db.get_setting("custom_browser_path").ok().flatten();
    Ok(browser.detect_browsers(custom.as_deref()))
}

#[tauri::command]
fn get_minion_browser_settings(
    minion_id: String,
    db: tauri::State<'_, Arc<Database>>,
) -> Result<MinionBrowserSettings, String> {
    db.get_minion_browser_settings(&minion_id)
}

#[tauri::command]
fn list_all_minion_browser_settings(
    db: tauri::State<'_, Arc<Database>>,
) -> Result<Vec<MinionBrowserSettings>, String> {
    db.list_all_minion_browser_settings()
}

#[tauri::command]
fn set_minion_browser_settings(
    input: SetBrowserSettingsInput,
    db: tauri::State<'_, Arc<Database>>,
) -> Result<MinionBrowserSettings, String> {
    db.set_minion_browser_settings(
        &input.minion_id,
        &input.access_mode,
        input.headless,
        input.start_url.as_deref().unwrap_or(""),
    )
}

#[tauri::command]
fn get_minion_browser_status(
    minion_id: String,
    browser: tauri::State<'_, Arc<BrowserManager>>,
) -> Result<MinionBrowserStatus, String> {
    browser.get_status(&minion_id)
}

#[tauri::command]
fn list_browser_statuses(
    browser: tauri::State<'_, Arc<BrowserManager>>,
) -> Result<Vec<MinionBrowserStatus>, String> {
    browser.list_statuses()
}

#[tauri::command]
async fn open_minion_browser(
    minion_id: String,
    start_url: Option<String>,
    app: tauri::AppHandle,
    db: tauri::State<'_, Arc<Database>>,
    browser: tauri::State<'_, Arc<BrowserManager>>,
) -> Result<MinionBrowserStatus, String> {
    let db = Arc::clone(db.inner());
    let browser = Arc::clone(browser.inner());
    let status = tauri::async_runtime::spawn_blocking(move || {
        let _operation = browser.begin(&minion_id)?;
        let settings = db.get_minion_browser_settings(&minion_id)?;
        let custom = db.get_setting("custom_browser_path").ok().flatten();
        let effective_url = start_url.or_else(|| {
            let s = settings.start_url.trim();
            (!s.is_empty()).then(|| s.to_string())
        });
        // Opening from the UI always opens visibly so the owner can sign in or watch.
        browser.open_for_owner(&minion_id, effective_url.as_deref(), custom.as_deref(), false)
    })
    .await
    .map_err(|_| "Could not open this minion's browser. Try again.".to_string())??;

    let _ = app.emit(
        BROWSER_EVENT_NAME,
        BrowserUiEvent {
            kind: "status".to_string(),
            minion_id: status.minion_id.clone(),
            status: Some(status.clone()),
            step: None,
        },
    );
    Ok(status)
}

#[tauri::command]
async fn close_minion_browser(
    minion_id: String,
    app: tauri::AppHandle,
    browser: tauri::State<'_, Arc<BrowserManager>>,
) -> Result<MinionBrowserStatus, String> {
    let manager = Arc::clone(browser.inner());
    let id = minion_id.clone();
    let status = tauri::async_runtime::spawn_blocking(move || {
        let _ = manager.close_minion_browser(&id)?;
        manager.get_status(&id)
    })
    .await
    .map_err(|_| "Could not finish this browser action.")??;
    let _ = app.emit(
        BROWSER_EVENT_NAME,
        BrowserUiEvent {
            kind: "status".to_string(),
            minion_id: minion_id.clone(),
            status: Some(status.clone()),
            step: None,
        },
    );
    Ok(status)
}

#[tauri::command]
async fn clear_minion_browser_session(
    minion_id: String,
    app: tauri::AppHandle,
    browser: tauri::State<'_, Arc<BrowserManager>>,
) -> Result<MinionBrowserStatus, String> {
    let manager = Arc::clone(browser.inner());
    let id = minion_id.clone();
    let status = tauri::async_runtime::spawn_blocking(move || {
        manager.clear_minion_profile(&id)?;
        manager.get_status(&id)
    })
    .await
    .map_err(|_| "Could not finish this browser action.")??;
    let _ = app.emit(
        BROWSER_EVENT_NAME,
        BrowserUiEvent {
            kind: "status".to_string(),
            minion_id: minion_id.clone(),
            status: Some(status.clone()),
            step: None,
        },
    );
    Ok(status)
}

#[tauri::command]
async fn start_show_me_recording(
    minion_id: String,
    start_url: Option<String>,
    app: tauri::AppHandle,
    db: tauri::State<'_, Arc<Database>>,
    browser: tauri::State<'_, Arc<BrowserManager>>,
) -> Result<MinionBrowserStatus, String> {
    let db = Arc::clone(db.inner());
    let browser = Arc::clone(browser.inner());
    let app_events = app.clone();
    tauri::async_runtime::spawn_blocking(move || {
        let _operation = browser.begin(&minion_id)?;
        let _ = db.get_minion(&minion_id)?;
        let custom = db.get_setting("custom_browser_path").ok().flatten();
        browser.start_show_me_recording(
            &minion_id,
            start_url.as_deref(),
            custom.as_deref(),
            Arc::new(move |ev: BrowserUiEvent| {
                let _ = app_events.emit(BROWSER_EVENT_NAME, ev);
            }),
        )
    })
    .await
    .map_err(|_| "Could not start Show Me recording. Try again.".to_string())?
}

#[tauri::command]
async fn stop_show_me_recording(
    minion_id: String,
    app: tauri::AppHandle,
    browser: tauri::State<'_, Arc<BrowserManager>>,
) -> Result<Vec<BrowserWorkflowStep>, String> {
    let manager = Arc::clone(browser.inner());
    let id = minion_id.clone();
    let (steps, status) = tauri::async_runtime::spawn_blocking(move || {
        let steps = manager.stop_show_me_recording(&id)?;
        Ok::<_, String>((steps, manager.get_status(&id).ok()))
    })
    .await
    .map_err(|_| "Could not finish this browser action.")??;
    let _ = app.emit(
        BROWSER_EVENT_NAME,
        BrowserUiEvent {
            kind: "show_me_stopped".to_string(),
            minion_id,
            status,
            step: None,
        },
    );
    Ok(steps)
}

#[tauri::command]
fn list_browser_workflows(
    minion_id: String,
    db: tauri::State<'_, Arc<Database>>,
) -> Result<Vec<BrowserWorkflow>, String> {
    db.list_browser_workflows(&minion_id)
}

#[tauri::command]
fn list_all_browser_workflows(
    db: tauri::State<'_, Arc<Database>>,
) -> Result<Vec<BrowserWorkflow>, String> {
    db.list_all_browser_workflows()
}

#[tauri::command]
fn save_browser_workflow(
    input: SaveWorkflowInput,
    db: tauri::State<'_, Arc<Database>>,
) -> Result<BrowserWorkflow, String> {
    let desc = input.description.as_deref().unwrap_or("");
    let url = input.start_url.as_deref().unwrap_or("");
    if let Some(ref existing_id) = input.id {
        if db.get_browser_workflow(existing_id)?.minion_id != input.minion_id {
            return Err("This workflow belongs to another teammate.".into());
        }
        db.update_browser_workflow(existing_id, &input.name, desc, url, &input.steps)
    } else {
        db.create_browser_workflow(&input.minion_id, &input.name, desc, url, &input.steps)
    }
}

#[tauri::command]
fn delete_browser_workflow(
    id: String,
    db: tauri::State<'_, Arc<Database>>,
) -> Result<(), String> {
    db.delete_browser_workflow(&id)
}

#[tauri::command]
async fn run_browser_workflow(
    workflow_id: String,
    app: tauri::AppHandle,
    db: tauri::State<'_, Arc<Database>>,
    browser: tauri::State<'_, Arc<BrowserManager>>,
) -> Result<WorkflowReplayResult, String> {
    let db = Arc::clone(db.inner());
    let browser_bg = Arc::clone(browser.inner());
    let browser_after = Arc::clone(browser.inner());
    let (minion_id, result) = tauri::async_runtime::spawn_blocking(move || {
        let workflow = db.get_browser_workflow(&workflow_id)?;
        let _operation = browser_bg.begin(&workflow.minion_id)?;
        let settings = db.get_minion_browser_settings(&workflow.minion_id)?;
        let custom = db.get_setting("custom_browser_path").ok().flatten();
        let res = browser_bg.replay_workflow(
            &workflow.minion_id,
            &workflow,
            settings.headless,
            custom.as_deref(),
            true,
            || {
                db.get_browser_workflow(&workflow.id)
                    .is_ok_and(|w| w == workflow)
            },
        )?;
        let _ = db.mark_browser_workflow_ran(&workflow.id);
        Ok::<_, String>((workflow.minion_id, res))
    })
    .await
    .map_err(|_| "Could not replay this workflow. Try again.".to_string())??;

    if let Ok(status) = browser_after.get_status(&minion_id) {
        let _ = app.emit(
            BROWSER_EVENT_NAME,
            BrowserUiEvent {
                kind: "status".to_string(),
                minion_id,
                status: Some(status),
                step: None,
            },
        );
    }
    Ok(result)
}

// ---- Scheduled Automations, Backup Models & Morning Briefing Commands (B7) ----

fn build_scheduler_ctx(app: &tauri::AppHandle) -> Result<SchedulerContext, String> {
    let db = Arc::clone(app.state::<Arc<Database>>().inner());
    let workspace = Arc::clone(app.state::<Arc<WorkspaceRoot>>().inner());
    let accounts_root = Arc::clone(app.state::<Arc<ProviderAccountsRoot>>().inner());
    let runtime = Arc::clone(app.state::<Arc<ChatRuntime>>().inner());
    let secrets = Arc::clone(app.state::<Arc<SecretStore>>().inner());
    let broker = Arc::clone(app.state::<Arc<ApprovalBroker>>().inner());
    let browser = Arc::clone(app.state::<Arc<BrowserManager>>().inner());
    let app_for_approval = app.clone();
    let app_for_auto = app.clone();
    let mobile_for_approval = app
        .try_state::<Arc<mobile_gateway::MobileGatewayRuntime>>()
        .map(|s| Arc::clone(s.inner()));
    let mobile_for_auto = mobile_for_approval.clone();
    Ok(SchedulerContext {
        db,
        workspace,
        accounts_root,
        runtime,
        secrets,
        broker,
        browser,
        on_approval: Arc::new(move |ev: ActionApprovalEvent| {
            let _ = app_for_approval.emit(ACTIONS_EVENT_NAME, &ev);
            if let Some(ref mg) = mobile_for_approval {
                let event_name = if ev.kind == "requested" {
                    "approval.requested"
                } else {
                    "approval.resolved"
                };
                mg.broadcast_event(
                    event_name,
                    serde_json::json!({
                        "kind": ev.kind,
                        "targetKind": "action_approval",
                        "targetId": ev.approval.id,
                        "status": ev.approval.status,
                        "summary": ev.approval.action_title,
                        "approval": ev.approval,
                    }),
                );
            }
        }),
        on_automation_event: Arc::new(move |ev: AutomationUiEvent| {
            let _ = app_for_auto.emit(AUTOMATIONS_EVENT_NAME, &ev);
            if let Some(ref mg) = mobile_for_auto {
                if ev.kind == "briefing_updated"
                    || ev.run.as_ref().is_some_and(|r| r.status != "running")
                {
                    mg.broadcast_event("briefing.updated", serde_json::json!(ev));
                }
            }
        }),
    })
}

#[tauri::command]
fn list_starter_automation_templates() -> Vec<StarterAutomationTemplate> {
    STARTER_AUTOMATION_TEMPLATES.to_vec()
}

#[tauri::command]
fn list_automations(db: tauri::State<'_, Arc<Database>>) -> Result<Vec<Automation>, String> {
    db.list_automations()
}

#[tauri::command]
fn save_automation(
    input: SaveAutomationInput,
    db: tauri::State<'_, Arc<Database>>,
) -> Result<Automation, String> {
    let enabled = input.enabled.unwrap_or(true);
    let next_run = if enabled {
        compute_next_run_at(
            input.schedule_kind.trim(),
            input.schedule_time.as_deref().unwrap_or("08:00"),
            input.schedule_days.as_deref().unwrap_or(&[]),
            input.interval_hours.unwrap_or(4),
            db::now_unix_ms(),
        )
    } else {
        None
    };
    db.save_automation(&input, next_run)
}

#[tauri::command]
fn set_automation_enabled(
    id: String,
    enabled: bool,
    db: tauri::State<'_, Arc<Database>>,
) -> Result<Automation, String> {
    db.set_automation_enabled(&id, enabled)
}

#[tauri::command]
fn delete_automation(id: String, db: tauri::State<'_, Arc<Database>>) -> Result<(), String> {
    db.delete_automation(&id)
}

#[tauri::command]
fn run_automation_now(
    id: String,
    detected_default: Option<String>,
    app: tauri::AppHandle,
    scheduler: tauri::State<'_, Arc<SchedulerRuntime>>,
) -> Result<AutomationRun, String> {
    let ctx = build_scheduler_ctx(&app)?;
    scheduler
        .inner()
        .trigger_manual_run(&ctx, &id, detected_default)
}

#[tauri::command]
fn stop_automation_run(
    run_id: String,
    scheduler: tauri::State<'_, Arc<SchedulerRuntime>>,
) -> Result<bool, String> {
    Ok(scheduler.stop_run(&run_id))
}

#[tauri::command]
fn list_automation_runs(
    automation_id: Option<String>,
    limit: Option<usize>,
    db: tauri::State<'_, Arc<Database>>,
) -> Result<Vec<AutomationRun>, String> {
    db.list_automation_runs(automation_id.as_deref(), limit.unwrap_or(30))
}

#[tauri::command]
fn get_morning_briefing(
    hours_back: Option<i64>,
    db: tauri::State<'_, Arc<Database>>,
) -> Result<MorningBriefingSnapshot, String> {
    build_morning_briefing(&db, hours_back.unwrap_or(24))
}

#[tauri::command]
fn get_calendar_range(
    range_start_ms: i64,
    range_end_ms: i64,
    db: tauri::State<'_, Arc<Database>>,
) -> Result<CalendarRangeSnapshot, String> {
    build_calendar_range(&db, range_start_ms, range_end_ms, db::now_unix_ms())
}

#[tauri::command]
fn reconcile_calendar_clock(db: tauri::State<'_, Arc<Database>>) -> Result<usize, String> {
    reconcile_schedule_clock_changes(&db, db::now_unix_ms())
}

#[tauri::command]
fn acknowledge_briefing_runs(
    run_ids: Option<Vec<String>>,
    db: tauri::State<'_, Arc<Database>>,
) -> Result<usize, String> {
    db.acknowledge_briefing_runs(run_ids.as_deref())
}

#[tauri::command]
fn generate_morning_briefing(
    detected_default: Option<String>,
    app: tauri::AppHandle,
    scheduler: tauri::State<'_, Arc<SchedulerRuntime>>,
) -> Result<AutomationRun, String> {
    let ctx = build_scheduler_ctx(&app)?;
    scheduler
        .inner()
        .generate_briefing_digest(&ctx, detected_default.as_deref())
}

#[tauri::command]
fn get_autostart_status() -> AutostartStatus {
    read_autostart_status()
}

#[tauri::command]
fn set_autostart_enabled(enabled: bool) -> Result<AutostartStatus, String> {
    write_autostart_enabled(enabled)
}

#[tauri::command]
fn get_usage_overview(
    computer_id: Option<String>,
    source: Option<String>,
    account_id: Option<String>,
    limit: Option<usize>,
    db: tauri::State<'_, Arc<Database>>,
) -> Result<UsageOverview, String> {
    build_usage_overview(
        &db,
        computer_id.as_deref(),
        source.as_deref(),
        account_id.as_deref(),
        limit.unwrap_or(150),
    )
}

#[tauri::command]
fn set_provider_history_access(
    account_id: String,
    enabled: bool,
    db: tauri::State<'_, Arc<Database>>,
) -> Result<db::ProviderHistoryAccess, String> {
    db.set_provider_history_access(&account_id, enabled)
}

#[tauri::command]
async fn import_provider_history(
    account_id: String,
    db: tauri::State<'_, Arc<Database>>,
    accounts_root: tauri::State<'_, Arc<ProviderAccountsRoot>>,
) -> Result<HistoryImportResult, String> {
    let db = Arc::clone(db.inner());
    let root = Arc::clone(accounts_root.inner());
    tauri::async_runtime::spawn_blocking(move || {
        import_provider_history_for_account(&db, &root, &account_id)
    })
    .await
    .map_err(|_| "Usage import task interrupted.".to_string())?
}

#[tauri::command]
fn remove_imported_provider_history(
    account_id: String,
    db: tauri::State<'_, Arc<Database>>,
) -> Result<RemoveImportedResult, String> {
    remove_imported_history_for_account(&db, &account_id)
}

#[tauri::command]
async fn refresh_provider_quota(
    account_id: String,
    db: tauri::State<'_, Arc<Database>>,
    accounts_root: tauri::State<'_, Arc<ProviderAccountsRoot>>,
) -> Result<Vec<db::ProviderQuotaSnapshot>, String> {
    let db = Arc::clone(db.inner());
    let root = Arc::clone(accounts_root.inner());
    tauri::async_runtime::spawn_blocking(move || {
        refresh_provider_quota_for_account(&db, &root, &account_id)
    })
    .await
    .map_err(|_| "Quota refresh task interrupted.".to_string())?
}

#[tauri::command]
async fn get_usage_dashboard(
    query: DashboardQuery,
    db: tauri::State<'_, Arc<Database>>,
) -> Result<UsageDashboard, String> {
    let db = Arc::clone(db.inner());
    tauri::async_runtime::spawn_blocking(move || {
        let resolved = resolve_usage_window(&query, now_ms())?;
        db.query_usage_dashboard(&resolved)
    })
    .await
    .map_err(|_| "Usage dashboard query interrupted.".to_string())?
}

#[tauri::command]
async fn list_usage_budgets(
    db: tauri::State<'_, Arc<Database>>,
) -> Result<Vec<BudgetProgress>, String> {
    let db = Arc::clone(db.inner());
    tauri::async_runtime::spawn_blocking(move || db.list_usage_budgets_now())
        .await
        .map_err(|_| "Usage budgets query interrupted.".to_string())?
}

#[tauri::command]
async fn create_usage_budget(
    input: BudgetInput,
    db: tauri::State<'_, Arc<Database>>,
) -> Result<BudgetProgress, String> {
    let db = Arc::clone(db.inner());
    tauri::async_runtime::spawn_blocking(move || db.create_usage_budget_now(&input))
        .await
        .map_err(|_| "Budget save interrupted.".to_string())?
}

#[tauri::command]
async fn update_usage_budget(
    id: String,
    patch: BudgetPatch,
    db: tauri::State<'_, Arc<Database>>,
) -> Result<BudgetProgress, String> {
    let db = Arc::clone(db.inner());
    tauri::async_runtime::spawn_blocking(move || db.update_usage_budget_now(&id, &patch))
        .await
        .map_err(|_| "Budget update interrupted.".to_string())?
}

#[tauri::command]
async fn delete_usage_budget(
    id: String,
    db: tauri::State<'_, Arc<Database>>,
) -> Result<(), String> {
    let db = Arc::clone(db.inner());
    tauri::async_runtime::spawn_blocking(move || db.delete_usage_budget(&id))
        .await
        .map_err(|_| "Budget deletion interrupted.".to_string())?
}

#[tauri::command]
async fn list_usage_budget_alerts(
    db: tauri::State<'_, Arc<Database>>,
) -> Result<Vec<BudgetAlert>, String> {
    let db = Arc::clone(db.inner());
    tauri::async_runtime::spawn_blocking(move || db.list_usage_budget_alerts_now())
        .await
        .map_err(|_| "Budget warnings query interrupted.".to_string())?
}

#[tauri::command]
async fn acknowledge_usage_budget_alert(
    id: String,
    db: tauri::State<'_, Arc<Database>>,
) -> Result<(), String> {
    let db = Arc::clone(db.inner());
    tauri::async_runtime::spawn_blocking(move || {
        db.acknowledge_usage_budget_alert(&id, now_ms())?;
        Ok(())
    })
    .await
    .map_err(|_| "Budget warning dismissal interrupted.".to_string())?
}

// ---- Library Commands (Bucket B.09) ----

fn deserialize_double_option<'de, T, D>(deserializer: D) -> Result<Option<Option<T>>, D::Error>
where
    T: Deserialize<'de>,
    D: serde::Deserializer<'de>,
{
    Deserialize::deserialize(deserializer).map(Some)
}

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
struct UpdateLibraryItemInput {
    id: String,
    title: Option<String>,
    #[serde(default, deserialize_with = "deserialize_double_option")]
    folder_id: Option<Option<String>>,
}

#[tauri::command]
async fn list_library_items(
    query: Option<library::LibraryQuery>,
    db: tauri::State<'_, Arc<Database>>,
) -> Result<library::LibraryPage, String> {
    let db = Arc::clone(db.inner());
    let q = query.unwrap_or_default();
    tauri::async_runtime::spawn_blocking(move || db.list_library_items(&q))
        .await
        .map_err(|_| "Library query interrupted.".to_string())?
}

#[tauri::command]
async fn sync_library(
    db: tauri::State<'_, Arc<Database>>,
    workspace: tauri::State<'_, Arc<WorkspaceRoot>>,
) -> Result<library::LibrarySyncSummary, String> {
    let db = Arc::clone(db.inner());
    let workspace = Arc::clone(workspace.inner());
    tauri::async_runtime::spawn_blocking(move || {
        library::sync_workspace_library_impl(&db, &workspace)
    })
    .await
    .map_err(|_| "Library sync interrupted.".to_string())?
}

#[tauri::command]
async fn upload_library_file(
    input: library::UploadLibraryFileInput,
    db: tauri::State<'_, Arc<Database>>,
    workspace: tauri::State<'_, Arc<WorkspaceRoot>>,
) -> Result<library::LibraryItem, String> {
    let db = Arc::clone(db.inner());
    let workspace = Arc::clone(workspace.inner());
    tauri::async_runtime::spawn_blocking(move || {
        library::upload_library_file_impl(&db, &workspace, input)
    })
    .await
    .map_err(|_| "File upload interrupted.".to_string())?
}

#[tauri::command]
async fn save_deliverable_to_library(
    input: library::SaveDeliverableInput,
    db: tauri::State<'_, Arc<Database>>,
    workspace: tauri::State<'_, Arc<WorkspaceRoot>>,
) -> Result<library::LibraryItem, String> {
    let db = Arc::clone(db.inner());
    let workspace = Arc::clone(workspace.inner());
    tauri::async_runtime::spawn_blocking(move || {
        library::save_deliverable_to_library_impl(&db, &workspace, input)
    })
    .await
    .map_err(|_| "Deliverable save interrupted.".to_string())?
}

#[tauri::command]
async fn get_library_item_preview(
    id: String,
    db: tauri::State<'_, Arc<Database>>,
    workspace: tauri::State<'_, Arc<WorkspaceRoot>>,
) -> Result<library::LibraryPreview, String> {
    let db = Arc::clone(db.inner());
    let workspace = Arc::clone(workspace.inner());
    tauri::async_runtime::spawn_blocking(move || {
        library::read_library_item_preview_impl(&db, &workspace, &id)
    })
    .await
    .map_err(|_| "File preview interrupted.".to_string())?
}

#[tauri::command]
async fn get_library_version_preview(
    id: String,
    version_number: i64,
    db: tauri::State<'_, Arc<Database>>,
    workspace: tauri::State<'_, Arc<WorkspaceRoot>>,
) -> Result<library::LibraryPreview, String> {
    let db = Arc::clone(db.inner());
    let workspace = Arc::clone(workspace.inner());
    tauri::async_runtime::spawn_blocking(move || {
        library::read_library_version_preview_impl(&db, &workspace, &id, Some(version_number))
    })
    .await
    .map_err(|_| "Version preview interrupted.".to_string())?
}

#[tauri::command]
fn get_library_item_knowledge_detail(
    id: String,
    db: tauri::State<'_, Arc<Database>>,
) -> Result<library::LibraryItemKnowledgeDetail, String> {
    library::get_library_item_knowledge_detail_impl(&db, &id)
}

#[tauri::command]
async fn replace_library_file(
    input: library::ReplaceLibraryFileInput,
    db: tauri::State<'_, Arc<Database>>,
    workspace: tauri::State<'_, Arc<WorkspaceRoot>>,
) -> Result<library::LibraryItemKnowledgeDetail, String> {
    let db = Arc::clone(db.inner());
    let workspace = Arc::clone(workspace.inner());
    tauri::async_runtime::spawn_blocking(move || {
        library::replace_library_file_impl(&db, &workspace, input)
    })
    .await
    .map_err(|_| "File replacement interrupted.".to_string())?
}

#[tauri::command]
async fn restore_library_version(
    item_id: String,
    version_number: i64,
    change_note: Option<String>,
    db: tauri::State<'_, Arc<Database>>,
    workspace: tauri::State<'_, Arc<WorkspaceRoot>>,
) -> Result<library::LibraryItemKnowledgeDetail, String> {
    let db = Arc::clone(db.inner());
    let workspace = Arc::clone(workspace.inner());
    tauri::async_runtime::spawn_blocking(move || {
        library::restore_library_version_impl(
            &db,
            &workspace,
            &item_id,
            version_number,
            change_note.as_deref(),
        )
    })
    .await
    .map_err(|_| "Version restore interrupted.".to_string())?
}

#[tauri::command]
fn set_library_item_access(
    input: library::SetLibraryAccessInput,
    db: tauri::State<'_, Arc<Database>>,
) -> Result<library::LibraryItemKnowledgeDetail, String> {
    let item = db.set_library_item_access(&input)?;
    library::get_library_item_knowledge_detail_impl(&db, &item.id)
}

#[tauri::command]
fn revoke_library_item_access(
    item_id: String,
    db: tauri::State<'_, Arc<Database>>,
) -> Result<library::LibraryItemKnowledgeDetail, String> {
    let item = db.revoke_library_item_access(&item_id)?;
    library::get_library_item_knowledge_detail_impl(&db, &item.id)
}

#[tauri::command]
fn list_library_access_events(
    item_id: Option<String>,
    limit: Option<usize>,
    db: tauri::State<'_, Arc<Database>>,
) -> Result<Vec<library::LibraryAccessEvent>, String> {
    db.list_library_access_events(item_id.as_deref(), limit.unwrap_or(50))
}

#[tauri::command]
fn get_workspace_knowledge_isolation_status(
    db: tauri::State<'_, Arc<Database>>,
) -> Result<bool, String> {
    db.workspace_requires_knowledge_isolation()
}

#[tauri::command]
fn create_library_folder(
    name: String,
    parent_id: Option<String>,
    db: tauri::State<'_, Arc<Database>>,
) -> Result<library::LibraryFolder, String> {
    db.create_library_folder(&name, parent_id.as_deref())
}

#[tauri::command]
fn rename_library_folder(
    id: String,
    name: String,
    db: tauri::State<'_, Arc<Database>>,
) -> Result<library::LibraryFolder, String> {
    db.rename_library_folder(&id, &name)
}

#[tauri::command]
fn delete_library_folder(
    id: String,
    db: tauri::State<'_, Arc<Database>>,
) -> Result<(), String> {
    db.delete_library_folder(&id)
}

#[tauri::command]
fn update_library_item(
    input: UpdateLibraryItemInput,
    db: tauri::State<'_, Arc<Database>>,
) -> Result<library::LibraryItem, String> {
    let folder_patch = input.folder_id.as_ref().map(|inner| inner.as_deref());
    db.update_library_item(&input.id, input.title.as_deref(), folder_patch)
}

#[tauri::command]
async fn delete_library_item(
    id: String,
    db: tauri::State<'_, Arc<Database>>,
    workspace: tauri::State<'_, Arc<WorkspaceRoot>>,
) -> Result<(), String> {
    let db = Arc::clone(db.inner());
    let workspace = Arc::clone(workspace.inner());
    tauri::async_runtime::spawn_blocking(move || {
        library::delete_library_item_impl(&db, &workspace, &id)
    })
    .await
    .map_err(|_| "File removal interrupted.".to_string())?
}

#[tauri::command]
fn open_library_item_external(
    id: String,
    app: tauri::AppHandle,
    db: tauri::State<'_, Arc<Database>>,
    workspace: tauri::State<'_, Arc<WorkspaceRoot>>,
) -> Result<(), String> {
    let item = db.get_library_item(&id)?;
    let path = library::resolve_safe_rel_path(&workspace, &item.storage_kind, &item.rel_path)?;
    let raw_path = path
        .to_str()
        .ok_or_else(|| "Library file path contains invalid UTF-8.".to_string())?;
    #[cfg(windows)]
    let open_target = raw_path.strip_prefix(r"\\?\").unwrap_or(raw_path);
    #[cfg(not(windows))]
    let open_target = raw_path;

    app.opener()
        .open_path(open_target, None::<&str>)
        .map_err(|e| format!("Failed to open file: {e}"))
}

#[tauri::command]
fn open_library_item_folder(
    id: String,
    app: tauri::AppHandle,
    db: tauri::State<'_, Arc<Database>>,
    workspace: tauri::State<'_, Arc<WorkspaceRoot>>,
) -> Result<(), String> {
    let item = db.get_library_item(&id)?;
    let path = library::resolve_safe_rel_path(&workspace, &item.storage_kind, &item.rel_path)?;
    let raw_path = path
        .to_str()
        .ok_or_else(|| "Library file path contains invalid UTF-8.".to_string())?;
    #[cfg(windows)]
    let target = raw_path.strip_prefix(r"\\?\").unwrap_or(raw_path);
    #[cfg(not(windows))]
    let target = raw_path;

    app.opener()
        .reveal_item_in_dir(target)
        .or_else(|_| {
            let parent = path.parent().and_then(|p| p.to_str()).unwrap_or(raw_path);
            #[cfg(windows)]
            let parent_target = parent.strip_prefix(r"\\?\").unwrap_or(parent);
            #[cfg(not(windows))]
            let parent_target = parent;
            app.opener().open_path(parent_target, None::<&str>)
        })
        .map_err(|e| format!("Failed to show file in folder: {e}"))
}

#[tauri::command]
fn list_crm_companies(
    query: Option<crm::CrmListQuery>,
    db: tauri::State<'_, Arc<Database>>,
) -> Result<crm::CrmListPage<crm::CrmCompany>, String> {
    db.list_crm_companies(&query.unwrap_or_default())
}

#[tauri::command]
fn list_crm_contacts(
    query: Option<crm::CrmListQuery>,
    db: tauri::State<'_, Arc<Database>>,
) -> Result<crm::CrmListPage<crm::CrmContact>, String> {
    db.list_crm_contacts(&query.unwrap_or_default())
}

#[tauri::command]
fn list_crm_activities(
    query: Option<crm::CrmActivityQuery>,
    db: tauri::State<'_, Arc<Database>>,
) -> Result<crm::CrmListPage<crm::CrmActivity>, String> {
    db.list_crm_activities(&query.unwrap_or_default())
}

#[tauri::command]
fn get_crm_company_detail(
    company_id: String,
    db: tauri::State<'_, Arc<Database>>,
) -> Result<crm::CrmCompanyDetail, String> {
    db.get_crm_company_detail(&company_id)
}

#[tauri::command]
fn get_crm_contact_detail(
    contact_id: String,
    db: tauri::State<'_, Arc<Database>>,
) -> Result<crm::CrmContactDetail, String> {
    db.get_crm_contact_detail(&contact_id)
}

#[tauri::command]
fn check_crm_duplicates(
    input: crm::CheckCrmDuplicatesInput,
    db: tauri::State<'_, Arc<Database>>,
) -> Result<Vec<crm::CrmDuplicateCandidate>, String> {
    db.check_crm_duplicates(&input)
}

#[tauri::command]
fn save_crm_company(
    input: crm::SaveCrmCompanyInput,
    db: tauri::State<'_, Arc<Database>>,
) -> Result<crm::CrmCompany, String> {
    db.save_crm_company(&input)
}

#[tauri::command]
fn save_crm_contact(
    input: crm::SaveCrmContactInput,
    db: tauri::State<'_, Arc<Database>>,
) -> Result<crm::CrmContact, String> {
    db.save_crm_contact(&input)
}

#[tauri::command]
fn archive_crm_company(
    company_id: String,
    archived: bool,
    db: tauri::State<'_, Arc<Database>>,
) -> Result<(), String> {
    db.archive_crm_company(&company_id, archived)
}

#[tauri::command]
fn archive_crm_contact(
    contact_id: String,
    archived: bool,
    db: tauri::State<'_, Arc<Database>>,
) -> Result<(), String> {
    db.archive_crm_contact(&contact_id, archived)
}

#[tauri::command]
fn merge_crm_companies(
    source_id: String,
    target_id: String,
    db: tauri::State<'_, Arc<Database>>,
) -> Result<crm::CrmCompany, String> {
    db.merge_crm_companies(&source_id, &target_id)
}

#[tauri::command]
fn merge_crm_contacts(
    source_id: String,
    target_id: String,
    db: tauri::State<'_, Arc<Database>>,
) -> Result<crm::CrmContact, String> {
    db.merge_crm_contacts(&source_id, &target_id)
}

#[tauri::command]
fn add_crm_note(
    input: crm::AddCrmNoteInput,
    db: tauri::State<'_, Arc<Database>>,
) -> Result<crm::CrmActivity, String> {
    db.add_crm_note(&input)
}

#[tauri::command]
fn link_crm_file(
    input: crm::LinkCrmFileInput,
    db: tauri::State<'_, Arc<Database>>,
) -> Result<crm::CrmActivity, String> {
    db.link_crm_file(&input)
}

#[tauri::command]
fn link_crm_conversation(
    input: crm::LinkCrmConversationInput,
    db: tauri::State<'_, Arc<Database>>,
) -> Result<crm::CrmActivity, String> {
    db.link_crm_conversation(&input)
}

#[tauri::command]
fn list_crm_linkable_conversations(
    db: tauri::State<'_, Arc<Database>>,
) -> Result<crm::CrmLinkableConversations, String> {
    db.list_crm_linkable_conversations()
}

#[tauri::command]
fn list_linkable_permitted_messages(
    contact_id: Option<String>,
    company_id: Option<String>,
    db: tauri::State<'_, Arc<Database>>,
) -> Result<Vec<crm::LinkablePermittedMessage>, String> {
    db.list_linkable_permitted_messages(contact_id.as_deref(), company_id.as_deref())
}

#[tauri::command]
fn link_crm_permitted_message(
    input: crm::LinkCrmMessageInput,
    db: tauri::State<'_, Arc<Database>>,
) -> Result<crm::CrmActivity, String> {
    db.link_crm_permitted_message(&input)
}

#[tauri::command]
fn delete_crm_activity(
    activity_id: String,
    db: tauri::State<'_, Arc<Database>>,
) -> Result<(), String> {
    db.delete_crm_activity(&activity_id)
}

#[tauri::command]
fn list_crm_stages(db: tauri::State<'_, Arc<Database>>) -> Result<Vec<crm::CrmStage>, String> {
    db.list_crm_stages()
}

#[tauri::command]
fn save_crm_stage(
    input: crm::SaveCrmStageInput,
    db: tauri::State<'_, Arc<Database>>,
) -> Result<crm::CrmStage, String> {
    db.save_crm_stage(&input)
}

#[tauri::command]
fn reorder_crm_stages(
    stage_ids: Vec<String>,
    db: tauri::State<'_, Arc<Database>>,
) -> Result<Vec<crm::CrmStage>, String> {
    db.reorder_crm_stages(&stage_ids)
}

#[tauri::command]
fn delete_crm_stage(
    stage_id: String,
    reassign_stage_id: Option<String>,
    db: tauri::State<'_, Arc<Database>>,
) -> Result<(), String> {
    db.delete_crm_stage(&stage_id, reassign_stage_id.as_deref())
}

#[tauri::command]
fn list_crm_deals(
    query: Option<crm::CrmDealQuery>,
    db: tauri::State<'_, Arc<Database>>,
) -> Result<crm::CrmListPage<crm::CrmDeal>, String> {
    db.list_crm_deals(&query.unwrap_or_default())
}

#[tauri::command]
fn get_crm_deal_detail(
    deal_id: String,
    db: tauri::State<'_, Arc<Database>>,
) -> Result<crm::CrmDealDetail, String> {
    db.get_crm_deal_detail(&deal_id)
}

#[tauri::command]
fn save_crm_deal(
    input: crm::SaveCrmDealInput,
    db: tauri::State<'_, Arc<Database>>,
) -> Result<crm::CrmDeal, String> {
    db.save_crm_deal(&input)
}

#[tauri::command]
fn move_crm_deal_stage(
    input: crm::MoveCrmDealStageInput,
    db: tauri::State<'_, Arc<Database>>,
) -> Result<crm::CrmDeal, String> {
    db.move_crm_deal_stage(&input)
}

#[tauri::command]
fn archive_crm_deal(
    deal_id: String,
    archived: bool,
    db: tauri::State<'_, Arc<Database>>,
) -> Result<(), String> {
    db.archive_crm_deal(&deal_id, archived)
}

#[tauri::command]
fn list_crm_followups(
    query: Option<crm_followups::CrmFollowupQuery>,
    db: tauri::State<'_, Arc<Database>>,
) -> Result<crm::CrmListPage<crm_followups::CrmFollowup>, String> {
    db.list_crm_followups(&query.unwrap_or_default())
}

#[tauri::command]
fn get_crm_followup_detail(
    followup_id: String,
    db: tauri::State<'_, Arc<Database>>,
) -> Result<crm_followups::CrmFollowupDetail, String> {
    db.get_crm_followup_detail(&followup_id)
}

#[tauri::command]
fn save_crm_followup(
    input: crm_followups::SaveCrmFollowupInput,
    db: tauri::State<'_, Arc<Database>>,
) -> Result<crm_followups::CrmFollowupDetail, String> {
    db.save_crm_followup(&input)
}

#[tauri::command]
fn reschedule_crm_followup(
    input: crm_followups::RescheduleCrmFollowupInput,
    db: tauri::State<'_, Arc<Database>>,
) -> Result<crm_followups::CrmFollowupDetail, String> {
    db.reschedule_crm_followup(&input)
}

#[tauri::command]
fn decide_crm_followup(
    input: crm_followups::DecideCrmFollowupInput,
    db: tauri::State<'_, Arc<Database>>,
) -> Result<crm_followups::CrmFollowupDetail, String> {
    db.decide_crm_followup(&input)
}

#[tauri::command]
fn stop_crm_followup(
    followup_id: String,
    reason: Option<String>,
    db: tauri::State<'_, Arc<Database>>,
) -> Result<crm_followups::CrmFollowupDetail, String> {
    db.stop_crm_followup(&followup_id, reason.as_deref())
}

#[tauri::command]
fn list_crm_test_inbox(
    limit: Option<i64>,
    db: tauri::State<'_, Arc<Database>>,
) -> Result<Vec<crm_followups::CrmFollowupDelivery>, String> {
    db.list_crm_test_inbox(limit.unwrap_or(50))
}

#[tauri::command]
fn get_crm_deal_intelligence(
    deal_id: String,
    db: tauri::State<'_, Arc<Database>>,
) -> Result<crm_reports::CrmDealIntelligence, String> {
    db.get_crm_deal_intelligence(&deal_id)
}

#[tauri::command]
fn refresh_crm_deal_research(
    deal_id: String,
    db: tauri::State<'_, Arc<Database>>,
) -> Result<crm_reports::CrmDealIntelligence, String> {
    db.refresh_crm_deal_research(&deal_id)
}

#[tauri::command]
fn save_crm_research_note(
    input: crm_reports::SaveCrmResearchNoteInput,
    db: tauri::State<'_, Arc<Database>>,
) -> Result<crm_reports::CrmDealIntelligence, String> {
    db.save_crm_research_note(&input)
}

#[tauri::command]
fn delete_crm_research_note(
    note_id: String,
    db: tauri::State<'_, Arc<Database>>,
) -> Result<crm_reports::CrmDealIntelligence, String> {
    db.delete_crm_research_note(&note_id)
}

#[tauri::command]
fn set_crm_deal_score_override(
    input: crm_reports::SetCrmLeadScoreOverrideInput,
    db: tauri::State<'_, Arc<Database>>,
) -> Result<crm_reports::CrmDealIntelligence, String> {
    db.set_crm_deal_score_override(&input)
}

#[tauri::command]
fn get_crm_sales_report(
    query: Option<crm_reports::CrmSalesReportQuery>,
    db: tauri::State<'_, Arc<Database>>,
) -> Result<crm_reports::CrmSalesReport, String> {
    db.get_crm_sales_report(&query.unwrap_or_default())
}

// ---- Paired Computers & Encrypted Local Network Service (B.16) ----

#[tauri::command]
fn get_computers_overview(
    lan: tauri::State<'_, Arc<lan_service::LanRuntime>>,
) -> Result<lan_service::ComputersOverview, String> {
    lan.get_overview()
}

#[tauri::command]
fn update_local_computer_settings(
    input: lan_service::UpdateLocalComputerInput,
    lan: tauri::State<'_, Arc<lan_service::LanRuntime>>,
) -> Result<lan_service::ComputersOverview, String> {
    lan.update_local_settings(&input)
}

#[tauri::command]
fn create_pairing_invite(
    input: Option<lan_service::CreatePairingInviteInput>,
    lan: tauri::State<'_, Arc<lan_service::LanRuntime>>,
) -> Result<lan_service::PairingInviteView, String> {
    lan.create_pairing_invite(&input.unwrap_or_default())
}

#[tauri::command]
fn cancel_pairing_invite(
    invite_id: String,
    lan: tauri::State<'_, Arc<lan_service::LanRuntime>>,
) -> Result<(), String> {
    lan.cancel_pairing_invite(&invite_id)
}

#[tauri::command]
fn scan_lan_computers(
    lan: tauri::State<'_, Arc<lan_service::LanRuntime>>,
) -> Result<Vec<lan_service::DiscoveredLanHost>, String> {
    lan.scan_lan_hosts()
}

#[tauri::command]
fn pair_with_home_computer(
    input: lan_service::PairWithHomeInput,
    lan: tauri::State<'_, Arc<lan_service::LanRuntime>>,
) -> Result<lan_service::PairedComputer, String> {
    lan.pair_with_home(&input.invite_code)
}

#[tauri::command]
fn connect_to_home_computer(
    home_device_id: String,
    endpoint_override: Option<String>,
    lan: tauri::State<'_, Arc<lan_service::LanRuntime>>,
) -> Result<lan_service::ActiveHomeConnection, String> {
    lan.connect_to_home(&home_device_id, endpoint_override.as_deref())
}

#[tauri::command]
fn disconnect_from_home_computer(
    reason: Option<String>,
    lan: tauri::State<'_, Arc<lan_service::LanRuntime>>,
) -> Result<Option<lan_service::ActiveHomeConnection>, String> {
    lan.disconnect_home(reason.as_deref().unwrap_or(""))
}

#[tauri::command]
fn return_to_local_workspace(
    lan: tauri::State<'_, Arc<lan_service::LanRuntime>>,
) -> Result<(), String> {
    lan.return_to_local_workspace()
}

#[tauri::command]
fn revoke_paired_computer(
    device_id: String,
    reason: Option<String>,
    lan: tauri::State<'_, Arc<lan_service::LanRuntime>>,
) -> Result<lan_service::PairedComputer, String> {
    lan.revoke_paired_computer(&device_id, reason.as_deref())
}

#[tauri::command]
fn get_remote_workspace_snapshot(
    lan: tauri::State<'_, Arc<lan_service::LanRuntime>>,
) -> Result<lan_service::RemoteWorkspaceSnapshot, String> {
    lan.get_remote_workspace_snapshot()
}

#[tauri::command]
fn get_remote_thread_messages(
    thread_id: String,
    limit: Option<usize>,
    before_id: Option<String>,
    lan: tauri::State<'_, Arc<lan_service::LanRuntime>>,
) -> Result<MessagePage, String> {
    lan.get_remote_thread_messages(&thread_id, limit, before_id.as_deref())
}

#[tauri::command]
fn send_remote_thread_message(
    thread_id: String,
    client_message_id: String,
    content: String,
    lan: tauri::State<'_, Arc<lan_service::LanRuntime>>,
) -> Result<ChatMessage, String> {
    lan.send_remote_thread_message(&thread_id, &client_message_id, &content)
}

#[tauri::command]
fn get_remote_channel_messages(
    channel_id: String,
    limit: Option<usize>,
    before_id: Option<String>,
    lan: tauri::State<'_, Arc<lan_service::LanRuntime>>,
) -> Result<ChannelMessagePage, String> {
    lan.get_remote_channel_messages(&channel_id, limit, before_id.as_deref())
}

#[tauri::command]
fn list_network_activity_log(
    limit: Option<usize>,
    route_kind: Option<String>,
    db: tauri::State<'_, Arc<Database>>,
) -> Result<Vec<lan_service::NetworkActivityEntry>, String> {
    let entries = db.list_network_activity(limit.unwrap_or(50))?;
    if let Some(rk) = route_kind.as_deref().map(str::trim).filter(|s| !s.is_empty() && *s != "all") {
        Ok(entries.into_iter().filter(|e| e.route_kind == rk).collect())
    } else {
        Ok(entries)
    }
}

#[tauri::command]
fn list_remote_route_configs(
    db: tauri::State<'_, Arc<Database>>,
) -> Result<Vec<remote_routes::RemoteRouteConfigView>, String> {
    db.ensure_remote_route_configs()
}

#[tauri::command]
fn check_remote_route_prerequisites(
    route_kind: String,
    lan: tauri::State<'_, Arc<lan_service::LanRuntime>>,
) -> Result<remote_routes::RoutePrerequisiteCheck, String> {
    lan.check_remote_route_prerequisites(&route_kind)
}

#[tauri::command]
fn update_remote_route_config(
    input: remote_routes::UpdateRemoteRouteInput,
    lan: tauri::State<'_, Arc<lan_service::LanRuntime>>,
) -> Result<lan_service::ComputersOverview, String> {
    lan.update_remote_route_config(&input)
}

#[tauri::command]
fn set_minion_assigned_computer(
    id: String,
    computer_id: Option<String>,
    remote_account_id: Option<String>,
    db: tauri::State<'_, Arc<Database>>,
) -> Result<Minion, String> {
    db.set_minion_assigned_computer(&id, computer_id.as_deref(), remote_account_id.as_deref())
}

#[tauri::command]
fn get_workload_overview(
    db: tauri::State<'_, Arc<Database>>,
    secrets: tauri::State<'_, Arc<secrets::SecretStore>>,
    lan: tauri::State<'_, Arc<lan_service::LanRuntime>>,
) -> Result<workload::WorkloadOverview, String> {
    let online = lan.online_device_ids();
    db.get_workload_overview(&secrets, &online, usage::now_ms())
}

#[tauri::command]
fn set_auto_distribute_enabled(
    enabled: bool,
    db: tauri::State<'_, Arc<Database>>,
    secrets: tauri::State<'_, Arc<secrets::SecretStore>>,
    lan: tauri::State<'_, Arc<lan_service::LanRuntime>>,
) -> Result<workload::WorkloadOverview, String> {
    let _ = db.set_auto_distribute_enabled(&secrets, enabled)?;
    let online = lan.online_device_ids();
    db.get_workload_overview(&secrets, &online, usage::now_ms())
}

#[tauri::command]
fn update_computer_workload_policy(
    input: workload::UpdateComputerWorkloadPolicyInput,
    db: tauri::State<'_, Arc<Database>>,
    secrets: tauri::State<'_, Arc<secrets::SecretStore>>,
    lan: tauri::State<'_, Arc<lan_service::LanRuntime>>,
) -> Result<workload::WorkloadOverview, String> {
    db.update_computer_workload_policy(&secrets, &input)?;
    let online = lan.online_device_ids();
    db.get_workload_overview(&secrets, &online, usage::now_ms())
}

#[tauri::command]
fn enqueue_workload_task(
    input: workload::EnqueueWorkloadTaskInput,
    db: tauri::State<'_, Arc<Database>>,
    secrets: tauri::State<'_, Arc<secrets::SecretStore>>,
    lan: tauri::State<'_, Arc<lan_service::LanRuntime>>,
) -> Result<workload::WorkloadQueueItem, String> {
    let online = lan.online_device_ids();
    db.enqueue_and_place_workload_task(&secrets, &input, &online, usage::now_ms())
}

#[tauri::command]
fn complete_workload_item(
    item_id: String,
    status: String,
    note: Option<String>,
    db: tauri::State<'_, Arc<Database>>,
) -> Result<workload::WorkloadQueueItem, String> {
    db.complete_workload_item(&item_id, &status, note.as_deref())
}

#[tauri::command]
fn handle_computer_offline(
    computer_id: String,
    db: tauri::State<'_, Arc<Database>>,
    secrets: tauri::State<'_, Arc<secrets::SecretStore>>,
    lan: tauri::State<'_, Arc<lan_service::LanRuntime>>,
) -> Result<workload::HandleComputerOfflineOutcome, String> {
    let online = lan.online_device_ids();
    db.handle_computer_offline(&secrets, &computer_id, &online, usage::now_ms())
}

#[tauri::command]
fn resolve_workload_needs_review(
    input: workload::ResolveWorkloadOutcomeInput,
    db: tauri::State<'_, Arc<Database>>,
    secrets: tauri::State<'_, Arc<secrets::SecretStore>>,
    lan: tauri::State<'_, Arc<lan_service::LanRuntime>>,
) -> Result<workload::WorkloadQueueItem, String> {
    let online = lan.online_device_ids();
    db.resolve_workload_needs_review(&secrets, &input, &online, usage::now_ms())
}

#[tauri::command]
fn list_remote_computer_accounts(
    computer_id: Option<String>,
    db: tauri::State<'_, Arc<Database>>,
) -> Result<Vec<remote_jobs::RemoteComputerAccount>, String> {
    db.list_remote_computer_accounts(computer_id.as_deref())
}

#[tauri::command]
fn sync_local_capabilities_to_home(
    db: tauri::State<'_, Arc<Database>>,
    accounts_root: tauri::State<'_, ProviderAccountsRoot>,
    runtime: tauri::State<'_, Arc<ChatRuntime>>,
    lan: tauri::State<'_, Arc<lan_service::LanRuntime>>,
) -> Result<Vec<remote_jobs::RemoteComputerAccount>, String> {
    let accounts = db.list_provider_accounts(Some(db::LOCAL_COMPUTER_ID))?;
    let mut announced = Vec::new();
    for acct in accounts {
        let Ok(provider_id) = cli::CliProviderId::from_str_id(&acct.provider_id) else {
            continue;
        };
        let status = cli::detect_single_account(&acct, 0, &accounts_root, &runtime);
        announced.push(remote_jobs::WorkerAccountAnnouncement {
            account_id: acct.id,
            provider_id: provider_id.as_str().to_string(),
            name: acct.name,
            state: status.state,
            default_model: acct.default_model,
            models: status.models,
            account_fingerprint: None,
            auto_eligible: Some(acct.auto_eligible),
        });
    }
    lan.register_worker_capabilities(&remote_jobs::SyncedWorkerCapabilitiesInput {
        accounts: announced,
        quota_snapshots: Vec::new(),
    })
}

#[tauri::command]
fn dispatch_remote_job(
    input: remote_jobs::DispatchRemoteJobInput,
    db: tauri::State<'_, Arc<Database>>,
) -> Result<remote_jobs::RemoteJob, String> {
    db.dispatch_remote_job(&input)
}

#[tauri::command]
fn list_remote_jobs(
    minion_id: Option<String>,
    thread_id: Option<String>,
    limit: Option<usize>,
    db: tauri::State<'_, Arc<Database>>,
) -> Result<Vec<remote_jobs::RemoteJob>, String> {
    db.list_remote_jobs(minion_id.as_deref(), thread_id.as_deref(), limit)
}

#[tauri::command]
fn get_remote_job_detail(
    job_id: String,
    db: tauri::State<'_, Arc<Database>>,
) -> Result<remote_jobs::RemoteJobDetail, String> {
    db.get_remote_job_detail(&job_id)
}

#[tauri::command]
fn stop_remote_job(
    job_id: String,
    db: tauri::State<'_, Arc<Database>>,
) -> Result<remote_jobs::RemoteJob, String> {
    db.request_stop_remote_job(&job_id)
}

#[tauri::command]
fn decide_remote_job_approval(
    job_id: String,
    decision: String,
    note: Option<String>,
    db: tauri::State<'_, Arc<Database>>,
) -> Result<remote_jobs::RemoteJob, String> {
    db.decide_remote_job_approval(&job_id, &decision, note.as_deref())
}

#[tauri::command]
fn resolve_remote_job_review(
    job_id: String,
    outcome_confirmed: String,
    note: Option<String>,
    db: tauri::State<'_, Arc<Database>>,
) -> Result<remote_jobs::RemoteJob, String> {
    db.resolve_remote_job_review(&job_id, &outcome_confirmed, note.as_deref())
}

#[tauri::command]
fn reconcile_remote_computer_jobs(
    worker_device_id: String,
    reports: Vec<remote_jobs::WorkerApprovalOutcomeReport>,
    db: tauri::State<'_, Arc<Database>>,
) -> Result<Vec<remote_jobs::RemoteJob>, String> {
    db.reconcile_worker_jobs(&worker_device_id, &reports)
}

#[tauri::command]
fn get_mobile_gateway_overview(
    mobile: tauri::State<'_, Arc<mobile_gateway::MobileGatewayRuntime>>,
) -> Result<mobile_gateway::MobileGatewayOverview, String> {
    mobile.get_overview()
}

#[tauri::command]
fn update_mobile_gateway_config(
    input: mobile_gateway::UpdateMobileGatewayConfigInput,
    mobile: tauri::State<'_, Arc<mobile_gateway::MobileGatewayRuntime>>,
) -> Result<mobile_gateway::MobileGatewayOverview, String> {
    mobile.update_config(input)
}

#[tauri::command]
fn create_mobile_pairing_invite(
    route_kind: Option<String>,
    scope: Option<String>,
    label: Option<String>,
    mobile: tauri::State<'_, Arc<mobile_gateway::MobileGatewayRuntime>>,
) -> Result<mobile_gateway::MobilePairingInviteView, String> {
    mobile.create_pairing_invite(route_kind, scope, label)
}

#[tauri::command]
fn cancel_mobile_pairing_invite(
    invite_id: String,
    mobile: tauri::State<'_, Arc<mobile_gateway::MobileGatewayRuntime>>,
) -> Result<(), String> {
    mobile.cancel_pairing_invite(&invite_id)
}

#[tauri::command]
fn revoke_paired_phone(
    phone_id: String,
    reason: Option<String>,
    mobile: tauri::State<'_, Arc<mobile_gateway::MobileGatewayRuntime>>,
) -> Result<mobile_gateway::MobileGatewayOverview, String> {
    mobile.revoke_paired_phone(&phone_id, reason)
}

#[tauri::command]
fn list_mobile_activity_log(
    limit: Option<usize>,
    db: tauri::State<'_, Arc<Database>>,
) -> Result<Vec<mobile_gateway::MobileActivityEntry>, String> {
    db.list_mobile_activity_log(limit.unwrap_or(50))
}

#[tauri::command]
fn get_ui_mode(db: tauri::State<'_, Arc<Database>>) -> Result<String, String> {
    muse::get_ui_mode(&db)
}

#[tauri::command]
fn set_ui_mode(
    mode: String,
    app: tauri::AppHandle,
    db: tauri::State<'_, Arc<Database>>,
) -> Result<String, String> {
    let normalized = muse::set_ui_mode(&db, &mode)?;
    let _ = app.emit(muse::MUSE_EVENT_NAME, true);
    Ok(normalized)
}

#[tauri::command]
fn get_muse_overview(db: tauri::State<'_, Arc<Database>>) -> Result<muse::MuseOverview, String> {
    muse::get_muse_overview(&db)
}

#[tauri::command]
fn create_muse_thread(
    title: Option<String>,
    app: tauri::AppHandle,
    db: tauri::State<'_, Arc<Database>>,
) -> Result<muse::MuseThread, String> {
    let thread = muse::create_muse_thread(&db, title.as_deref())?;
    let _ = app.emit(muse::MUSE_EVENT_NAME, true);
    Ok(thread)
}

#[tauri::command]
fn delete_muse_thread(
    thread_id: String,
    app: tauri::AppHandle,
    db: tauri::State<'_, Arc<Database>>,
) -> Result<(), String> {
    muse::delete_muse_thread(&db, &thread_id)?;
    let _ = app.emit(muse::MUSE_EVENT_NAME, true);
    Ok(())
}

#[tauri::command]
fn toggle_muse_thread_pin(
    thread_id: String,
    app: tauri::AppHandle,
    db: tauri::State<'_, Arc<Database>>,
) -> Result<muse::MuseThread, String> {
    let thread = muse::toggle_muse_thread_pin(&db, &thread_id)?;
    let _ = app.emit(muse::MUSE_EVENT_NAME, true);
    Ok(thread)
}

#[tauri::command]
fn get_muse_messages(
    thread_id: String,
    db: tauri::State<'_, Arc<Database>>,
) -> Result<Vec<muse::MuseMessage>, String> {
    muse::get_muse_messages(&db, &thread_id)
}

#[tauri::command]
fn send_muse_message(
    thread_id: Option<String>,
    content: String,
    app: tauri::AppHandle,
    db: tauri::State<'_, Arc<Database>>,
) -> Result<muse::SendMuseMessageResult, String> {
    let res = muse::send_muse_message(&db, thread_id.as_deref(), &content)?;
    let _ = app.emit(muse::MUSE_EVENT_NAME, true);
    Ok(res)
}

#[tauri::command]
fn stop_muse_task(
    task_id: String,
    app: tauri::AppHandle,
    db: tauri::State<'_, Arc<Database>>,
) -> Result<muse::MuseTask, String> {
    let task = muse::stop_muse_task(&db, &task_id)?;
    let _ = app.emit(muse::MUSE_EVENT_NAME, true);
    Ok(task)
}

#[tauri::command]
fn resolve_muse_proposal(
    task_id: String,
    decision: String,
    app: tauri::AppHandle,
    db: tauri::State<'_, Arc<Database>>,
    workspace: tauri::State<'_, Arc<WorkspaceRoot>>,
) -> Result<muse::ResolveMuseProposalResult, String> {
    let res = muse::resolve_muse_proposal(&db, &workspace, &task_id, &decision)?;
    let _ = app.emit(muse::MUSE_EVENT_NAME, true);
    Ok(res)
}

#[tauri::command]
fn list_muse_spaces(
    db: tauri::State<'_, Arc<Database>>,
) -> Result<Vec<muse_spaces::MuseSpaceView>, String> {
    muse_spaces::list_muse_spaces(&db)
}

#[tauri::command]
fn create_muse_space_from_prompt(
    prompt: String,
    app: tauri::AppHandle,
    db: tauri::State<'_, Arc<Database>>,
) -> Result<muse_spaces::MuseSpaceView, String> {
    let space = muse_spaces::create_muse_space_from_prompt(&db, &prompt)?;
    let _ = app.emit(muse::MUSE_EVENT_NAME, true);
    Ok(space)
}

#[tauri::command]
fn toggle_muse_space_pin(
    space_id: String,
    app: tauri::AppHandle,
    db: tauri::State<'_, Arc<Database>>,
) -> Result<muse_spaces::MuseSpaceView, String> {
    let space = muse_spaces::toggle_muse_space_pin(&db, &space_id)?;
    let _ = app.emit(muse::MUSE_EVENT_NAME, true);
    Ok(space)
}

#[tauri::command]
fn delete_muse_space(
    space_id: String,
    app: tauri::AppHandle,
    db: tauri::State<'_, Arc<Database>>,
) -> Result<(), String> {
    muse_spaces::delete_muse_space(&db, &space_id)?;
    let _ = app.emit(muse::MUSE_EVENT_NAME, true);
    Ok(())
}

#[tauri::command]
fn toggle_muse_checklist_item(
    widget_id: String,
    item_id: String,
    app: tauri::AppHandle,
    db: tauri::State<'_, Arc<Database>>,
) -> Result<muse_spaces::MuseSpaceView, String> {
    let space = muse_spaces::toggle_muse_checklist_item(&db, &widget_id, &item_id)?;
    let _ = app.emit(muse::MUSE_EVENT_NAME, true);
    Ok(space)
}

#[tauri::command]
fn list_muse_heartbeats(
    db: tauri::State<'_, Arc<Database>>,
) -> Result<Vec<muse_spaces::MuseHeartbeat>, String> {
    muse_spaces::list_muse_heartbeats(&db)
}

#[tauri::command]
fn save_muse_heartbeat(
    input: muse_spaces::SaveMuseHeartbeatInput,
    app: tauri::AppHandle,
    db: tauri::State<'_, Arc<Database>>,
) -> Result<muse_spaces::MuseHeartbeat, String> {
    let hb = muse_spaces::save_muse_heartbeat(&db, input)?;
    let _ = app.emit(muse::MUSE_EVENT_NAME, true);
    Ok(hb)
}

#[tauri::command]
fn set_muse_heartbeat_enabled(
    heartbeat_id: String,
    enabled: bool,
    app: tauri::AppHandle,
    db: tauri::State<'_, Arc<Database>>,
) -> Result<muse_spaces::MuseHeartbeat, String> {
    let hb = muse_spaces::set_muse_heartbeat_enabled(&db, &heartbeat_id, enabled)?;
    let _ = app.emit(muse::MUSE_EVENT_NAME, true);
    Ok(hb)
}

#[tauri::command]
fn delete_muse_heartbeat(
    heartbeat_id: String,
    app: tauri::AppHandle,
    db: tauri::State<'_, Arc<Database>>,
) -> Result<(), String> {
    muse_spaces::delete_muse_heartbeat(&db, &heartbeat_id)?;
    let _ = app.emit(muse::MUSE_EVENT_NAME, true);
    Ok(())
}

#[tauri::command]
fn run_muse_heartbeat_now(
    heartbeat_id: String,
    app: tauri::AppHandle,
    db: tauri::State<'_, Arc<Database>>,
    mobile: tauri::State<'_, Arc<mobile_gateway::MobileGatewayRuntime>>,
) -> Result<muse_spaces::RunMuseHeartbeatResult, String> {
    let res = muse_spaces::run_muse_heartbeat_now(&db, &heartbeat_id)?;
    let _ = app.emit(muse::MUSE_EVENT_NAME, true);
    if let Some(ref run) = res.run {
        if run.unread {
            mobile.broadcast_event(
                "muse.heartbeat",
                serde_json::json!({
                    "heartbeatId": res.heartbeat.id,
                    "run": run,
                }),
            );
        }
    }
    Ok(res)
}

#[tauri::command]
fn acknowledge_muse_heartbeat_run(
    run_id: String,
    app: tauri::AppHandle,
    db: tauri::State<'_, Arc<Database>>,
) -> Result<(), String> {
    muse_spaces::acknowledge_muse_heartbeat_run(&db, &run_id)?;
    let _ = app.emit(muse::MUSE_EVENT_NAME, true);
    Ok(())
}

#[tauri::command]
fn get_muse_heartbeat_runs(
    limit: Option<usize>,
    db: tauri::State<'_, Arc<Database>>,
) -> Result<Vec<muse_spaces::MuseHeartbeatRun>, String> {
    muse_spaces::get_muse_heartbeat_runs(&db, limit.unwrap_or(25))
}

#[tauri::command]
fn get_muse_voice_config(
    db: tauri::State<'_, Arc<Database>>,
    secrets: tauri::State<'_, Arc<SecretStore>>,
) -> Result<muse_voice::MuseVoiceConfigView, String> {
    muse_voice::get_muse_voice_config(&db, &secrets)
}

#[tauri::command]
fn update_muse_voice_config(
    input: muse_voice::UpdateMuseVoiceConfigInput,
    app: tauri::AppHandle,
    db: tauri::State<'_, Arc<Database>>,
    secrets: tauri::State<'_, Arc<SecretStore>>,
) -> Result<muse_voice::MuseVoiceConfigView, String> {
    let view = muse_voice::update_muse_voice_config(&db, &secrets, input)?;
    let _ = app.emit(muse::MUSE_EVENT_NAME, true);
    Ok(view)
}

#[tauri::command]
fn set_muse_voice_api_key(
    provider: String,
    api_key: Option<String>,
    app: tauri::AppHandle,
    db: tauri::State<'_, Arc<Database>>,
    secrets: tauri::State<'_, Arc<SecretStore>>,
) -> Result<muse_voice::MuseVoiceConfigView, String> {
    let view = muse_voice::set_muse_voice_api_key(&db, &secrets, &provider, api_key.as_deref())?;
    let _ = app.emit(muse::MUSE_EVENT_NAME, true);
    Ok(view)
}

#[tauri::command]
fn probe_muse_voice_capabilities(
    db: tauri::State<'_, Arc<Database>>,
    secrets: tauri::State<'_, Arc<SecretStore>>,
) -> Result<muse_voice::MuseVoiceCapabilities, String> {
    muse_voice::probe_muse_voice_capabilities(&db, &secrets)
}

#[tauri::command]
fn get_muse_messengers_overview(
    db: tauri::State<'_, Arc<Database>>,
    secrets: tauri::State<'_, Arc<SecretStore>>,
) -> Result<muse_messengers::MuseMessengersOverview, String> {
    muse_messengers::get_muse_messengers_overview(&db, &secrets)
}

#[tauri::command]
fn update_muse_messenger_config(
    input: muse_messengers::UpdateMuseMessengerConfigInput,
    app: tauri::AppHandle,
    db: tauri::State<'_, Arc<Database>>,
    secrets: tauri::State<'_, Arc<SecretStore>>,
    messengers: tauri::State<'_, Arc<muse_messengers::MuseMessengerRuntime>>,
) -> Result<muse_messengers::MuseMessengerView, String> {
    let view = muse_messengers::update_muse_messenger_config(&db, &secrets, input)?;
    messengers.sync_telegram_poller();
    let _ = app.emit(muse::MUSE_EVENT_NAME, true);
    Ok(view)
}

#[tauri::command]
fn set_muse_messenger_secret(
    platform: String,
    secret: Option<String>,
    app: tauri::AppHandle,
    db: tauri::State<'_, Arc<Database>>,
    secrets: tauri::State<'_, Arc<SecretStore>>,
    messengers: tauri::State<'_, Arc<muse_messengers::MuseMessengerRuntime>>,
) -> Result<muse_messengers::MuseMessengerView, String> {
    let view = muse_messengers::set_muse_messenger_secret(&db, &secrets, &platform, secret.as_deref())?;
    messengers.sync_telegram_poller();
    let _ = app.emit(muse::MUSE_EVENT_NAME, true);
    Ok(view)
}

#[tauri::command]
fn create_messenger_pairing_code(
    platform: String,
    app: tauri::AppHandle,
    db: tauri::State<'_, Arc<Database>>,
) -> Result<muse_messengers::MessengerPairingCodeView, String> {
    let view = muse_messengers::create_messenger_pairing_code(&db, &platform)?;
    let _ = app.emit(muse::MUSE_EVENT_NAME, true);
    Ok(view)
}

#[tauri::command]
fn revoke_messenger_sender(
    platform: String,
    app: tauri::AppHandle,
    db: tauri::State<'_, Arc<Database>>,
    secrets: tauri::State<'_, Arc<SecretStore>>,
) -> Result<muse_messengers::MuseMessengerView, String> {
    let view = muse_messengers::revoke_messenger_sender(&db, &secrets, &platform)?;
    let _ = app.emit(muse::MUSE_EVENT_NAME, true);
    Ok(view)
}

#[tauri::command]
fn dispatch_messenger_approval_challenge(
    input: muse_messengers::DispatchMessengerApprovalInput,
    app: tauri::AppHandle,
    db: tauri::State<'_, Arc<Database>>,
    mobile: tauri::State<'_, Arc<mobile_gateway::MobileGatewayRuntime>>,
) -> Result<muse_messengers::DispatchMessengerApprovalResult, String> {
    let res = muse_messengers::dispatch_messenger_approval_challenge(&db, input)?;
    let _ = app.emit(muse::MUSE_EVENT_NAME, true);
    if res.approval.status == "blocked_desktop_only" {
        mobile.broadcast_event(
            "muse.approval.requested",
            serde_json::json!({
                "targetKind": "messenger_high_risk",
                "targetId": res.approval.id,
                "riskTier": "high_risk",
                "platform": res.approval.platform,
                "summary": res.approval.summary,
            }),
        );
    }
    Ok(res)
}

#[tauri::command]
fn simulate_messenger_inbound(
    platform: String,
    sender_id: String,
    sender_name: String,
    text: String,
    app: tauri::AppHandle,
    db: tauri::State<'_, Arc<Database>>,
    workspace: tauri::State<'_, Arc<WorkspaceRoot>>,
) -> Result<muse_messengers::InboundMessengerOutcome, String> {
    let res = muse_messengers::process_inbound_messenger_message(
        &db,
        &workspace,
        &platform,
        &sender_id,
        &sender_name,
        &text,
    )?;
    let _ = app.emit(muse::MUSE_EVENT_NAME, true);
    Ok(res)
}

#[tauri::command]
fn list_muse_messenger_log(
    limit: Option<usize>,
    db: tauri::State<'_, Arc<Database>>,
) -> Result<Vec<muse_messengers::MuseMessengerLogEntry>, String> {
    muse_messengers::list_muse_messenger_log(&db, limit.unwrap_or(40))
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

            let db_arc = Arc::new(database);
            // Defer background budget evaluations until native report_ready() completes.
            db_arc.budget_gate().set_ready(false);
            let ws_arc = Arc::new(workspace_root);
            let accounts_root_arc = Arc::new(ProviderAccountsRoot::new(app_data_dir.clone()));
            let runtime_arc = Arc::new(ChatRuntime::new());
            let browser_arc = Arc::new(BrowserManager::new(app_data_dir.clone()));
            let secrets_arc = Arc::new(SecretStore::new(app_data_dir));
            let broker_arc = Arc::new(ApprovalBroker::new());
            let scheduler_arc = Arc::new(SchedulerRuntime::new());
            let lan_arc = Arc::new(lan_service::LanRuntime::new(
                Arc::clone(&db_arc),
                Arc::clone(&secrets_arc),
            ));
            let mobile_arc = Arc::new(mobile_gateway::MobileGatewayRuntime::new(
                Arc::clone(&db_arc),
                Arc::clone(&ws_arc),
                Arc::clone(&broker_arc),
                Arc::clone(&secrets_arc),
            ));
            mobile_arc.set_browser_manager(Arc::clone(&browser_arc));
            let messengers_arc = Arc::new(muse_messengers::MuseMessengerRuntime::new(
                Arc::clone(&db_arc),
                Arc::clone(&ws_arc),
                Arc::clone(&secrets_arc),
            ));
            let app_handle_messengers = app.handle().clone();
            messengers_arc.set_change_listener(Arc::new(move || {
                let _ = app_handle_messengers.emit(muse::MUSE_EVENT_NAME, true);
            }));
            // Strictly starts zero threads/sockets when Telegram & WhatsApp are OFF (default).
            messengers_arc.sync_telegram_poller();
            let app_handle_mobile = app.handle().clone();
            mobile_arc.set_change_listener(Arc::new(move || {
                let _ = app_handle_mobile.emit(mobile_gateway::MOBILE_EVENT_NAME, true);
            }));
            {
                let app_chat = app.handle().clone();
                let db_chat = Arc::clone(&db_arc);
                let ws_chat = Arc::clone(&ws_arc);
                let acct_chat = Arc::clone(&accounts_root_arc);
                let rt_chat = Arc::clone(&runtime_arc);
                let sec_chat = Arc::clone(&secrets_arc);
                let brk_chat = Arc::clone(&broker_arc);
                let brw_chat = Arc::clone(&browser_arc);
                let mob_chat = Arc::clone(&mobile_arc);

                let rt_stop = Arc::clone(&runtime_arc);
                let brk_stop = Arc::clone(&broker_arc);

                let app_chan = app.handle().clone();
                let db_chan = Arc::clone(&db_arc);
                let ws_chan = Arc::clone(&ws_arc);
                let acct_chan = Arc::clone(&accounts_root_arc);
                let rt_chan = Arc::clone(&runtime_arc);
                let sec_chan = Arc::clone(&secrets_arc);
                let brk_chan = Arc::clone(&broker_arc);
                let brw_chan = Arc::clone(&browser_arc);
                let mob_chan = Arc::clone(&mobile_arc);

                let rt_cstop = Arc::clone(&runtime_arc);
                let brk_cstop = Arc::clone(&broker_arc);

                mobile_arc.set_chat_bridge(mobile_gateway::MobileChatBridge {
                    send_chat: Arc::new(move |thread_id, content| {
                        let ack = send_message_core(
                            thread_id,
                            content,
                            None,
                            Some(app_chat.clone()),
                            Some(Arc::clone(&mob_chat)),
                            Arc::clone(&db_chat),
                            Arc::clone(&ws_chat),
                            Arc::clone(&acct_chat),
                            Arc::clone(&rt_chat),
                            Arc::clone(&sec_chat),
                            Arc::clone(&brk_chat),
                            Arc::clone(&brw_chat),
                        )?;
                        serde_json::to_value(ack).map_err(|e| e.to_string())
                    }),
                    stop_chat: Arc::new(move |thread_id| {
                        let stopped = rt_stop.cancel_thread(&thread_id);
                        brk_stop.cancel_run(&thread_id);
                        Ok(stopped)
                    }),
                    send_channel: Arc::new(move |channel_id, content| {
                        let ack = send_channel_message_core(
                            channel_id,
                            content,
                            None,
                            Some(app_chan.clone()),
                            Some(Arc::clone(&mob_chan)),
                            Arc::clone(&db_chan),
                            Arc::clone(&ws_chan),
                            Arc::clone(&acct_chan),
                            Arc::clone(&rt_chan),
                            Arc::clone(&sec_chan),
                            Arc::clone(&brk_chan),
                            Arc::clone(&brw_chan),
                        )?;
                        serde_json::to_value(ack).map_err(|e| e.to_string())
                    }),
                    stop_channel: Arc::new(move |channel_id| {
                        let key = format!("channel:{channel_id}");
                        let stopped = rt_cstop.cancel_thread(&key);
                        brk_cstop.cancel_run(&key);
                        Ok(stopped)
                    }),
                });
            }
            // Strictly binds zero sockets when Phone Access is OFF (the default).
            let _ = mobile_arc.start_if_enabled();

            let app_handle_approval = app.handle().clone();
            let app_handle_auto = app.handle().clone();
            let app_handle_muse = app.handle().clone();
            let mobile_for_muse = Arc::clone(&mobile_arc);
            let db_for_muse_push = Arc::clone(&db_arc);
            scheduler_arc.set_muse_change_listener(Arc::new(move || {
                let _ = app_handle_muse.emit(muse::MUSE_EVENT_NAME, true);
                if let Ok(runs) = muse_spaces::get_muse_heartbeat_runs(&db_for_muse_push, 1) {
                    if let Some(latest) = runs.into_iter().find(|r| r.unread) {
                        mobile_for_muse.broadcast_event(
                            "muse.heartbeat",
                            serde_json::json!({
                                "heartbeatId": latest.heartbeat_id,
                                "run": latest,
                            }),
                        );
                    }
                }
            }));
            let mobile_for_sched_approval = Arc::clone(&mobile_arc);
            let mobile_for_sched_auto = Arc::clone(&mobile_arc);
            scheduler_arc.start_background_loop(SchedulerContext {
                db: Arc::clone(&db_arc),
                workspace: Arc::clone(&ws_arc),
                accounts_root: Arc::clone(&accounts_root_arc),
                runtime: Arc::clone(&runtime_arc),
                secrets: Arc::clone(&secrets_arc),
                broker: Arc::clone(&broker_arc),
                browser: Arc::clone(&browser_arc),
                on_approval: Arc::new(move |ev: ActionApprovalEvent| {
                    let _ = app_handle_approval.emit(ACTIONS_EVENT_NAME, &ev);
                    let event_name = if ev.kind == "requested" {
                        "approval.requested"
                    } else {
                        "approval.resolved"
                    };
                    mobile_for_sched_approval.broadcast_event(
                        event_name,
                        serde_json::json!({
                            "kind": ev.kind,
                            "targetKind": "action_approval",
                            "targetId": ev.approval.id,
                            "status": ev.approval.status,
                            "summary": ev.approval.action_title,
                            "approval": ev.approval,
                        }),
                    );
                }),
                on_automation_event: Arc::new(move |ev: AutomationUiEvent| {
                    let _ = app_handle_auto.emit(AUTOMATIONS_EVENT_NAME, &ev);
                    if ev.kind == "briefing_updated"
                        || ev.run.as_ref().is_some_and(|r| r.status != "running")
                    {
                        mobile_for_sched_auto.broadcast_event("briefing.updated", serde_json::json!(ev));
                    }
                }),
            });

            app.manage(db_arc);
            app.manage(ws_arc);
            app.manage(accounts_root_arc);
            app.manage(runtime_arc);
            app.manage(browser_arc);
            app.manage(secrets_arc);
            app.manage(broker_arc);
            app.manage(scheduler_arc);
            app.manage(lan_arc);
            app.manage(mobile_arc);
            app.manage(messengers_arc);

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
            set_minion_provider_account,
            set_minion_backup_provider,
            set_minion_backup_provider_account,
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
            list_provider_capabilities,
            detect_provider_accounts,
            create_provider_account,
            update_provider_account,
            set_provider_account_auto_eligible,
            preview_auto_model_selection,
            set_provider_account_enabled,
            delete_provider_account,
            set_default_provider_account,
            set_backup_provider_account,
            test_provider_account,
            start_account_sign_in,
            cancel_account_sign_in,
            sign_out_account,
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
            hire_architect_team,
            list_starter_apps,
            get_composio_status,
            set_composio_api_key,
            list_connected_apps,
            connect_composio_app,
            save_direct_mcp_app,
            test_connected_app,
            delete_connected_app,
            list_all_minion_app_permissions,
            list_minion_app_permissions,
            set_minion_app_permission,
            list_thread_approvals,
            list_channel_approvals,
            list_pending_approvals,
            decide_action_approval,
            detect_browsers,
            get_minion_browser_settings,
            list_all_minion_browser_settings,
            set_minion_browser_settings,
            get_minion_browser_status,
            list_browser_statuses,
            open_minion_browser,
            close_minion_browser,
            clear_minion_browser_session,
            start_show_me_recording,
            stop_show_me_recording,
            list_browser_workflows,
            list_all_browser_workflows,
            save_browser_workflow,
            delete_browser_workflow,
            run_browser_workflow,
            list_starter_automation_templates,
            list_automations,
            save_automation,
            set_automation_enabled,
            delete_automation,
            run_automation_now,
            stop_automation_run,
            list_automation_runs,
            get_morning_briefing,
            get_calendar_range,
            reconcile_calendar_clock,
            acknowledge_briefing_runs,
            generate_morning_briefing,
            get_autostart_status,
            set_autostart_enabled,
            get_usage_overview,
            set_provider_history_access,
            import_provider_history,
            remove_imported_provider_history,
            refresh_provider_quota,
            get_usage_dashboard,
            list_usage_budgets,
            create_usage_budget,
            update_usage_budget,
            delete_usage_budget,
            list_usage_budget_alerts,
            acknowledge_usage_budget_alert,
            list_library_items,
            sync_library,
            upload_library_file,
            save_deliverable_to_library,
            get_library_item_preview,
            get_library_version_preview,
            get_library_item_knowledge_detail,
            replace_library_file,
            restore_library_version,
            set_library_item_access,
            revoke_library_item_access,
            list_library_access_events,
            get_workspace_knowledge_isolation_status,
            create_library_folder,
            rename_library_folder,
            delete_library_folder,
            update_library_item,
            delete_library_item,
            open_library_item_external,
            open_library_item_folder,
            list_crm_companies,
            list_crm_contacts,
            list_crm_activities,
            get_crm_company_detail,
            get_crm_contact_detail,
            check_crm_duplicates,
            save_crm_company,
            save_crm_contact,
            archive_crm_company,
            archive_crm_contact,
            merge_crm_companies,
            merge_crm_contacts,
            add_crm_note,
            link_crm_file,
            link_crm_conversation,
            list_crm_linkable_conversations,
            list_linkable_permitted_messages,
            link_crm_permitted_message,
            delete_crm_activity,
            list_crm_stages,
            save_crm_stage,
            reorder_crm_stages,
            delete_crm_stage,
            list_crm_deals,
            get_crm_deal_detail,
            save_crm_deal,
            move_crm_deal_stage,
            archive_crm_deal,
            list_crm_followups,
            get_crm_followup_detail,
            save_crm_followup,
            reschedule_crm_followup,
            decide_crm_followup,
            stop_crm_followup,
            list_crm_test_inbox,
            get_crm_deal_intelligence,
            refresh_crm_deal_research,
            save_crm_research_note,
            delete_crm_research_note,
            set_crm_deal_score_override,
            get_crm_sales_report,
            get_computers_overview,
            update_local_computer_settings,
            create_pairing_invite,
            cancel_pairing_invite,
            scan_lan_computers,
            pair_with_home_computer,
            connect_to_home_computer,
            disconnect_from_home_computer,
            return_to_local_workspace,
            revoke_paired_computer,
            get_remote_workspace_snapshot,
            get_remote_thread_messages,
            send_remote_thread_message,
            get_remote_channel_messages,
            list_network_activity_log,
            list_remote_route_configs,
            check_remote_route_prerequisites,
            update_remote_route_config,
            set_minion_assigned_computer,
            list_remote_computer_accounts,
            sync_local_capabilities_to_home,
            dispatch_remote_job,
            list_remote_jobs,
            get_remote_job_detail,
            stop_remote_job,
            decide_remote_job_approval,
            resolve_remote_job_review,
            reconcile_remote_computer_jobs,
            get_workload_overview,
            set_auto_distribute_enabled,
            update_computer_workload_policy,
            enqueue_workload_task,
            complete_workload_item,
            handle_computer_offline,
            resolve_workload_needs_review,
            get_mobile_gateway_overview,
            update_mobile_gateway_config,
            create_mobile_pairing_invite,
            cancel_mobile_pairing_invite,
            revoke_paired_phone,
            list_mobile_activity_log,
            get_ui_mode,
            set_ui_mode,
            get_muse_overview,
            create_muse_thread,
            delete_muse_thread,
            toggle_muse_thread_pin,
            get_muse_messages,
            send_muse_message,
            stop_muse_task,
            resolve_muse_proposal,
            list_muse_spaces,
            create_muse_space_from_prompt,
            toggle_muse_space_pin,
            delete_muse_space,
            toggle_muse_checklist_item,
            list_muse_heartbeats,
            save_muse_heartbeat,
            set_muse_heartbeat_enabled,
            delete_muse_heartbeat,
            run_muse_heartbeat_now,
            acknowledge_muse_heartbeat_run,
            get_muse_heartbeat_runs,
            get_muse_voice_config,
            update_muse_voice_config,
            set_muse_voice_api_key,
            probe_muse_voice_capabilities,
            get_muse_messengers_overview,
            update_muse_messenger_config,
            set_muse_messenger_secret,
            create_messenger_pairing_code,
            revoke_messenger_sender,
            dispatch_messenger_approval_challenge,
            simulate_messenger_inbound,
            list_muse_messenger_log
        ])
        .build(tauri::generate_context!())
        .expect("error while building M Bots");

    app.run(|app_handle, event| {
        if let tauri::RunEvent::Exit = event {
            if let Some(messengers) = app_handle.try_state::<Arc<muse_messengers::MuseMessengerRuntime>>() {
                messengers.shutdown();
            }
            if let Some(mobile) = app_handle.try_state::<Arc<mobile_gateway::MobileGatewayRuntime>>() {
                mobile.shutdown();
            }
            if let Some(lan) = app_handle.try_state::<Arc<lan_service::LanRuntime>>() {
                lan.shutdown();
            }
            if let Some(scheduler) = app_handle.try_state::<Arc<SchedulerRuntime>>() {
                scheduler.shutdown();
            }
            if let Some(broker) = app_handle.try_state::<Arc<ApprovalBroker>>() {
                broker.cancel_all();
            }
            if let Some(runtime) = app_handle.try_state::<Arc<ChatRuntime>>() {
                runtime.cancel_all();
            }
            if let Some(browser) = app_handle.try_state::<Arc<BrowserManager>>() {
                browser.close_all();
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
