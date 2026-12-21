//! Bucket B.19: Automatic workload distribution across eligible computers.
//!
//! Distributes independent `Auto` tasks across eligible online machines while strictly respecting:
//! - Pinned bot computer assignments (`computer_assignment_mode == "pinned"` never silently moves)
//! - Host-bound permissions (browser automation & Connected Apps stay strictly on their host)
//! - B.10 protected-knowledge isolation (`claude` / `opencode` isolated providers only)
//! - Active B.07 usage budgets & B.06/B.17 provider quota limits
//! - Single active executor lease and zero automatic retry/duplication on uncertain outcomes

use crate::db::{Database, LOCAL_COMPUTER_ID};
use crate::secrets::SecretStore;
use crate::usage::now_ms;
use crate::usage_dashboard::{list_usage_budgets_with_conn, BudgetProgress};
use rusqlite::{params, Connection, OptionalExtension};
use serde::{Deserialize, Serialize};
use std::collections::{HashMap, HashSet};

const MAX_PROMPT_CHARS: usize = 32_000;
const MAX_REASON_CHARS: usize = 360;

fn new_workload_id(prefix: &str) -> Result<String, String> {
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

fn provider_supports_isolation(provider_id: &str) -> bool {
    matches!(provider_id, "claude" | "opencode")
}

// ---- Public Serializable Views & Inputs ----

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct ExcludedCandidate {
    pub computer_id: String,
    pub computer_name: String,
    pub reason: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct WorkloadComputerCapacity {
    pub computer_id: String,
    pub display_name: String,
    pub platform: String,
    pub route_kind: String,
    pub is_local: bool,
    pub online: bool,
    pub status: String, // "paired" | "revoked" | "local"
    pub auto_eligible: bool,
    pub max_concurrent_jobs: i64,
    pub active_jobs: i64,
    pub ready_accounts: i64,
    pub isolated_ready_accounts: i64,
    pub budget_blocked: bool,
    pub budget_reason: Option<String>,
    pub quota_exhausted: bool,
    pub quota_reason: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct WorkloadQueueItem {
    pub id: String,
    pub idempotency_key: Option<String>,
    pub minion_id: String,
    pub minion_name: String,
    pub thread_id: Option<String>,
    pub prompt_text: String,
    pub has_side_effect_risk: bool,
    pub requires_browser: bool,
    pub requires_connected_app_id: Option<String>,
    pub requires_protected_knowledge: bool,
    pub placement_mode: String, // "pinned" | "auto"
    pub pinned_computer_id: Option<String>,
    pub selected_computer_id: Option<String>,
    pub selected_computer_name: String,
    pub selected_account_id: Option<String>,
    pub selected_provider_id: Option<String>,
    pub selected_model_id: Option<String>,
    pub remote_job_id: Option<String>,
    pub status: String, // "queued" | "assigned" | "running" | "completed" | "paused_offline" | "blocked" | "needs_review" | "stopped"
    pub decision_reason: String,
    pub excluded_candidates: Vec<ExcludedCandidate>,
    pub single_executor_lease_id: Option<String>,
    pub attempt_count: i64,
    pub reassigned_from_computer_id: Option<String>,
    pub created_at: i64,
    pub updated_at: i64,
    pub completed_at: Option<i64>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct WorkloadOverview {
    pub auto_distribute_enabled: bool,
    pub computers: Vec<WorkloadComputerCapacity>,
    pub items: Vec<WorkloadQueueItem>,
}

#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct UpdateComputerWorkloadPolicyInput {
    pub computer_id: String,
    pub auto_eligible: Option<bool>,
    pub max_concurrent_jobs: Option<i64>,
}

#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct EnqueueWorkloadTaskInput {
    pub minion_id: String,
    pub thread_id: Option<String>,
    pub prompt_text: String,
    pub idempotency_key: Option<String>,
    #[serde(default)]
    pub has_side_effect_risk: bool,
    #[serde(default)]
    pub requires_browser: bool,
    pub requires_connected_app_id: Option<String>,
    #[serde(default)]
    pub requires_protected_knowledge: Option<bool>,
    /// Optional override for deterministic testing or preview simulations.
    pub online_computer_ids: Option<Vec<String>>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct HandleComputerOfflineOutcome {
    pub computer_id: String,
    pub reassigned_items: Vec<WorkloadQueueItem>,
    pub paused_pinned_items: Vec<WorkloadQueueItem>,
    pub needs_review_items: Vec<WorkloadQueueItem>,
}

#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ResolveWorkloadOutcomeInput {
    pub item_id: String,
    /// "completed" | "stopped" | "verified_not_started_requeue"
    pub outcome: String,
    pub note: Option<String>,
    pub online_computer_ids: Option<Vec<String>>,
}

// ---- Internal Candidate Model ----

#[derive(Debug, Clone)]
struct AccountCandidate {
    account_id: String,
    provider_id: String,
    name: String,
    default_model: Option<String>,
    supports_isolation: bool,
    quota_used_percent: Option<f64>,
    quota_exhausted: bool,
    quota_note: Option<String>,
}

#[derive(Debug, Clone)]
struct MachineCandidate {
    computer_id: String,
    display_name: String,
    platform: String,
    route_kind: String,
    is_local: bool,
    online: bool,
    status: String,
    auto_eligible: bool,
    max_concurrent_jobs: i64,
    active_jobs: i64,
    accounts: Vec<AccountCandidate>,
    route_auth_blocked_reason: Option<String>,
}

const WORKLOAD_ITEM_COLS: &str = "id, idempotency_key, minion_id, minion_name_snapshot, thread_id,
    prompt_text, has_side_effect_risk, requires_browser, requires_connected_app_id,
    requires_protected_knowledge, placement_mode, pinned_computer_id, selected_computer_id,
    selected_computer_name, selected_account_id, selected_provider_id, selected_model_id,
    remote_job_id, status, decision_reason, excluded_candidates_json, single_executor_lease_id,
    attempt_count, reassigned_from_computer_id, created_at, updated_at, completed_at";

fn map_workload_item(row: &rusqlite::Row<'_>) -> Result<WorkloadQueueItem, rusqlite::Error> {
    let excluded_raw: String = row.get(20)?;
    let excluded_candidates =
        serde_json::from_str::<Vec<ExcludedCandidate>>(&excluded_raw).unwrap_or_default();
    Ok(WorkloadQueueItem {
        id: row.get(0)?,
        idempotency_key: row.get(1)?,
        minion_id: row.get(2)?,
        minion_name: row.get(3)?,
        thread_id: row.get(4)?,
        prompt_text: row.get(5)?,
        has_side_effect_risk: row.get::<_, i64>(6)? != 0,
        requires_browser: row.get::<_, i64>(7)? != 0,
        requires_connected_app_id: row.get(8)?,
        requires_protected_knowledge: row.get::<_, i64>(9)? != 0,
        placement_mode: row.get(10)?,
        pinned_computer_id: row.get(11)?,
        selected_computer_id: row.get(12)?,
        selected_computer_name: row.get(13)?,
        selected_account_id: row.get(14)?,
        selected_provider_id: row.get(15)?,
        selected_model_id: row.get(16)?,
        remote_job_id: row.get(17)?,
        status: row.get(18)?,
        decision_reason: row.get(19)?,
        excluded_candidates,
        single_executor_lease_id: row.get(21)?,
        attempt_count: row.get(22)?,
        reassigned_from_computer_id: row.get(23)?,
        created_at: row.get(24)?,
        updated_at: row.get(25)?,
        completed_at: row.get(26)?,
    })
}

type AccountQuotaMap = HashMap<(String, String), (Option<f64>, bool, Option<String>)>;

fn load_quota_by_account(conn: &Connection) -> AccountQuotaMap {
    let mut map = HashMap::new();
    let Ok(mut stmt) = conn.prepare(
        "SELECT computer_id, account_id, used_percent, status, note
         FROM provider_quota_snapshots
         ORDER BY captured_at DESC",
    ) else {
        return map;
    };
    let Ok(rows) = stmt.query_map([], |r| {
        Ok((
            r.get::<_, String>(0)?,
            r.get::<_, Option<String>>(1)?,
            r.get::<_, Option<f64>>(2)?,
            r.get::<_, String>(3)?,
            r.get::<_, Option<String>>(4)?,
        ))
    }) else {
        return map;
    };
    for row in rows.flatten() {
        let Some(aid) = row.1 else { continue };
        let key = (row.0, aid);
        map.entry(key).or_insert_with(|| {
            let exhausted = row.3.eq_ignore_ascii_case("exhausted")
                || row.2.map(|p| p >= 100.0).unwrap_or(false);
            (row.2, exhausted, row.4)
        });
    }
    map
}

fn load_active_job_counts(conn: &Connection) -> HashMap<String, i64> {
    let mut counts: HashMap<String, i64> = HashMap::new();
    if let Ok(mut stmt) = conn.prepare(
        "SELECT selected_computer_id, COUNT(*)
         FROM workload_queue_items
         WHERE selected_computer_id IS NOT NULL
           AND status IN ('assigned', 'running')
         GROUP BY selected_computer_id",
    ) {
        if let Ok(rows) = stmt.query_map([], |r| Ok((r.get::<_, String>(0)?, r.get::<_, i64>(1)?))) {
            for (cid, cnt) in rows.flatten() {
                *counts.entry(cid).or_insert(0) += cnt;
            }
        }
    }
    if let Ok(mut stmt) = conn.prepare(
        "SELECT assigned_computer_id, COUNT(*)
         FROM remote_jobs
         WHERE status IN ('queued', 'running', 'awaiting_approval')
         GROUP BY assigned_computer_id",
    ) {
        if let Ok(rows) = stmt.query_map([], |r| Ok((r.get::<_, String>(0)?, r.get::<_, i64>(1)?))) {
            for (cid, cnt) in rows.flatten() {
                *counts.entry(cid).or_insert(0) += cnt;
            }
        }
    }
    counts
}

fn load_route_auth_blocks(conn: &Connection) -> HashMap<String, String> {
    let mut map = HashMap::new();
    let Ok(mut stmt) = conn.prepare(
        "SELECT route_kind, last_check_status, last_check_detail
         FROM remote_route_configs
         WHERE route_kind IN ('tailscale', 'cloudflare')",
    ) else {
        return map;
    };
    let Ok(rows) = stmt.query_map([], |r| {
        Ok((
            r.get::<_, String>(0)?,
            r.get::<_, String>(1)?,
            r.get::<_, String>(2)?,
        ))
    }) else {
        return map;
    };
    for (rk, st, detail) in rows.flatten() {
        if matches!(st.as_str(), "login_expired" | "needs_sign_in") {
            let msg = if detail.trim().is_empty() {
                format!("{} login expired — sign in again to resume remote work.", rk)
            } else {
                detail
            };
            map.insert(rk, msg);
        }
    }
    map
}

fn check_budget_block(
    budgets: &[BudgetProgress],
    minion_id: &str,
    provider_id: &str,
    account_id: &str,
) -> Option<String> {
    for b in budgets {
        if !b.enabled || b.status != "exceeded" {
            continue;
        }
        let matches = match b.scope_kind.as_str() {
            "workspace" => true,
            "minion" => b.scope_id == minion_id,
            "provider" => b.scope_id.eq_ignore_ascii_case(provider_id),
            "account" => b.scope_id == account_id,
            _ => false,
        };
        if matches {
            return Some(format!(
                "Budget limit reached ({} — {} scope).",
                b.label, b.scope_kind
            ));
        }
    }
    None
}

fn build_machine_candidates(
    conn: &Connection,
    local_name: &str,
    local_platform: &str,
    local_max_jobs: i64,
    online_peers: &HashSet<String>,
) -> Result<Vec<MachineCandidate>, String> {
    let quotas = load_quota_by_account(conn);
    let active_counts = load_active_job_counts(conn);
    let route_blocks = load_route_auth_blocks(conn);

    // 1. Local computer accounts (`provider_accounts` with computer_id='local' and enabled=1)
    let mut local_accounts = Vec::new();
    {
        let mut stmt = conn
            .prepare(
                "SELECT id, provider_id, name, default_model, auto_eligible
                 FROM provider_accounts
                 WHERE computer_id = 'local' AND enabled = 1
                 ORDER BY CASE WHEN profile_kind = 'isolated' THEN 0 ELSE 1 END, created_at ASC",
            )
            .map_err(|e| format!("Failed to read local accounts: {e}"))?;
        let rows = stmt
            .query_map([], |r| {
                Ok((
                    r.get::<_, String>(0)?,
                    r.get::<_, String>(1)?,
                    r.get::<_, String>(2)?,
                    r.get::<_, Option<String>>(3)?,
                    r.get::<_, i64>(4)? != 0,
                ))
            })
            .map_err(|e| format!("Failed to map local accounts: {e}"))?;
        for (aid, prov, name, model, auto_elig) in rows.flatten() {
            if !auto_elig {
                continue;
            }
            let (q_pct, q_exh, q_note) = quotas
                .get(&(LOCAL_COMPUTER_ID.to_string(), aid.clone()))
                .cloned()
                .unwrap_or((None, false, None));
            local_accounts.push(AccountCandidate {
                account_id: aid,
                supports_isolation: provider_supports_isolation(&prov),
                provider_id: prov,
                name,
                default_model: model,
                quota_used_percent: q_pct,
                quota_exhausted: q_exh,
                quota_note: q_note,
            });
        }
    }

    let mut machines = vec![MachineCandidate {
        computer_id: LOCAL_COMPUTER_ID.to_string(),
        display_name: local_name.to_string(),
        platform: local_platform.to_string(),
        route_kind: "local".to_string(),
        is_local: true,
        online: true,
        status: "local".to_string(),
        auto_eligible: true,
        max_concurrent_jobs: local_max_jobs.clamp(1, 8),
        active_jobs: *active_counts.get(LOCAL_COMPUTER_ID).unwrap_or(&0),
        accounts: local_accounts,
        route_auth_blocked_reason: None,
    }];

    // 2. Paired remote computers + synced read-only `remote_computer_accounts`
    let mut remote_accounts_by_comp: HashMap<String, Vec<AccountCandidate>> = HashMap::new();
    {
        let mut stmt = conn
            .prepare(
                "SELECT computer_id, account_id, provider_id, name, state, default_model,
                        supports_isolation, auto_eligible
                 FROM remote_computer_accounts
                 WHERE state = 'ready' AND auto_eligible = 1
                 ORDER BY synced_at DESC, account_id ASC",
            )
            .map_err(|e| format!("Failed to read synced remote accounts: {e}"))?;
        let rows = stmt
            .query_map([], |r| {
                Ok((
                    r.get::<_, String>(0)?,
                    r.get::<_, String>(1)?,
                    r.get::<_, String>(2)?,
                    r.get::<_, String>(3)?,
                    r.get::<_, Option<String>>(5)?,
                    r.get::<_, i64>(6)? != 0,
                ))
            })
            .map_err(|e| format!("Failed to map synced remote accounts: {e}"))?;
        for (cid, aid, prov, name, model, iso) in rows.flatten() {
            let (q_pct, q_exh, q_note) = quotas
                .get(&(cid.clone(), aid.clone()))
                .cloned()
                .unwrap_or((None, false, None));
            remote_accounts_by_comp.entry(cid).or_default().push(AccountCandidate {
                account_id: aid,
                supports_isolation: iso && provider_supports_isolation(&prov),
                provider_id: prov,
                name,
                default_model: model,
                quota_used_percent: q_pct,
                quota_exhausted: q_exh,
                quota_note: q_note,
            });
        }
    }

    {
        let mut stmt = conn
            .prepare(
                "SELECT device_id, display_name, platform, route_kind, status,
                        auto_eligible, max_concurrent_jobs
                 FROM paired_computers
                 ORDER BY CASE WHEN status = 'paired' THEN 0 ELSE 1 END, paired_at DESC",
            )
            .map_err(|e| format!("Failed to read paired computers for workload: {e}"))?;
        let rows = stmt
            .query_map([], |r| {
                Ok((
                    r.get::<_, String>(0)?,
                    r.get::<_, String>(1)?,
                    r.get::<_, String>(2)?,
                    r.get::<_, String>(3)?,
                    r.get::<_, String>(4)?,
                    r.get::<_, i64>(5)? != 0,
                    r.get::<_, i64>(6)?.clamp(1, 8),
                ))
            })
            .map_err(|e| format!("Failed to map paired computers: {e}"))?;
        for (cid, name, plat, route_kind, status, auto_elig, max_jobs) in rows.flatten() {
            let is_paired = status == "paired";
            let is_online = is_paired && online_peers.contains(&cid);
            let route_block = route_blocks.get(&route_kind).cloned();
            machines.push(MachineCandidate {
                active_jobs: *active_counts.get(&cid).unwrap_or(&0),
                accounts: remote_accounts_by_comp.remove(&cid).unwrap_or_default(),
                computer_id: cid,
                display_name: name,
                platform: plat,
                route_kind,
                is_local: false,
                online: is_online,
                status,
                auto_eligible: auto_elig && is_paired,
                max_concurrent_jobs: max_jobs,
                route_auth_blocked_reason: route_block,
            });
        }
    }

    Ok(machines)
}

struct MachineEvaluation {
    computer_id: String,
    display_name: String,
    account: AccountCandidate,
    active_jobs: i64,
    max_concurrent_jobs: i64,
    has_free_slot: bool,
}

#[allow(clippy::too_many_arguments)]
fn evaluate_machine_for_task(
    m: &MachineCandidate,
    minion_id: &str,
    requires_browser: bool,
    requires_connected_app_id: Option<&str>,
    requires_protected_knowledge: bool,
    preferred_account_id: Option<&str>,
    budgets: &[BudgetProgress],
    is_auto_mode: bool,
) -> Result<MachineEvaluation, String> {
    if m.status == "revoked" {
        return Err("Access was revoked for this computer.".to_string());
    }
    if !m.online {
        return Err(format!("{} is currently offline.", m.display_name));
    }
    if let Some(ref auth_err) = m.route_auth_blocked_reason {
        return Err(auth_err.clone());
    }
    if is_auto_mode && !m.auto_eligible {
        return Err(format!(
            "{} is opted out of automatic workload distribution.",
            m.display_name
        ));
    }
    if requires_browser && !m.is_local {
        return Err(
            "Browser automation stays strictly on its host computer (This computer).".to_string(),
        );
    }
    if let Some(app_id) = requires_connected_app_id {
        if !app_id.trim().is_empty() && !m.is_local {
            return Err(
                "Connected App credentials and approval gates stay strictly on their host computer."
                    .to_string(),
            );
        }
    }
    if m.accounts.is_empty() {
        return Err(format!("{} has no ready AI accounts.", m.display_name));
    }

    let mut candidate_accounts: Vec<&AccountCandidate> = if let Some(pref) = preferred_account_id {
        let filtered: Vec<&AccountCandidate> = m
            .accounts
            .iter()
            .filter(|a| a.account_id == pref)
            .collect();
        if filtered.is_empty() {
            return Err(format!(
                "Assigned account '{}' is not ready on {}.",
                pref, m.display_name
            ));
        }
        filtered
    } else {
        m.accounts.iter().collect()
    };

    if requires_protected_knowledge {
        let isolated: Vec<&AccountCandidate> = candidate_accounts
            .iter()
            .copied()
            .filter(|a| a.supports_isolation)
            .collect();
        if isolated.is_empty() {
            return Err(
                "Protected Library knowledge requires an isolated Claude Code or OpenCode account."
                    .to_string(),
            );
        }
        candidate_accounts = isolated;
    }

    let mut budget_err: Option<String> = None;
    let mut quota_err: Option<String> = None;
    let mut viable: Vec<&AccountCandidate> = Vec::new();
    for acct in candidate_accounts {
        if let Some(reason) =
            check_budget_block(budgets, minion_id, &acct.provider_id, &acct.account_id)
        {
            budget_err.get_or_insert(reason);
            continue;
        }
        if acct.quota_exhausted {
            quota_err.get_or_insert_with(|| {
                acct.quota_note
                    .clone()
                    .unwrap_or_else(|| format!("Quota exhausted for {}.", acct.name))
            });
            continue;
        }
        viable.push(acct);
    }

    if viable.is_empty() {
        if let Some(b) = budget_err {
            return Err(b);
        }
        if let Some(q) = quota_err {
            return Err(q);
        }
        return Err(format!("No eligible AI account available on {}.", m.display_name));
    }

    // Prefer lowest known quota used percentage
    viable.sort_by(|a, b| {
        let ap = a.quota_used_percent.unwrap_or(0.0);
        let bp = b.quota_used_percent.unwrap_or(0.0);
        ap.partial_cmp(&bp)
            .unwrap_or(std::cmp::Ordering::Equal)
            .then_with(|| a.account_id.cmp(&b.account_id))
    });

    Ok(MachineEvaluation {
        computer_id: m.computer_id.clone(),
        display_name: m.display_name.clone(),
        account: (*viable[0]).clone(),
        active_jobs: m.active_jobs,
        max_concurrent_jobs: m.max_concurrent_jobs,
        has_free_slot: m.active_jobs < m.max_concurrent_jobs,
    })
}

fn pick_best_machine(mut evals: Vec<MachineEvaluation>) -> Option<MachineEvaluation> {
    evals.sort_by(|a, b| {
        // Free slots beat saturated machines; then fewer active jobs; then lower load ratio;
        // then lower quota %; then prefer This computer on an exact tie to avoid unnecessary hops;
        // then deterministic computer_id.
        b.has_free_slot
            .cmp(&a.has_free_slot)
            .then_with(|| a.active_jobs.cmp(&b.active_jobs))
            .then_with(|| {
                let ra = a.active_jobs as f64 / (a.max_concurrent_jobs.max(1) as f64);
                let rb = b.active_jobs as f64 / (b.max_concurrent_jobs.max(1) as f64);
                ra.partial_cmp(&rb).unwrap_or(std::cmp::Ordering::Equal)
            })
            .then_with(|| {
                let qa = a.account.quota_used_percent.unwrap_or(0.0);
                let qb = b.account.quota_used_percent.unwrap_or(0.0);
                qa.partial_cmp(&qb).unwrap_or(std::cmp::Ordering::Equal)
            })
            .then_with(|| {
                let a_local = a.computer_id == LOCAL_COMPUTER_ID;
                let b_local = b.computer_id == LOCAL_COMPUTER_ID;
                b_local.cmp(&a_local)
            })
            .then_with(|| a.computer_id.cmp(&b.computer_id))
    });
    evals.into_iter().next()
}

// ---- Public Database API for B.19 ----

impl Database {
    pub fn set_auto_distribute_enabled(
        &self,
        secrets: &SecretStore,
        enabled: bool,
    ) -> Result<bool, String> {
        let id = self.ensure_local_device_identity(secrets)?;
        let now = now_ms();
        {
            let conn = self.lock_conn()?;
            conn.execute(
                "UPDATE local_device_identity
                 SET auto_distribute_enabled = ?1, updated_at = ?2
                 WHERE id = 1",
                params![if enabled { 1 } else { 0 }, now],
            )
            .map_err(|e| format!("Failed to update workload distribution setting: {e}"))?;
        }
        let _ = self.record_network_activity(
            if enabled {
                "workload_auto_enabled"
            } else {
                "workload_auto_disabled"
            },
            Some(&id.device_id),
            &id.display_name,
            "lan",
            "local",
            if enabled { "allowed" } else { "recorded" },
            if enabled {
                "Automatic workload distribution turned on for Auto-assigned bots."
            } else {
                "Automatic workload distribution turned off."
            },
        );
        Ok(enabled)
    }

    pub fn update_computer_workload_policy(
        &self,
        secrets: &SecretStore,
        input: &UpdateComputerWorkloadPolicyInput,
    ) -> Result<(), String> {
        let _ = self.ensure_local_device_identity(secrets)?;
        let clean_id = input.computer_id.trim();
        if clean_id.is_empty() {
            return Err("Computer id is required.".into());
        }
        if let Some(cap) = input.max_concurrent_jobs {
            if !(1..=8).contains(&cap) {
                return Err("Concurrency limit must be between 1 and 8.".into());
            }
        }
        let now = now_ms();
        let conn = self.lock_conn()?;
        if clean_id == LOCAL_COMPUTER_ID {
            if let Some(cap) = input.max_concurrent_jobs {
                conn.execute(
                    "UPDATE local_device_identity SET max_concurrent_jobs = ?1, updated_at = ?2 WHERE id = 1",
                    params![cap, now],
                )
                .map_err(|e| format!("Failed to update local concurrency cap: {e}"))?;
            }
            return Ok(());
        }
        let exists: bool = conn
            .query_row(
                "SELECT COUNT(*) FROM paired_computers WHERE device_id = ?1",
                params![clean_id],
                |r| r.get::<_, i64>(0),
            )
            .map(|c| c > 0)
            .unwrap_or(false);
        if !exists {
            return Err("Paired computer was not found.".into());
        }
        if let Some(elig) = input.auto_eligible {
            conn.execute(
                "UPDATE paired_computers SET auto_eligible = ?1 WHERE device_id = ?2",
                params![if elig { 1 } else { 0 }, clean_id],
            )
            .map_err(|e| format!("Failed to update paired computer auto eligibility: {e}"))?;
        }
        if let Some(cap) = input.max_concurrent_jobs {
            conn.execute(
                "UPDATE paired_computers SET max_concurrent_jobs = ?1 WHERE device_id = ?2",
                params![cap, clean_id],
            )
            .map_err(|e| format!("Failed to update paired computer concurrency limit: {e}"))?;
        }
        Ok(())
    }

    pub fn get_workload_overview(
        &self,
        secrets: &SecretStore,
        online_peers: &HashSet<String>,
        now_ms_val: i64,
    ) -> Result<WorkloadOverview, String> {
        let id = self.ensure_local_device_identity(secrets)?;
        let conn = self.lock_conn()?;
        let budgets = list_usage_budgets_with_conn(&conn, now_ms_val).unwrap_or_default();
        let candidates = build_machine_candidates(
            &conn,
            &id.display_name,
            &id.platform,
            id.max_concurrent_jobs,
            online_peers,
        )?;

        let mut computers = Vec::with_capacity(candidates.len());
        for c in &candidates {
            let mut all_budget_blocked = !c.accounts.is_empty();
            let mut first_budget_reason = None;
            let mut all_quota_exhausted = !c.accounts.is_empty();
            let mut first_quota_reason = None;
            for a in &c.accounts {
                if let Some(reason) = check_budget_block(&budgets, "", &a.provider_id, &a.account_id)
                {
                    first_budget_reason.get_or_insert(reason);
                } else {
                    all_budget_blocked = false;
                }
                if a.quota_exhausted {
                    first_quota_reason.get_or_insert_with(|| {
                        a.quota_note
                            .clone()
                            .unwrap_or_else(|| format!("Quota exhausted for {}.", a.name))
                    });
                } else {
                    all_quota_exhausted = false;
                }
            }
            computers.push(WorkloadComputerCapacity {
                computer_id: c.computer_id.clone(),
                display_name: c.display_name.clone(),
                platform: c.platform.clone(),
                route_kind: c.route_kind.clone(),
                is_local: c.is_local,
                online: c.online,
                status: c.status.clone(),
                auto_eligible: c.auto_eligible,
                max_concurrent_jobs: c.max_concurrent_jobs,
                active_jobs: c.active_jobs,
                ready_accounts: c.accounts.len() as i64,
                isolated_ready_accounts: c.accounts.iter().filter(|a| a.supports_isolation).count()
                    as i64,
                budget_blocked: all_budget_blocked && first_budget_reason.is_some(),
                budget_reason: first_budget_reason,
                quota_exhausted: all_quota_exhausted && first_quota_reason.is_some(),
                quota_reason: first_quota_reason,
            });
        }

        let sql = format!(
            "SELECT {WORKLOAD_ITEM_COLS} FROM workload_queue_items ORDER BY created_at DESC, rowid DESC LIMIT 80"
        );
        let mut stmt = conn
            .prepare(&sql)
            .map_err(|e| format!("Failed to prepare workload queue query: {e}"))?;
        let items = stmt
            .query_map([], map_workload_item)
            .map_err(|e| format!("Failed to load workload queue items: {e}"))?
            .collect::<Result<Vec<_>, _>>()
            .map_err(|e| format!("Failed to read workload queue items: {e}"))?;

        Ok(WorkloadOverview {
            auto_distribute_enabled: id.auto_distribute_enabled,
            computers,
            items,
        })
    }

    pub fn enqueue_and_place_workload_task(
        &self,
        secrets: &SecretStore,
        input: &EnqueueWorkloadTaskInput,
        online_peers: &HashSet<String>,
        now_ms_val: i64,
    ) -> Result<WorkloadQueueItem, String> {
        let clean_prompt = sanitize_short(&input.prompt_text, MAX_PROMPT_CHARS);
        if clean_prompt.is_empty() {
            return Err("Task prompt cannot be empty.".into());
        }
        let id_info = self.ensure_local_device_identity(secrets)?;
        let minion = self.get_minion(&input.minion_id)?;
        let workspace_prot = self.workspace_requires_knowledge_isolation().unwrap_or(false);
        let requires_prot = input.requires_protected_knowledge.unwrap_or(workspace_prot);

        let clean_idem = input
            .idempotency_key
            .as_deref()
            .map(str::trim)
            .filter(|s| !s.is_empty())
            .map(|s| s.chars().take(128).collect::<String>());

        let conn = self.lock_conn()?;

        // Idempotency guard: never create a duplicate workload item for the same key!
        if let Some(ref idem) = clean_idem {
            let sql = format!(
                "SELECT {WORKLOAD_ITEM_COLS} FROM workload_queue_items WHERE idempotency_key = ?1"
            );
            if let Some(existing) = conn
                .query_row(&sql, params![idem], map_workload_item)
                .optional()
                .map_err(|e| format!("Failed to check workload idempotency: {e}"))?
            {
                return Ok(existing);
            }
        }

        // Verify host permissions when bot requests browser or Connected App
        if input.requires_browser {
            let access: Option<String> = conn
                .query_row(
                    "SELECT access_mode FROM minion_browser_settings WHERE minion_id = ?1",
                    params![minion.id],
                    |r| r.get(0),
                )
                .optional()
                .unwrap_or(None);
            if matches!(access.as_deref(), None | Some("off")) {
                // Record clearly as blocked instead of bypassing bot browser permissions!
                let id = new_workload_id("wl")?;
                let reason = format!(
                    "{} does not have Browser access enabled — blocked before execution.",
                    minion.name
                );
                let item = insert_workload_item(
                    &conn,
                    NewWorkloadRow {
                        id,
                        idempotency_key: clean_idem,
                        minion_id: minion.id,
                        minion_name: minion.name,
                        thread_id: input.thread_id.clone(),
                        prompt_text: clean_prompt,
                        has_side_effect_risk: input.has_side_effect_risk,
                        requires_browser: true,
                        requires_connected_app_id: input.requires_connected_app_id.clone(),
                        requires_protected_knowledge: requires_prot,
                        placement_mode: minion.computer_assignment_mode.clone(),
                        pinned_computer_id: minion.assigned_computer_id.clone(),
                        selected_computer_id: None,
                        selected_computer_name: String::new(),
                        selected_account_id: None,
                        selected_provider_id: None,
                        selected_model_id: None,
                        status: "blocked".to_string(),
                        decision_reason: reason,
                        excluded_candidates: Vec::new(),
                        single_executor_lease_id: None,
                        now: now_ms_val,
                    },
                )?;
                return Ok(item);
            }
        }
        if let Some(ref app_id) = input.requires_connected_app_id {
            if !app_id.trim().is_empty() {
                let perm: Option<String> = conn
                    .query_row(
                        "SELECT access_mode FROM minion_app_permissions
                         WHERE minion_id = ?1 AND app_id = ?2",
                        params![minion.id, app_id.trim()],
                        |r| r.get(0),
                    )
                    .optional()
                    .unwrap_or(None);
                if perm.is_none() {
                    let id = new_workload_id("wl")?;
                    let reason = format!(
                        "{} does not have permission to use that Connected App — blocked before execution.",
                        minion.name
                    );
                    let item = insert_workload_item(
                        &conn,
                        NewWorkloadRow {
                            id,
                            idempotency_key: clean_idem,
                            minion_id: minion.id,
                            minion_name: minion.name,
                            thread_id: input.thread_id.clone(),
                            prompt_text: clean_prompt,
                            has_side_effect_risk: input.has_side_effect_risk,
                            requires_browser: input.requires_browser,
                            requires_connected_app_id: input.requires_connected_app_id.clone(),
                            requires_protected_knowledge: requires_prot,
                            placement_mode: minion.computer_assignment_mode.clone(),
                            pinned_computer_id: minion.assigned_computer_id.clone(),
                            selected_computer_id: None,
                            selected_computer_name: String::new(),
                            selected_account_id: None,
                            selected_provider_id: None,
                            selected_model_id: None,
                            status: "blocked".to_string(),
                            decision_reason: reason,
                            excluded_candidates: Vec::new(),
                            single_executor_lease_id: None,
                            now: now_ms_val,
                        },
                    )?;
                    return Ok(item);
                }
            }
        }

        let effective_online: HashSet<String> = if let Some(ref list) = input.online_computer_ids {
            list.iter().cloned().collect()
        } else {
            online_peers.clone()
        };

        let budgets = list_usage_budgets_with_conn(&conn, now_ms_val).unwrap_or_default();
        let candidates = build_machine_candidates(
            &conn,
            &id_info.display_name,
            &id_info.platform,
            id_info.max_concurrent_jobs,
            &effective_online,
        )?;

        let placement_mode = if minion.computer_assignment_mode == "auto" {
            "auto".to_string()
        } else {
            "pinned".to_string()
        };
        let pinned_target_id = if placement_mode == "pinned" {
            Some(
                minion
                    .assigned_computer_id
                    .clone()
                    .unwrap_or_else(|| LOCAL_COMPUTER_ID.to_string()),
            )
        } else {
            None
        };

        let mut excluded: Vec<ExcludedCandidate> = Vec::new();
        let mut eligible_evals: Vec<MachineEvaluation> = Vec::new();

        if placement_mode == "pinned" {
            let target_id = pinned_target_id
                .as_deref()
                .unwrap_or(LOCAL_COMPUTER_ID);
            let mut found_target = false;
            for c in &candidates {
                if c.computer_id != target_id {
                    excluded.push(ExcludedCandidate {
                        computer_id: c.computer_id.clone(),
                        computer_name: c.display_name.clone(),
                        reason: format!(
                            "{} is pinned to a specific computer and never moves automatically.",
                            minion.name
                        ),
                    });
                    continue;
                }
                found_target = true;
                match evaluate_machine_for_task(
                    c,
                    &minion.id,
                    input.requires_browser,
                    input.requires_connected_app_id.as_deref(),
                    requires_prot,
                    minion.remote_account_id.as_deref(),
                    &budgets,
                    false,
                ) {
                    Ok(ev) => eligible_evals.push(ev),
                    Err(reason) => excluded.push(ExcludedCandidate {
                        computer_id: c.computer_id.clone(),
                        computer_name: c.display_name.clone(),
                        reason,
                    }),
                }
            }
            if !found_target {
                excluded.push(ExcludedCandidate {
                    computer_id: target_id.to_string(),
                    computer_name: target_id.to_string(),
                    reason: "Pinned computer is no longer paired.".to_string(),
                });
            }
        } else if !id_info.auto_distribute_enabled {
            // Auto-assigned bot, but workspace auto-distribution is OFF -> evaluate local only!
            for c in &candidates {
                if !c.is_local {
                    excluded.push(ExcludedCandidate {
                        computer_id: c.computer_id.clone(),
                        computer_name: c.display_name.clone(),
                        reason: "Automatic workload distribution is turned off.".to_string(),
                    });
                    continue;
                }
                match evaluate_machine_for_task(
                    c,
                    &minion.id,
                    input.requires_browser,
                    input.requires_connected_app_id.as_deref(),
                    requires_prot,
                    None,
                    &budgets,
                    false,
                ) {
                    Ok(ev) => eligible_evals.push(ev),
                    Err(reason) => excluded.push(ExcludedCandidate {
                        computer_id: c.computer_id.clone(),
                        computer_name: c.display_name.clone(),
                        reason,
                    }),
                }
            }
        } else {
            // Auto mode + automatic workload distribution ON -> evaluate ALL machines!
            for c in &candidates {
                match evaluate_machine_for_task(
                    c,
                    &minion.id,
                    input.requires_browser,
                    input.requires_connected_app_id.as_deref(),
                    requires_prot,
                    None,
                    &budgets,
                    true,
                ) {
                    Ok(ev) => eligible_evals.push(ev),
                    Err(reason) => excluded.push(ExcludedCandidate {
                        computer_id: c.computer_id.clone(),
                        computer_name: c.display_name.clone(),
                        reason,
                    }),
                }
            }
        }

        let item_id = new_workload_id("wl")?;
        if let Some(chosen) = pick_best_machine(eligible_evals) {
            if chosen.has_free_slot {
                let lease_id = new_workload_id("lease")?;
                let reason = if placement_mode == "pinned" {
                    format!(
                        "Pinned to {} ({}/{} active · {}).",
                        chosen.display_name,
                        chosen.active_jobs + 1,
                        chosen.max_concurrent_jobs,
                        chosen.account.name
                    )
                } else {
                    format!(
                        "Auto-balanced to {} ({}/{} active · {}, within budget).",
                        chosen.display_name,
                        chosen.active_jobs + 1,
                        chosen.max_concurrent_jobs,
                        chosen.account.name
                    )
                };
                return insert_workload_item(
                    &conn,
                    NewWorkloadRow {
                        id: item_id,
                        idempotency_key: clean_idem,
                        minion_id: minion.id,
                        minion_name: minion.name,
                        thread_id: input.thread_id.clone(),
                        prompt_text: clean_prompt,
                        has_side_effect_risk: input.has_side_effect_risk,
                        requires_browser: input.requires_browser,
                        requires_connected_app_id: input.requires_connected_app_id.clone(),
                        requires_protected_knowledge: requires_prot,
                        placement_mode,
                        pinned_computer_id: pinned_target_id,
                        selected_computer_id: Some(chosen.computer_id),
                        selected_computer_name: chosen.display_name,
                        selected_account_id: Some(chosen.account.account_id),
                        selected_provider_id: Some(chosen.account.provider_id),
                        selected_model_id: chosen.account.default_model,
                        status: "running".to_string(),
                        decision_reason: reason,
                        excluded_candidates: excluded,
                        single_executor_lease_id: Some(lease_id),
                        now: now_ms_val,
                    },
                );
            } else {
                let reason = format!(
                    "Queued for {} ({}/{} slots busy — waiting for next free slot).",
                    chosen.display_name, chosen.active_jobs, chosen.max_concurrent_jobs
                );
                return insert_workload_item(
                    &conn,
                    NewWorkloadRow {
                        id: item_id,
                        idempotency_key: clean_idem,
                        minion_id: minion.id,
                        minion_name: minion.name,
                        thread_id: input.thread_id.clone(),
                        prompt_text: clean_prompt,
                        has_side_effect_risk: input.has_side_effect_risk,
                        requires_browser: input.requires_browser,
                        requires_connected_app_id: input.requires_connected_app_id.clone(),
                        requires_protected_knowledge: requires_prot,
                        placement_mode,
                        pinned_computer_id: pinned_target_id,
                        selected_computer_id: Some(chosen.computer_id),
                        selected_computer_name: chosen.display_name,
                        selected_account_id: Some(chosen.account.account_id),
                        selected_provider_id: Some(chosen.account.provider_id),
                        selected_model_id: chosen.account.default_model,
                        status: "queued".to_string(),
                        decision_reason: reason,
                        excluded_candidates: excluded,
                        single_executor_lease_id: None,
                        now: now_ms_val,
                    },
                );
            }
        }

        // No eligible machine -> distinguish pinned offline vs blocked (budget/permission/isolation)
        let pinned_offline = placement_mode == "pinned"
            && pinned_target_id.as_deref().is_some_and(|tid| {
                excluded
                    .iter()
                    .any(|ex| ex.computer_id == tid && ex.reason.to_ascii_lowercase().contains("offline"))
            });
        let status = if pinned_offline {
            "paused_offline"
        } else {
            "blocked"
        };
        let reason = if pinned_offline {
            let target_name = excluded
                .iter()
                .find(|ex| Some(ex.computer_id.as_str()) == pinned_target_id.as_deref())
                .map(|ex| ex.computer_name.as_str())
                .unwrap_or("Pinned computer");
            format!(
                "Pinned to {target_name}, which is offline — pinned bots never move to another computer."
            )
        } else if let Some(first) = excluded.first() {
            format!("No eligible computer available: {}", first.reason)
        } else {
            "No eligible computer available right now.".to_string()
        };

        insert_workload_item(
            &conn,
            NewWorkloadRow {
                id: item_id,
                idempotency_key: clean_idem,
                minion_id: minion.id,
                minion_name: minion.name,
                thread_id: input.thread_id.clone(),
                prompt_text: clean_prompt,
                has_side_effect_risk: input.has_side_effect_risk,
                requires_browser: input.requires_browser,
                requires_connected_app_id: input.requires_connected_app_id.clone(),
                requires_protected_knowledge: requires_prot,
                placement_mode,
                pinned_computer_id: pinned_target_id,
                selected_computer_id: None,
                selected_computer_name: String::new(),
                selected_account_id: None,
                selected_provider_id: None,
                selected_model_id: None,
                status: status.to_string(),
                decision_reason: reason,
                excluded_candidates: excluded,
                single_executor_lease_id: None,
                now: now_ms_val,
            },
        )
    }

    pub fn complete_workload_item(
        &self,
        item_id: &str,
        status: &str,
        note: Option<&str>,
    ) -> Result<WorkloadQueueItem, String> {
        let clean_status = match status.trim() {
            "completed" => "completed",
            "stopped" => "stopped",
            _ => return Err("Completion status must be 'completed' or 'stopped'.".into()),
        };
        let now = now_ms();
        let conn = self.lock_conn()?;
        let sql = format!("SELECT {WORKLOAD_ITEM_COLS} FROM workload_queue_items WHERE id = ?1");
        let existing = conn
            .query_row(&sql, params![item_id.trim()], map_workload_item)
            .optional()
            .map_err(|e| format!("Failed to load workload item: {e}"))?
            .ok_or_else(|| "Workload item was not found.".to_string())?;
        let next_reason = note
            .map(str::trim)
            .filter(|s| !s.is_empty())
            .map(|s| sanitize_short(s, MAX_REASON_CHARS))
            .unwrap_or_else(|| existing.decision_reason.clone());
        conn.execute(
            "UPDATE workload_queue_items
             SET status = ?1, decision_reason = ?2, updated_at = ?3, completed_at = ?3
             WHERE id = ?4",
            params![clean_status, next_reason, now, existing.id],
        )
        .map_err(|e| format!("Failed to update workload item status: {e}"))?;
        conn.query_row(&sql, params![existing.id], map_workload_item)
            .map_err(|e| format!("Failed to reload workload item: {e}"))
    }

    /// Handles a computer going offline cleanly:
    /// - In-flight tasks with `has_side_effect_risk = true` (Auto OR Pinned) move immediately to
    ///   `needs_review` and NEVER auto-reassign to another machine (preventing repeated actions).
    /// - Pinned tasks without side-effect risk move to `paused_offline` and NEVER move machines.
    /// - Auto tasks that are pre-dispatch (`queued`) or read-only (`has_side_effect_risk = false`)
    ///   re-evaluate against remaining online eligible machines and reassign only if a valid host
    ///   exists that passes all permission, isolation, budget, and capacity rules.
    pub fn handle_computer_offline(
        &self,
        secrets: &SecretStore,
        offline_computer_id: &str,
        remaining_online_peers: &HashSet<String>,
        now_ms_val: i64,
    ) -> Result<HandleComputerOfflineOutcome, String> {
        let clean_off = offline_computer_id.trim();
        if clean_off.is_empty() {
            return Err("Offline computer id is required.".into());
        }
        let id_info = self.ensure_local_device_identity(secrets)?;
        let mut online_set = remaining_online_peers.clone();
        online_set.remove(clean_off);

        let conn = self.lock_conn()?;
        let sql = format!(
            "SELECT {WORKLOAD_ITEM_COLS} FROM workload_queue_items
             WHERE selected_computer_id = ?1 AND status IN ('queued', 'assigned', 'running')
             ORDER BY created_at ASC"
        );
        let mut stmt = conn
            .prepare(&sql)
            .map_err(|e| format!("Failed to load affected workload items: {e}"))?;
        let affected = stmt
            .query_map(params![clean_off], map_workload_item)
            .map_err(|e| format!("Failed to map affected workload items: {e}"))?
            .collect::<Result<Vec<_>, _>>()
            .map_err(|e| format!("Failed to read affected workload items: {e}"))?;
        drop(stmt);

        let budgets = list_usage_budgets_with_conn(&conn, now_ms_val).unwrap_or_default();
        let mut reassigned_items = Vec::new();
        let mut paused_pinned_items = Vec::new();
        let mut needs_review_items = Vec::new();

        for item in affected {
            let in_flight = matches!(item.status.as_str(), "assigned" | "running");
            // CRITICAL SAFETY BOUNDARY: never reassign or repeat an in-flight side-effecting task!
            if in_flight && item.has_side_effect_risk {
                let reason = format!(
                    "{} went offline while a side-effecting task was in flight. Outcome is uncertain — M Bots will not repeat or move this action automatically. Verify outcome when {} returns.",
                    item.selected_computer_name, item.selected_computer_name
                );
                conn.execute(
                    "UPDATE workload_queue_items
                     SET status = 'needs_review', decision_reason = ?1, updated_at = ?2
                     WHERE id = ?3",
                    params![reason, now_ms_val, item.id],
                )
                .map_err(|e| format!("Failed to mark uncertain item needs_review: {e}"))?;
                let reloaded = conn
                    .query_row(
                        &format!("SELECT {WORKLOAD_ITEM_COLS} FROM workload_queue_items WHERE id = ?1"),
                        params![item.id],
                        map_workload_item,
                    )
                    .map_err(|e| format!("Failed to reload uncertain item: {e}"))?;
                needs_review_items.push(reloaded);
                continue;
            }

            // CRITICAL PINNED BOUNDARY: pinned bots NEVER jump computers!
            if item.placement_mode == "pinned" {
                let reason = format!(
                    "Pinned to {}, which went offline — waiting for {} to return instead of moving to another computer.",
                    item.selected_computer_name, item.selected_computer_name
                );
                conn.execute(
                    "UPDATE workload_queue_items
                     SET status = 'paused_offline', decision_reason = ?1, updated_at = ?2
                     WHERE id = ?3",
                    params![reason, now_ms_val, item.id],
                )
                .map_err(|e| format!("Failed to pause pinned item: {e}"))?;
                let reloaded = conn
                    .query_row(
                        &format!("SELECT {WORKLOAD_ITEM_COLS} FROM workload_queue_items WHERE id = ?1"),
                        params![item.id],
                        map_workload_item,
                    )
                    .map_err(|e| format!("Failed to reload paused pinned item: {e}"))?;
                paused_pinned_items.push(reloaded);
                continue;
            }

            // Auto read-only or pre-dispatch queued task -> safe to re-place on another online eligible host!
            let candidates = build_machine_candidates(
                &conn,
                &id_info.display_name,
                &id_info.platform,
                id_info.max_concurrent_jobs,
                &online_set,
            )?;
            let mut excluded = Vec::new();
            let mut eligible = Vec::new();
            for c in &candidates {
                if c.computer_id == clean_off {
                    excluded.push(ExcludedCandidate {
                        computer_id: c.computer_id.clone(),
                        computer_name: c.display_name.clone(),
                        reason: format!("{} went offline.", c.display_name),
                    });
                    continue;
                }
                match evaluate_machine_for_task(
                    c,
                    &item.minion_id,
                    item.requires_browser,
                    item.requires_connected_app_id.as_deref(),
                    item.requires_protected_knowledge,
                    None,
                    &budgets,
                    id_info.auto_distribute_enabled,
                ) {
                    Ok(ev) => eligible.push(ev),
                    Err(reason) => excluded.push(ExcludedCandidate {
                        computer_id: c.computer_id.clone(),
                        computer_name: c.display_name.clone(),
                        reason,
                    }),
                }
            }
            let excluded_json =
                serde_json::to_string(&excluded).unwrap_or_else(|_| "[]".to_string());
            if let Some(chosen) = pick_best_machine(eligible) {
                let next_status = if chosen.has_free_slot {
                    "running"
                } else {
                    "queued"
                };
                let lease_id = if chosen.has_free_slot {
                    Some(new_workload_id("lease")?)
                } else {
                    None
                };
                let reason = format!(
                    "Moved from offline {} to {} ({}/{} active · {}, read-only/pre-start safe).",
                    item.selected_computer_name,
                    chosen.display_name,
                    chosen.active_jobs + if chosen.has_free_slot { 1 } else { 0 },
                    chosen.max_concurrent_jobs,
                    chosen.account.name
                );
                conn.execute(
                    "UPDATE workload_queue_items
                     SET selected_computer_id = ?1, selected_computer_name = ?2,
                         selected_account_id = ?3, selected_provider_id = ?4,
                         selected_model_id = ?5, status = ?6, decision_reason = ?7,
                         excluded_candidates_json = ?8, single_executor_lease_id = ?9,
                         attempt_count = attempt_count + 1, reassigned_from_computer_id = ?10,
                         updated_at = ?11
                     WHERE id = ?12",
                    params![
                        chosen.computer_id,
                        chosen.display_name,
                        chosen.account.account_id,
                        chosen.account.provider_id,
                        chosen.account.default_model,
                        next_status,
                        reason,
                        excluded_json,
                        lease_id,
                        clean_off,
                        now_ms_val,
                        item.id
                    ],
                )
                .map_err(|e| format!("Failed to reassign auto workload item: {e}"))?;
                let reloaded = conn
                    .query_row(
                        &format!("SELECT {WORKLOAD_ITEM_COLS} FROM workload_queue_items WHERE id = ?1"),
                        params![item.id],
                        map_workload_item,
                    )
                    .map_err(|e| format!("Failed to reload reassigned item: {e}"))?;
                reassigned_items.push(reloaded);
            } else {
                let reason = format!(
                    "{} went offline and no other eligible computer is available right now.",
                    item.selected_computer_name
                );
                conn.execute(
                    "UPDATE workload_queue_items
                     SET status = 'paused_offline', decision_reason = ?1,
                         excluded_candidates_json = ?2, single_executor_lease_id = NULL,
                         updated_at = ?3
                     WHERE id = ?4",
                    params![reason, excluded_json, now_ms_val, item.id],
                )
                .map_err(|e| format!("Failed to pause auto item without fallback host: {e}"))?;
                let reloaded = conn
                    .query_row(
                        &format!("SELECT {WORKLOAD_ITEM_COLS} FROM workload_queue_items WHERE id = ?1"),
                        params![item.id],
                        map_workload_item,
                    )
                    .map_err(|e| format!("Failed to reload paused auto item: {e}"))?;
                paused_pinned_items.push(reloaded);
            }
        }

        Ok(HandleComputerOfflineOutcome {
            computer_id: clean_off.to_string(),
            reassigned_items,
            paused_pinned_items,
            needs_review_items,
        })
    }

    pub fn resolve_workload_needs_review(
        &self,
        secrets: &SecretStore,
        input: &ResolveWorkloadOutcomeInput,
        online_peers: &HashSet<String>,
        now_ms_val: i64,
    ) -> Result<WorkloadQueueItem, String> {
        let id_info = self.ensure_local_device_identity(secrets)?;
        let conn = self.lock_conn()?;
        let sql = format!("SELECT {WORKLOAD_ITEM_COLS} FROM workload_queue_items WHERE id = ?1");
        let item = conn
            .query_row(&sql, params![input.item_id.trim()], map_workload_item)
            .optional()
            .map_err(|e| format!("Failed to load workload item: {e}"))?
            .ok_or_else(|| "Workload item was not found.".to_string())?;
        if item.status != "needs_review" {
            return Err("Only items marked 'Needs review' can be resolved here.".into());
        }
        let clean_note = input
            .note
            .as_deref()
            .map(str::trim)
            .filter(|s| !s.is_empty())
            .map(|s| sanitize_short(s, MAX_REASON_CHARS));

        match input.outcome.trim() {
            "completed" => {
                let reason = clean_note.unwrap_or_else(|| {
                    "Owner verified the action already completed on the original computer — closed without repeating.".to_string()
                });
                conn.execute(
                    "UPDATE workload_queue_items
                     SET status = 'completed', decision_reason = ?1, updated_at = ?2, completed_at = ?2
                     WHERE id = ?3",
                    params![reason, now_ms_val, item.id],
                )
                .map_err(|e| format!("Failed to resolve needs_review as completed: {e}"))?;
            }
            "stopped" => {
                let reason = clean_note.unwrap_or_else(|| {
                    "Owner stopped uncertain task to avoid repeating an action.".to_string()
                });
                conn.execute(
                    "UPDATE workload_queue_items
                     SET status = 'stopped', decision_reason = ?1, updated_at = ?2, completed_at = ?2
                     WHERE id = ?3",
                    params![reason, now_ms_val, item.id],
                )
                .map_err(|e| format!("Failed to resolve needs_review as stopped: {e}"))?;
            }
            "verified_not_started_requeue" => {
                let effective_online: HashSet<String> =
                    if let Some(ref list) = input.online_computer_ids {
                        list.iter().cloned().collect()
                    } else {
                        online_peers.clone()
                    };
                let budgets = list_usage_budgets_with_conn(&conn, now_ms_val).unwrap_or_default();
                let candidates = build_machine_candidates(
                    &conn,
                    &id_info.display_name,
                    &id_info.platform,
                    id_info.max_concurrent_jobs,
                    &effective_online,
                )?;
                let mut eligible = Vec::new();
                for c in &candidates {
                    if item.placement_mode == "pinned"
                        && Some(c.computer_id.as_str()) != item.pinned_computer_id.as_deref()
                    {
                        continue;
                    }
                    if let Ok(ev) = evaluate_machine_for_task(
                        c,
                        &item.minion_id,
                        item.requires_browser,
                        item.requires_connected_app_id.as_deref(),
                        item.requires_protected_knowledge,
                        None,
                        &budgets,
                        item.placement_mode == "auto" && id_info.auto_distribute_enabled,
                    ) {
                        eligible.push(ev);
                    }
                }
                let chosen = pick_best_machine(eligible).ok_or_else(|| {
                    "No eligible online computer is available to run this verified task right now."
                        .to_string()
                })?;
                let lease_id = new_workload_id("lease")?;
                let reason = clean_note.unwrap_or_else(|| {
                    format!(
                        "Verified original computer never executed action; dispatched once to {} ({}).",
                        chosen.display_name, chosen.account.name
                    )
                });
                conn.execute(
                    "UPDATE workload_queue_items
                     SET selected_computer_id = ?1, selected_computer_name = ?2,
                         selected_account_id = ?3, selected_provider_id = ?4,
                         selected_model_id = ?5, status = 'running', decision_reason = ?6,
                         single_executor_lease_id = ?7, attempt_count = attempt_count + 1,
                         reassigned_from_computer_id = ?8, updated_at = ?9
                     WHERE id = ?10",
                    params![
                        chosen.computer_id,
                        chosen.display_name,
                        chosen.account.account_id,
                        chosen.account.provider_id,
                        chosen.account.default_model,
                        reason,
                        lease_id,
                        item.selected_computer_id,
                        now_ms_val,
                        item.id
                    ],
                )
                .map_err(|e| format!("Failed to requeue verified item: {e}"))?;
            }
            _ => {
                return Err(
                    "Outcome must be 'completed', 'stopped', or 'verified_not_started_requeue'."
                        .into(),
                );
            }
        }

        conn.query_row(&sql, params![item.id], map_workload_item)
            .map_err(|e| format!("Failed to reload resolved workload item: {e}"))
    }
}

struct NewWorkloadRow {
    id: String,
    idempotency_key: Option<String>,
    minion_id: String,
    minion_name: String,
    thread_id: Option<String>,
    prompt_text: String,
    has_side_effect_risk: bool,
    requires_browser: bool,
    requires_connected_app_id: Option<String>,
    requires_protected_knowledge: bool,
    placement_mode: String,
    pinned_computer_id: Option<String>,
    selected_computer_id: Option<String>,
    selected_computer_name: String,
    selected_account_id: Option<String>,
    selected_provider_id: Option<String>,
    selected_model_id: Option<String>,
    status: String,
    decision_reason: String,
    excluded_candidates: Vec<ExcludedCandidate>,
    single_executor_lease_id: Option<String>,
    now: i64,
}

fn insert_workload_item(
    conn: &Connection,
    row: NewWorkloadRow,
) -> Result<WorkloadQueueItem, String> {
    let excluded_json =
        serde_json::to_string(&row.excluded_candidates).unwrap_or_else(|_| "[]".to_string());
    conn.execute(
        "INSERT INTO workload_queue_items (
            id, idempotency_key, minion_id, minion_name_snapshot, thread_id, prompt_text,
            has_side_effect_risk, requires_browser, requires_connected_app_id,
            requires_protected_knowledge, placement_mode, pinned_computer_id,
            selected_computer_id, selected_computer_name, selected_account_id,
            selected_provider_id, selected_model_id, remote_job_id, status, decision_reason,
            excluded_candidates_json, single_executor_lease_id, attempt_count,
            reassigned_from_computer_id, created_at, updated_at, completed_at
         ) VALUES (
            ?1, ?2, ?3, ?4, ?5, ?6,
            ?7, ?8, ?9,
            ?10, ?11, ?12,
            ?13, ?14, ?15,
            ?16, ?17, NULL, ?18, ?19,
            ?20, ?21, 1,
            NULL, ?22, ?22, NULL
         )",
        params![
            row.id,
            row.idempotency_key,
            row.minion_id,
            row.minion_name,
            row.thread_id,
            row.prompt_text,
            if row.has_side_effect_risk { 1 } else { 0 },
            if row.requires_browser { 1 } else { 0 },
            row.requires_connected_app_id,
            if row.requires_protected_knowledge { 1 } else { 0 },
            row.placement_mode,
            row.pinned_computer_id,
            row.selected_computer_id,
            row.selected_computer_name,
            row.selected_account_id,
            row.selected_provider_id,
            row.selected_model_id,
            row.status,
            sanitize_short(&row.decision_reason, MAX_REASON_CHARS),
            excluded_json,
            row.single_executor_lease_id,
            row.now,
        ],
    )
    .map_err(|e| format!("Failed to persist workload queue item: {e}"))?;

    let sql = format!("SELECT {WORKLOAD_ITEM_COLS} FROM workload_queue_items WHERE id = ?1");
    conn.query_row(&sql, params![row.id], map_workload_item)
        .map_err(|e| format!("Failed to read persisted workload item: {e}"))
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::db::NewUsageRecord;
    use crate::remote_jobs::{SyncedWorkerCapabilitiesInput, WorkerAccountAnnouncement};
    use crate::usage_dashboard::BudgetInput;

    #[test]
    fn b19_auto_distribute_across_two_machines_offline_failover_pinned_permissions_budgets_and_no_duplicate_uncertain_action(
    ) {
        let dir = tempfile::tempdir().unwrap();
        let db = Database::open(&dir.path().join("b19.db")).unwrap();
        let secrets = SecretStore::new(dir.path().to_path_buf());
        let _local_id = db.ensure_local_device_identity(&secrets).unwrap();
        let now = now_ms();

        // Seed two bots: Auto-assigned Bramble + Pinned-to-Machine-B Mochi
        let (auto_bot_id, pinned_bot_id, auto_thr, pinned_thr) = {
            let conn = db.lock_conn().unwrap();
            conn.execute(
                "INSERT INTO minions (id, name, role_id, character_id, palette_id, folder, permission_level, computer_assignment_mode, created_at, updated_at)
                 VALUES ('bot-auto', 'Bramble', 'sales', 'bramble', 'sky', 'bramble', 'ask', 'auto', ?1, ?1)",
                params![now],
            ).unwrap();
            conn.execute(
                "INSERT INTO threads (id, minion_id, title, is_main, created_at, updated_at)
                 VALUES ('thr-auto', 'bot-auto', 'Main chat', 1, ?1, ?1)",
                params![now],
            ).unwrap();
            conn.execute(
                "INSERT INTO minions (id, name, role_id, character_id, palette_id, folder, permission_level, computer_assignment_mode, assigned_computer_id, created_at, updated_at)
                 VALUES ('bot-pinned', 'Mochi', 'ops', 'mochi', 'mint', 'mochi', 'ask', 'pinned', 'dev-linux-b', ?1, ?1)",
                params![now],
            ).unwrap();
            conn.execute(
                "INSERT INTO threads (id, minion_id, title, is_main, created_at, updated_at)
                 VALUES ('thr-pinned', 'bot-pinned', 'Main chat', 1, ?1, ?1)",
                params![now],
            ).unwrap();
            // Pair Machine B (`dev-linux-b`) and Machine C (`dev-win-c`, non-isolated Codex only)
            conn.execute(
                "INSERT INTO paired_computers
                 (device_id, relation, display_name, platform, fingerprint, scope, route_kind,
                  last_endpoint, auth_token_hash, status, paired_at, last_seen_at, revoked_at, revoked_reason, auto_eligible, max_concurrent_jobs)
                 VALUES
                  ('dev-linux-b', 'peer_client', 'Studio Linux', 'linux', 'E7C4-88A1-3F20-9B55',
                   'workspace_read_write', 'tailscale', '100.64.0.10:48162', 'h-b', 'paired', ?1, ?1, NULL, '', 1, 2),
                  ('dev-win-c', 'peer_client', 'Lab Desktop', 'windows', 'C112-44A9-0011-88FF',
                   'workspace_read_write', 'lan', '192.168.1.70:48160', 'h-c', 'paired', ?1, ?1, NULL, '', 1, 2)",
                params![now],
            ).unwrap();
            // Local machine (`local`) gets an isolated Claude account (`sys-claude`) only
            conn.execute(
                "UPDATE provider_accounts SET enabled = 0 WHERE computer_id = 'local' AND id != 'sys-claude'",
                [],
            ).unwrap();
            conn.execute(
                "INSERT OR REPLACE INTO provider_accounts
                 (id, computer_id, provider_id, name, profile_kind, profile_slug, default_model, enabled, auto_eligible, created_at, updated_at)
                 VALUES ('sys-claude', 'local', 'claude', 'Claude · Local', 'system', 'sys-claude', 'sonnet', 1, 1, ?1, ?1)",
                params![now],
            ).unwrap();
            // Give Bramble browser access on local host
            conn.execute(
                "INSERT INTO minion_browser_settings (minion_id, access_mode, updated_at)
                 VALUES ('bot-auto', 'interactive', ?1)",
                params![now],
            ).unwrap();
            (
                "bot-auto".to_string(),
                "bot-pinned".to_string(),
                "thr-auto".to_string(),
                "thr-pinned".to_string(),
            )
        };

        // Sync read-only capabilities for Machine B (isolated Claude) and Machine C (Codex only)
        db.upsert_remote_computer_capabilities(
            "dev-linux-b",
            &SyncedWorkerCapabilitiesInput {
                accounts: vec![WorkerAccountAnnouncement {
                    account_id: "claude-linux-b".into(),
                    provider_id: "claude".into(),
                    name: "Claude · Studio Linux".into(),
                    state: "ready".into(),
                    default_model: Some("sonnet".into()),
                    models: vec!["sonnet".into()],
                    account_fingerprint: None,
                    auto_eligible: Some(true),
                }],
                quota_snapshots: vec![],
            },
        )
        .unwrap();
        db.upsert_remote_computer_capabilities(
            "dev-win-c",
            &SyncedWorkerCapabilitiesInput {
                accounts: vec![WorkerAccountAnnouncement {
                    account_id: "codex-win-c".into(),
                    provider_id: "codex".into(),
                    name: "Codex · Lab Desktop".into(),
                    state: "ready".into(),
                    default_model: Some("gpt-5".into()),
                    models: vec!["gpt-5".into()],
                    account_fingerprint: None,
                    auto_eligible: Some(true),
                }],
                quota_snapshots: vec![],
            },
        )
        .unwrap();

        // Default OFF check: auto_distribute_enabled starts false
        let initial_ov = db
            .get_workload_overview(&secrets, &HashSet::from(["dev-linux-b".to_string()]), now)
            .unwrap();
        assert!(!initial_ov.auto_distribute_enabled);

        // Turn ON automatic workload distribution
        assert!(db.set_auto_distribute_enabled(&secrets, true).unwrap());
        let two_machines: HashSet<String> = HashSet::from(["dev-linux-b".to_string()]);

        // 1. Distribute 4 independent tasks evenly across the two eligible machines (`local` and `dev-linux-b`)!
        let mut placements = Vec::new();
        for idx in 1..=4 {
            let item = db
                .enqueue_and_place_workload_task(
                    &secrets,
                    &EnqueueWorkloadTaskInput {
                        minion_id: auto_bot_id.clone(),
                        thread_id: Some(auto_thr.clone()),
                        prompt_text: format!("Independent research task #{idx}"),
                        idempotency_key: Some(format!("idem-task-{idx}")),
                        has_side_effect_risk: idx == 2, // Make task #2 on Machine B side-effecting!
                        requires_browser: false,
                        requires_connected_app_id: None,
                        requires_protected_knowledge: Some(false),
                        online_computer_ids: None,
                    },
                    &two_machines,
                    now + idx * 10,
                )
                .unwrap();
            assert_eq!(item.status, "running");
            assert!(item.single_executor_lease_id.is_some());
            placements.push(item);
        }
        // Idempotent duplicate returns exact same item without double-dispatching
        let dup = db
            .enqueue_and_place_workload_task(
                &secrets,
                &EnqueueWorkloadTaskInput {
                    minion_id: auto_bot_id.clone(),
                    thread_id: Some(auto_thr.clone()),
                    prompt_text: "Independent research task #1".into(),
                    idempotency_key: Some("idem-task-1".into()),
                    has_side_effect_risk: false,
                    requires_browser: false,
                    requires_connected_app_id: None,
                    requires_protected_knowledge: Some(false),
                    online_computer_ids: None,
                },
                &two_machines,
                now + 50,
            )
            .unwrap();
        assert_eq!(dup.id, placements[0].id);

        let local_count = placements
            .iter()
            .filter(|i| i.selected_computer_id.as_deref() == Some(LOCAL_COMPUTER_ID))
            .count();
        let linux_count = placements
            .iter()
            .filter(|i| i.selected_computer_id.as_deref() == Some("dev-linux-b"))
            .count();
        assert_eq!(local_count, 2, "Expected 2 tasks balanced to local");
        assert_eq!(linux_count, 2, "Expected 2 tasks balanced to Studio Linux");

        // Free 1 slot on local so failover can receive safe read-only work
        let local_first = placements
            .iter()
            .find(|i| i.selected_computer_id.as_deref() == Some(LOCAL_COMPUTER_ID))
            .unwrap();
        let _ = db
            .complete_workload_item(&local_first.id, "completed", Some("Finished"))
            .unwrap();

        // 2. Take Machine B (`dev-linux-b`) OFFLINE!
        //    - Side-effecting in-flight task on `dev-linux-b` MUST move to `needs_review` (NEVER repeated on local!)
        //    - Read-only task on `dev-linux-b` reassigns safely to `local`!
        let offline_res = db
            .handle_computer_offline(&secrets, "dev-linux-b", &HashSet::new(), now + 100)
            .unwrap();
        assert_eq!(
            offline_res.needs_review_items.len(),
            1,
            "In-flight side-effecting task must enter needs_review without repeating"
        );
        assert_eq!(offline_res.needs_review_items[0].status, "needs_review");
        assert_eq!(
            offline_res.needs_review_items[0].selected_computer_id.as_deref(),
            Some("dev-linux-b")
        );
        assert_eq!(
            offline_res.reassigned_items.len(),
            1,
            "Safe read-only task should move to online local machine"
        );
        assert_eq!(
            offline_res.reassigned_items[0].selected_computer_id.as_deref(),
            Some(LOCAL_COMPUTER_ID)
        );
        assert_eq!(
            offline_res.reassigned_items[0].reassigned_from_computer_id.as_deref(),
            Some("dev-linux-b")
        );

        // 3. Respect PINNED assignment: Mochi is pinned to offline `dev-linux-b` -> MUST stay `paused_offline` (NEVER run on local!)
        let pinned_task = db
            .enqueue_and_place_workload_task(
                &secrets,
                &EnqueueWorkloadTaskInput {
                    minion_id: pinned_bot_id.clone(),
                    thread_id: Some(pinned_thr.clone()),
                    prompt_text: "Pinned workstation audit".into(),
                    idempotency_key: Some("idem-pinned-1".into()),
                    has_side_effect_risk: false,
                    requires_browser: false,
                    requires_connected_app_id: None,
                    requires_protected_knowledge: Some(false),
                    online_computer_ids: None,
                },
                &HashSet::new(),
                now + 120,
            )
            .unwrap();
        assert_eq!(pinned_task.status, "paused_offline");
        assert!(pinned_task.selected_computer_id.is_none());
        assert!(pinned_task.decision_reason.contains("Pinned"));

        // 4. Respect HOST-BOUND PERMISSIONS (browser stays strictly on local; remote Machine B excluded!)
        let browser_task = db
            .enqueue_and_place_workload_task(
                &secrets,
                &EnqueueWorkloadTaskInput {
                    minion_id: auto_bot_id.clone(),
                    thread_id: Some(auto_thr.clone()),
                    prompt_text: "Open vendor portal in browser".into(),
                    idempotency_key: Some("idem-browser-1".into()),
                    has_side_effect_risk: false,
                    requires_browser: true,
                    requires_connected_app_id: None,
                    requires_protected_knowledge: Some(false),
                    online_computer_ids: None,
                },
                &two_machines,
                now + 140,
            )
            .unwrap();
        assert_eq!(
            browser_task.selected_computer_id.as_deref(),
            Some(LOCAL_COMPUTER_ID)
        );
        assert!(browser_task
            .excluded_candidates
            .iter()
            .any(|e| e.computer_id == "dev-linux-b" && e.reason.contains("Browser")));

        // 5. Respect B.10 PROTECTED-KNOWLEDGE ISOLATION: `dev-win-c` (Codex-only) MUST be excluded!
        let iso_machines: HashSet<String> = HashSet::from(["dev-win-c".to_string()]);
        let iso_task = db
            .enqueue_and_place_workload_task(
                &secrets,
                &EnqueueWorkloadTaskInput {
                    minion_id: auto_bot_id.clone(),
                    thread_id: Some(auto_thr.clone()),
                    prompt_text: "Summarize private Q4 price sheet".into(),
                    idempotency_key: Some("idem-iso-1".into()),
                    has_side_effect_risk: false,
                    requires_browser: false,
                    requires_connected_app_id: None,
                    requires_protected_knowledge: Some(true),
                    online_computer_ids: None,
                },
                &iso_machines,
                now + 160,
            )
            .unwrap();
        assert!(iso_task
            .excluded_candidates
            .iter()
            .any(|e| e.computer_id == "dev-win-c" && e.reason.contains("isolated")));

        // 6. Respect BUDGETS: configure an exceeded account budget on `sys-claude` (local) ->
        //    Auto task MUST skip over-budget `local` and route to within-budget `dev-linux-b`!
        let _budget = db
            .create_usage_budget(
                &BudgetInput {
                    scope_kind: "account".into(),
                    scope_id: "sys-claude".into(),
                    source_mode: "mbots".into(),
                    metric: "tokens".into(),
                    period: "month".into(),
                    limit_units: 100,
                    warning_percent: 80,
                    enabled: true,
                },
                now + 170,
            )
            .unwrap();
        let _usage = db
            .insert_usage_record(&NewUsageRecord {
                source: "mbots".into(),
                dedup_key: None,
                computer_id: LOCAL_COMPUTER_ID.into(),
                provider_id: "claude".into(),
                account_id: Some("sys-claude".into()),
                account_name_snapshot: "Claude · Local".into(),
                model_id: Some("sonnet".into()),
                attempt_kind: "chat".into(),
                attempt_number: 1,
                status: "completed".into(),
                minion_id: Some(auto_bot_id.clone()),
                minion_name_snapshot: Some("Bramble".into()),
                thread_id: Some(auto_thr.clone()),
                channel_id: None,
                automation_run_id: None,
                external_session_id: None,
                uncached_input_tokens: Some(150),
                cache_read_tokens: Some(0),
                cache_write_tokens: Some(0),
                output_tokens: Some(50),
                reasoning_tokens: Some(0),
                usage_coverage: "measured".into(),
                estimated_cost_usd: Some(0.01),
                estimated_cache_savings_usd: None,
                reported_cost_usd: None,
                pricing_version: Some("2026-12-v1".into()),
                started_at: now + 171,
                completed_at: Some(now + 172),
                duration_ms: Some(100),
                selection_mode: Some("auto".into()),
                selection_reason: None,
                fallback_state: None,
            })
            .unwrap();

        let budget_routed = db
            .enqueue_and_place_workload_task(
                &secrets,
                &EnqueueWorkloadTaskInput {
                    minion_id: auto_bot_id.clone(),
                    thread_id: Some(auto_thr.clone()),
                    prompt_text: "Budget-aware distributed draft".into(),
                    idempotency_key: Some("idem-budget-1".into()),
                    has_side_effect_risk: false,
                    requires_browser: false,
                    requires_connected_app_id: None,
                    requires_protected_knowledge: Some(false),
                    online_computer_ids: None,
                },
                &two_machines,
                now + 180,
            )
            .unwrap();
        assert_eq!(
            budget_routed.selected_computer_id.as_deref(),
            Some("dev-linux-b"),
            "Must skip over-budget local computer and choose within-budget Studio Linux"
        );
        assert!(budget_routed
            .excluded_candidates
            .iter()
            .any(|e| e.computer_id == LOCAL_COMPUTER_ID && e.reason.contains("Budget limit")));

        // 7. Resolve uncertain `needs_review` item cleanly as completed (no duplicate execution!)
        let resolved = db
            .resolve_workload_needs_review(
                &secrets,
                &ResolveWorkloadOutcomeInput {
                    item_id: offline_res.needs_review_items[0].id.clone(),
                    outcome: "completed".into(),
                    note: Some("Verified on Studio Linux return — action already completed.".into()),
                    online_computer_ids: None,
                },
                &two_machines,
                now + 200,
            )
            .unwrap();
        assert_eq!(resolved.status, "completed");
        assert_eq!(resolved.attempt_count, 1, "Action was NEVER repeated");
    }
}
