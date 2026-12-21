//! Bucket B.17: Assign a bot to a paired computer and run remotely with durable job IDs,
//! single active executor enforcement, live progress, immediate stop, disconnect-during-approval
//! outcome reconciliation, B.10 protected-knowledge isolation checks, and idempotent cross-computer
//! usage & shared-subscription quota reconciliation.

use crate::db::{
    Database, NewQuotaSnapshot, NewUsageRecord, ToolEvent, UsageRecord, LOCAL_COMPUTER_ID,
};
use crate::usage::{now_ms, PRICING_VERSION};
use rusqlite::{params, OptionalExtension};
use serde::{Deserialize, Serialize};
use std::collections::HashSet;

const MAX_PROMPT_CHARS: usize = 32_000;
const MAX_PROGRESS_CHARS: usize = 400;
const MAX_CONTENT_CHARS: usize = 256_000;

fn new_remote_id(prefix: &str) -> Result<String, String> {
    let mut bytes = [0u8; 12];
    crate::secrets::fill_os_random(&mut bytes)?;
    Ok(format!("{prefix}-{}", crate::lan_crypto::hex_encode(&bytes)))
}

fn sanitize_short(raw: &str, max_chars: usize) -> String {
    raw.trim()
        .chars()
        .filter(|c| !c.is_control() || *c == '\n')
        .take(max_chars)
        .collect()
}

fn provider_supports_knowledge_isolation(provider_id: &str) -> bool {
    matches!(provider_id, "claude" | "opencode")
}

