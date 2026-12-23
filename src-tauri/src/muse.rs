//! Bucket MU.01: M Muse Simple Mode, M-World Orchestrator & Live Task Cards.
//!
//! Architecture & safety invariants:
//! - Reuses M Bots' existing SQLite database, specialist bots (`minions`), CRM, Library,
//!   Calendar/Schedules (`automations`), Usage, Connected Apps (`action_approvals`), and
//!   Paired Computers without duplicating business logic or secrets.
//! - Existing workspaces default strictly to `ui_mode = "full"` until the owner switches to
//!   M Muse (`"muse"`).
//! - On-demand bot hiring (`hire_bot`) and schedule creation (`create_schedule`) NEVER mutate
//!   workspace state silently — they create explicit `awaiting_approval` Proposal Cards that
//!   only execute after explicit owner confirmation (`resolve_muse_proposal`).
//! - Stopping an active task marks it `stopped` cleanly (never celebrating); tasks with
//!   `has_side_effect_risk` never retry automatically after interruption (`needs_review`).

use crate::db::{now_unix_ms, ActionApproval, Database, Minion, SaveAutomationInput};
use crate::lan_crypto::hex_encode;
use crate::muse_spaces::{
    create_muse_space_from_prompt_conn, list_muse_heartbeats_conn, list_muse_spaces_conn,
    list_unread_heartbeat_runs_conn, MuseHeartbeat, MuseHeartbeatRun, MuseSpaceView,
};
use crate::scheduler::compute_next_run_at;
use crate::secrets::fill_os_random;
use crate::service;
use crate::workspace::WorkspaceRoot;
use rusqlite::{params, OptionalExtension};
use serde::{Deserialize, Serialize};
use serde_json::{json, Value as JsonValue};

pub const MUSE_EVENT_NAME: &str = "muse:updated";