// ---- Public Serializable Views & Inputs ----

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct RemoteComputerAccount {
    pub computer_id: String,
    pub account_id: String,
    pub provider_id: String,
    pub name: String,
    pub state: String,
    pub default_model: Option<String>,
    pub models: Vec<String>,
    pub account_fingerprint: Option<String>,
    pub supports_isolation: bool,
    pub auto_eligible: bool,
    pub synced_at: i64,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct WorkerAccountAnnouncement {
    pub account_id: String,
    pub provider_id: String,
    pub name: String,
    pub state: String,
    pub default_model: Option<String>,
    #[serde(default)]
    pub models: Vec<String>,
    pub account_fingerprint: Option<String>,
    #[serde(default)]
    pub auto_eligible: Option<bool>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct WorkerQuotaAnnouncement {
    pub account_id: String,
    pub provider_id: String,
    pub vendor_account_fingerprint: Option<String>,
    pub plan_label: Option<String>,
    pub window_label: String,
    pub used_percent: Option<f64>,
    pub resets_at: Option<i64>,
    pub status: String,
    pub note: Option<String>,
    pub captured_at: i64,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct SyncedWorkerCapabilitiesInput {
    #[serde(default)]
    pub accounts: Vec<WorkerAccountAnnouncement>,
    #[serde(default)]
    pub quota_snapshots: Vec<WorkerQuotaAnnouncement>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct RemoteJobEvent {
    pub id: String,
    pub job_id: String,
    pub seq: i64,
    pub event_kind: String,
    pub detail: String,
    pub created_at: i64,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct RemoteJob {
    pub id: String,
    pub minion_id: String,
    pub minion_name: String,
    pub thread_id: String,
    pub user_message_id: Option<String>,
    pub assistant_message_id: Option<String>,
    pub assigned_computer_id: String,
    pub assigned_computer_name: String,
    pub executor_device_id: Option<String>,
    pub requested_account_id: Option<String>,
    pub resolved_account_id: Option<String>,
    pub resolved_account_name: Option<String>,
    pub resolved_provider_id: Option<String>,
    pub resolved_model_id: Option<String>,
    pub prompt_text: String,
    pub status: String,
    pub connection_state: String,
    pub stop_requested: bool,
    pub approval_id: Option<String>,
    pub approval_summary: String,
    pub approval_decision: Option<String>,
    pub approval_outcome: String,
    pub progress_stage: String,
    pub progress_text: String,
    pub partial_content: String,
    pub tool_events: Vec<ToolEvent>,
    pub error_text: Option<String>,
    pub usage_record_id: Option<String>,
    pub protected_knowledge_required: bool,
    pub idempotency_key: Option<String>,
    pub created_at: i64,
    pub started_at: Option<i64>,
    pub updated_at: i64,
    pub completed_at: Option<i64>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct RemoteJobDetail {
    pub job: RemoteJob,
    pub events: Vec<RemoteJobEvent>,
}

#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct DispatchRemoteJobInput {
    pub minion_id: String,
    pub thread_id: String,
    pub prompt_text: String,
    pub requested_account_id: Option<String>,
    pub idempotency_key: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct WorkerJobProgressInput {
    pub job_id: String,
    pub event_kind: String,
    pub progress_stage: Option<String>,
    pub progress_text: Option<String>,
    pub resolved_account_id: Option<String>,
    pub resolved_account_name: Option<String>,
    pub resolved_provider_id: Option<String>,
    pub resolved_model_id: Option<String>,
    pub delta_content: Option<String>,
    pub full_content: Option<String>,
    pub tool_events: Option<Vec<ToolEvent>>,
    pub approval_id: Option<String>,
    pub approval_summary: Option<String>,
    pub error_text: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct WorkerControlAck {
    pub job: RemoteJob,
    pub stop_requested: bool,
    pub approval_decision: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct WorkerUsageReport {
    pub job_id: String,
    pub attempt_number: Option<i64>,
    pub provider_id: String,
    pub account_id: Option<String>,
    pub account_name: String,
    pub model_id: Option<String>,
    pub status: String,
    pub uncached_input_tokens: Option<i64>,
    pub cache_read_tokens: Option<i64>,
    pub cache_write_tokens: Option<i64>,
    pub output_tokens: Option<i64>,
    pub reasoning_tokens: Option<i64>,
    pub usage_coverage: String,
    pub estimated_cost_usd: Option<f64>,
    pub estimated_cache_savings_usd: Option<f64>,
    pub reported_cost_usd: Option<f64>,
    pub duration_ms: Option<i64>,
    pub started_at: i64,
    pub completed_at: Option<i64>,
    pub quota_snapshot: Option<WorkerQuotaAnnouncement>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct WorkerApprovalOutcomeReport {
    pub job_id: String,
    pub approval_id: Option<String>,
    pub outcome: String, // "pending" | "approved_executed" | "declined_blocked" | "uncertain"
    pub final_content: Option<String>,
    pub error_text: Option<String>,
    pub usage: Option<WorkerUsageReport>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct RemoteUsageIngestResult {
    pub record: UsageRecord,
    pub inserted: bool,
}

// ---- Row Mappers ----

fn map_remote_account_row(row: &rusqlite::Row<'_>) -> Result<RemoteComputerAccount, rusqlite::Error> {
    let models_raw: String = row.get(6)?;
    let models = serde_json::from_str::<Vec<String>>(&models_raw).unwrap_or_default();
    let supports_iso: i64 = row.get(8)?;
    let auto_elig: i64 = row.get(9)?;
    Ok(RemoteComputerAccount {
        computer_id: row.get(0)?,
        account_id: row.get(1)?,
        provider_id: row.get(2)?,
        name: row.get(3)?,
        state: row.get(4)?,
        default_model: row.get(5)?,
        models,
        account_fingerprint: row.get(7)?,
        supports_isolation: supports_iso != 0,
        auto_eligible: auto_elig != 0,
        synced_at: row.get(10)?,
    })
}

fn map_remote_job_row(row: &rusqlite::Row<'_>) -> Result<RemoteJob, rusqlite::Error> {
    let stop_i: i64 = row.get(17)?;
    let tools_raw: String = row.get(25)?;
    let tool_events = serde_json::from_str::<Vec<ToolEvent>>(&tools_raw).unwrap_or_default();
    let prot_i: i64 = row.get(28)?;
    Ok(RemoteJob {
        id: row.get(0)?,
        minion_id: row.get(1)?,
        minion_name: row.get(2)?,
        thread_id: row.get(3)?,
        user_message_id: row.get(4)?,
        assistant_message_id: row.get(5)?,
        assigned_computer_id: row.get(6)?,
        assigned_computer_name: row.get(7)?,
        executor_device_id: row.get(8)?,
        requested_account_id: row.get(9)?,
        resolved_account_id: row.get(10)?,
        resolved_account_name: row.get(11)?,
        resolved_provider_id: row.get(12)?,
        resolved_model_id: row.get(13)?,
        prompt_text: row.get(14)?,
        status: row.get(15)?,
        connection_state: row.get(16)?,
        stop_requested: stop_i != 0,
        approval_id: row.get(18)?,
        approval_summary: row.get(19)?,
        approval_decision: row.get(20)?,
        approval_outcome: row.get(21)?,
        progress_stage: row.get(22)?,
        progress_text: row.get(23)?,
        partial_content: row.get(24)?,
        tool_events,
        error_text: row.get(26)?,
        usage_record_id: row.get(27)?,
        protected_knowledge_required: prot_i != 0,
        idempotency_key: row.get(29)?,
        created_at: row.get(30)?,
        started_at: row.get(31)?,
        updated_at: row.get(32)?,
        completed_at: row.get(33)?,
    })
}

const REMOTE_JOB_SELECT_COLS: &str = "id, minion_id, minion_name_snapshot, thread_id, user_message_id,
    assistant_message_id, assigned_computer_id, assigned_computer_name, executor_device_id,
    requested_account_id, resolved_account_id, resolved_account_name, resolved_provider_id,
    resolved_model_id, prompt_text, status, connection_state, stop_requested, approval_id,
    approval_summary, approval_decision, approval_outcome, progress_stage, progress_text,
    partial_content, tool_events_json, error_text, usage_record_id, protected_knowledge_required,
    idempotency_key, created_at, started_at, updated_at, completed_at";

fn get_remote_job_with_conn(conn: &rusqlite::Connection, job_id: &str) -> Result<RemoteJob, String> {
    let sql = format!("SELECT {REMOTE_JOB_SELECT_COLS} FROM remote_jobs WHERE id = ?1");
    conn.query_row(&sql, params![job_id.trim()], map_remote_job_row)
        .optional()
        .map_err(|e| format!("Failed to load remote job: {e}"))?
        .ok_or_else(|| "Remote job was not found.".to_string())
}

fn append_job_event_with_conn(
    conn: &rusqlite::Connection,
    job_id: &str,
    event_kind: &str,
    detail: &str,
    now: i64,
) -> Result<RemoteJobEvent, String> {
    let next_seq: i64 = conn
        .query_row(
            "SELECT COALESCE(MAX(seq), 0) + 1 FROM remote_job_events WHERE job_id = ?1",
            params![job_id],
            |r| r.get(0),
        )
        .map_err(|e| format!("Failed to compute remote job event sequence: {e}"))?;
    let id = new_remote_id("rje")?;
    let clean_detail = sanitize_short(detail, MAX_PROGRESS_CHARS);
    conn.execute(
        "INSERT INTO remote_job_events (id, job_id, seq, event_kind, detail, created_at)
         VALUES (?1, ?2, ?3, ?4, ?5, ?6)",
        params![id, job_id, next_seq, event_kind, clean_detail, now],
    )
    .map_err(|e| format!("Failed to record remote job event: {e}"))?;
    Ok(RemoteJobEvent {
        id,
        job_id: job_id.to_string(),
        seq: next_seq,
        event_kind: event_kind.to_string(),
        detail: clean_detail,
        created_at: now,
    })
}

fn update_assistant_message_for_job(
    conn: &rusqlite::Connection,
    job: &RemoteJob,
    status: &str,
    content: &str,
    error_text: Option<&str>,
    now: i64,
) {
    let Some(ref msg_id) = job.assistant_message_id else {
        return;
    };
    let tools_json = serde_json::to_string(&job.tool_events).unwrap_or_else(|_| "[]".into());
    let completed_at = if matches!(status, "completed" | "stopped" | "error") {
        Some(now)
    } else {
        None
    };
    let _ = conn.execute(
        "UPDATE messages
         SET content = ?1, tool_events_json = ?2, status = ?3,
             provider_id = COALESCE(?4, provider_id),
             model_id = COALESCE(?5, model_id),
             error_text = ?6,
             completed_at = COALESCE(?7, completed_at)
         WHERE id = ?8",
        params![
            content,
            tools_json,
            status,
            job.resolved_provider_id,
            job.resolved_model_id,
            error_text,
            completed_at,
            msg_id
        ],
    );
    if !content.trim().is_empty() {
        let preview: String = content.trim().chars().take(120).collect();
        let _ = conn.execute(
            "UPDATE minions SET last_message_preview = ?1, last_message_at = ?2, updated_at = ?2 WHERE id = ?3",
            params![preview, now, job.minion_id],
        );
        let _ = conn.execute(
            "UPDATE threads SET updated_at = ?1 WHERE id = ?2",
            params![now, job.thread_id],
        );
    }
}

// ---- Core Remote Execution & Reconciliation API ----

impl Database {
    /// Stores a paired worker computer's read-only AI account inventory and optional quota
    /// snapshots (zero tokens/credentials ever stored or transmitted).
    pub fn upsert_remote_computer_capabilities(
        &self,
        computer_id: &str,
        input: &SyncedWorkerCapabilitiesInput,
    ) -> Result<Vec<RemoteComputerAccount>, String> {
        let clean_comp = computer_id.trim();
        if clean_comp.is_empty() || clean_comp == LOCAL_COMPUTER_ID {
            return Err("Worker capabilities require a paired remote computer id.".to_string());
        }
        let now = now_ms();
        let mut seen = HashSet::new();
        let mut sanitized_accounts: Vec<RemoteComputerAccount> = Vec::new();
        for raw in &input.accounts {
            let aid = raw.account_id.trim();
            let prov = raw.provider_id.trim().to_ascii_lowercase();
            if aid.is_empty()
                || !matches!(prov.as_str(), "codex" | "claude" | "opencode" | "antigravity")
                || !seen.insert(aid.to_string())
            {
                continue;
            }
            let state = match raw.state.trim() {
                "ready" | "needs_sign_in" | "not_installed" | "disabled" | "needs_attention" => {
                    raw.state.trim().to_string()
                }
                _ => "needs_attention".to_string(),
            };
            let name = sanitize_short(&raw.name, 80);
            let display_name = if name.is_empty() {
                aid.to_string()
            } else {
                name
            };
            let models: Vec<String> = raw
                .models
                .iter()
                .map(|m| sanitize_short(m, 96))
                .filter(|m| !m.is_empty())
                .take(40)
                .collect();
            let fp = raw
                .account_fingerprint
                .as_deref()
                .map(str::trim)
                .filter(|s| s.starts_with("sha256:") && s.len() == 71)
                .map(str::to_string);
            let supports_iso = provider_supports_knowledge_isolation(&prov);
            sanitized_accounts.push(RemoteComputerAccount {
                computer_id: clean_comp.to_string(),
                account_id: aid.to_string(),
                provider_id: prov,
                name: display_name,
                state,
                default_model: raw
                    .default_model
                    .as_deref()
                    .map(|s| sanitize_short(s, 96))
                    .filter(|s| !s.is_empty()),
                models,
                account_fingerprint: fp,
                supports_isolation: supports_iso,
                auto_eligible: raw.auto_eligible.unwrap_or(true),
                synced_at: now,
            });
        }

        {
            let mut conn = self.lock_conn()?;
            let tx = conn
                .transaction()
                .map_err(|e| format!("Failed to begin capability sync: {e}"))?;
            tx.execute(
                "DELETE FROM remote_computer_accounts WHERE computer_id = ?1",
                params![clean_comp],
            )
            .map_err(|e| format!("Failed to refresh remote computer accounts: {e}"))?;
            for acct in &sanitized_accounts {
                let models_json =
                    serde_json::to_string(&acct.models).unwrap_or_else(|_| "[]".to_string());
                tx.execute(
                    "INSERT INTO remote_computer_accounts
                     (computer_id, account_id, provider_id, name, state, default_model, models_json,
                      account_fingerprint, supports_isolation, auto_eligible, synced_at)
                     VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11)",
                    params![
                        acct.computer_id,
                        acct.account_id,
                        acct.provider_id,
                        acct.name,
                        acct.state,
                        acct.default_model,
                        models_json,
                        acct.account_fingerprint,
                        if acct.supports_isolation { 1 } else { 0 },
                        if acct.auto_eligible { 1 } else { 0 },
                        acct.synced_at
                    ],
                )
                .map_err(|e| format!("Failed to save remote computer account: {e}"))?;
            }
            tx.commit()
                .map_err(|e| format!("Failed to commit remote capabilities: {e}"))?;
        }

        // Persist any optional quota snapshots against read-only non-local mirror accounts
        // so shared subscription limits collapse cleanly across computers via vendor fingerprint.
        for snap in &input.quota_snapshots {
            let prov = snap.provider_id.trim().to_ascii_lowercase();
            if !matches!(prov.as_str(), "codex" | "claude" | "opencode" | "antigravity") {
                continue;
            }
            let acct_name = sanitized_accounts
                .iter()
                .find(|a| a.account_id == snap.account_id)
                .map(|a| a.name.clone())
                .unwrap_or_else(|| snap.account_id.clone());
            let default_model = sanitized_accounts
                .iter()
                .find(|a| a.account_id == snap.account_id)
                .and_then(|a| a.default_model.clone());
            if let Ok(mirror_id) = self.upsert_remote_mirror_account(
                clean_comp,
                &snap.account_id,
                &prov,
                &acct_name,
                default_model.as_deref(),
            ) {
                let _ = self.replace_provider_quota_snapshots(
                    &mirror_id,
                    &[NewQuotaSnapshot {
                        vendor_account_fingerprint: snap.vendor_account_fingerprint.clone(),
                        plan_label: snap.plan_label.clone(),
                        window_label: snap.window_label.clone(),
                        used_percent: snap.used_percent,
                        resets_at: snap.resets_at,
                        status: snap.status.clone(),
                        note: snap.note.clone(),
                        captured_at: snap.captured_at,
                    }],
                );
            }
        }

        Ok(sanitized_accounts)
    }

    pub fn list_remote_computer_accounts(
        &self,
        computer_id: Option<&str>,
    ) -> Result<Vec<RemoteComputerAccount>, String> {
        let conn = self.lock_conn()?;
        let mut out = Vec::new();
        if let Some(cid) = computer_id.map(str::trim).filter(|s| !s.is_empty()) {
            let mut stmt = conn
                .prepare(
                    "SELECT computer_id, account_id, provider_id, name, state, default_model,
                            models_json, account_fingerprint, supports_isolation, auto_eligible, synced_at
                     FROM remote_computer_accounts
                     WHERE computer_id = ?1
                     ORDER BY provider_id ASC, name ASC",
                )
                .map_err(|e| format!("Failed to query remote accounts: {e}"))?;
            let rows = stmt
                .query_map(params![cid], map_remote_account_row)
                .map_err(|e| format!("Failed to read remote accounts: {e}"))?;
            for r in rows {
                out.push(r.map_err(|e| e.to_string())?);
            }
        } else {
            let mut stmt = conn
                .prepare(
                    "SELECT computer_id, account_id, provider_id, name, state, default_model,
                            models_json, account_fingerprint, supports_isolation, auto_eligible, synced_at
                     FROM remote_computer_accounts
                     ORDER BY computer_id ASC, provider_id ASC, name ASC",
                )
                .map_err(|e| format!("Failed to query all remote accounts: {e}"))?;
            let rows = stmt
                .query_map([], map_remote_account_row)
                .map_err(|e| format!("Failed to read all remote accounts: {e}"))?;
            for r in rows {
                out.push(r.map_err(|e| e.to_string())?);
            }
        }
        Ok(out)
    }

    /// Dispatches a durable remote job for a bot assigned to a named paired computer.
    /// Enforces pairing status, B.10 protected-knowledge isolation pre-checks, and idempotency.
    pub fn dispatch_remote_job(&self, input: &DispatchRemoteJobInput) -> Result<RemoteJob, String> {
        let prompt = sanitize_short(&input.prompt_text, MAX_PROMPT_CHARS);
        if prompt.is_empty() {
            return Err("Enter a message before sending work to a remote computer.".to_string());
        }
        let minion = self.get_minion(&input.minion_id)?;
        let target_computer_id = minion
            .assigned_computer_id
            .clone()
            .filter(|s| !s.trim().is_empty() && s != LOCAL_COMPUTER_ID)
            .ok_or_else(|| {
                format!(
                    "{} is set to run on This computer. Assign a paired computer in {}'s profile first.",
                    minion.name, minion.name
                )
            })?;

        let protected_required = self.workspace_requires_knowledge_isolation()?;
        let requested_account = input
            .requested_account_id
            .as_deref()
            .map(str::trim)
            .filter(|s| !s.is_empty())
            .map(str::to_string)
            .or_else(|| minion.remote_account_id.clone());

        let clean_idem = input
            .idempotency_key
            .as_deref()
            .map(str::trim)
            .filter(|s| !s.is_empty())
            .map(|s| s.chars().take(120).collect::<String>());

        let mut conn = self.lock_conn()?;
        let tx = conn
            .transaction_with_behavior(rusqlite::TransactionBehavior::Immediate)
            .map_err(|e| format!("Failed to begin remote job dispatch: {e}"))?;

        if let Some(ref idem) = clean_idem {
            let existing_id: Option<String> = tx
                .query_row(
                    "SELECT id FROM remote_jobs WHERE idempotency_key = ?1 LIMIT 1",
                    params![idem],
                    |r| r.get(0),
                )
                .optional()
                .map_err(|e| format!("Failed to check remote job idempotency: {e}"))?;
            if let Some(eid) = existing_id {
                let job = get_remote_job_with_conn(&tx, &eid)?;
                tx.commit().map_err(|e| e.to_string())?;
                return Ok(job);
            }
        }

        // Verify target computer is currently paired & not revoked
        let (comp_name, comp_status): (String, String) = tx
            .query_row(
                "SELECT display_name, status FROM paired_computers
                 WHERE device_id = ?1 AND revoked_at IS NULL",
                params![target_computer_id],
                |r| Ok((r.get(0)?, r.get(1)?)),
            )
            .optional()
            .map_err(|e| format!("Failed to verify assigned computer: {e}"))?
            .ok_or_else(|| {
                "The assigned computer is no longer paired or was revoked. Choose another computer or re-pair it."
                    .to_string()
            })?;
        if comp_status != "paired" {
            return Err(format!(
                "{comp_name}'s access was revoked. Re-pair it before sending remote work."
            ));
        }

        // Verify thread belongs to minion
        let thread_minion: Option<String> = tx
            .query_row(
                "SELECT minion_id FROM threads WHERE id = ?1",
                params![input.thread_id],
                |r| r.get(0),
            )
            .optional()
            .map_err(|e| format!("Failed to check target thread: {e}"))?;
        if thread_minion.as_deref() != Some(minion.id.as_str()) {
            return Err("Selected conversation thread does not belong to this bot.".to_string());
        }

        // Resolve advertised remote account & enforce B.10 protected knowledge isolation pre-check!
        let mut remote_accounts = Vec::new();
        {
            let mut stmt = tx
                .prepare(
                    "SELECT computer_id, account_id, provider_id, name, state, default_model,
                            models_json, account_fingerprint, supports_isolation, auto_eligible, synced_at
                     FROM remote_computer_accounts
                     WHERE computer_id = ?1
                     ORDER BY provider_id ASC, name ASC",
                )
                .map_err(|e| format!("Failed to read remote computer accounts: {e}"))?;
            let rows = stmt
                .query_map(params![target_computer_id], map_remote_account_row)
                .map_err(|e| format!("Failed to collect remote accounts: {e}"))?;
            for r in rows {
                remote_accounts.push(r.map_err(|e| e.to_string())?);
            }
        }

        let resolved_acct: Option<RemoteComputerAccount> = if let Some(ref req_aid) = requested_account
        {
            let found = remote_accounts.iter().find(|a| a.account_id == *req_aid).cloned();
            if let Some(ref a) = found {
                if a.state != "ready" {
                    return Err(format!(
                        "{} on {comp_name} is not ready ({}). Sign in on {comp_name} or pick another account.",
                        a.name, a.state
                    ));
                }
                if protected_required && !a.supports_isolation {
                    return Err(format!(
                        "Protected company knowledge is active. {} ({}) on {comp_name} cannot isolate private files. Switch {comp_name} to Claude Code or OpenCode.",
                        a.name, a.provider_id
                    ));
                }
            }
            found
        } else if !remote_accounts.is_empty() {
            let ready: Vec<&RemoteComputerAccount> = remote_accounts
                .iter()
                .filter(|a| a.state == "ready" && a.auto_eligible)
                .collect();
            if protected_required {
                let iso = ready.iter().find(|a| a.supports_isolation).copied();
                if iso.is_none() && !ready.is_empty() {
                    return Err(format!(
                        "Protected company knowledge is active, and {comp_name} has no ready Claude Code or OpenCode account that can enforce file isolation."
                    ));
                }
                iso.cloned()
            } else {
                ready.first().copied().cloned()
            }
        } else {
            None
        };

        let now = now_ms();
        let job_id = new_remote_id("job")?;
        let user_msg_id = new_remote_id("msg")?;
        let asst_msg_id = new_remote_id("msg")?;

        tx.execute(
            "INSERT INTO messages
             (id, thread_id, role, content, thinking, tool_events_json, status, provider_id, model_id, error_text, created_at, completed_at)
             VALUES (?1, ?2, 'user', ?3, NULL, '[]', 'completed', NULL, NULL, NULL, ?4, ?4)",
            params![user_msg_id, input.thread_id, prompt, now],
        )
        .map_err(|e| format!("Failed to save user message for remote job: {e}"))?;

        tx.execute(
            "INSERT INTO messages
             (id, thread_id, role, content, thinking, tool_events_json, status, provider_id, model_id, error_text, created_at, completed_at)
             VALUES (?1, ?2, 'assistant', '', NULL, '[]', 'streaming', ?3, ?4, NULL, ?5, NULL)",
            params![
                asst_msg_id,
                input.thread_id,
                resolved_acct.as_ref().map(|a| a.provider_id.as_str()),
                resolved_acct.as_ref().and_then(|a| a.default_model.as_deref()),
                now + 1
            ],
        )
        .map_err(|e| format!("Failed to save assistant placeholder for remote job: {e}"))?;

        let progress_text = match resolved_acct {
            Some(ref a) => format!("Queued for {comp_name} ({})…", a.name),
            None => format!("Queued for {comp_name}…"),
        };

        tx.execute(
            "INSERT INTO remote_jobs (
                 id, minion_id, minion_name_snapshot, thread_id, user_message_id, assistant_message_id,
                 assigned_computer_id, assigned_computer_name, executor_device_id,
                 requested_account_id, resolved_account_id, resolved_account_name,
                 resolved_provider_id, resolved_model_id, prompt_text,
                 status, connection_state, stop_requested,
                 approval_id, approval_summary, approval_decision, approval_outcome,
                 progress_stage, progress_text, partial_content, tool_events_json,
                 error_text, usage_record_id, protected_knowledge_required, idempotency_key,
                 created_at, started_at, updated_at, completed_at
             ) VALUES (
                 ?1, ?2, ?3, ?4, ?5, ?6,
                 ?7, ?8, NULL,
                 ?9, ?10, ?11,
                 ?12, ?13, ?14,
                 'queued', 'online', 0,
                 NULL, '', NULL, 'none',
                 'queued', ?15, '', '[]',
                 NULL, NULL, ?16, ?17,
                 ?18, NULL, ?18, NULL
             )",
            params![
                job_id,
                minion.id,
                minion.name,
                input.thread_id,
                user_msg_id,
                asst_msg_id,
                target_computer_id,
                comp_name,
                requested_account,
                resolved_acct.as_ref().map(|a| a.account_id.as_str()),
                resolved_acct.as_ref().map(|a| a.name.as_str()),
                resolved_acct.as_ref().map(|a| a.provider_id.as_str()),
                resolved_acct.as_ref().and_then(|a| a.default_model.as_deref()),
                prompt,
                progress_text,
                if protected_required { 1 } else { 0 },
                clean_idem,
                now
            ],
        )
        .map_err(|e| format!("Failed to create durable remote job: {e}"))?;

        let _ = append_job_event_with_conn(&tx, &job_id, "queued", &progress_text, now)?;
        let job = get_remote_job_with_conn(&tx, &job_id)?;
        tx.commit()
            .map_err(|e| format!("Failed to commit remote job dispatch: {e}"))?;
        Ok(job)
    }

    /// Atomically claims the oldest `queued` job assigned to `worker_device_id`.
    /// Enforces strictly ONE active executor per durable job.
    pub fn claim_next_remote_job(&self, worker_device_id: &str) -> Result<Option<RemoteJob>, String> {
        let clean_worker = worker_device_id.trim();
        if clean_worker.is_empty() {
            return Ok(None);
        }
        let mut conn = self.lock_conn()?;
        let tx = conn
            .transaction_with_behavior(rusqlite::TransactionBehavior::Immediate)
            .map_err(|e| format!("Failed to begin job claim: {e}"))?;
        let candidate_id: Option<String> = tx
            .query_row(
                "SELECT id FROM remote_jobs
                 WHERE assigned_computer_id = ?1
                   AND status = 'queued'
                   AND executor_device_id IS NULL
                   AND stop_requested = 0
                 ORDER BY created_at ASC
                 LIMIT 1",
                params![clean_worker],
                |r| r.get(0),
            )
            .optional()
            .map_err(|e| format!("Failed to scan queued remote jobs: {e}"))?;
        let Some(job_id) = candidate_id else {
            tx.commit().map_err(|e| e.to_string())?;
            return Ok(None);
        };
        let now = now_ms();
        let updated = tx
            .execute(
                "UPDATE remote_jobs
                 SET executor_device_id = ?1,
                     status = 'running',
                     connection_state = 'online',
                     progress_stage = 'claimed',
                     progress_text = 'Claimed by assigned computer…',
                     started_at = ?2,
                     updated_at = ?2
                 WHERE id = ?3 AND status = 'queued' AND executor_device_id IS NULL",
                params![clean_worker, now, job_id],
            )
            .map_err(|e| format!("Failed to claim remote job: {e}"))?;
        if updated == 0 {
            tx.commit().map_err(|e| e.to_string())?;
            return Ok(None);
        }
        let _ = append_job_event_with_conn(
            &tx,
            &job_id,
            "claimed",
            "Claimed by single active executor.",
            now,
        )?;
        let job = get_remote_job_with_conn(&tx, &job_id)?;
        tx.commit().map_err(|e| e.to_string())?;
        Ok(Some(job))
    }

    /// Records a live progress/approval/terminal event reported by the single active executor.
    pub fn record_worker_job_progress(
        &self,
        worker_device_id: &str,
        input: &WorkerJobProgressInput,
    ) -> Result<WorkerControlAck, String> {
        let mut conn = self.lock_conn()?;
        let tx = conn
            .transaction_with_behavior(rusqlite::TransactionBehavior::Immediate)
            .map_err(|e| format!("Failed to begin progress update: {e}"))?;
        let mut job = get_remote_job_with_conn(&tx, &input.job_id)?;
        if job.executor_device_id.as_deref() != Some(worker_device_id.trim()) {
            return Err("Only the single active executor can report progress for this job.".into());
        }
        // Reject unrequested mutations after terminal state unless reconciling
        if matches!(job.status.as_str(), "completed" | "stopped" | "error") {
            let ack = WorkerControlAck {
                stop_requested: job.stop_requested,
                approval_decision: job.approval_decision.clone(),
                job,
            };
            tx.commit().map_err(|e| e.to_string())?;
            return Ok(ack);
        }

        let now = now_ms();
        if let Some(ref aid) = input.resolved_account_id {
            job.resolved_account_id = Some(sanitize_short(aid, 128));
        }
        if let Some(ref aname) = input.resolved_account_name {
            job.resolved_account_name = Some(sanitize_short(aname, 80));
        }
        if let Some(ref prov) = input.resolved_provider_id {
            let p = prov.trim().to_ascii_lowercase();
            if matches!(p.as_str(), "codex" | "claude" | "opencode" | "antigravity") {
                job.resolved_provider_id = Some(p);
            }
        }
        if let Some(ref mid) = input.resolved_model_id {
            job.resolved_model_id = Some(sanitize_short(mid, 96));
        }
        if let Some(ref stage) = input.progress_stage {
            job.progress_stage = sanitize_short(stage, 64);
        }
        if let Some(ref text) = input.progress_text {
            job.progress_text = sanitize_short(text, MAX_PROGRESS_CHARS);
        }
        if let Some(ref full) = input.full_content {
            job.partial_content = full.chars().take(MAX_CONTENT_CHARS).collect();
        } else if let Some(ref delta) = input.delta_content {
            let remaining = MAX_CONTENT_CHARS.saturating_sub(job.partial_content.chars().count());
            if remaining > 0 {
                job.partial_content.extend(delta.chars().take(remaining));
            }
        }
        if let Some(ref tools) = input.tool_events {
            job.tool_events = tools.clone();
        }

        let kind = input.event_kind.trim();
        let mut msg_status = "streaming";
        match kind {
            "approval_requested" => {
                job.status = "awaiting_approval".to_string();
                job.connection_state = "online".to_string();
                job.approval_id = input
                    .approval_id
                    .clone()
                    .or_else(|| Some(new_remote_id("apr").unwrap_or_else(|_| format!("apr-{now}"))));
                job.approval_summary = input
                    .approval_summary
                    .as_deref()
                    .map(|s| sanitize_short(s, 300))
                    .unwrap_or_else(|| "Action waiting for owner approval on remote computer.".into());
                job.approval_outcome = "pending".to_string();
                job.progress_stage = "awaiting_approval".to_string();
                if job.progress_text.is_empty() {
                    job.progress_text = format!(
                        "Waiting for your approval on {}…",
                        job.assigned_computer_name
                    );
                }
            }
            "completed" => {
                job.status = "completed".to_string();
                job.connection_state = "online".to_string();
                job.progress_stage = "completed".to_string();
                if job.approval_outcome == "pending" && job.approval_decision.as_deref() == Some("approve") {
                    job.approval_outcome = "approved_executed".to_string();
                }
                job.completed_at = Some(now);
                msg_status = "completed";
            }
            "stopped" => {
                job.status = "stopped".to_string();
                job.connection_state = "online".to_string();
                job.progress_stage = "stopped".to_string();
                if job.progress_text.is_empty() {
                    job.progress_text = "Stopped by owner before completion.".to_string();
                }
                if job.approval_outcome == "pending" && job.approval_decision.as_deref() == Some("decline") {
                    job.approval_outcome = "declined_blocked".to_string();
                }
                job.completed_at = Some(now);
                msg_status = "stopped";
            }
            "error" => {
                job.status = "error".to_string();
                job.connection_state = "online".to_string();
                job.progress_stage = "error".to_string();
                job.error_text = input
                    .error_text
                    .as_deref()
                    .map(|s| sanitize_short(s, 400))
                    .or_else(|| Some("Remote run ended with an error.".to_string()));
                job.completed_at = Some(now);
                msg_status = "error";
            }
            _ => {
                if job.status != "awaiting_approval" {
                    job.status = "running".to_string();
                }
                job.connection_state = "online".to_string();
            }
        }
        job.updated_at = now;

        let tools_json = serde_json::to_string(&job.tool_events).unwrap_or_else(|_| "[]".into());
        tx.execute(
            "UPDATE remote_jobs
             SET resolved_account_id = ?1,
                 resolved_account_name = ?2,
                 resolved_provider_id = ?3,
                 resolved_model_id = ?4,
                 status = ?5,
                 connection_state = ?6,
                 approval_id = ?7,
                 approval_summary = ?8,
                 approval_outcome = ?9,
                 progress_stage = ?10,
                 progress_text = ?11,
                 partial_content = ?12,
                 tool_events_json = ?13,
                 error_text = ?14,
                 updated_at = ?15,
                 completed_at = ?16
             WHERE id = ?17",
            params![
                job.resolved_account_id,
                job.resolved_account_name,
                job.resolved_provider_id,
                job.resolved_model_id,
                job.status,
                job.connection_state,
                job.approval_id,
                job.approval_summary,
                job.approval_outcome,
                job.progress_stage,
                job.progress_text,
                job.partial_content,
                tools_json,
                job.error_text,
                job.updated_at,
                job.completed_at,
                job.id
            ],
        )
        .map_err(|e| format!("Failed to update remote job progress: {e}"))?;

        update_assistant_message_for_job(
            &tx,
            &job,
            msg_status,
            &job.partial_content,
            job.error_text.as_deref(),
            now,
        );
        let detail = if !job.progress_text.is_empty() {
            job.progress_text.clone()
        } else {
            kind.to_string()
        };
        let _ = append_job_event_with_conn(&tx, &job.id, kind, &detail, now)?;
        let ack = WorkerControlAck {
            stop_requested: job.stop_requested,
            approval_decision: job.approval_decision.clone(),
            job,
        };
        tx.commit().map_err(|e| e.to_string())?;
        Ok(ack)
    }

    pub fn poll_worker_job_control(
        &self,
        worker_device_id: &str,
        job_id: &str,
    ) -> Result<WorkerControlAck, String> {
        let conn = self.lock_conn()?;
        let job = get_remote_job_with_conn(&conn, job_id)?;
        if job.executor_device_id.as_deref() != Some(worker_device_id.trim()) {
            return Err("Worker does not own this remote job.".to_string());
        }
        Ok(WorkerControlAck {
            stop_requested: job.stop_requested,
            approval_decision: job.approval_decision.clone(),
            job,
        })
    }

    /// Requests immediate stop for a remote job. Queued jobs stop immediately; active jobs flag
    /// `stop_requested = 1` so the single executor interrupts its local CLI process and never celebrates.
    pub fn request_stop_remote_job(&self, job_id: &str) -> Result<RemoteJob, String> {
        let mut conn = self.lock_conn()?;
        let tx = conn
            .transaction_with_behavior(rusqlite::TransactionBehavior::Immediate)
            .map_err(|e| format!("Failed to begin remote stop: {e}"))?;
        let mut job = get_remote_job_with_conn(&tx, job_id)?;
        if matches!(job.status.as_str(), "completed" | "stopped" | "error") {
            tx.commit().map_err(|e| e.to_string())?;
            return Ok(job);
        }
        let now = now_ms();
        job.stop_requested = true;
        job.updated_at = now;
        if job.status == "queued" {
            job.status = "stopped".to_string();
            job.progress_stage = "stopped".to_string();
            job.progress_text = "Stopped before remote start.".to_string();
            job.completed_at = Some(now);
            tx.execute(
                "UPDATE remote_jobs
                 SET stop_requested = 1, status = 'stopped', progress_stage = 'stopped',
                     progress_text = ?1, updated_at = ?2, completed_at = ?2
                 WHERE id = ?3",
                params![job.progress_text, now, job.id],
            )
            .map_err(|e| format!("Failed to cancel queued remote job: {e}"))?;
            update_assistant_message_for_job(&tx, &job, "stopped", &job.partial_content, None, now);
            let _ = append_job_event_with_conn(&tx, &job.id, "stopped", &job.progress_text, now)?;
        } else {
            job.progress_text = format!("Stopping remote run on {}…", job.assigned_computer_name);
            tx.execute(
                "UPDATE remote_jobs
                 SET stop_requested = 1, progress_text = ?1, updated_at = ?2
                 WHERE id = ?3",
                params![job.progress_text, now, job.id],
            )
            .map_err(|e| format!("Failed to request remote job stop: {e}"))?;
            let _ = append_job_event_with_conn(&tx, &job.id, "stop_requested", &job.progress_text, now)?;
        }
        tx.commit().map_err(|e| e.to_string())?;
        Ok(job)
    }

    /// Records the owner's Approve/Decline decision on a pending remote approval.
    /// If the executing computer is currently disconnected, immediately marks the job
    /// `needs_review` with zero automatic retry so the outcome is verified on reconnect.
    pub fn decide_remote_job_approval(
        &self,
        job_id: &str,
        decision: &str,
        note: Option<&str>,
    ) -> Result<RemoteJob, String> {
        let clean_dec = match decision.trim() {
            "approve" => "approve",
            "decline" => "decline",
            _ => return Err("Approval decision must be approve or decline.".to_string()),
        };
        let mut conn = self.lock_conn()?;
        let tx = conn
            .transaction_with_behavior(rusqlite::TransactionBehavior::Immediate)
            .map_err(|e| format!("Failed to begin remote approval decision: {e}"))?;
        let mut job = get_remote_job_with_conn(&tx, job_id)?;
        if !matches!(job.status.as_str(), "awaiting_approval" | "disconnected") {
            return Err("This remote job is not waiting for an approval decision.".to_string());
        }
        let now = now_ms();
        job.approval_decision = Some(clean_dec.to_string());
        if clean_dec == "decline" {
            job.stop_requested = true;
        }
        if job.connection_state == "disconnected" || job.status == "disconnected" {
            job.status = "needs_review".to_string();
            job.connection_state = "disconnected".to_string();
            job.progress_stage = "needs_review".to_string();
            job.progress_text = format!(
                "Disconnected from {} during approval. Outcome will be checked automatically on reconnect — M Bots will not repeat this action.",
                job.assigned_computer_name
            );
        } else {
            job.progress_text = if clean_dec == "approve" {
                format!(
                    "Approval sent to {} — waiting for execution result…",
                    job.assigned_computer_name
                )
            } else {
                format!(
                    "Declined — notifying {} to keep the action blocked…",
                    job.assigned_computer_name
                )
            };
        }
        job.updated_at = now;
        tx.execute(
            "UPDATE remote_jobs
             SET approval_decision = ?1,
                 stop_requested = ?2,
                 status = ?3,
                 connection_state = ?4,
                 progress_stage = ?5,
                 progress_text = ?6,
                 updated_at = ?7
             WHERE id = ?8",
            params![
                job.approval_decision,
                if job.stop_requested { 1 } else { 0 },
                job.status,
                job.connection_state,
                job.progress_stage,
                job.progress_text,
                now,
                job.id
            ],
        )
        .map_err(|e| format!("Failed to save remote approval decision: {e}"))?;
        let detail = match note.map(str::trim).filter(|s| !s.is_empty()) {
            Some(n) => format!("Owner chose {clean_dec}: {}", sanitize_short(n, 160)),
            None => format!("Owner chose {clean_dec}."),
        };
        let _ = append_job_event_with_conn(&tx, &job.id, "approval_decision", &detail, now)?;
        tx.commit().map_err(|e| e.to_string())?;
        Ok(job)
    }

    /// Called on Home whenever a worker computer disconnects (unexpected drop or manual disconnect).
    /// Keeps the single active executor locked and transitions in-flight approval jobs cleanly to
    /// `disconnected` / `needs_review` with zero automatic retry.
    pub fn mark_remote_computer_disconnected(
        &self,
        worker_device_id: &str,
        reason: &str,
    ) -> Result<Vec<RemoteJob>, String> {
        let clean_worker = worker_device_id.trim();
        if clean_worker.is_empty() {
            return Ok(Vec::new());
        }
        let mut conn = self.lock_conn()?;
        let tx = conn
            .transaction_with_behavior(rusqlite::TransactionBehavior::Immediate)
            .map_err(|e| format!("Failed to begin disconnect handling: {e}"))?;
        let sql = format!(
            "SELECT {REMOTE_JOB_SELECT_COLS} FROM remote_jobs
             WHERE executor_device_id = ?1
               AND status IN ('running', 'awaiting_approval')"
        );
        let mut active = Vec::new();
        {
            let mut stmt = tx
                .prepare(&sql)
                .map_err(|e| format!("Failed to scan active remote jobs on disconnect: {e}"))?;
            let rows = stmt
                .query_map(params![clean_worker], map_remote_job_row)
                .map_err(|e| format!("Failed to decode active remote jobs: {e}"))?;
            for r in rows {
                active.push(r.map_err(|e| e.to_string())?);
            }
        }
        let now = now_ms();
        let mut updated_jobs = Vec::new();
        for mut job in active {
            let had_decision_in_flight =
                job.status == "awaiting_approval" && job.approval_decision.is_some();
            if had_decision_in_flight {
                job.status = "needs_review".to_string();
                job.progress_stage = "needs_review".to_string();
                job.progress_text = format!(
                    "Disconnected from {} after sending your approval decision. Outcome will be verified on reconnect — M Bots will not repeat this action.",
                    job.assigned_computer_name
                );
            } else if job.status == "awaiting_approval" {
                job.status = "disconnected".to_string();
                job.progress_stage = "disconnected".to_string();
                job.progress_text = format!(
                    "Disconnected from {} during approval ({}). Reconnect to check the outcome before taking action.",
                    job.assigned_computer_name,
                    sanitize_short(reason, 120)
                );
            } else {
                job.status = "disconnected".to_string();
                job.progress_stage = "disconnected".to_string();
                job.progress_text = format!(
                    "Lost connection to {} while running. Reconnect to check outcome — M Bots will not automatically retry.",
                    job.assigned_computer_name
                );
            }
            job.connection_state = "disconnected".to_string();
            job.updated_at = now;
            tx.execute(
                "UPDATE remote_jobs
                 SET status = ?1, connection_state = 'disconnected',
                     progress_stage = ?2, progress_text = ?3, updated_at = ?4
                 WHERE id = ?5",
                params![job.status, job.progress_stage, job.progress_text, now, job.id],
            )
            .map_err(|e| format!("Failed to mark remote job disconnected: {e}"))?;
            let _ = append_job_event_with_conn(
                &tx,
                &job.id,
                "disconnected",
                &job.progress_text,
                now,
            )?;
            updated_jobs.push(job);
        }
        tx.commit().map_err(|e| e.to_string())?;
        Ok(updated_jobs)
    }

    /// Reconciles open/disconnected/needs_review jobs against authoritative outcomes reported by
    /// the executing host on reconnect. Ingests any final usage idempotently (zero duplicates)
    /// and preserves `needs_review` whenever the host reports an `uncertain` outcome.
    pub fn reconcile_worker_jobs(
        &self,
        worker_device_id: &str,
        reports: &[WorkerApprovalOutcomeReport],
    ) -> Result<Vec<RemoteJob>, String> {
        let clean_worker = worker_device_id.trim();
        let mut reconciled = Vec::new();
        for report in reports {
            // Ingest usage first if provided so `usage_record_id` links atomically
            let usage_id = if let Some(ref u) = report.usage {
                let res = self.ingest_remote_job_usage(clean_worker, u)?;
                Some(res.record.id)
            } else {
                None
            };

            let mut conn = self.lock_conn()?;
            let tx = conn
                .transaction_with_behavior(rusqlite::TransactionBehavior::Immediate)
                .map_err(|e| format!("Failed to begin job reconciliation: {e}"))?;
            let mut job = get_remote_job_with_conn(&tx, &report.job_id)?;
            if job.executor_device_id.as_deref() != Some(clean_worker) {
                return Err("Only the single active executor can reconcile this job.".to_string());
            }
            let now = now_ms();
            if let Some(ref uid) = usage_id {
                job.usage_record_id = Some(uid.clone());
            }
            if let Some(ref content) = report.final_content {
                if !content.trim().is_empty() {
                    job.partial_content = content.chars().take(MAX_CONTENT_CHARS).collect();
                }
            }
            let outcome = report.outcome.trim();
            let mut msg_status: Option<&str> = None;
            match outcome {
                "approved_executed" => {
                    job.approval_outcome = "approved_executed".to_string();
                    job.status = "completed".to_string();
                    job.connection_state = "reconciled".to_string();
                    job.progress_stage = "completed".to_string();
                    job.progress_text = format!(
                        "Reconnected — {} confirmed the approved action ran once and finished cleanly.",
                        job.assigned_computer_name
                    );
                    job.completed_at = Some(now);
                    msg_status = Some("completed");
                }
                "declined_blocked" => {
                    job.approval_outcome = "declined_blocked".to_string();
                    job.status = "stopped".to_string();
                    job.connection_state = "reconciled".to_string();
                    job.progress_stage = "stopped".to_string();
                    job.progress_text = format!(
                        "Reconnected — {} confirmed the action stayed blocked (declined).",
                        job.assigned_computer_name
                    );
                    job.completed_at = Some(now);
                    msg_status = Some("stopped");
                }
                "pending" => {
                    job.approval_outcome = "pending".to_string();
                    job.status = "awaiting_approval".to_string();
                    job.connection_state = "online".to_string();
                    job.progress_stage = "awaiting_approval".to_string();
                    job.progress_text = format!(
                        "Reconnected — action is still waiting for your approval on {} (not executed yet).",
                        job.assigned_computer_name
                    );
                }
                _ => {
                    // "uncertain" or unrecognized -> fail closed into Needs review!
                    job.approval_outcome = "uncertain".to_string();
                    job.status = "needs_review".to_string();
                    job.connection_state = "reconciled".to_string();
                    job.progress_stage = "needs_review".to_string();
                    job.error_text = report.error_text.clone().or_else(|| {
                        Some(format!(
                            "{} could not confirm whether the external action completed after disconnect. Check the external app before trying again — M Bots did not repeat the action.",
                            job.assigned_computer_name
                        ))
                    });
                    job.progress_text = "Needs review — outcome could not be confirmed after disconnect. M Bots did not retry automatically.".to_string();
                }
            }
            job.updated_at = now;
            tx.execute(
                "UPDATE remote_jobs
                 SET approval_outcome = ?1,
                     status = ?2,
                     connection_state = ?3,
                     progress_stage = ?4,
                     progress_text = ?5,
                     partial_content = ?6,
                     error_text = ?7,
                     usage_record_id = ?8,
                     updated_at = ?9,
                     completed_at = ?10
                 WHERE id = ?11",
                params![
                    job.approval_outcome,
                    job.status,
                    job.connection_state,
                    job.progress_stage,
                    job.progress_text,
                    job.partial_content,
                    job.error_text,
                    job.usage_record_id,
                    now,
                    job.completed_at,
                    job.id
                ],
            )
            .map_err(|e| format!("Failed to persist reconciled job outcome: {e}"))?;

            if let Some(ms) = msg_status {
                update_assistant_message_for_job(
                    &tx,
                    &job,
                    ms,
                    &job.partial_content,
                    job.error_text.as_deref(),
                    now,
                );
            }
            let _ = append_job_event_with_conn(
                &tx,
                &job.id,
                "reconciled",
                &job.progress_text,
                now,
            )?;
            tx.commit().map_err(|e| e.to_string())?;
            reconciled.push(job);
        }
        Ok(reconciled)
    }

    /// Explicit owner acknowledgment resolving a `needs_review` remote job.
    pub fn resolve_remote_job_review(
        &self,
        job_id: &str,
        outcome_confirmed: &str,
        note: Option<&str>,
    ) -> Result<RemoteJob, String> {
        let target_status = match outcome_confirmed.trim() {
            "completed" => "completed",
            "stopped" => "stopped",
            _ => return Err("Choose whether the reviewed action completed or stayed stopped.".into()),
        };
        let mut conn = self.lock_conn()?;
        let tx = conn
            .transaction_with_behavior(rusqlite::TransactionBehavior::Immediate)
            .map_err(|e| format!("Failed to begin review resolution: {e}"))?;
        let mut job = get_remote_job_with_conn(&tx, job_id)?;
        if job.status != "needs_review" && job.status != "disconnected" {
            return Err("Only disconnected or Needs review jobs can be resolved here.".to_string());
        }
        let now = now_ms();
        let clean_note = note
            .map(|s| sanitize_short(s, 200))
            .filter(|s| !s.is_empty())
            .unwrap_or_else(|| format!("Owner reviewed and marked as {target_status}."));
        job.status = target_status.to_string();
        job.connection_state = "reconciled".to_string();
        job.progress_stage = target_status.to_string();
        job.progress_text = clean_note.clone();
        job.completed_at = Some(now);
        job.updated_at = now;
        tx.execute(
            "UPDATE remote_jobs
             SET status = ?1, connection_state = 'reconciled',
                 progress_stage = ?1, progress_text = ?2,
                 updated_at = ?3, completed_at = ?3
             WHERE id = ?4",
            params![job.status, job.progress_text, now, job.id],
        )
        .map_err(|e| format!("Failed to resolve needs_review job: {e}"))?;
        update_assistant_message_for_job(
            &tx,
            &job,
            target_status,
            &job.partial_content,
            None,
            now,
        );
        let _ = append_job_event_with_conn(&tx, &job.id, "owner_resolved", &clean_note, now)?;
        tx.commit().map_err(|e| e.to_string())?;
        Ok(job)
    }

    /// Idempotently ingests usage + optional shared-subscription quota snapshot reported by a
    /// paired remote worker for a durable job. Tagged with `computer_id = worker_device_id`.
    pub fn ingest_remote_job_usage(
        &self,
        worker_device_id: &str,
        report: &WorkerUsageReport,
    ) -> Result<RemoteUsageIngestResult, String> {
        let clean_worker = worker_device_id.trim();
        let job = {
            let conn = self.lock_conn()?;
            get_remote_job_with_conn(&conn, &report.job_id)?
        };
        if job.executor_device_id.as_deref() != Some(clean_worker) {
            return Err("Only the single active executor can report usage for this job.".to_string());
        }
        let prov = report.provider_id.trim().to_ascii_lowercase();
        let mirror_account_id = match report.account_id.as_deref().map(str::trim).filter(|s| !s.is_empty()) {
            Some(aid) => Some(self.upsert_remote_mirror_account(
                clean_worker,
                aid,
                &prov,
                &report.account_name,
                report.model_id.as_deref(),
            )?),
            None => None,
        };
        let (record, inserted) = self.insert_remote_usage_record(
            &job.id,
            &NewUsageRecord {
                source: "mbots".to_string(),
                dedup_key: Some(format!("remote-job:{}", job.id)),
                computer_id: clean_worker.to_string(),
                provider_id: prov.clone(),
                account_id: mirror_account_id.clone(),
                account_name_snapshot: report.account_name.clone(),
                model_id: report.model_id.clone(),
                attempt_kind: "chat".to_string(),
                attempt_number: report.attempt_number.unwrap_or(1).max(1),
                status: report.status.clone(),
                minion_id: Some(job.minion_id.clone()),
                minion_name_snapshot: Some(job.minion_name.clone()),
                thread_id: Some(job.thread_id.clone()),
                channel_id: None,
                automation_run_id: None,
                external_session_id: Some(format!("remote:{}", job.id)),
                uncached_input_tokens: report.uncached_input_tokens,
                cache_read_tokens: report.cache_read_tokens,
                cache_write_tokens: report.cache_write_tokens,
                output_tokens: report.output_tokens,
                reasoning_tokens: report.reasoning_tokens,
                usage_coverage: report.usage_coverage.clone(),
                estimated_cost_usd: report.estimated_cost_usd,
                estimated_cache_savings_usd: report.estimated_cache_savings_usd,
                reported_cost_usd: report.reported_cost_usd,
                pricing_version: Some(PRICING_VERSION.to_string()),
                started_at: report.started_at,
                completed_at: report.completed_at,
                duration_ms: report.duration_ms,
                selection_mode: Some("fixed".to_string()),
                selection_reason: Some(format!(
                    "Assigned to {} ({})",
                    job.assigned_computer_name, report.account_name
                )),
                fallback_state: None,
            },
        )?;

        {
            let conn = self.lock_conn()?;
            let _ = conn.execute(
                "UPDATE remote_jobs SET usage_record_id = ?1, updated_at = ?2 WHERE id = ?3",
                params![record.id, now_ms(), job.id],
            );
        }

        if let Some(ref snap) = report.quota_snapshot {
            let snap_acct_id = if let Some(ref mid) = mirror_account_id {
                mid.clone()
            } else {
                self.upsert_remote_mirror_account(
                    clean_worker,
                    &snap.account_id,
                    &prov,
                    &report.account_name,
                    report.model_id.as_deref(),
                )?
            };
            let _ = self.replace_provider_quota_snapshots(
                &snap_acct_id,
                &[NewQuotaSnapshot {
                    vendor_account_fingerprint: snap.vendor_account_fingerprint.clone(),
                    plan_label: snap.plan_label.clone(),
                    window_label: snap.window_label.clone(),
                    used_percent: snap.used_percent,
                    resets_at: snap.resets_at,
                    status: snap.status.clone(),
                    note: snap.note.clone(),
                    captured_at: snap.captured_at,
                }],
            );
        }

        Ok(RemoteUsageIngestResult { record, inserted })
    }

    pub fn list_remote_jobs(
        &self,
        minion_id: Option<&str>,
        thread_id: Option<&str>,
        limit: Option<usize>,
    ) -> Result<Vec<RemoteJob>, String> {
        let lim = limit.unwrap_or(40).clamp(1, 200) as i64;
        let conn = self.lock_conn()?;
        let mut out = Vec::new();
        if let Some(tid) = thread_id.map(str::trim).filter(|s| !s.is_empty()) {
            let sql = format!(
                "SELECT {REMOTE_JOB_SELECT_COLS} FROM remote_jobs
                 WHERE thread_id = ?1 ORDER BY created_at DESC LIMIT ?2"
            );
            let mut stmt = conn.prepare(&sql).map_err(|e| e.to_string())?;
            let rows = stmt
                .query_map(params![tid, lim], map_remote_job_row)
                .map_err(|e| e.to_string())?;
            for r in rows {
                out.push(r.map_err(|e| e.to_string())?);
            }
        } else if let Some(mid) = minion_id.map(str::trim).filter(|s| !s.is_empty()) {
            let sql = format!(
                "SELECT {REMOTE_JOB_SELECT_COLS} FROM remote_jobs
                 WHERE minion_id = ?1 ORDER BY created_at DESC LIMIT ?2"
            );
            let mut stmt = conn.prepare(&sql).map_err(|e| e.to_string())?;
            let rows = stmt
                .query_map(params![mid, lim], map_remote_job_row)
                .map_err(|e| e.to_string())?;
            for r in rows {
                out.push(r.map_err(|e| e.to_string())?);
            }
        } else {
            let sql = format!(
                "SELECT {REMOTE_JOB_SELECT_COLS} FROM remote_jobs
                 ORDER BY created_at DESC LIMIT ?1"
            );
            let mut stmt = conn.prepare(&sql).map_err(|e| e.to_string())?;
            let rows = stmt
                .query_map(params![lim], map_remote_job_row)
                .map_err(|e| e.to_string())?;
            for r in rows {
                out.push(r.map_err(|e| e.to_string())?);
            }
        }
        Ok(out)
    }

    pub fn get_remote_job_detail(&self, job_id: &str) -> Result<RemoteJobDetail, String> {
        let conn = self.lock_conn()?;
        let job = get_remote_job_with_conn(&conn, job_id)?;
        let mut stmt = conn
            .prepare(
                "SELECT id, job_id, seq, event_kind, detail, created_at
                 FROM remote_job_events WHERE job_id = ?1 ORDER BY seq ASC",
            )
            .map_err(|e| format!("Failed to load remote job events: {e}"))?;
        let rows = stmt
            .query_map(params![job.id], |r| {
                Ok(RemoteJobEvent {
                    id: r.get(0)?,
                    job_id: r.get(1)?,
                    seq: r.get(2)?,
                    event_kind: r.get(3)?,
                    detail: r.get(4)?,
                    created_at: r.get(5)?,
                })
            })
            .map_err(|e| format!("Failed to read remote job events: {e}"))?;
        let mut events = Vec::new();
        for r in rows {
            events.push(r.map_err(|e| e.to_string())?);
        }
        Ok(RemoteJobDetail { job, events })
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::lan_service::{CreatePairingInviteInput, LanRuntime, UpdateLocalComputerInput};
    use crate::secrets::SecretStore;
    use crate::usage_dashboard::{
        collapse_quota_windows_with_conn, query_usage_dashboard_with_conn, resolve_usage_window,
        DashboardFilters, DashboardQuery,
    };
    use crate::workspace::WorkspaceRoot;
    use std::sync::Arc;

    #[test]
    fn b17_remote_assign_live_progress_stop_disconnect_approval_isolation_and_usage_reconcile() {
        let home_dir = tempfile::tempdir().unwrap();
        let worker_dir = tempfile::tempdir().unwrap();

        let home_db = Arc::new(Database::open(&home_dir.path().join("mbots.db")).unwrap());
        let home_secrets = Arc::new(SecretStore::new(home_dir.path().to_path_buf()));
        let home_ws = WorkspaceRoot::new(home_dir.path().join("bots")).unwrap();

        let worker_db = Arc::new(Database::open(&worker_dir.path().join("mbots.db")).unwrap());
        let worker_secrets = Arc::new(SecretStore::new(worker_dir.path().to_path_buf()));

        // Seed Bramble on Home
        let bramble = crate::service::create_minion_impl(
            &home_db,
            &home_ws,
            "Bramble",
            "sales",
            "bramble",
            "sky",
            None,
        )
        .unwrap();
        let main_thread = home_db.list_threads(&bramble.id).unwrap()[0].clone();

        // Start Home encrypted LAN service on ephemeral port 0
        let home_rt = LanRuntime::new(Arc::clone(&home_db), Arc::clone(&home_secrets));
        home_db
            .update_local_computer_identity(
                &home_secrets,
                &UpdateLocalComputerInput {
                    display_name: Some("Founder Laptop".into()),
                    lan_enabled: Some(true),
                    lan_port: Some(0),
                    discovery_enabled: Some(false),
                    allow_remote_runs: Some(false),
                    ..Default::default()
                },
            )
            .unwrap();
        let addr = home_rt
            .ensure_host_running(Some(std::net::Ipv4Addr::LOCALHOST))
            .unwrap();
        let invite = home_rt
            .create_pairing_invite(&CreatePairingInviteInput {
                scope: Some("workspace_read_write".into()),
                label: Some("Studio Linux".into()),
                ttl_minutes: Some(10),
                route_kind: None,
            })
            .unwrap();

        // Pair Studio Linux worker & opt-in to accept remote runs
        let worker_rt = LanRuntime::new(Arc::clone(&worker_db), Arc::clone(&worker_secrets));
        let worker_id = worker_db
            .update_local_computer_identity(
                &worker_secrets,
                &UpdateLocalComputerInput {
                    display_name: Some("Studio Linux".into()),
                    lan_enabled: Some(false),
                    lan_port: None,
                    discovery_enabled: Some(false),
                    allow_remote_runs: Some(true),
                    ..Default::default()
                },
            )
            .unwrap();
        assert!(worker_id.allow_remote_runs);

        let paired_home = worker_rt
            .pair_with_home(invite.invite_code.as_deref().unwrap())
            .unwrap();
        worker_rt
            .connect_to_home(&paired_home.device_id, Some(&addr.to_string()))
            .unwrap();

        // 1. Worker advertises sanitized accounts & shared subscription fingerprint over encrypted LAN
        let shared_fp = format!("sha256:{}", "a".repeat(64));
        let synced = worker_rt
            .register_worker_capabilities(&SyncedWorkerCapabilitiesInput {
                accounts: vec![
                    WorkerAccountAnnouncement {
                        account_id: "linux-claude-pro".into(),
                        provider_id: "claude".into(),
                        name: "Claude · Studio Pro".into(),
                        state: "ready".into(),
                        default_model: Some("sonnet".into()),
                        models: vec!["sonnet".into(), "opus".into()],
                        account_fingerprint: Some(shared_fp.clone()),
                        auto_eligible: Some(true),
                    },
                    WorkerAccountAnnouncement {
                        account_id: "linux-codex-main".into(),
                        provider_id: "codex".into(),
                        name: "Codex · Studio".into(),
                        state: "ready".into(),
                        default_model: Some("gpt-5".into()),
                        models: vec!["gpt-5".into()],
                        account_fingerprint: Some(shared_fp.clone()),
                        auto_eligible: Some(true),
                    },
                ],
                quota_snapshots: vec![WorkerQuotaAnnouncement {
                    account_id: "linux-codex-main".into(),
                    provider_id: "codex".into(),
                    vendor_account_fingerprint: Some(shared_fp.clone()),
                    plan_label: Some("Plus".into()),
                    window_label: "5-hour window".into(),
                    used_percent: Some(32.0),
                    resets_at: Some(now_ms() + 3_600_000),
                    status: "available".into(),
                    note: None,
                    captured_at: now_ms(),
                }],
            })
            .unwrap();
        assert_eq!(synced.len(), 2);

        // Assign Bramble to Studio Linux -> Claude Studio Pro
        let assigned = home_db
            .set_minion_assigned_computer(
                &bramble.id,
                Some(&worker_id.device_id),
                Some("linux-claude-pro"),
            )
            .unwrap();
        assert_eq!(
            assigned.assigned_computer_id.as_deref(),
            Some(worker_id.device_id.as_str())
        );

        // 2. Dispatch Job A -> claim -> live progress -> Stop immediately (never celebrates!)
        let job_a = home_db
            .dispatch_remote_job(&DispatchRemoteJobInput {
                minion_id: bramble.id.clone(),
                thread_id: main_thread.id.clone(),
                prompt_text: "Analyze Q2 outbound prospects".into(),
                requested_account_id: None,
                idempotency_key: Some("idem-job-a".into()),
            })
            .unwrap();
        // Idempotent duplicate dispatch returns exact same durable job ID
        let job_a_dup = home_db
            .dispatch_remote_job(&DispatchRemoteJobInput {
                minion_id: bramble.id.clone(),
                thread_id: main_thread.id.clone(),
                prompt_text: "Analyze Q2 outbound prospects".into(),
                requested_account_id: None,
                idempotency_key: Some("idem-job-a".into()),
            })
            .unwrap();
        assert_eq!(job_a.id, job_a_dup.id);

        // Worker claims Job A over encrypted LAN; second claim sees None (single active executor!)
        let claimed = worker_rt.claim_next_worker_job().unwrap().unwrap();
        assert_eq!(claimed.id, job_a.id);
        assert!(worker_rt.claim_next_worker_job().unwrap().is_none());

        // Worker streams live progress with resolved account
        let ack1 = worker_rt
            .report_worker_job_event(&WorkerJobProgressInput {
                job_id: job_a.id.clone(),
                event_kind: "delta".into(),
                progress_stage: Some("working".into()),
                progress_text: Some("Reading Northstar pipeline notes on Studio Linux…".into()),
                resolved_account_id: Some("linux-claude-pro".into()),
                resolved_account_name: Some("Claude · Studio Pro".into()),
                resolved_provider_id: Some("claude".into()),
                resolved_model_id: Some("sonnet".into()),
                delta_content: Some("Reviewing Q2 prospects...".into()),
                full_content: None,
                tool_events: None,
                approval_id: None,
                approval_summary: None,
                error_text: None,
            })
            .unwrap();
        assert!(!ack1.stop_requested);

        // Owner clicks Stop on Home -> worker receives stopRequested=true -> finalizes stopped
        home_db.request_stop_remote_job(&job_a.id).unwrap();
        let ctrl = worker_rt.poll_worker_job_control(&job_a.id).unwrap();
        assert!(ctrl.stop_requested);
        let stopped_ack = worker_rt
            .report_worker_job_event(&WorkerJobProgressInput {
                job_id: job_a.id.clone(),
                event_kind: "stopped".into(),
                progress_stage: Some("stopped".into()),
                progress_text: Some("Stopped by owner on Studio Linux.".into()),
                resolved_account_id: None,
                resolved_account_name: None,
                resolved_provider_id: None,
                resolved_model_id: None,
                delta_content: None,
                full_content: None,
                tool_events: None,
                approval_id: None,
                approval_summary: None,
                error_text: None,
            })
            .unwrap();
        assert_eq!(stopped_ack.job.status, "stopped");

        // 3. Dispatch Job B -> enters awaiting_approval -> Disconnect during approval -> Reconnect & reconcile!
        let job_b = home_db
            .dispatch_remote_job(&DispatchRemoteJobInput {
                minion_id: bramble.id.clone(),
                thread_id: main_thread.id.clone(),
                prompt_text: "Send Q2 proposal email to Sarah at Northstar".into(),
                requested_account_id: None,
                idempotency_key: Some("idem-job-b".into()),
            })
            .unwrap();
        let claimed_b = worker_rt.claim_next_worker_job().unwrap().unwrap();
        assert_eq!(claimed_b.id, job_b.id);
        let apr_ack = worker_rt
            .report_worker_job_event(&WorkerJobProgressInput {
                job_id: job_b.id.clone(),
                event_kind: "approval_requested".into(),
                progress_stage: Some("awaiting_approval".into()),
                progress_text: Some("Waiting to send email via Gmail on Studio Linux".into()),
                resolved_account_id: Some("linux-claude-pro".into()),
                resolved_account_name: Some("Claude · Studio Pro".into()),
                resolved_provider_id: Some("claude".into()),
                resolved_model_id: Some("sonnet".into()),
                delta_content: None,
                full_content: None,
                tool_events: None,
                approval_id: Some("apr-remote-1".into()),
                approval_summary: Some("Send email to sarah@northstar.studio".into()),
                error_text: None,
            })
            .unwrap();
        assert_eq!(apr_ack.job.status, "awaiting_approval");

        // Disconnect happens right during approval!
        worker_rt.disconnect_home("Wi-Fi dropped during approval").unwrap();
        std::thread::sleep(std::time::Duration::from_millis(200));
        // Explicitly ensure Home records disconnected state even if OS FIN took a moment
        let _ = home_db.mark_remote_computer_disconnected(&worker_id.device_id, "Network drop");
        let after_disc = home_db.get_remote_job_detail(&job_b.id).unwrap();
        assert_eq!(after_disc.job.connection_state, "disconnected");
        assert_eq!(after_disc.job.status, "disconnected");

        // Owner clicks Approve while disconnected -> enters needs_review (zero silent retry!)
        let after_dec = home_db
            .decide_remote_job_approval(&job_b.id, "approve", None)
            .unwrap();
        assert_eq!(after_dec.status, "needs_review");

        // Reconnect and reconcile authoritative outcome + remote usage (sent twice to prove idempotency!)
        worker_rt
            .connect_to_home(&paired_home.device_id, Some(&addr.to_string()))
            .unwrap();
        let started_at = now_ms() - 4_000;
        let completed_at = now_ms();
        let remote_usage = WorkerUsageReport {
            job_id: job_b.id.clone(),
            attempt_number: Some(1),
            provider_id: "claude".into(),
            account_id: Some("linux-claude-pro".into()),
            account_name: "Claude · Studio Pro".into(),
            model_id: Some("sonnet".into()),
            status: "completed".into(),
            uncached_input_tokens: Some(1_200),
            cache_read_tokens: Some(300),
            cache_write_tokens: Some(0),
            output_tokens: Some(500),
            reasoning_tokens: None,
            usage_coverage: "measured".into(),
            estimated_cost_usd: Some(0.01119),
            estimated_cache_savings_usd: Some(0.00081),
            reported_cost_usd: None,
            duration_ms: Some(4_000),
            started_at,
            completed_at: Some(completed_at),
            quota_snapshot: None,
        };
        let reconciled = worker_rt
            .reconcile_worker_jobs_with_home(&[WorkerApprovalOutcomeReport {
                job_id: job_b.id.clone(),
                approval_id: Some("apr-remote-1".into()),
                outcome: "approved_executed".into(),
                final_content: Some("Sent the Q2 proposal email to Sarah from Studio Linux.".into()),
                error_text: None,
                usage: Some(remote_usage.clone()),
            }])
            .unwrap();
        assert_eq!(reconciled.len(), 1);
        assert_eq!(reconciled[0].status, "completed");
        assert_eq!(reconciled[0].approval_outcome, "approved_executed");

        // Re-sending identical usage payload over encrypted LAN MUST be idempotent (0 duplicates!)
        let dup_usage = worker_rt.report_worker_usage_to_home(&remote_usage).unwrap();
        assert!(!dup_usage.inserted);

        // 4. Uncertain outcome on Job C -> stays in Needs review until explicit owner resolution
        let job_c = home_db
            .dispatch_remote_job(&DispatchRemoteJobInput {
                minion_id: bramble.id.clone(),
                thread_id: main_thread.id.clone(),
                prompt_text: "Post renewal update to HubSpot".into(),
                requested_account_id: None,
                idempotency_key: Some("idem-job-c".into()),
            })
            .unwrap();
        let _ = worker_rt.claim_next_worker_job().unwrap().unwrap();
        let rec_c = worker_rt
            .reconcile_worker_jobs_with_home(&[WorkerApprovalOutcomeReport {
                job_id: job_c.id.clone(),
                approval_id: Some("apr-remote-2".into()),
                outcome: "uncertain".into(),
                final_content: None,
                error_text: Some("Studio Linux restarted before HubSpot replied.".into()),
                usage: None,
            }])
            .unwrap();
        assert_eq!(rec_c[0].status, "needs_review");
        assert_eq!(rec_c[0].approval_outcome, "uncertain");
        let resolved_c = home_db
            .resolve_remote_job_review(&job_c.id, "stopped", Some("Verified HubSpot unchanged"))
            .unwrap();
        assert_eq!(resolved_c.status, "stopped");

        // 5. Reconcile per-computer usage (This computer + Studio Linux == combined total)
        //    AND verify shared subscription quota collapse across both computers!
        home_db
            .insert_usage_record(&NewUsageRecord {
                source: "mbots".into(),
                dedup_key: None,
                computer_id: LOCAL_COMPUTER_ID.into(),
                provider_id: "claude".into(),
                account_id: Some("sys-claude".into()),
                account_name_snapshot: "Claude Code · Local".into(),
                model_id: Some("sonnet".into()),
                attempt_kind: "chat".into(),
                attempt_number: 1,
                status: "completed".into(),
                minion_id: Some(bramble.id.clone()),
                minion_name_snapshot: Some("Bramble".into()),
                thread_id: Some(main_thread.id.clone()),
                channel_id: None,
                automation_run_id: None,
                external_session_id: None,
                uncached_input_tokens: Some(800),
                cache_read_tokens: Some(200),
                cache_write_tokens: Some(0),
                output_tokens: Some(300),
                reasoning_tokens: None,
                usage_coverage: "measured".into(),
                estimated_cost_usd: Some(0.007),
                estimated_cache_savings_usd: Some(0.0005),
                reported_cost_usd: None,
                pricing_version: Some(PRICING_VERSION.into()),
                started_at: now_ms() - 2_000,
                completed_at: Some(now_ms() - 1_000),
                duration_ms: Some(1_000),
                selection_mode: Some("fixed".into()),
                selection_reason: None,
                fallback_state: None,
            })
            .unwrap();

        // Local Codex quota snapshot with the SAME vendor fingerprint as Studio Linux's Codex account
        home_db
            .replace_provider_quota_snapshots(
                "sys-codex",
                &[NewQuotaSnapshot {
                    vendor_account_fingerprint: Some(shared_fp.clone()),
                    plan_label: Some("Plus".into()),
                    window_label: "5-hour window".into(),
                    used_percent: Some(35.0),
                    resets_at: Some(now_ms() + 3_600_000),
                    status: "available".into(),
                    note: None,
                    captured_at: now_ms() + 5,
                }],
            )
            .unwrap();

        let query = DashboardQuery {
            range: "7d".into(),
            filters: DashboardFilters::default(),
            facet_page: None,
            day: None,
            group_by: Some("computer".into()),
            group_offset: Some(0),
            cursor: None,
            page_size: Some(50),
            as_of_ms: None,
        };
        let resolved = resolve_usage_window(&query, now_ms() + 10).unwrap();
        let conn = home_db.lock_conn().unwrap();
        let dash = query_usage_dashboard_with_conn(&conn, &resolved, None).unwrap();
        assert_eq!(dash.groups.len(), 2);
        let sum_tokens: i64 = dash
            .groups
            .iter()
            .map(|r| r.totals.total_tokens.value.unwrap_or(0))
            .sum();
        let sum_attempts: i64 = dash.groups.iter().map(|r| r.totals.attempts).sum();
        let sum_est_micros: i64 = dash
            .groups
            .iter()
            .map(|r| r.totals.estimated_cost_micros.value.unwrap_or(0))
            .sum();
        assert_eq!(sum_tokens, dash.totals.total_tokens.value.unwrap_or(0));
        assert_eq!(sum_tokens, 3_300); // 2,000 Studio Linux + 1,300 This computer
        assert_eq!(sum_attempts, dash.totals.attempts);
        assert_eq!(sum_attempts, 2);
        assert_eq!(
            sum_est_micros,
            dash.totals.estimated_cost_micros.value.unwrap_or(0)
        );
        assert!(dash.groups.iter().any(|r| r.label == "Studio Linux"));
        assert!(dash.groups.iter().any(|r| r.label == "This computer"));

        // Shared subscription quota collapses into ONE card with 2 members (This computer + Studio Linux)!
        let limits =
            collapse_quota_windows_with_conn(&conn, &resolved.filters, now_ms() + 10).unwrap();
        let codex_shared: Vec<_> = limits
            .iter()
            .filter(|l| l.provider_id == "codex" && l.shared_verified)
            .collect();
        assert_eq!(codex_shared.len(), 1);
        assert_eq!(codex_shared[0].members.len(), 2);
        assert!(codex_shared[0]
            .members
            .iter()
            .any(|m| m.computer_label == "Studio Linux"));
        assert!(codex_shared[0]
            .members
            .iter()
            .any(|m| m.computer_label == "This computer"));
        drop(conn);

        // 6. B.10 protected knowledge blocks unisolated remote Codex account pre-execution!
        let sheet_path = home_dir.path().join("pricing.md");
        std::fs::write(&sheet_path, "# Confidential Q2 Pricing\n$99/seat").unwrap();
        let uploaded = crate::library::upload_library_file_impl(
            &home_db,
            &home_ws,
            crate::library::UploadLibraryFileInput {
                filename: "pricing.md".into(),
                title: Some("Confidential Price Sheet".into()),
                folder_id: None,
                source_path: Some(sheet_path.to_string_lossy().into_owned()),
                content_base64: None,
            },
        )
        .unwrap();
        home_db
            .set_library_item_access(&crate::library::SetLibraryAccessInput {
                item_id: uploaded.id.clone(),
                knowledge_scope: "selected".into(),
                role_ids: vec!["sales".into()],
                minion_ids: Vec::new(),
                requires_isolation: Some(true),
            })
            .unwrap();
        let _ = home_db
            .set_minion_assigned_computer(
                &bramble.id,
                Some(&worker_id.device_id),
                Some("linux-codex-main"),
            )
            .unwrap();
        let blocked = home_db.dispatch_remote_job(&DispatchRemoteJobInput {
            minion_id: bramble.id.clone(),
            thread_id: main_thread.id.clone(),
            prompt_text: "Summarize the confidential price sheet".into(),
            requested_account_id: None,
            idempotency_key: Some("idem-blocked-b10".into()),
        });
        assert!(blocked.is_err());
        assert!(blocked.unwrap_err().contains("cannot isolate private files"));

        home_rt.stop_host();
    }
}