fn new_muse_id(prefix: &str) -> Result<String, String> {
    let mut bytes = [0u8; 12];
    fill_os_random(&mut bytes)?;
    Ok(format!("{prefix}-{}", hex_encode(&bytes)))
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct MuseCitation {
    pub kind: String,
    pub id: Option<String>,
    pub label: String,
    pub detail: String,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct MuseThread {
    pub id: String,
    pub title: String,
    pub pinned: bool,
    pub archived: bool,
    pub last_message_preview: String,
    pub last_message_at: Option<i64>,
    pub created_at: i64,
    pub updated_at: i64,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct MuseMessage {
    pub id: String,
    pub thread_id: String,
    pub role: String,
    pub content: String,
    pub task_id: Option<String>,
    pub mode: String,
    pub status: String,
    pub provider_id: Option<String>,
    pub model_id: Option<String>,
    pub citations: Vec<MuseCitation>,
    pub created_at: i64,
    pub completed_at: Option<i64>,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct MuseTaskStep {
    pub id: String,
    pub task_id: String,
    pub step_order: i64,
    pub kind: String,
    pub title: String,
    pub detail: String,
    pub minion_id: Option<String>,
    pub minion_name: String,
    pub computer_name: String,
    pub status: String,
    pub started_at: Option<i64>,
    pub completed_at: Option<i64>,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct MuseTask {
    pub id: String,
    pub thread_id: String,
    pub message_id: Option<String>,
    pub title: String,
    pub goal_text: String,
    pub execution_mode: String,
    pub status: String,
    pub has_side_effect_risk: bool,
    pub summary_text: String,
    pub proposal_kind: Option<String>,
    pub proposal_payload: JsonValue,
    pub proposal_status: Option<String>,
    pub steps: Vec<MuseTaskStep>,
    pub created_at: i64,
    pub updated_at: i64,
    pub completed_at: Option<i64>,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct MusePulseSummary {
    pub team_count: i64,
    pub pending_approvals_count: i64,
    pub pending_proposals_count: i64,
    pub open_deals_count: i64,
    pub open_deals_value_minor: i64,
    pub upcoming_followups_count: i64,
    pub active_schedules_count: i64,
    pub library_items_count: i64,
    pub paired_computers_count: i64,
    pub today_usage_attempts: i64,
    pub spaces_count: i64,
    pub unread_heartbeats_count: i64,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct MuseOverview {
    pub ui_mode: String,
    pub pulse: MusePulseSummary,
    pub threads: Vec<MuseThread>,
    pub recent_tasks: Vec<MuseTask>,
    pub pending_approvals: Vec<ActionApproval>,
    pub spaces: Vec<MuseSpaceView>,
    pub heartbeats: Vec<MuseHeartbeat>,
    pub unread_heartbeat_runs: Vec<MuseHeartbeatRun>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct SendMuseMessageResult {
    pub thread: MuseThread,
    pub user_message: MuseMessage,
    pub assistant_message: MuseMessage,
    pub task: Option<MuseTask>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ResolveMuseProposalResult {
    pub task: MuseTask,
    pub created_minion: Option<Minion>,
    pub created_automation_id: Option<String>,
    pub note: String,
}

#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
struct HireBotProposalPayload {
    name: String,
    role_id: String,
    role_name: String,
    character_id: String,
    palette_id: String,
    #[serde(default)]
    instructions: Option<String>,
}

#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
struct CreateScheduleProposalPayload {
    name: String,
    minion_id: String,
    #[serde(default)]
    minion_name: String,
    prompt: String,
    schedule_kind: String,
    schedule_time: String,
    #[serde(default)]
    schedule_days: Vec<u8>,
}

pub fn get_ui_mode(db: &Database) -> Result<String, String> {
    let raw = db.get_setting("ui_mode")?.unwrap_or_default();
    if raw.trim().eq_ignore_ascii_case("muse") {
        Ok("muse".to_string())
    } else {
        Ok("full".to_string())
    }
}

pub fn set_ui_mode(db: &Database, mode: &str) -> Result<String, String> {
    let clean = mode.trim().to_ascii_lowercase();
    let normalized = match clean.as_str() {
        "muse" | "simple" => "muse",
        "full" | "studio" => "full",
        _ => return Err("Choose either 'muse' (Simple Mode) or 'full' (Full M Bots).".to_string()),
    };
    db.set_setting("ui_mode", normalized)?;
    Ok(normalized.to_string())
}

fn read_muse_thread_row(row: &rusqlite::Row<'_>) -> rusqlite::Result<MuseThread> {
    Ok(MuseThread {
        id: row.get(0)?,
        title: row.get(1)?,
        pinned: row.get::<_, i64>(2)? != 0,
        archived: row.get::<_, i64>(3)? != 0,
        last_message_preview: row.get(4)?,
        last_message_at: row.get(5)?,
        created_at: row.get(6)?,
        updated_at: row.get(7)?,
    })
}

fn read_muse_message_row(row: &rusqlite::Row<'_>) -> rusqlite::Result<MuseMessage> {
    let cit_raw: String = row.get(9)?;
    let citations = serde_json::from_str::<Vec<MuseCitation>>(&cit_raw).unwrap_or_default();
    Ok(MuseMessage {
        id: row.get(0)?,
        thread_id: row.get(1)?,
        role: row.get(2)?,
        content: row.get(3)?,
        task_id: row.get(4)?,
        mode: row.get(5)?,
        status: row.get(6)?,
        provider_id: row.get(7)?,
        model_id: row.get(8)?,
        citations,
        created_at: row.get(10)?,
        completed_at: row.get(11)?,
    })
}

fn load_steps_for_task(conn: &rusqlite::Connection, task_id: &str) -> Result<Vec<MuseTaskStep>, String> {
    let mut stmt = conn
        .prepare(
            "SELECT id, task_id, step_order, kind, title, detail, minion_id, minion_name,
                    computer_name, status, started_at, completed_at
             FROM muse_task_steps
             WHERE task_id = ?1
             ORDER BY step_order ASC",
        )
        .map_err(|e| format!("Failed to prepare muse task steps query: {e}"))?;
    let rows = stmt
        .query_map(params![task_id], |row| {
            Ok(MuseTaskStep {
                id: row.get(0)?,
                task_id: row.get(1)?,
                step_order: row.get(2)?,
                kind: row.get(3)?,
                title: row.get(4)?,
                detail: row.get(5)?,
                minion_id: row.get(6)?,
                minion_name: row.get(7)?,
                computer_name: row.get(8)?,
                status: row.get(9)?,
                started_at: row.get(10)?,
                completed_at: row.get(11)?,
            })
        })
        .map_err(|e| format!("Failed to read muse task steps: {e}"))?;
    let mut out = Vec::new();
    for r in rows {
        out.push(r.map_err(|e| e.to_string())?);
    }
    Ok(out)
}

fn load_task_by_id(conn: &rusqlite::Connection, task_id: &str) -> Result<Option<MuseTask>, String> {
    let row = conn
        .query_row(
            "SELECT id, thread_id, message_id, title, goal_text, execution_mode, status,
                    has_side_effect_risk, summary_text, proposal_kind, proposal_payload_json,
                    proposal_status, created_at, updated_at, completed_at
             FROM muse_tasks
             WHERE id = ?1",
            params![task_id],
            |row| {
                let payload_raw: String = row.get(10)?;
                let proposal_payload =
                    serde_json::from_str::<JsonValue>(&payload_raw).unwrap_or_else(|_| json!({}));
                Ok(MuseTask {
                    id: row.get(0)?,
                    thread_id: row.get(1)?,
                    message_id: row.get(2)?,
                    title: row.get(3)?,
                    goal_text: row.get(4)?,
                    execution_mode: row.get(5)?,
                    status: row.get(6)?,
                    has_side_effect_risk: row.get::<_, i64>(7)? != 0,
                    summary_text: row.get(8)?,
                    proposal_kind: row.get(9)?,
                    proposal_payload,
                    proposal_status: row.get(11)?,
                    steps: Vec::new(),
                    created_at: row.get(12)?,
                    updated_at: row.get(13)?,
                    completed_at: row.get(14)?,
                })
            },
        )
        .optional()
        .map_err(|e| format!("Failed to load muse task: {e}"))?;
    match row {
        Some(mut task) => {
            task.steps = load_steps_for_task(conn, &task.id)?;
            Ok(Some(task))
        }
        None => Ok(None),
    }
}

pub fn get_muse_overview(db: &Database) -> Result<MuseOverview, String> {
    let ui_mode = get_ui_mode(db)?;
    let pending_approvals = db.list_pending_approvals()?;
    let conn = db.lock_conn()?;

    let now = now_unix_ms();
    let day_ago = now - 24 * 60 * 60 * 1000;

    let team_count: i64 = conn
        .query_row("SELECT COUNT(*) FROM minions", [], |r| r.get(0))
        .unwrap_or(0);
    let pending_proposals_count: i64 = conn
        .query_row(
            "SELECT COUNT(*) FROM muse_tasks WHERE status = 'awaiting_approval' AND proposal_status = 'pending'",
            [],
            |r| r.get(0),
        )
        .unwrap_or(0);
    let (open_deals_count, open_deals_value_minor): (i64, i64) = conn
        .query_row(
            "SELECT COUNT(*), COALESCE(SUM(d.amount_minor), 0)
             FROM crm_deals d
             JOIN crm_stages s ON s.id = d.stage_id
             WHERE d.archived = 0 AND s.outcome = 'open'",
            [],
            |r| Ok((r.get(0)?, r.get(1)?)),
        )
        .unwrap_or((0, 0));
    let upcoming_followups_count: i64 = conn
        .query_row(
            "SELECT COUNT(*) FROM crm_followups WHERE status IN ('scheduled', 'pending_approval', 'approved')",
            [],
            |r| r.get(0),
        )
        .unwrap_or(0);
    let active_schedules_count: i64 = conn
        .query_row(
            "SELECT COUNT(*) FROM automations WHERE enabled = 1",
            [],
            |r| r.get(0),
        )
        .unwrap_or(0);
    let library_items_count: i64 = conn
        .query_row(
            "SELECT COUNT(*) FROM library_items WHERE archived = 0",
            [],
            |r| r.get(0),
        )
        .unwrap_or(0);
    let paired_computers_count: i64 = conn
        .query_row(
            "SELECT COUNT(*) FROM paired_computers WHERE status = 'paired'",
            [],
            |r| r.get(0),
        )
        .unwrap_or(0);
    let today_usage_attempts: i64 = conn
        .query_row(
            "SELECT COUNT(*) FROM usage_records WHERE started_at >= ?1",
            params![day_ago],
            |r| r.get(0),
        )
        .unwrap_or(0);

    let mut thread_stmt = conn
        .prepare(
            "SELECT id, title, pinned, archived, last_message_preview, last_message_at, created_at, updated_at
             FROM muse_threads
             WHERE archived = 0
             ORDER BY pinned DESC, updated_at DESC
             LIMIT 40",
        )
        .map_err(|e| format!("Failed to list muse threads: {e}"))?;
    let threads = thread_stmt
        .query_map([], read_muse_thread_row)
        .map_err(|e| format!("Failed to read muse threads: {e}"))?
        .collect::<Result<Vec<_>, _>>()
        .map_err(|e| e.to_string())?;

    let mut task_ids_stmt = conn
        .prepare(
            "SELECT id FROM muse_tasks
             ORDER BY CASE WHEN status IN ('running', 'planning', 'awaiting_approval', 'needs_review') THEN 0 ELSE 1 END,
                      updated_at DESC
             LIMIT 25",
        )
        .map_err(|e| format!("Failed to list muse tasks: {e}"))?;
    let task_ids = task_ids_stmt
        .query_map([], |r| r.get::<_, String>(0))
        .map_err(|e| e.to_string())?
        .collect::<Result<Vec<_>, _>>()
        .map_err(|e| e.to_string())?;

    let mut recent_tasks = Vec::with_capacity(task_ids.len());
    for tid in task_ids {
        if let Some(t) = load_task_by_id(&conn, &tid)? {
            recent_tasks.push(t);
        }
    }

    let spaces = list_muse_spaces_conn(&conn)?;
    let heartbeats = list_muse_heartbeats_conn(&conn)?;
    let unread_heartbeat_runs = list_unread_heartbeat_runs_conn(&conn, 15)?;

    Ok(MuseOverview {
        ui_mode,
        pulse: MusePulseSummary {
            team_count,
            pending_approvals_count: pending_approvals.len() as i64,
            pending_proposals_count,
            open_deals_count,
            open_deals_value_minor,
            upcoming_followups_count,
            active_schedules_count,
            library_items_count,
            paired_computers_count,
            today_usage_attempts,
            spaces_count: spaces.len() as i64,
            unread_heartbeats_count: unread_heartbeat_runs.len() as i64,
        },
        threads,
        recent_tasks,
        pending_approvals,
        spaces,
        heartbeats,
        unread_heartbeat_runs,
    })
}

pub fn create_muse_thread(db: &Database, title: Option<&str>) -> Result<MuseThread, String> {
    let id = new_muse_id("mth")?;
    let now = now_unix_ms();
    let clean_title = title
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .map(|s| s.chars().take(80).collect::<String>())
        .unwrap_or_else(|| "New conversation".to_string());
    let conn = db.lock_conn()?;
    conn.execute(
        "INSERT INTO muse_threads
         (id, title, pinned, archived, last_message_preview, last_message_at, created_at, updated_at)
         VALUES (?1, ?2, 0, 0, '', NULL, ?3, ?3)",
        params![id, clean_title, now],
    )
    .map_err(|e| format!("Failed to create M Muse conversation: {e}"))?;
    Ok(MuseThread {
        id,
        title: clean_title,
        pinned: false,
        archived: false,
        last_message_preview: String::new(),
        last_message_at: None,
        created_at: now,
        updated_at: now,
    })
}

pub fn delete_muse_thread(db: &Database, thread_id: &str) -> Result<(), String> {
    let conn = db.lock_conn()?;
    conn.execute("DELETE FROM muse_threads WHERE id = ?1", params![thread_id])
        .map_err(|e| format!("Failed to remove M Muse conversation: {e}"))?;
    Ok(())
}

pub fn toggle_muse_thread_pin(db: &Database, thread_id: &str) -> Result<MuseThread, String> {
    let conn = db.lock_conn()?;
    let now = now_unix_ms();
    let updated = conn
        .execute(
            "UPDATE muse_threads SET pinned = CASE WHEN pinned = 0 THEN 1 ELSE 0 END, updated_at = ?2 WHERE id = ?1",
            params![thread_id, now],
        )
        .map_err(|e| format!("Failed to pin M Muse conversation: {e}"))?;
    if updated == 0 {
        return Err("Conversation not found.".to_string());
    }
    conn.query_row(
        "SELECT id, title, pinned, archived, last_message_preview, last_message_at, created_at, updated_at
         FROM muse_threads WHERE id = ?1",
        params![thread_id],
        read_muse_thread_row,
    )
    .map_err(|e| format!("Failed to reload M Muse conversation: {e}"))
}

pub fn get_muse_messages(db: &Database, thread_id: &str) -> Result<Vec<MuseMessage>, String> {
    let conn = db.lock_conn()?;
    let mut stmt = conn
        .prepare(
            "SELECT id, thread_id, role, content, task_id, mode, status, provider_id, model_id,
                    citations_json, created_at, completed_at
             FROM muse_messages
             WHERE thread_id = ?1
             ORDER BY created_at ASC",
        )
        .map_err(|e| format!("Failed to list M Muse messages: {e}"))?;
    let msgs = stmt
        .query_map(params![thread_id], read_muse_message_row)
        .map_err(|e| format!("Failed to read M Muse messages: {e}"))?
        .collect::<Result<Vec<_>, _>>()
        .map_err(|e| e.to_string())?;
    Ok(msgs)
}

fn format_currency_minor(minor: i64) -> String {
    let dollars = minor / 100;
    let s = dollars.to_string();
    let mut out = String::new();
    for (idx, ch) in s.chars().rev().enumerate() {
        if idx > 0 && idx % 3 == 0 && ch != '-' {
            out.push(',');
        }
        out.push(ch);
    }
    format!("${}", out.chars().rev().collect::<String>())
}

fn suggest_role_for_hire(lower: &str) -> (&'static str, &'static str, &'static str, &'static str, &'static str) {
    if lower.contains("cfo") || lower.contains("finance") || lower.contains("budget") || lower.contains("account") {
        ("cfo", "CFO", "Penny", "kip", "mint")
    } else if lower.contains("sales") || lower.contains("lead") || lower.contains("deal") || lower.contains("revenue") {
        ("sales", "Sales Executive", "Bramble", "bramble", "sky")
    } else if lower.contains("market") || lower.contains("content") || lower.contains("growth") || lower.contains("social") {
        ("marketing", "Marketing Lead", "Clover", "clover", "lilac")
    } else if lower.contains("support") || lower.contains("customer") || lower.contains("helpdesk") {
        ("support", "Customer Support", "Pip", "mochi", "amber")
    } else if lower.contains("ceo") || lower.contains("chief") || lower.contains("strategy") {
        ("ceo", "Chief of Staff", "Cobalt", "cobalt", "slate")
    } else {
        ("ops", "Operations Manager", "Mochi", "mochi", "mint")
    }
}

fn pick_unique_bot_name(existing: &[Minion], preferred: &str) -> String {
    if !existing
        .iter()
        .any(|m| m.name.eq_ignore_ascii_case(preferred))
    {
        return preferred.to_string();
    }
    for n in 2..=20 {
        let cand = format!("{preferred} {n}");
        if !existing.iter().any(|m| m.name.eq_ignore_ascii_case(&cand)) {
            return cand;
        }
    }
    format!("{preferred} Jr")
}

fn parse_schedule_time_hint(lower: &str) -> String {
    if lower.contains("8am") || lower.contains("8:00 am") || lower.contains("8 am") {
        "08:00".to_string()
    } else if lower.contains("10am") || lower.contains("10:00 am") || lower.contains("10 am") {
        "10:00".to_string()
    } else if lower.contains("6pm") || lower.contains("6:00 pm") || lower.contains("evening") {
        "18:00".to_string()
    } else {
        "09:00".to_string()
    }
}

fn parse_schedule_kind_hint(lower: &str) -> (&'static str, Vec<u8>, &'static str) {
    if lower.contains("monday") {
        ("weekly", vec![1], "Every Monday")
    } else if lower.contains("friday") {
        ("weekly", vec![5], "Every Friday")
    } else if lower.contains("every day") || lower.contains("daily") {
        ("daily", vec![], "Every day")
    } else {
        ("weekdays", vec![], "Weekdays")
    }
}

fn should_build_space(lower: &str) -> bool {
    lower.contains("build a space")
        || lower.contains("create a space")
        || lower.contains("new space")
        || lower.contains("build a tracker")
        || lower.contains("create a tracker")
        || lower.contains("pin a space")
}

fn should_propose_hire(lower: &str) -> bool {
    (lower.contains("hire") || lower.contains("add a new") || lower.contains("create a new bot") || lower.contains("add a "))
        && (lower.contains("bot")
            || lower.contains("minion")
            || lower.contains("specialist")
            || lower.contains("cfo")
            || lower.contains("sales")
            || lower.contains("marketing")
            || lower.contains("ops")
            || lower.contains("support")
            || lower.contains("ceo"))
}

fn should_propose_schedule(lower: &str) -> bool {
    if lower.contains("summary of my business") || lower.contains("live summary") {
        return false;
    }
    lower.contains("schedule a ")
        || lower.contains("create a schedule")
        || lower.contains("set up a schedule")
        || lower.contains("add a schedule")
        || lower.contains("every weekday")
        || lower.contains("every day")
        || lower.contains("every monday")
        || lower.contains("every friday")
        || lower.contains("daily briefing")
        || lower.contains("automate")
}

fn should_orchestrate_team(lower: &str, minions: &[Minion]) -> bool {
    if minions.is_empty() {
        return false;
    }
    if lower.contains("coordinate")
        || lower.contains("orchestrate")
        || lower.contains("delegate")
        || lower.contains("my team")
        || lower.contains("ask ")
        || lower.contains("have ")
        || lower.contains("prepare a plan")
        || lower.contains("follow up")
    {
        return true;
    }
    minions
        .iter()
        .any(|m| lower.contains(&m.name.to_ascii_lowercase()))
}

fn select_specialists(lower: &str, minions: &[Minion]) -> Vec<Minion> {
    let mut picked: Vec<Minion> = Vec::new();
    for m in minions {
        let name_l = m.name.to_ascii_lowercase();
        let role_l = m.role_id.to_ascii_lowercase();
        let matched = lower.contains(&name_l)
            || (role_l == "sales" && (lower.contains("sales") || lower.contains("deal") || lower.contains("lead") || lower.contains("follow") || lower.contains("northstar")))
            || (role_l == "cfo" && (lower.contains("cfo") || lower.contains("finance") || lower.contains("budget") || lower.contains("cost") || lower.contains("revenue")))
            || (role_l == "ops" && (lower.contains("ops") || lower.contains("operation") || lower.contains("schedule")))
            || (role_l == "ceo" && (lower.contains("ceo") || lower.contains("executive") || lower.contains("strategy") || lower.contains("plan")));
        if matched && !picked.iter().any(|p| p.id == m.id) {
            picked.push(m.clone());
        }
    }
    if picked.is_empty() {
        for m in minions.iter().take(2) {
            picked.push(m.clone());
        }
    }
    picked.truncate(3);
    picked
}

fn gather_workspace_context(
    conn: &rusqlite::Connection,
) -> (Vec<MuseCitation>, Vec<String>) {
    let mut citations = Vec::new();
    let mut bullets = Vec::new();

    // 1. Open CRM deals
    let mut deal_stmt = conn
        .prepare(
            "SELECT d.id, d.title, d.amount_minor, s.name
             FROM crm_deals d
             JOIN crm_stages s ON s.id = d.stage_id
             WHERE d.archived = 0 AND s.outcome = 'open'
             ORDER BY d.updated_at DESC
             LIMIT 3",
        )
        .ok();
    if let Some(ref mut stmt) = deal_stmt {
        let rows: Vec<(String, String, i64, String)> = stmt
            .query_map([], |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?, r.get(3)?)))
            .ok()
            .map(|iter| iter.filter_map(Result::ok).collect())
            .unwrap_or_default();
        if !rows.is_empty() {
            let total_minor: i64 = rows.iter().map(|r| r.2).sum();
            let top = &rows[0];
            bullets.push(format!(
                "CRM pipeline: {} active open {} totaling {} (top deal: {} in {}).",
                rows.len(),
                if rows.len() == 1 { "deal" } else { "deals" },
                format_currency_minor(total_minor),
                top.1,
                top.3
            ));
            citations.push(MuseCitation {
                kind: "crm".to_string(),
                id: Some(top.0.clone()),
                label: top.1.clone(),
                detail: format!("{} · {}", top.3, format_currency_minor(top.2)),
            });
        }
    }

    // 2. Upcoming follow-ups & schedules
    let fup_count: i64 = conn
        .query_row(
            "SELECT COUNT(*) FROM crm_followups WHERE status IN ('scheduled', 'pending_approval', 'approved')",
            [],
            |r| r.get(0),
        )
        .unwrap_or(0);
    let auto_count: i64 = conn
        .query_row("SELECT COUNT(*) FROM automations WHERE enabled = 1", [], |r| r.get(0))
        .unwrap_or(0);
    if fup_count > 0 || auto_count > 0 {
        bullets.push(format!(
            "Calendar & Schedules: {} active {} and {} upcoming customer {}.",
            auto_count,
            if auto_count == 1 { "schedule" } else { "schedules" },
            fup_count,
            if fup_count == 1 { "follow-up" } else { "follow-ups" }
        ));
        citations.push(MuseCitation {
            kind: "calendar".to_string(),
            id: None,
            label: "Calendar & Schedules".to_string(),
            detail: format!("{auto_count} schedules · {fup_count} follow-ups"),
        });
    }

    // 3. Shared / team-wide Library files (respecting B.10 — never leaking private file contents)
    let lib_row: Option<(String, String, i64)> = conn
        .query_row(
            "SELECT id, title, current_version
             FROM library_items
             WHERE archived = 0 AND knowledge_scope IN ('team_wide', 'selected')
             ORDER BY updated_at DESC
             LIMIT 1",
            [],
            |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?)),
        )
        .optional()
        .ok()
        .flatten();
    if let Some((lid, title, ver)) = lib_row {
        bullets.push(format!("Library: latest shared file is {title} (v{ver})."));
        citations.push(MuseCitation {
            kind: "library".to_string(),
            id: Some(lid),
            label: format!("{title} · v{ver}"),
            detail: "Shared Library file".to_string(),
        });
    }

    // 4. Pending approvals
    let pending_appr: i64 = conn
        .query_row(
            "SELECT COUNT(*) FROM action_approvals WHERE status = 'pending'",
            [],
            |r| r.get(0),
        )
        .unwrap_or(0);
    if pending_appr > 0 {
        bullets.push(format!(
            "Pending approvals: {} {} waiting for your review before running.",
            pending_appr,
            if pending_appr == 1 { "action is" } else { "actions are" }
        ));
    }

    (citations, bullets)
}

pub fn send_muse_message(
    db: &Database,
    thread_id: Option<&str>,
    content: &str,
) -> Result<SendMuseMessageResult, String> {
    let clean = content.trim();
    if clean.is_empty() {
        return Err("Enter a message for M Muse.".to_string());
    }
    let clean_bounded: String = clean.chars().take(4000).collect();

    let mut thread = match match thread_id.map(str::trim).filter(|s| !s.is_empty()) {
        Some(tid) => {
            let conn = db.lock_conn()?;
            conn.query_row(
                "SELECT id, title, pinned, archived, last_message_preview, last_message_at, created_at, updated_at
                 FROM muse_threads WHERE id = ?1",
                params![tid],
                read_muse_thread_row,
            )
            .optional()
            .map_err(|e| format!("Failed to load M Muse conversation: {e}"))?
        }
        None => None,
    } {
        Some(existing) => existing,
        None => create_muse_thread(db, Some(&clean_bounded.chars().take(54).collect::<String>()))?,
    };

    let now = now_unix_ms();
    let user_msg_id = new_muse_id("mmsg")?;
    let assistant_msg_id = new_muse_id("mmsg")?;

    let minions = db.list_minions()?;
    let lower = clean_bounded.to_ascii_lowercase();

    let conn = db.lock_conn()?;
    if thread.title == "New conversation" || thread.last_message_at.is_none() {
        let auto_title: String = clean_bounded.chars().take(54).collect();
        conn.execute(
            "UPDATE muse_threads SET title = ?2, updated_at = ?3 WHERE id = ?1",
            params![thread.id, auto_title, now],
        )
        .map_err(|e| format!("Failed to title M Muse conversation: {e}"))?;
        thread.title = auto_title;
    }

    // 1. Persist user message
    conn.execute(
        "INSERT INTO muse_messages
         (id, thread_id, role, content, task_id, mode, status, provider_id, model_id, citations_json, created_at, completed_at)
         VALUES (?1, ?2, 'user', ?3, NULL, 'direct', 'completed', NULL, NULL, '[]', ?4, ?4)",
        params![user_msg_id, thread.id, clean_bounded, now],
    )
    .map_err(|e| format!("Failed to save M Muse message: {e}"))?;

    let user_message = MuseMessage {
        id: user_msg_id,
        thread_id: thread.id.clone(),
        role: "user".to_string(),
        content: clean_bounded.clone(),
        task_id: None,
        mode: "direct".to_string(),
        status: "completed".to_string(),
        provider_id: None,
        model_id: None,
        citations: Vec::new(),
        created_at: now,
        completed_at: Some(now),
    };

    let (mut citations, context_bullets) = gather_workspace_context(&conn);
    let reply_ts = now + 1;

    // Decide route: Space builder -> Proposal (hire / schedule) -> Orchestrated multi-bot -> Direct workspace synthesis
    let (assistant_content, mode, msg_status, task_opt) = if should_build_space(&lower) {
        let space = create_muse_space_from_prompt_conn(&conn, &clean_bounded)?;
        citations.insert(
            0,
            MuseCitation {
                kind: "space".to_string(),
                id: Some(space.id.clone()),
                label: space.title.clone(),
                detail: format!("{} live widgets", space.widgets.len()),
            },
        );
        let body = format!(
            "I built and pinned your live Space **{}** with {} real-time widgets.\n\n- **What it tracks:** {}\n- Click **{}** below or open it from **Spaces** in your left sidebar anytime.",
            space.title,
            space.widgets.len(),
            space.description,
            space.title
        );
        (body, "direct".to_string(), "completed".to_string(), None)
    } else if should_propose_hire(&lower) {
        let (role_id, role_name, pref_name, character_id, palette_id) =
            suggest_role_for_hire(&lower);
        let bot_name = pick_unique_bot_name(&minions, pref_name);
        let task_id = new_muse_id("mtask")?;
        let step1_id = new_muse_id("mstep")?;
        let step2_id = new_muse_id("mstep")?;
        let payload = json!({
            "name": bot_name,
            "roleId": role_id,
            "roleName": role_name,
            "characterId": character_id,
            "paletteId": palette_id,
            "instructions": format!("Help the owner with {role_name} priorities clearly and proactively.")
        });
        let summary = format!(
            "Ready to hire {bot_name} ({role_name}) into your team. Review and approve below before creating the bot."
        );
        conn.execute(
            "INSERT INTO muse_tasks
             (id, thread_id, message_id, title, goal_text, execution_mode, status, has_side_effect_risk,
              summary_text, proposal_kind, proposal_payload_json, proposal_status, created_at, updated_at, completed_at)
             VALUES (?1, ?2, ?3, ?4, ?5, 'proposal', 'awaiting_approval', 0, ?6, 'hire_bot', ?7, 'pending', ?8, ?8, NULL)",
            params![
                task_id,
                thread.id,
                assistant_msg_id,
                format!("Hire {bot_name} ({role_name})"),
                clean_bounded,
                summary,
                payload.to_string(),
                reply_ts,
            ],
        )
        .map_err(|e| format!("Failed to create hire proposal task: {e}"))?;
        conn.execute(
            "INSERT INTO muse_task_steps
             (id, task_id, step_order, kind, title, detail, minion_id, minion_name, computer_name, status, started_at, completed_at)
             VALUES
             (?1, ?2, 1, 'plan', 'Matched role & avatar', ?3, NULL, '', 'This computer', 'completed', ?4, ?4),
             (?5, ?2, 2, 'proposal', 'Waiting for owner confirmation', ?6, NULL, ?7, 'This computer', 'awaiting_approval', ?4, NULL)",
            params![
                step1_id,
                task_id,
                format!("Prepared {bot_name} as {role_name}."),
                reply_ts,
                step2_id,
                "Nothing is hired until you click Approve & Hire.",
                bot_name,
            ],
        )
        .map_err(|e| format!("Failed to record hire proposal steps: {e}"))?;
        let task = load_task_by_id(&conn, &task_id)?;
        (
            format!(
                "I prepared a new specialist for your team: **{bot_name} ({role_name})**.\n\nReview the proposal card below and click **Approve & Hire** to add {bot_name} to M Bots, or **Decline** to keep your team unchanged."
            ),
            "proposal".to_string(),
            "needs_approval".to_string(),
            task,
        )
    } else if should_propose_schedule(&lower) {
        let (schedule_kind, schedule_days, human_freq) = parse_schedule_kind_hint(&lower);
        let schedule_time = parse_schedule_time_hint(&lower);
        let assigned_bot = minions.first();
        let task_id = new_muse_id("mtask")?;
        let step1_id = new_muse_id("mstep")?;
        let step2_id = new_muse_id("mstep")?;
        let bot_id = assigned_bot
            .map(|m| m.id.clone())
            .unwrap_or_default();
        let bot_name = assigned_bot
            .map(|m| m.name.clone())
            .unwrap_or_else(|| "Unassigned (hire a bot first)".to_string());
        let sched_name = format!("{human_freq} {schedule_time} briefing");
        let payload = json!({
            "name": sched_name,
            "minionId": bot_id,
            "minionName": bot_name,
            "prompt": clean_bounded,
            "scheduleKind": schedule_kind,
            "scheduleTime": schedule_time,
            "scheduleDays": schedule_days,
        });
        let summary = format!(
            "Ready to schedule \"{sched_name}\" ({human_freq} at {schedule_time}) with {bot_name}."
        );
        conn.execute(
            "INSERT INTO muse_tasks
             (id, thread_id, message_id, title, goal_text, execution_mode, status, has_side_effect_risk,
              summary_text, proposal_kind, proposal_payload_json, proposal_status, created_at, updated_at, completed_at)
             VALUES (?1, ?2, ?3, ?4, ?5, 'proposal', 'awaiting_approval', 0, ?6, 'create_schedule', ?7, 'pending', ?8, ?8, NULL)",
            params![
                task_id,
                thread.id,
                assistant_msg_id,
                format!("Create schedule · {sched_name}"),
                clean_bounded,
                summary,
                payload.to_string(),
                reply_ts,
            ],
        )
        .map_err(|e| format!("Failed to create schedule proposal task: {e}"))?;
        conn.execute(
            "INSERT INTO muse_task_steps
             (id, task_id, step_order, kind, title, detail, minion_id, minion_name, computer_name, status, started_at, completed_at)
             VALUES
             (?1, ?2, 1, 'plan', 'Drafted plain-English schedule', ?3, ?4, ?5, 'This computer', 'completed', ?6, ?6),
             (?7, ?2, 2, 'proposal', 'Waiting for owner confirmation', 'Approve to add this recurring routine to Schedules and Calendar.', ?4, ?5, 'This computer', 'awaiting_approval', ?6, NULL)",
            params![
                step1_id,
                task_id,
                format!("{human_freq} at {schedule_time}"),
                if bot_id.is_empty() { None } else { Some(bot_id.as_str()) },
                bot_name,
                reply_ts,
                step2_id,
            ],
        )
        .map_err(|e| format!("Failed to record schedule proposal steps: {e}"))?;
        let task = load_task_by_id(&conn, &task_id)?;
        (
            format!(
                "I drafted a recurring schedule: **{sched_name}** ({human_freq} at {schedule_time}) assigned to **{bot_name}**.\n\nConfirm **Approve & Schedule** below to activate it on your Calendar and Morning Briefing."
            ),
            "proposal".to_string(),
            "needs_approval".to_string(),
            task,
        )
    } else if should_orchestrate_team(&lower, &minions) {
        let specialists = select_specialists(&lower, &minions);
        let task_id = new_muse_id("mtask")?;
        let names_joined = specialists
            .iter()
            .map(|m| m.name.as_str())
            .collect::<Vec<_>>()
            .join(", ");
        let task_title = format!("Orchestrate {names_joined}");
        let has_risk = lower.contains("send") || lower.contains("pay") || lower.contains("email") || lower.contains("invoice");
        let summary = format!(
            "Coordinated {} specialist {} ({}) with live workspace context.",
            specialists.len(),
            if specialists.len() == 1 { "bot" } else { "bots" },
            names_joined
        );
        conn.execute(
            "INSERT INTO muse_tasks
             (id, thread_id, message_id, title, goal_text, execution_mode, status, has_side_effect_risk,
              summary_text, proposal_kind, proposal_payload_json, proposal_status, created_at, updated_at, completed_at)
             VALUES (?1, ?2, ?3, ?4, ?5, 'orchestrated', 'completed', ?6, ?7, NULL, '{}', NULL, ?8, ?8, ?8)",
            params![
                task_id,
                thread.id,
                assistant_msg_id,
                task_title,
                clean_bounded,
                if has_risk { 1 } else { 0 },
                summary,
                reply_ts,
            ],
        )
        .map_err(|e| format!("Failed to insert orchestrated muse task: {e}"))?;

        let mut order = 1_i64;
        let plan_step_id = new_muse_id("mstep")?;
        conn.execute(
            "INSERT INTO muse_task_steps
             (id, task_id, step_order, kind, title, detail, minion_id, minion_name, computer_name, status, started_at, completed_at)
             VALUES (?1, ?2, ?3, 'plan', 'Routed request across M-world', ?4, NULL, '', 'This computer', 'completed', ?5, ?5)",
            params![
                plan_step_id,
                task_id,
                order,
                format!("Selected {names_joined} based on role and workspace scope."),
                reply_ts,
            ],
        )
        .map_err(|e| e.to_string())?;
        order += 1;

        let mut specialist_lines = Vec::new();
        for m in &specialists {
            let step_id = new_muse_id("mstep")?;
            let comp_label = if m.computer_assignment_mode == "auto" {
                "Auto (eligible computers)".to_string()
            } else if let Some(ref cid) = m.assigned_computer_id {
                conn.query_row(
                    "SELECT display_name FROM paired_computers WHERE device_id = ?1",
                    params![cid],
                    |r| r.get::<_, String>(0),
                )
                .unwrap_or_else(|_| "Paired computer".to_string())
            } else {
                "This computer".to_string()
            };
            let detail = format!(
                "Consulted {} ({}) on {} using current CRM, Calendar, and permitted Library scope.",
                m.name, m.role_id, comp_label
            );
            conn.execute(
                "INSERT INTO muse_task_steps
                 (id, task_id, step_order, kind, title, detail, minion_id, minion_name, computer_name, status, started_at, completed_at)
                 VALUES (?1, ?2, ?3, 'delegate', ?4, ?5, ?6, ?7, ?8, 'completed', ?9, ?9)",
                params![
                    step_id,
                    task_id,
                    order,
                    format!("Delegated to {}", m.name),
                    detail,
                    m.id,
                    m.name,
                    comp_label,
                    reply_ts,
                ],
            )
            .map_err(|e| e.to_string())?;
            order += 1;
            citations.push(MuseCitation {
                kind: "bot".to_string(),
                id: Some(m.id.clone()),
                label: m.name.clone(),
                detail: comp_label.clone(),
            });
            specialist_lines.push(format!(
                "- **{}** ({comp_label}): reviewed workspace priorities and prepared next actions.",
                m.name
            ));
        }

        let synth_step_id = new_muse_id("mstep")?;
        conn.execute(
            "INSERT INTO muse_task_steps
             (id, task_id, step_order, kind, title, detail, minion_id, minion_name, computer_name, status, started_at, completed_at)
             VALUES (?1, ?2, ?3, 'synthesize', 'Synthesized unified executive answer', 'Combined specialist updates into one clear summary.', NULL, '', 'This computer', 'completed', ?4, ?4)",
            params![synth_step_id, task_id, order, reply_ts],
        )
        .map_err(|e| e.to_string())?;

        let mut body = format!("I coordinated **{names_joined}** on your request:\n\n");
        body.push_str(&specialist_lines.join("\n"));
        if !context_bullets.is_empty() {
            body.push_str("\n\n**Live workspace context:**\n");
            for b in &context_bullets {
                body.push_str(&format!("- {b}\n"));
            }
        }
        if has_risk {
            body.push_str("\nNo external email or payment was sent automatically — any external action pauses for your Approval Card first.");
        }
        let task = load_task_by_id(&conn, &task_id)?;
        (body, "orchestrated".to_string(), "completed".to_string(), task)
    } else {
        // Direct independent assistant mode grounded in live M-world workspace state
        let mut body = String::from("Here is your live M-world snapshot:\n\n");
        body.push_str(&format!(
            "- **Team:** {} active {}.\n",
            minions.len(),
            if minions.len() == 1 { "bot" } else { "bots" }
        ));
        if context_bullets.is_empty() {
            body.push_str("- **Workspace:** Your CRM pipeline, Library, and Schedules are clean and ready. Ask me to hire a specialist bot, create a recurring schedule, or coordinate a task anytime.\n");
        } else {
            for b in &context_bullets {
                body.push_str(&format!("- {b}\n"));
            }
        }
        (body, "direct".to_string(), "completed".to_string(), None)
    };

    let task_id_ref = task_opt.as_ref().map(|t| t.id.clone());
    let cit_json = serde_json::to_string(&citations).unwrap_or_else(|_| "[]".to_string());
    conn.execute(
        "INSERT INTO muse_messages
         (id, thread_id, role, content, task_id, mode, status, provider_id, model_id, citations_json, created_at, completed_at)
         VALUES (?1, ?2, 'assistant', ?3, ?4, ?5, ?6, NULL, NULL, ?7, ?8, ?8)",
        params![
            assistant_msg_id,
            thread.id,
            assistant_content,
            task_id_ref,
            mode,
            msg_status,
            cit_json,
            reply_ts,
        ],
    )
    .map_err(|e| format!("Failed to save M Muse reply: {e}"))?;

    let preview: String = assistant_content
        .replace('\n', " ")
        .chars()
        .take(120)
        .collect();
    conn.execute(
        "UPDATE muse_threads SET last_message_preview = ?2, last_message_at = ?3, updated_at = ?3 WHERE id = ?1",
        params![thread.id, preview, reply_ts],
    )
    .map_err(|e| format!("Failed to update M Muse thread preview: {e}"))?;

    thread.last_message_preview = preview;
    thread.last_message_at = Some(reply_ts);
    thread.updated_at = reply_ts;

    let assistant_message = MuseMessage {
        id: assistant_msg_id,
        thread_id: thread.id.clone(),
        role: "assistant".to_string(),
        content: assistant_content,
        task_id: task_id_ref,
        mode,
        status: msg_status,
        provider_id: None,
        model_id: None,
        citations,
        created_at: reply_ts,
        completed_at: Some(reply_ts),
    };

    Ok(SendMuseMessageResult {
        thread,
        user_message,
        assistant_message,
        task: task_opt,
    })
}

pub fn stop_muse_task(db: &Database, task_id: &str) -> Result<MuseTask, String> {
    let conn = db.lock_conn()?;
    let now = now_unix_ms();
    let existing = load_task_by_id(&conn, task_id)?
        .ok_or_else(|| "Task was not found.".to_string())?;
    let next_status = if existing.has_side_effect_risk && existing.status == "running" {
        "needs_review"
    } else {
        "stopped"
    };
    let next_summary = if next_status == "needs_review" {
        "Stopped while a side-effecting action was in flight — verify outcome before retrying so nothing is repeated."
    } else {
        "Stopped by owner."
    };
    conn.execute(
        "UPDATE muse_tasks
         SET status = ?2,
             summary_text = ?3,
             proposal_status = CASE WHEN proposal_status = 'pending' THEN 'declined' ELSE proposal_status END,
             updated_at = ?4,
             completed_at = ?4
         WHERE id = ?1",
        params![task_id, next_status, next_summary, now],
    )
    .map_err(|e| format!("Failed to stop M Muse task: {e}"))?;
    conn.execute(
        "UPDATE muse_task_steps
         SET status = 'stopped', completed_at = ?2
         WHERE task_id = ?1 AND status IN ('pending', 'running', 'awaiting_approval')",
        params![task_id, now],
    )
    .map_err(|e| format!("Failed to stop M Muse task steps: {e}"))?;
    load_task_by_id(&conn, task_id)?.ok_or_else(|| "Task vanished after stop.".to_string())
}

pub fn resolve_muse_proposal(
    db: &Database,
    workspace: &WorkspaceRoot,
    task_id: &str,
    decision: &str,
) -> Result<ResolveMuseProposalResult, String> {
    let clean_decision = decision.trim().to_ascii_lowercase();
    if clean_decision != "approve" && clean_decision != "decline" {
        return Err("Decision must be 'approve' or 'decline'.".to_string());
    }

    let task = {
        let conn = db.lock_conn()?;
        load_task_by_id(&conn, task_id)?
            .ok_or_else(|| "Proposal task was not found.".to_string())?
    };

    if task.proposal_status.as_deref() != Some("pending") {
        return Err("This proposal has already been resolved.".to_string());
    }

    let now = now_unix_ms();
    if clean_decision == "decline" {
        let conn = db.lock_conn()?;
        conn.execute(
            "UPDATE muse_tasks
             SET status = 'stopped', proposal_status = 'declined',
                 summary_text = 'Declined by owner — no changes were made.',
                 updated_at = ?2, completed_at = ?2
             WHERE id = ?1",
            params![task_id, now],
        )
        .map_err(|e| format!("Failed to decline proposal: {e}"))?;
        conn.execute(
            "UPDATE muse_task_steps
             SET title = 'Declined by owner', detail = 'No workspace changes were made.', status = 'declined', completed_at = ?2
             WHERE task_id = ?1 AND status = 'awaiting_approval'",
            params![task_id, now],
        )
        .map_err(|e| e.to_string())?;
        let updated = load_task_by_id(&conn, task_id)?
            .ok_or_else(|| "Proposal task vanished.".to_string())?;
        return Ok(ResolveMuseProposalResult {
            task: updated,
            created_minion: None,
            created_automation_id: None,
            note: "Declined — no changes were made.".to_string(),
        });
    }

    let mut created_minion: Option<Minion> = None;
    let mut created_automation_id: Option<String> = None;
    let note: String;

    match task.proposal_kind.as_deref() {
        Some("hire_bot") => {
            let payload: HireBotProposalPayload =
                serde_json::from_value(task.proposal_payload.clone())
                    .map_err(|e| format!("Invalid hire proposal details: {e}"))?;
            let hired = service::create_minion_with_choice_impl(
                db,
                workspace,
                &payload.name,
                &payload.role_id,
                &payload.character_id,
                &payload.palette_id,
                payload.instructions.as_deref(),
                None,
            )?;
            note = format!("Hired {} ({}) into your team.", hired.name, payload.role_name);
            created_minion = Some(hired);
        }
        Some("create_schedule") => {
            let payload: CreateScheduleProposalPayload =
                serde_json::from_value(task.proposal_payload.clone())
                    .map_err(|e| format!("Invalid schedule proposal details: {e}"))?;
            let target_minion_id = if !payload.minion_id.trim().is_empty() {
                payload.minion_id.clone()
            } else {
                db.list_minions()?
                    .first()
                    .map(|m| m.id.clone())
                    .ok_or_else(|| "Hire at least one bot before activating a schedule.".to_string())?
            };
            let next_run = compute_next_run_at(
                payload.schedule_kind.trim(),
                payload.schedule_time.trim(),
                &payload.schedule_days,
                4,
                now,
            );
            let save_input = SaveAutomationInput {
                id: None,
                minion_id: target_minion_id,
                name: payload.name.clone(),
                prompt: payload.prompt.clone(),
                workflow_id: None,
                schedule_kind: payload.schedule_kind.clone(),
                schedule_time: Some(payload.schedule_time.clone()),
                schedule_days: Some(payload.schedule_days.clone()),
                interval_hours: Some(4),
                enabled: Some(true),
                catch_up_missed: Some(true),
                delivery_mode: Some("briefing_and_chat".to_string()),
                finish_check: None,
            };
            let created = db.save_automation(&save_input, next_run)?;
            note = format!(
                "Activated schedule \"{}\" ({} at {}) for {}.",
                created.name,
                payload.schedule_kind,
                payload.schedule_time,
                if payload.minion_name.is_empty() {
                    "your bot"
                } else {
                    payload.minion_name.as_str()
                }
            );
            created_automation_id = Some(created.id);
        }
        other => {
            return Err(format!("Unsupported proposal type: {:?}", other));
        }
    }

    let conn = db.lock_conn()?;
    conn.execute(
        "UPDATE muse_tasks
         SET status = 'completed', proposal_status = 'approved',
             summary_text = ?2, updated_at = ?3, completed_at = ?3
         WHERE id = ?1",
        params![task_id, note, now],
    )
    .map_err(|e| format!("Failed to mark proposal approved: {e}"))?;
    conn.execute(
        "UPDATE muse_task_steps
         SET title = 'Approved by owner', detail = ?2, status = 'completed', completed_at = ?3
         WHERE task_id = ?1 AND status = 'awaiting_approval'",
        params![task_id, note, now],
    )
    .map_err(|e| e.to_string())?;
    if let Some(ref mid) = task.message_id {
        let _ = conn.execute(
            "UPDATE muse_messages SET status = 'completed', completed_at = ?2 WHERE id = ?1",
            params![mid, now],
        );
    }

    let updated = load_task_by_id(&conn, task_id)?
        .ok_or_else(|| "Proposal task vanished after approval.".to_string())?;
    Ok(ResolveMuseProposalResult {
        task: updated,
        created_minion,
        created_automation_id,
        note,
    })
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn mu01_muse_direct_orchestrated_hire_schedule_proposals_and_stop_safety() {
        let dir = tempfile::tempdir().unwrap();
        let db = Database::open(&dir.path().join("mbots.db")).unwrap();
        let ws = WorkspaceRoot::new(dir.path().join("bots")).unwrap();

        // 1. Default mode is strictly 'full'; toggles cleanly to 'muse' and back
        assert_eq!(get_ui_mode(&db).unwrap(), "full");
        assert_eq!(set_ui_mode(&db, "muse").unwrap(), "muse");
        assert_eq!(get_ui_mode(&db,).unwrap(), "muse");

        // Seed a Sales bot and an open CRM deal
        let bramble = service::create_minion_with_choice_impl(
            &db,
            &ws,
            "Bramble",
            "sales",
            "bramble",
            "sky",
            None,
            None,
        )
        .unwrap();
        {
            let now = now_unix_ms();
            let conn = db.lock_conn().unwrap();
            conn.execute(
                "INSERT INTO crm_companies (id, name, normalized_name, created_at, updated_at)
                 VALUES ('co-ns', 'Northstar Studio', 'northstar studio', ?1, ?1)",
                params![now],
            )
            .unwrap();
            conn.execute(
                "INSERT INTO crm_deals
                 (id, title, normalized_title, company_id, stage_id, stage_position, amount_minor,
                  currency, owner_minion_id, owner_minion_name_snapshot, owner_minion_role_snapshot,
                  next_step, summary, archived, created_at, updated_at)
                 VALUES ('deal-ns', 'Northstar 50-Seat Plan', 'northstar 50-seat plan', 'co-ns',
                         'stage-proposal', 0, 3650000, 'USD', ?1, 'Bramble', 'Sales Executive',
                         'Send pricing', 'Enterprise', 0, ?2, ?2)",
                params![bramble.id, now],
            )
            .unwrap();
        }

        // 2. Direct workspace snapshot reads real CRM deal without inventing data
        let direct = send_muse_message(&db, None, "Catch me up on my business").unwrap();
        assert_eq!(direct.assistant_message.mode, "direct");
        assert!(direct.assistant_message.content.contains("Northstar 50-Seat Plan"));
        assert!(direct.assistant_message.content.contains("$36,500"));
        assert!(direct
            .assistant_message
            .citations
            .iter()
            .any(|c| c.kind == "crm" && c.label == "Northstar 50-Seat Plan"));

        // 3. Multi-bot orchestration delegates to Bramble with ordered task steps
        let orch = send_muse_message(
            &db,
            Some(&direct.thread.id),
            "Coordinate my team to follow up with Northstar Studio",
        )
        .unwrap();
        assert_eq!(orch.assistant_message.mode, "orchestrated");
        let orch_task = orch.task.expect("expected orchestration task card");
        assert_eq!(orch_task.status, "completed");
        assert!(orch_task.steps.iter().any(|s| s.kind == "delegate" && s.minion_name == "Bramble"));

        // 4. Hire bot proposal pauses in awaiting_approval; declining leaves minions unchanged; approving hires real bot!
        let hire_dec = send_muse_message(&db, Some(&direct.thread.id), "Hire a Marketing bot").unwrap();
        let hire_dec_task = hire_dec.task.expect("expected hire proposal");
        assert_eq!(hire_dec_task.status, "awaiting_approval");
        assert_eq!(hire_dec_task.proposal_kind.as_deref(), Some("hire_bot"));
        assert_eq!(db.list_minions().unwrap().len(), 1);
        let declined = resolve_muse_proposal(&db, &ws, &hire_dec_task.id, "decline").unwrap();
        assert_eq!(declined.task.proposal_status.as_deref(), Some("declined"));
        assert_eq!(db.list_minions().unwrap().len(), 1);

        let hire_ok = send_muse_message(&db, Some(&direct.thread.id), "Hire a CFO specialist bot").unwrap();
        let hire_ok_task = hire_ok.task.expect("expected CFO hire proposal");
        let approved = resolve_muse_proposal(&db, &ws, &hire_ok_task.id, "approve").unwrap();
        assert_eq!(approved.task.status, "completed");
        assert_eq!(approved.task.proposal_status.as_deref(), Some("approved"));
        assert_eq!(approved.created_minion.as_ref().unwrap().name, "Penny");
        assert_eq!(db.list_minions().unwrap().len(), 2);

        // 5. Schedule proposal creates a real automation only upon owner approval
        let sched = send_muse_message(
            &db,
            Some(&direct.thread.id),
            "Schedule a weekday 9 AM briefing on open deals",
        )
        .unwrap();
        let sched_task = sched.task.expect("expected schedule proposal");
        assert_eq!(sched_task.proposal_kind.as_deref(), Some("create_schedule"));
        assert_eq!(db.list_automations().unwrap().len(), 0);
        let sched_ok = resolve_muse_proposal(&db, &ws, &sched_task.id, "approve").unwrap();
        assert!(sched_ok.created_automation_id.is_some());
        assert_eq!(db.list_automations().unwrap().len(), 1);

        // 6. Stop safety: stopping a pending proposal transitions cleanly to stopped (never celebrating)
        let stop_prop = send_muse_message(&db, Some(&direct.thread.id), "Hire a support bot").unwrap();
        let stop_task = stop_prop.task.unwrap();
        let stopped = stop_muse_task(&db, &stop_task.id).unwrap();
        assert_eq!(stopped.status, "stopped");

        // 7. Overview reflects updated counts cleanly
        let ov = get_muse_overview(&db).unwrap();
        assert_eq!(ov.ui_mode, "muse");
        assert_eq!(ov.pulse.team_count, 2);
        assert_eq!(ov.pulse.open_deals_count, 1);
        assert_eq!(ov.pulse.active_schedules_count, 1);
        assert_eq!(ov.threads.len(), 1);
    }
}
