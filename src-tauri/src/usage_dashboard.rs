use crate::db::{
    list_provider_history_access_with_conn, Database, ProviderHistoryAccess, LOCAL_COMPUTER_ID,
};
use crate::usage::{now_ms, PRICING_VERSION};
use chrono::{Datelike, Days, Local, LocalResult, NaiveDate, NaiveTime, TimeZone};
use rusqlite::types::Value as SqlValue;
use rusqlite::{params, params_from_iter, Connection, OptionalExtension};
use serde::{Deserialize, Serialize};
use std::collections::{BTreeMap, HashMap, HashSet};
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{Arc, Mutex};

pub const MAX_SAFE_JS_INT: i64 = 9_007_199_254_740_991;
pub const MAX_FILTER_ITEMS: usize = 100;
pub const DEFAULT_PAGE_SIZE: usize = 50;
pub const MAX_PAGE_SIZE: usize = 100;
pub const FACET_PAGE_SIZE: usize = 50;
pub const GROUP_PAGE_SIZE: usize = 50;

pub const VALID_RANGES: &[&str] = &["24h", "7d", "30d", "90d"];
pub const VALID_GROUP_BY: &[&str] = &["model", "day", "bot", "account", "computer"];
pub const VALID_SOURCES: &[&str] = &["mbots", "imported"];
pub const VALID_FACET_FIELDS: &[&str] = &[
    "provider", "account", "model", "bot", "computer", "source",
];
pub const VALID_BUDGET_SCOPES: &[&str] = &["workspace", "provider", "account", "bot"];
pub const VALID_BUDGET_SOURCE_MODES: &[&str] = &["mbots", "all"];
pub const VALID_BUDGET_METRICS: &[&str] = &["tokens", "estimated_usd", "reported_usd"];
pub const VALID_BUDGET_PERIODS: &[&str] = &["day", "month"];

pub const EFFECTIVE_ROW_OVERLAP_SQL: &str = "NOT (u.source = 'imported' AND NULLIF(u.external_session_id, '') IS NOT NULL AND EXISTS (SELECT 1 FROM usage_records m WHERE m.source = 'mbots' AND m.computer_id = u.computer_id AND m.provider_id = u.provider_id AND m.account_id = u.account_id AND m.external_session_id = u.external_session_id))";

pub const ROW_TOTAL_TOKENS_SQL: &str = "CASE WHEN u.uncached_input_tokens IS NOT NULL OR u.cache_read_tokens IS NOT NULL OR u.cache_write_tokens IS NOT NULL OR u.output_tokens IS NOT NULL OR (u.provider_id = 'opencode' AND u.reasoning_tokens IS NOT NULL) THEN COALESCE(u.uncached_input_tokens, 0) + COALESCE(u.cache_read_tokens, 0) + COALESCE(u.cache_write_tokens, 0) + COALESCE(u.output_tokens, 0) + CASE WHEN u.provider_id = 'opencode' THEN COALESCE(u.reasoning_tokens, 0) ELSE 0 END ELSE NULL END";

pub const SESSION_TUPLE_SQL: &str = "json_array(u.source, u.computer_id, u.provider_id, COALESCE(u.account_id, ''), CASE WHEN NULLIF(u.external_session_id, '') IS NOT NULL THEN 'external' WHEN NULLIF(u.thread_id, '') IS NOT NULL THEN 'thread' WHEN NULLIF(u.channel_id, '') IS NOT NULL THEN 'channel' WHEN NULLIF(u.automation_run_id, '') IS NOT NULL THEN 'automation' ELSE 'record' END, COALESCE(NULLIF(u.external_session_id, ''), NULLIF(u.thread_id, ''), NULLIF(u.channel_id, ''), NULLIF(u.automation_run_id, ''), u.id))";

pub const INFERRED_SESSION_TUPLE_SQL: &str = "CASE WHEN NULLIF(u.external_session_id, '') IS NULL THEN json_array(u.source, u.computer_id, u.provider_id, COALESCE(u.account_id, ''), CASE WHEN NULLIF(u.thread_id, '') IS NOT NULL THEN 'thread' WHEN NULLIF(u.channel_id, '') IS NOT NULL THEN 'channel' WHEN NULLIF(u.automation_run_id, '') IS NOT NULL THEN 'automation' ELSE 'record' END, COALESCE(NULLIF(u.thread_id, ''), NULLIF(u.channel_id, ''), NULLIF(u.automation_run_id, ''), u.id)) ELSE NULL END";

// -----------------------------------------------------------------------------
// Budget background evaluation & readiness gate
// -----------------------------------------------------------------------------

struct BudgetErrorState {
    error: Option<String>,
    generation: u64,
}

pub struct BudgetEvalGate {
    ready: AtomicBool,
    dirty: AtomicBool,
    running: Mutex<bool>,
    runtime_hook: Mutex<Option<(Arc<Database>, tauri::AppHandle)>>,
    error_state: Mutex<BudgetErrorState>,
}

impl Default for BudgetEvalGate {
    fn default() -> Self {
        Self {
            ready: AtomicBool::new(true),
            dirty: AtomicBool::new(false),
            running: Mutex::new(false),
            runtime_hook: Mutex::new(None),
            error_state: Mutex::new(BudgetErrorState {
                error: None,
                generation: 0,
            }),
        }
    }
}

impl BudgetEvalGate {
    pub fn set_ready(&self, ready: bool) {
        self.ready.store(ready, Ordering::Release);
    }

    pub fn is_ready(&self) -> bool {
        self.ready.load(Ordering::Acquire)
    }

    #[cfg(test)]
    pub fn is_dirty(&self) -> bool {
        self.dirty.load(Ordering::Acquire)
    }

    pub fn attach_runtime(&self, db: Arc<Database>, app: tauri::AppHandle) {
        if let Ok(mut guard) = self.runtime_hook.lock() {
            *guard = Some((db, app));
        }
    }

    pub fn emit_usage_changed(&self) {
        if let Ok(guard) = self.runtime_hook.lock() {
            if let Some((_, ref app)) = *guard {
                use tauri::Emitter;
                let _ = app.emit("usage-changed", ());
            }
        }
    }

    pub fn last_error(&self) -> Option<String> {
        self.error_state
            .lock()
            .ok()
            .and_then(|g| g.error.clone())
    }

    pub(crate) fn error_generation(&self) -> u64 {
        self.error_state
            .lock()
            .map(|g| g.generation)
            .unwrap_or(0)
    }

    pub(crate) fn error_snapshot(&self) -> (bool, u64) {
        self.error_state
            .lock()
            .map(|g| (g.error.is_some(), g.generation))
            .unwrap_or((false, 0))
    }

    pub(crate) fn set_last_error(&self, err: Option<String>) {
        if let Ok(mut guard) = self.error_state.lock() {
            if err.is_some() {
                guard.generation = guard.generation.wrapping_add(1);
            }
            guard.error = err;
        }
    }

    /// Clear `last_error` ONLY if no newer error was published since `expected_generation`
    /// was captured, preventing an older successful evaluator from wiping a newer failure
    /// committed concurrently (Review #16 Medium).
    pub(crate) fn clear_last_error_if_generation(&self, expected_generation: u64) {
        if let Ok(mut guard) = self.error_state.lock() {
            if guard.generation == expected_generation {
                guard.error = None;
            }
        }
    }

    /// Requests serialized budget evaluation after a committed usage mutation.
    /// Before native `report_ready`, only sets the in-memory dirty flag with zero DB I/O.
    pub fn trigger_for_db(&self, db: &Database) {
        self.dirty.store(true, Ordering::Release);
        if !self.is_ready() {
            return;
        }
        let runtime = self.runtime_hook.lock().ok().and_then(|g| g.clone());
        if let Some((arc_db, app)) = runtime {
            self.spawn_worker_if_idle(arc_db, app);
        } else {
            // Headless / test mode without Tauri runtime: drain inline cleanly.
            // `evaluate_usage_budgets` clears any prior error atomically inside its writer
            // lock using generation checking so we never clear a newer concurrent error here.
            self.dirty.store(false, Ordering::Release);
            if db.evaluate_usage_budgets_now().is_err() {
                self.set_last_error(Some("Budget check unavailable.".to_string()));
            }
        }
    }

    pub fn flush_after_ready(&self, db: Arc<Database>, app: tauri::AppHandle) {
        self.attach_runtime(Arc::clone(&db), app.clone());
        self.ready.store(true, Ordering::Release);
        // Always schedule one deferred post-ready reconciliation pass (skipped on MBOTS_PERF_EXIT=1
        // in lib.rs) so missed clock rollovers or prior evaluation failures recover cleanly.
        self.dirty.store(true, Ordering::Release);
        self.spawn_worker_if_idle(db, app);
    }

    #[cfg(test)]
    pub fn flush_after_ready_headless(&self, db: &Database) -> Result<Option<BudgetEvalSummary>, String> {
        self.ready.store(true, Ordering::Release);
        if self.dirty.swap(false, Ordering::AcqRel) {
            let summary = db.evaluate_usage_budgets_now()?;
            Ok(Some(summary))
        } else {
            Ok(None)
        }
    }

    fn spawn_worker_if_idle(&self, db: Arc<Database>, app: tauri::AppHandle) {
        let Ok(mut running) = self.running.lock() else {
            return;
        };
        if *running {
            return;
        }
        *running = true;
        drop(running);

        let spawn_db = Arc::clone(&db);
        let spawn_app = app.clone();
        let res = std::thread::Builder::new()
            .name("mbots-budget-eval".to_string())
            .spawn(move || {
                loop {
                    let should_run = spawn_db.budget_gate().dirty.swap(false, Ordering::AcqRel);
                    if !should_run {
                        if let Ok(mut running) = spawn_db.budget_gate().running.lock() {
                            if !spawn_db.budget_gate().dirty.load(Ordering::Acquire) {
                                *running = false;
                                break;
                            }
                        } else {
                            break;
                        }
                        continue;
                    }
                    let (had_prev_err, entry_err_gen) = spawn_db.budget_gate().error_snapshot();
                    let eval_now = now_ms();
                    match spawn_db.evaluate_usage_budgets_with_expected_gen(eval_now, entry_err_gen)
                    {
                        Ok(summary) => {
                            let cleared_prev_err =
                                had_prev_err && spawn_db.budget_gate().last_error().is_none();
                            if cleared_prev_err
                                || summary.inserted_count > 0
                                || summary.retired_count > 0
                            {
                                use tauri::Emitter;
                                let _ = spawn_app.emit("usage-changed", ());
                            }
                        }
                        Err(_) => {
                            spawn_db
                                .budget_gate()
                                .set_last_error(Some("Budget check unavailable.".to_string()));
                            use tauri::Emitter;
                            let _ = spawn_app.emit("usage-changed", ());
                        }
                    }
                }
            });
        if res.is_err() {
            if let Ok(mut running) = self.running.lock() {
                *running = false;
            }
            self.dirty.store(true, Ordering::Release);
            self.set_last_error(Some("Budget check unavailable.".to_string()));
            use tauri::Emitter;
            let _ = app.emit("usage-changed", ());
        }
    }
}

// -----------------------------------------------------------------------------
// Query & Response DTOs (camelCase JSON mirrored in src/lib/usageApi.ts)
// -----------------------------------------------------------------------------

#[derive(Debug, Clone, Default, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct DashboardFilters {
    #[serde(default)]
    pub provider_ids: Vec<String>,
    #[serde(default)]
    pub account_ids: Vec<Option<String>>,
    #[serde(default)]
    pub model_ids: Vec<Option<String>>,
    #[serde(default)]
    pub minion_ids: Vec<Option<String>>,
    #[serde(default)]
    pub computer_ids: Vec<String>,
    #[serde(default)]
    pub sources: Vec<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct FacetPageRequest {
    pub field: String,
    pub search: Option<String>,
    pub offset: Option<usize>,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct UsageCursor {
    pub started_at: i64,
    pub id: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct DashboardQuery {
    pub range: String,
    #[serde(default)]
    pub filters: DashboardFilters,
    pub facet_page: Option<FacetPageRequest>,
    pub day: Option<String>,
    pub group_by: Option<String>,
    pub group_offset: Option<usize>,
    pub cursor: Option<UsageCursor>,
    pub page_size: Option<usize>,
    pub as_of_ms: Option<i64>,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ResolvedDayBucket {
    pub day_key: String,
    pub label: String,
    pub starts_at: i64,
    pub ends_at: i64,
    pub is_partial: bool,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct UsageWindowInfo {
    pub range: String,
    pub starts_at: i64,
    pub ends_at: i64,
    pub as_of_ms: i64,
    pub active_day: Option<String>,
    pub start_label: String,
    pub end_label: String,
    pub has_partial_day: bool,
}

#[derive(Debug, Clone)]
pub struct ResolvedUsageQuery {
    pub window: UsageWindowInfo,
    pub days: Vec<ResolvedDayBucket>,
    pub filters: NormalizedFilters,
    pub facet_page: Option<NormalizedFacetPage>,
    pub group_by: String,
    pub group_offset: usize,
    pub cursor: Option<UsageCursor>,
    pub page_size: usize,
    pub now_ms: i64,
}

#[derive(Debug, Clone, Default)]
pub struct NormalizedFilters {
    pub provider_ids: Vec<String>,
    pub account_ids: Vec<String>,
    pub account_include_null: bool,
    pub model_ids: Vec<String>,
    pub model_include_null: bool,
    pub minion_ids: Vec<String>,
    pub minion_include_null: bool,
    pub computer_ids: Vec<String>,
    pub sources: Vec<String>,
}

#[derive(Debug, Clone)]
pub struct NormalizedFacetPage {
    pub field: String,
    pub search: String,
    pub offset: usize,
}

#[derive(Debug, Clone, PartialEq, Eq, Default, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct KnownMetric {
    pub value: Option<i64>,
    pub known_count: i64,
}

#[derive(Debug, Clone, PartialEq, Eq, Default, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct UsageAggregateTotals {
    pub attempts: i64,
    pub sessions: i64,
    pub inferred_sessions: i64,
    pub retry_count: i64,
    pub failover_count: i64,
    pub measured_count: i64,
    pub partial_count: i64,
    pub unknown_count: i64,
    pub uncached_input_tokens: KnownMetric,
    pub cache_read_tokens: KnownMetric,
    pub cache_write_tokens: KnownMetric,
    pub output_tokens: KnownMetric,
    pub reasoning_tokens: KnownMetric,
    pub total_tokens: KnownMetric,
    pub estimated_cost_micros: KnownMetric,
    pub estimated_cache_savings_micros: KnownMetric,
    pub reported_cost_micros: KnownMetric,
}

#[derive(Debug, Clone, PartialEq, Eq, Default, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct SourceSplitTotals {
    pub mbots: UsageAggregateTotals,
    pub imported: UsageAggregateTotals,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct UsageDayPoint {
    pub day_key: String,
    pub label: String,
    pub starts_at: i64,
    pub ends_at: i64,
    pub is_partial: bool,
    pub totals: UsageAggregateTotals,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct UsageProviderSeries {
    pub provider_id: String,
    pub totals: UsageAggregateTotals,
    pub days: Vec<UsageDayPoint>,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct UsageBreakdownRow {
    pub key: String,
    pub filter_value: Option<String>,
    pub label: String,
    pub secondary_label: Option<String>,
    pub provider_id: Option<String>,
    pub computer_id: Option<String>,
    pub is_unknown: bool,
    pub is_unavailable: bool,
    pub totals: UsageAggregateTotals,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct UsageFacetOption {
    pub value: Option<String>,
    pub label: String,
    pub secondary_label: Option<String>,
    pub count: i64,
    pub is_unknown: bool,
}

#[derive(Debug, Clone, PartialEq, Eq, Default, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct UsageFacetList {
    pub options: Vec<UsageFacetOption>,
    pub has_more: bool,
    pub total_options: i64,
}

#[derive(Debug, Clone, PartialEq, Eq, Default, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct UsageDashboardFacets {
    pub providers: UsageFacetList,
    pub accounts: UsageFacetList,
    pub models: UsageFacetList,
    pub bots: UsageFacetList,
    pub computers: UsageFacetList,
    pub sources: UsageFacetList,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct UsageLedgerRow {
    pub id: String,
    pub source: String,
    pub computer_id: String,
    pub computer_label: String,
    pub provider_id: String,
    pub account_id: Option<String>,
    pub account_name_snapshot: String,
    pub model_id: Option<String>,
    pub attempt_kind: String,
    pub attempt_number: i64,
    pub status: String,
    pub minion_id: Option<String>,
    pub minion_name_snapshot: Option<String>,
    pub uncached_input_tokens: Option<i64>,
    pub cache_read_tokens: Option<i64>,
    pub cache_write_tokens: Option<i64>,
    pub output_tokens: Option<i64>,
    pub reasoning_tokens: Option<i64>,
    pub total_tokens: Option<i64>,
    pub usage_coverage: String,
    pub estimated_cost_micros: Option<i64>,
    pub estimated_cache_savings_micros: Option<i64>,
    pub reported_cost_micros: Option<i64>,
    pub pricing_version: Option<String>,
    pub started_at: i64,
    pub completed_at: Option<i64>,
    pub duration_ms: Option<i64>,
    #[serde(default)]
    pub selection_mode: Option<String>,
    #[serde(default)]
    pub selection_reason: Option<String>,
    #[serde(default)]
    pub fallback_state: Option<String>,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct QuotaMemberRef {
    pub computer_id: String,
    pub computer_label: String,
    pub account_id: String,
    pub account_name: String,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct CollapsedQuotaLimit {
    pub id: String,
    pub provider_id: String,
    pub shared_verified: bool,
    pub plan_label: Option<String>,
    pub window_label: String,
    pub status: String, // "available" | "unknown" | "error" | "expired"
    pub used_percent: Option<f64>,
    pub remaining_percent: Option<f64>,
    pub resets_at: Option<i64>,
    pub captured_at: Option<i64>,
    pub note: Option<String>,
    pub members: Vec<QuotaMemberRef>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct UsageDashboard {
    pub pricing_version: String,
    pub window: UsageWindowInfo,
    pub refreshed_at: i64,
    pub totals: UsageAggregateTotals,
    pub by_source: SourceSplitTotals,
    pub days: Vec<UsageDayPoint>,
    pub provider_series: Vec<UsageProviderSeries>,
    pub groups: Vec<UsageBreakdownRow>,
    pub group_count: i64,
    pub facets: UsageDashboardFacets,
    pub records: Vec<UsageLedgerRow>,
    pub next_cursor: Option<UsageCursor>,
    pub limits: Vec<CollapsedQuotaLimit>,
    pub history_access: Vec<ProviderHistoryAccess>,
    pub excluded_overlap_count: i64,
    pub budget_check_error: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct BudgetInput {
    pub scope_kind: String,
    pub scope_id: String,
    pub source_mode: String,
    pub metric: String,
    pub period: String,
    pub limit_units: i64,
    pub warning_percent: i64,
    pub enabled: bool,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct BudgetPatch {
    pub limit_units: i64,
    pub warning_percent: i64,
    pub enabled: bool,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct BudgetProgress {
    pub id: String,
    pub scope_kind: String,
    pub scope_id: String,
    pub label: String,
    pub target_available: bool,
    pub source_mode: String,
    pub metric: String,
    pub period: String,
    pub limit_units: i64,
    pub warning_percent: i64,
    pub enabled: bool,
    pub period_key: String,
    pub starts_at: i64,
    pub resets_at: i64,
    pub used_units: Option<i64>,
    pub remaining_units: Option<i64>,
    pub overage_units: i64,
    pub known_count: i64,
    pub partial_count: i64,
    pub record_count: i64,
    pub status: String, // "ok" | "warning" | "exceeded" | "unknown" | "disabled" | "unavailable"
    pub active_alert_id: Option<String>,
    pub alert_dismissed: bool,
    pub created_at: i64,
    pub updated_at: i64,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct BudgetAlert {
    pub id: String,
    pub budget_id: String,
    pub period_key: String,
    pub triggered_at: i64,
    pub progress: BudgetProgress,
}

#[derive(Debug, Clone, PartialEq, Eq, Default)]
pub struct BudgetEvalSummary {
    pub inserted_count: usize,
    pub retired_count: usize,
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct ResolvedBudgetPeriod {
    pub period_key: String,
    pub starts_at: i64,
    pub resets_at: i64,
    pub eval_end_ms: i64,
}

#[derive(Debug, Clone)]
struct BudgetRow {
    id: String,
    scope_kind: String,
    scope_id: String,
    source_mode: String,
    metric: String,
    period: String,
    limit_units: i64,
    warning_percent: i64,
    enabled: bool,
    created_at: i64,
    updated_at: i64,
}

// -----------------------------------------------------------------------------
// Safe formatting, validation & local calendar math
// -----------------------------------------------------------------------------

pub fn computer_display_label(computer_id: &str) -> String {
    if computer_id == LOCAL_COMPUTER_ID {
        "This computer".to_string()
    } else {
        computer_id.trim().to_string()
    }
}

fn computer_label_for(live_computers: &HashMap<String, String>, computer_id: &str) -> String {
    if computer_id == LOCAL_COMPUTER_ID {
        "This computer".to_string()
    } else if let Some(name) = live_computers.get(computer_id) {
        if !name.trim().is_empty() {
            return name.clone();
        }
        computer_display_label(computer_id)
    } else {
        computer_display_label(computer_id)
    }
}

fn load_live_computer_names(conn: &Connection) -> HashMap<String, String> {
    let mut map = HashMap::new();
    if let Ok(mut stmt) = conn.prepare("SELECT device_id, display_name FROM paired_computers") {
        if let Ok(rows) =
            stmt.query_map([], |r| Ok((r.get::<_, String>(0)?, r.get::<_, String>(1)?)))
        {
            for row in rows.flatten() {
                if !row.1.trim().is_empty() {
                    map.insert(row.0, row.1);
                }
            }
        }
    }
    if let Ok((dev_id, name)) = conn.query_row(
        "SELECT device_id, display_name FROM local_device_identity WHERE id = 1",
        [],
        |r| Ok((r.get::<_, String>(0)?, r.get::<_, String>(1)?)),
    ) {
        if !name.trim().is_empty() {
            map.entry(dev_id).or_insert(name);
        }
    }
    map
}

fn provider_display_label(provider_id: &str) -> String {
    match provider_id {
        "codex" => "Codex".to_string(),
        "claude" => "Claude Code".to_string(),
        "opencode" => "OpenCode".to_string(),
        "antigravity" => "Antigravity".to_string(),
        other => other.to_string(),
    }
}

fn month_short(month: u32) -> &'static str {
    match month {
        1 => "Jan",
        2 => "Feb",
        3 => "Mar",
        4 => "Apr",
        5 => "May",
        6 => "Jun",
        7 => "Jul",
        8 => "Aug",
        9 => "Sep",
        10 => "Oct",
        11 => "Nov",
        12 => "Dec",
        _ => "",
    }
}

fn format_day_label(date: NaiveDate) -> String {
    format!("{} {}", date.day(), month_short(date.month()))
}

fn format_day_key(date: NaiveDate) -> String {
    format!("{:04}-{:02}-{:02}", date.year(), date.month(), date.day())
}

fn validate_day_key(raw: &str) -> Result<String, String> {
    let trimmed = raw.trim();
    if trimmed.len() != 10 {
        return Err("Day filter must use YYYY-MM-DD format.".to_string());
    }
    let parts: Vec<&str> = trimmed.split('-').collect();
    if parts.len() != 3 {
        return Err("Day filter must use YYYY-MM-DD format.".to_string());
    }
    let y: i32 = parts[0]
        .parse()
        .map_err(|_| "Day filter has an invalid year.".to_string())?;
    let m: u32 = parts[1]
        .parse()
        .map_err(|_| "Day filter has an invalid month.".to_string())?;
    let d: u32 = parts[2]
        .parse()
        .map_err(|_| "Day filter has an invalid day.".to_string())?;
    let date = NaiveDate::from_ymd_opt(y, m, d)
        .ok_or_else(|| "Day filter is not a valid calendar date.".to_string())?;
    Ok(format_day_key(date))
}

/// Resolves the local midnight instant for a calendar date:
/// - Single local instant -> that instant
/// - Ambiguous (DST fall-back at midnight) -> earliest valid instant
/// - Gap (DST spring-forward over midnight) -> first valid minute of that date
/// - Nonexistent date (e.g. skipped across International Date Line) -> `None`
pub fn local_date_midnight_ms<Tz: TimeZone>(tz: &Tz, date: NaiveDate) -> Option<i64> {
    let midnight = NaiveTime::from_hms_opt(0, 0, 0)?;
    match tz.from_local_datetime(&date.and_time(midnight)) {
        LocalResult::Single(dt) => Some(dt.timestamp_millis()),
        LocalResult::Ambiguous(earliest, _) => Some(earliest.timestamp_millis()),
        LocalResult::None => {
            // Advance minute-by-minute through a spring-forward gap within the same calendar date.
            for minutes in 1..=(24 * 60 - 1) {
                let h = (minutes / 60) as u32;
                let m = (minutes % 60) as u32;
                let t = NaiveTime::from_hms_opt(h, m, 0)?;
                match tz.from_local_datetime(&date.and_time(t)) {
                    LocalResult::Single(dt) => return Some(dt.timestamp_millis()),
                    LocalResult::Ambiguous(earliest, _) => return Some(earliest.timestamp_millis()),
                    LocalResult::None => continue,
                }
            }
            None
        }
    }
}

fn next_valid_date_midnight_ms<Tz: TimeZone>(tz: &Tz, start_date: NaiveDate) -> Result<i64, String> {
    let mut cursor = start_date;
    for _ in 0..8 {
        if let Some(ms) = local_date_midnight_ms(tz, cursor) {
            return Ok(ms);
        }
        cursor = cursor
            .checked_add_days(Days::new(1))
            .ok_or_else(|| "Calendar date out of range.".to_string())?;
    }
    Err("Could not determine local calendar boundary.".to_string())
}

pub fn resolve_usage_window(
    query: &DashboardQuery,
    now_ms_val: i64,
) -> Result<ResolvedUsageQuery, String> {
    resolve_usage_window_with_tz(&Local, query, now_ms_val)
}

pub fn resolve_usage_window_with_tz<Tz: TimeZone>(
    tz: &Tz,
    query: &DashboardQuery,
    now_ms_val: i64,
) -> Result<ResolvedUsageQuery, String> {
    let range = query.range.trim().to_string();
    if !VALID_RANGES.contains(&range.as_str()) {
        return Err("Unsupported usage date range.".to_string());
    }

    let max_end = now_ms_val
        .checked_add(1)
        .ok_or_else(|| "Invalid clock timestamp.".to_string())?;
    let end_ms = match query.as_of_ms {
        Some(anchor) => {
            if anchor <= 0 || anchor > max_end {
                return Err("Usage window anchor is out of range.".to_string());
            }
            anchor
        }
        None => max_end,
    };

    let group_by = match query.group_by.as_deref() {
        Some(g) => {
            let trimmed = g.trim();
            if !VALID_GROUP_BY.contains(&trimmed) {
                return Err("Unsupported breakdown grouping.".to_string());
            }
            trimmed.to_string()
        }
        None => "model".to_string(),
    };

    let group_offset = query.group_offset.unwrap_or(0);
    if group_offset > 100_000 {
        return Err("Breakdown offset is out of range.".to_string());
    }

    let page_size = query.page_size.unwrap_or(DEFAULT_PAGE_SIZE);
    if page_size == 0 || page_size > MAX_PAGE_SIZE {
        return Err("Page size must be between 1 and 100.".to_string());
    }

    if let Some(ref cur) = query.cursor {
        if cur.id.trim().is_empty() || cur.id.len() > 120 || cur.started_at < 0 {
            return Err("Invalid pagination cursor.".to_string());
        }
    }

    let filters = validate_and_normalize_filters(&query.filters)?;
    let facet_page = match query.facet_page.as_ref() {
        Some(fp) => {
            let field = fp.field.trim().to_string();
            if !VALID_FACET_FIELDS.contains(&field.as_str()) {
                return Err("Unsupported filter facet field.".to_string());
            }
            let offset = fp.offset.unwrap_or(0);
            if offset > 100_000 {
                return Err("Facet offset is out of range.".to_string());
            }
            let search = fp
                .search
                .as_deref()
                .map(str::trim)
                .unwrap_or("")
                .chars()
                .take(120)
                .collect::<String>();
            Some(NormalizedFacetPage {
                field,
                search,
                offset,
            })
        }
        None => None,
    };

    let inclusive_end = end_ms - 1;
    let end_dt = tz
        .timestamp_millis_opt(inclusive_end)
        .single()
        .ok_or_else(|| "Invalid end timestamp.".to_string())?;
    let today = end_dt.date_naive();

    let mut all_days: Vec<ResolvedDayBucket> = Vec::new();
    let window_start_ms: i64;

    if range == "24h" {
        window_start_ms = end_ms
            .checked_sub(86_400_000)
            .ok_or_else(|| "Invalid 24-hour window.".to_string())?;
        let start_dt = tz
            .timestamp_millis_opt(window_start_ms)
            .single()
            .ok_or_else(|| "Invalid start timestamp.".to_string())?;
        let start_date = start_dt.date_naive();
        let mut cursor_date = start_date;
        while cursor_date <= today {
            if let Some(day_lo) = local_date_midnight_ms(tz, cursor_date) {
                let next_date = cursor_date
                    .checked_add_days(Days::new(1))
                    .ok_or_else(|| "Date overflow.".to_string())?;
                let day_hi = next_valid_date_midnight_ms(tz, next_date)?;
                let lo = day_lo.max(window_start_ms);
                let hi = day_hi.min(end_ms);
                if lo < hi {
                    let is_partial = lo > day_lo || hi < day_hi;
                    all_days.push(ResolvedDayBucket {
                        day_key: format_day_key(cursor_date),
                        label: format_day_label(cursor_date),
                        starts_at: lo,
                        ends_at: hi,
                        is_partial,
                    });
                }
            }
            cursor_date = cursor_date
                .checked_add_days(Days::new(1))
                .ok_or_else(|| "Date overflow.".to_string())?;
        }
    } else {
        let day_count: u64 = match range.as_str() {
            "7d" => 7,
            "30d" => 30,
            "90d" => 90,
            _ => unreachable!(),
        };
        let start_date = today
            .checked_sub_days(Days::new(day_count - 1))
            .ok_or_else(|| "Date underflow.".to_string())?;
        let mut cursor_date = start_date;
        while cursor_date <= today {
            if let Some(day_lo) = local_date_midnight_ms(tz, cursor_date) {
                let next_date = cursor_date
                    .checked_add_days(Days::new(1))
                    .ok_or_else(|| "Date overflow.".to_string())?;
                let day_hi = next_valid_date_midnight_ms(tz, next_date)?;
                let hi = day_hi.min(end_ms);
                if day_lo < hi {
                    let is_partial = hi < day_hi;
                    all_days.push(ResolvedDayBucket {
                        day_key: format_day_key(cursor_date),
                        label: format_day_label(cursor_date),
                        starts_at: day_lo,
                        ends_at: hi,
                        is_partial,
                    });
                }
            }
            cursor_date = cursor_date
                .checked_add_days(Days::new(1))
                .ok_or_else(|| "Date overflow.".to_string())?;
        }
        window_start_ms = all_days
            .first()
            .map(|d| d.starts_at)
            .ok_or_else(|| "Resolved usage range has no valid local days.".to_string())?;
    }

    let active_day = match query.day.as_deref() {
        Some(raw) if !raw.trim().is_empty() => {
            let dk = validate_day_key(raw)?;
            if !all_days.iter().any(|d| d.day_key == dk) {
                return Err("Selected day is outside the active date range.".to_string());
            }
            Some(dk)
        }
        _ => None,
    };

    let selected_days = if let Some(ref dk) = active_day {
        all_days
            .into_iter()
            .filter(|d| &d.day_key == dk)
            .collect::<Vec<_>>()
    } else {
        all_days
    };

    let first_bucket = selected_days
        .first()
        .ok_or_else(|| "No active day buckets resolved.".to_string())?;
    let last_bucket = selected_days
        .last()
        .ok_or_else(|| "No active day buckets resolved.".to_string())?;

    let effective_start = if active_day.is_some() {
        first_bucket.starts_at
    } else {
        window_start_ms
    };
    let effective_end = if active_day.is_some() {
        last_bucket.ends_at
    } else {
        end_ms
    };
    let has_partial_day = selected_days.iter().any(|d| d.is_partial);

    let window = UsageWindowInfo {
        range,
        starts_at: effective_start,
        ends_at: effective_end,
        as_of_ms: end_ms,
        active_day,
        start_label: first_bucket.label.clone(),
        end_label: last_bucket.label.clone(),
        has_partial_day,
    };

    Ok(ResolvedUsageQuery {
        window,
        days: selected_days,
        filters,
        facet_page,
        group_by,
        group_offset,
        cursor: query.cursor.clone(),
        page_size,
        now_ms: now_ms_val,
    })
}

#[cfg(test)]
pub fn resolve_budget_period(period: &str, now_ms_val: i64) -> Result<ResolvedBudgetPeriod, String> {
    resolve_budget_period_with_tz(&Local, period, now_ms_val)
}

pub fn resolve_budget_period_with_tz<Tz: TimeZone>(
    tz: &Tz,
    period: &str,
    now_ms_val: i64,
) -> Result<ResolvedBudgetPeriod, String> {
    if !VALID_BUDGET_PERIODS.contains(&period) {
        return Err("Unsupported budget period.".to_string());
    }
    let dt = tz
        .timestamp_millis_opt(now_ms_val)
        .single()
        .ok_or_else(|| "Invalid clock timestamp for budget period.".to_string())?;
    let today = dt.date_naive();
    let eval_end_ms = now_ms_val
        .checked_add(1)
        .ok_or_else(|| "Clock overflow.".to_string())?;

    if period == "day" {
        let starts_at = next_valid_date_midnight_ms(tz, today)?;
        let tomorrow = today
            .checked_add_days(Days::new(1))
            .ok_or_else(|| "Date overflow.".to_string())?;
        let resets_at = next_valid_date_midnight_ms(tz, tomorrow)?;
        Ok(ResolvedBudgetPeriod {
            period_key: format!("day:{}", format_day_key(today)),
            starts_at,
            resets_at,
            eval_end_ms: eval_end_ms.min(resets_at),
        })
    } else {
        let first_of_month = NaiveDate::from_ymd_opt(today.year(), today.month(), 1)
            .ok_or_else(|| "Invalid month start.".to_string())?;
        let (next_year, next_month) = if today.month() == 12 {
            (today.year() + 1, 1)
        } else {
            (today.year(), today.month() + 1)
        };
        let first_of_next = NaiveDate::from_ymd_opt(next_year, next_month, 1)
            .ok_or_else(|| "Invalid next month start.".to_string())?;
        let starts_at = next_valid_date_midnight_ms(tz, first_of_month)?;
        let resets_at = next_valid_date_midnight_ms(tz, first_of_next)?;
        Ok(ResolvedBudgetPeriod {
            period_key: format!("month:{:04}-{:02}", today.year(), today.month()),
            starts_at,
            resets_at,
            eval_end_ms: eval_end_ms.min(resets_at),
        })
    }
}

fn validate_non_null_id_list(
    raw: &[String],
    label: &str,
    allowlist: Option<&[&str]>,
) -> Result<Vec<String>, String> {
    let mut seen = HashSet::new();
    let mut out = Vec::new();
    for item in raw {
        let trimmed = item.trim();
        if trimmed.is_empty() || trimmed.len() > 160 {
            return Err(format!("Invalid {label} filter value."));
        }
        if let Some(allowed) = allowlist {
            if !allowed.contains(&trimmed) {
                return Err(format!("Unsupported {label} filter value."));
            }
        }
        if seen.insert(trimmed.to_string()) {
            if out.len() >= MAX_FILTER_ITEMS {
                return Err(format!(
                    "At most {MAX_FILTER_ITEMS} unique {label} filters can be selected."
                ));
            }
            out.push(trimmed.to_string());
        }
    }
    Ok(out)
}

fn validate_nullable_id_list(
    raw: &[Option<String>],
    label: &str,
) -> Result<(Vec<String>, bool), String> {
    let mut seen = HashSet::new();
    let mut out = Vec::new();
    let mut include_null = false;
    let mut unique_count = 0usize;
    for item in raw {
        match item {
            None => {
                if !include_null {
                    unique_count += 1;
                    if unique_count > MAX_FILTER_ITEMS {
                        return Err(format!(
                            "At most {MAX_FILTER_ITEMS} unique {label} filters can be selected."
                        ));
                    }
                    include_null = true;
                }
            }
            Some(s) => {
                let trimmed = s.trim();
                if trimmed.is_empty() || trimmed.len() > 160 {
                    return Err(format!("Invalid {label} filter value."));
                }
                if seen.insert(trimmed.to_string()) {
                    unique_count += 1;
                    if unique_count > MAX_FILTER_ITEMS {
                        return Err(format!(
                            "At most {MAX_FILTER_ITEMS} unique {label} filters can be selected."
                        ));
                    }
                    out.push(trimmed.to_string());
                }
            }
        }
    }
    Ok((out, include_null))
}

fn validate_and_normalize_filters(filters: &DashboardFilters) -> Result<NormalizedFilters, String> {
    const PROVIDERS: &[&str] = &["codex", "claude", "opencode", "antigravity"];
    let provider_ids =
        validate_non_null_id_list(&filters.provider_ids, "provider", Some(PROVIDERS))?;
    let (account_ids, account_include_null) =
        validate_nullable_id_list(&filters.account_ids, "account")?;
    let (model_ids, model_include_null) = validate_nullable_id_list(&filters.model_ids, "model")?;
    let (minion_ids, minion_include_null) = validate_nullable_id_list(&filters.minion_ids, "bot")?;
    let computer_ids = validate_non_null_id_list(&filters.computer_ids, "computer", None)?;
    let sources = validate_non_null_id_list(&filters.sources, "source", Some(VALID_SOURCES))?;
    Ok(NormalizedFilters {
        provider_ids,
        account_ids,
        account_include_null,
        model_ids,
        model_include_null,
        minion_ids,
        minion_include_null,
        computer_ids,
        sources,
    })
}

fn checked_safe_metric(val: Option<i64>, known_count: i64) -> Result<KnownMetric, String> {
    if known_count <= 0 {
        return Ok(KnownMetric {
            value: None,
            known_count: 0,
        });
    }
    let v = val.unwrap_or(0);
    if !(-MAX_SAFE_JS_INT..=MAX_SAFE_JS_INT).contains(&v) {
        return Err("Usage total exceeds safe numeric range.".to_string());
    }
    Ok(KnownMetric {
        value: Some(v),
        known_count,
    })
}

fn usd_opt_to_micros(v: Option<f64>) -> Result<Option<i64>, String> {
    match v {
        None => Ok(None),
        Some(f) => {
            if !f.is_finite() || f < 0.0 {
                return Ok(None);
            }
            let scaled = (f * 1_000_000.0).round();
            if scaled > MAX_SAFE_JS_INT as f64 {
                return Err("Cost value exceeds safe numeric range.".to_string());
            }
            Ok(Some(scaled as i64))
        }
    }
}

// -----------------------------------------------------------------------------
// SQL Predicate & CTE Builder (allowlisted columns + bound parameters only)
// -----------------------------------------------------------------------------

#[derive(Default)]
struct SqlBuilder {
    sql: String,
    params: Vec<SqlValue>,
}

impl SqlBuilder {
    fn push_in_non_null(&mut self, col: &str, items: &[String]) {
        if items.is_empty() {
            return;
        }
        self.sql.push_str(" AND ");
        self.sql.push_str(col);
        self.sql.push_str(" IN (");
        for (i, item) in items.iter().enumerate() {
            if i > 0 {
                self.sql.push(',');
            }
            self.sql.push('?');
            self.params.push(SqlValue::Text(item.clone()));
        }
        self.sql.push(')');
    }

    fn push_in_nullable(&mut self, col: &str, items: &[String], include_null: bool) {
        if items.is_empty() && !include_null {
            return;
        }
        self.sql.push_str(" AND (");
        let mut wrote = false;
        if !items.is_empty() {
            self.sql.push_str(col);
            self.sql.push_str(" IN (");
            for (i, item) in items.iter().enumerate() {
                if i > 0 {
                    self.sql.push(',');
                }
                self.sql.push('?');
                self.params.push(SqlValue::Text(item.clone()));
            }
            self.sql.push(')');
            wrote = true;
        }
        if include_null {
            if wrote {
                self.sql.push_str(" OR ");
            }
            self.sql.push_str(col);
            self.sql.push_str(" IS NULL");
        }
        self.sql.push(')');
    }
}

fn build_usage_predicate(
    filters: &NormalizedFilters,
    include_source_filter: bool,
) -> (String, Vec<SqlValue>) {
    let mut b = SqlBuilder::default();
    b.push_in_non_null("u.provider_id", &filters.provider_ids);
    b.push_in_nullable(
        "u.account_id",
        &filters.account_ids,
        filters.account_include_null,
    );
    b.push_in_nullable("u.model_id", &filters.model_ids, filters.model_include_null);
    b.push_in_nullable(
        "u.minion_id",
        &filters.minion_ids,
        filters.minion_include_null,
    );
    b.push_in_non_null("u.computer_id", &filters.computer_ids);
    if include_source_filter {
        b.push_in_non_null("u.source", &filters.sources);
    }
    (b.sql, b.params)
}

fn build_range_filtered_cte(
    starts_at: i64,
    ends_at: i64,
    filters: &NormalizedFilters,
    include_source_filter: bool,
) -> (String, Vec<SqlValue>) {
    let mut params = Vec::with_capacity(18);
    let mut sql = String::from(
        "WITH filtered AS (SELECT u.* FROM usage_records u WHERE u.started_at >= ? AND u.started_at < ?",
    );
    params.push(SqlValue::Integer(starts_at));
    params.push(SqlValue::Integer(ends_at));
    let (pred_sql, pred_params) = build_usage_predicate(filters, include_source_filter);
    sql.push_str(&pred_sql);
    params.extend(pred_params);
    sql.push_str(" AND ");
    sql.push_str(EFFECTIVE_ROW_OVERLAP_SQL);
    sql.push(')');
    (sql, params)
}

fn build_filtered_cte(
    days: &[ResolvedDayBucket],
    filters: &NormalizedFilters,
    include_source_filter: bool,
) -> (String, Vec<SqlValue>) {
    let mut params = Vec::with_capacity(days.len() * 3 + 16);
    let mut sql = String::from("WITH days(day_key, lo, hi) AS (VALUES ");
    for (i, d) in days.iter().enumerate() {
        if i > 0 {
            sql.push(',');
        }
        sql.push_str("(?, ?, ?)");
        params.push(SqlValue::Text(d.day_key.clone()));
        params.push(SqlValue::Integer(d.starts_at));
        params.push(SqlValue::Integer(d.ends_at));
    }
    sql.push_str(
        "), filtered AS (SELECT u.*, d.day_key FROM days d JOIN usage_records u ON u.started_at >= d.lo AND u.started_at < d.hi WHERE 1 = 1",
    );
    let (pred_sql, pred_params) = build_usage_predicate(filters, include_source_filter);
    sql.push_str(&pred_sql);
    params.extend(pred_params);
    sql.push_str(" AND ");
    sql.push_str(EFFECTIVE_ROW_OVERLAP_SQL);
    sql.push(')');
    (sql, params)
}

fn aggregate_select_columns() -> String {
    format!(
        "COUNT(*) AS attempts,
         COUNT(DISTINCT {SESSION_TUPLE_SQL}) AS sessions,
         COUNT(DISTINCT {INFERRED_SESSION_TUPLE_SQL}) AS inferred_sessions,
         COALESCE(SUM(CASE WHEN u.attempt_number > 1 OR u.attempt_kind = 'schedule_retry' THEN 1 ELSE 0 END), 0) AS retry_count,
         COALESCE(SUM(CASE WHEN u.attempt_kind IN ('schedule_failover', 'chat_failover', 'delegation_failover', 'channel_failover') THEN 1 ELSE 0 END), 0) AS failover_count,
         COALESCE(SUM(CASE WHEN u.usage_coverage = 'measured' THEN 1 ELSE 0 END), 0) AS measured_count,
         COALESCE(SUM(CASE WHEN u.usage_coverage = 'partial' THEN 1 ELSE 0 END), 0) AS partial_count,
         COALESCE(SUM(CASE WHEN u.usage_coverage = 'unknown' THEN 1 ELSE 0 END), 0) AS unknown_count,
         SUM(u.uncached_input_tokens) AS sum_uncached,
         COUNT(u.uncached_input_tokens) AS cnt_uncached,
         SUM(u.cache_read_tokens) AS sum_cache_read,
         COUNT(u.cache_read_tokens) AS cnt_cache_read,
         SUM(u.cache_write_tokens) AS sum_cache_write,
         COUNT(u.cache_write_tokens) AS cnt_cache_write,
         SUM(u.output_tokens) AS sum_output,
         COUNT(u.output_tokens) AS cnt_output,
         SUM(u.reasoning_tokens) AS sum_reasoning,
         COUNT(u.reasoning_tokens) AS cnt_reasoning,
         SUM({ROW_TOTAL_TOKENS_SQL}) AS sum_total_tokens,
         COUNT({ROW_TOTAL_TOKENS_SQL}) AS cnt_total_tokens,
         SUM(CASE WHEN u.estimated_cost_usd IS NOT NULL THEN CAST(ROUND(u.estimated_cost_usd * 1000000.0) AS INTEGER) ELSE NULL END) AS sum_est_micros,
         COUNT(u.estimated_cost_usd) AS cnt_est,
         SUM(CASE WHEN u.estimated_cache_savings_usd IS NOT NULL THEN CAST(ROUND(u.estimated_cache_savings_usd * 1000000.0) AS INTEGER) ELSE NULL END) AS sum_sav_micros,
         COUNT(u.estimated_cache_savings_usd) AS cnt_sav,
         SUM(CASE WHEN u.reported_cost_usd IS NOT NULL THEN CAST(ROUND(u.reported_cost_usd * 1000000.0) AS INTEGER) ELSE NULL END) AS sum_rep_micros,
         COUNT(u.reported_cost_usd) AS cnt_rep"
    )
}

fn read_aggregate_totals(
    row: &rusqlite::Row<'_>,
    offset: usize,
) -> Result<UsageAggregateTotals, String> {
    let map_err = |e: rusqlite::Error| format!("Failed to read usage aggregate: {e}");
    let attempts: i64 = row.get(offset).map_err(map_err)?;
    let sessions: i64 = row.get(offset + 1).map_err(map_err)?;
    let inferred_sessions: i64 = row.get(offset + 2).map_err(map_err)?;
    let retry_count: i64 = row.get(offset + 3).map_err(map_err)?;
    let failover_count: i64 = row.get(offset + 4).map_err(map_err)?;
    let measured_count: i64 = row.get(offset + 5).map_err(map_err)?;
    let partial_count: i64 = row.get(offset + 6).map_err(map_err)?;
    let unknown_count: i64 = row.get(offset + 7).map_err(map_err)?;

    let uncached_input_tokens = checked_safe_metric(
        row.get(offset + 8).map_err(map_err)?,
        row.get(offset + 9).map_err(map_err)?,
    )?;
    let cache_read_tokens = checked_safe_metric(
        row.get(offset + 10).map_err(map_err)?,
        row.get(offset + 11).map_err(map_err)?,
    )?;
    let cache_write_tokens = checked_safe_metric(
        row.get(offset + 12).map_err(map_err)?,
        row.get(offset + 13).map_err(map_err)?,
    )?;
    let output_tokens = checked_safe_metric(
        row.get(offset + 14).map_err(map_err)?,
        row.get(offset + 15).map_err(map_err)?,
    )?;
    let reasoning_tokens = checked_safe_metric(
        row.get(offset + 16).map_err(map_err)?,
        row.get(offset + 17).map_err(map_err)?,
    )?;
    let total_tokens = checked_safe_metric(
        row.get(offset + 18).map_err(map_err)?,
        row.get(offset + 19).map_err(map_err)?,
    )?;
    let estimated_cost_micros = checked_safe_metric(
        row.get(offset + 20).map_err(map_err)?,
        row.get(offset + 21).map_err(map_err)?,
    )?;
    let estimated_cache_savings_micros = checked_safe_metric(
        row.get(offset + 22).map_err(map_err)?,
        row.get(offset + 23).map_err(map_err)?,
    )?;
    let reported_cost_micros = checked_safe_metric(
        row.get(offset + 24).map_err(map_err)?,
        row.get(offset + 25).map_err(map_err)?,
    )?;

    Ok(UsageAggregateTotals {
        attempts,
        sessions,
        inferred_sessions,
        retry_count,
        failover_count,
        measured_count,
        partial_count,
        unknown_count,
        uncached_input_tokens,
        cache_read_tokens,
        cache_write_tokens,
        output_tokens,
        reasoning_tokens,
        total_tokens,
        estimated_cost_micros,
        estimated_cache_savings_micros,
        reported_cost_micros,
    })
}

// -----------------------------------------------------------------------------
// Core Dashboard Read Queries (all executed in a single read transaction)
// -----------------------------------------------------------------------------

pub fn usage_totals_with_conn(
    conn: &Connection,
    resolved: &ResolvedUsageQuery,
) -> Result<(UsageAggregateTotals, SourceSplitTotals, i64), String> {
    let (cte, params) = build_range_filtered_cte(
        resolved.window.starts_at,
        resolved.window.ends_at,
        &resolved.filters,
        true,
    );
    let cols = aggregate_select_columns();
    let total_sql = format!("{cte} SELECT {cols} FROM filtered u");
    let totals = conn
        .prepare(&total_sql)
        .map_err(|e| format!("Failed to prepare usage totals query: {e}"))?
        .query_row(params_from_iter(params.iter()), |row| {
            Ok(read_aggregate_totals(row, 0))
        })
        .map_err(|e| format!("Failed to compute usage totals: {e}"))??;

    let split_sql = format!("{cte} SELECT u.source, {cols} FROM filtered u GROUP BY u.source");
    let mut stmt = conn
        .prepare(&split_sql)
        .map_err(|e| format!("Failed to prepare source split query: {e}"))?;
    let mut rows = stmt
        .query(params_from_iter(params.iter()))
        .map_err(|e| format!("Failed to run source split query: {e}"))?;
    let mut by_source = SourceSplitTotals::default();
    while let Some(row) = rows
        .next()
        .map_err(|e| format!("Failed to read source split row: {e}"))?
    {
        let src: String = row
            .get(0)
            .map_err(|e| format!("Failed to read source split key: {e}"))?;
        let agg = read_aggregate_totals(row, 1)?;
        if src == "mbots" {
            by_source.mbots = agg;
        } else if src == "imported" {
            by_source.imported = agg;
        }
    }

    // Count excluded imported overlaps matching the same range & non-overlap filters.
    let (pred_sql, pred_params) = build_usage_predicate(&resolved.filters, true);
    let mut ov_params = Vec::with_capacity(pred_params.len() + 2);
    ov_params.push(SqlValue::Integer(resolved.window.starts_at));
    ov_params.push(SqlValue::Integer(resolved.window.ends_at));
    ov_params.extend(pred_params);
    let ov_sql = format!(
        "SELECT COUNT(*) FROM usage_records u
         WHERE u.started_at >= ? AND u.started_at < ?
           AND u.source = 'imported'
           AND NULLIF(u.external_session_id, '') IS NOT NULL
           AND EXISTS (SELECT 1 FROM usage_records m WHERE m.source = 'mbots' AND m.computer_id = u.computer_id AND m.provider_id = u.provider_id AND m.account_id = u.account_id AND m.external_session_id = u.external_session_id)
           {pred_sql}"
    );

    let excluded_overlap_count: i64 = conn
        .prepare(&ov_sql)
        .map_err(|e| format!("Failed to prepare overlap count query: {e}"))?
        .query_row(params_from_iter(ov_params.iter()), |r| r.get(0))
        .map_err(|e| format!("Failed to count excluded overlaps: {e}"))?;

    Ok((totals, by_source, excluded_overlap_count))
}

pub fn usage_days_with_conn(
    conn: &Connection,
    resolved: &ResolvedUsageQuery,
) -> Result<Vec<UsageDayPoint>, String> {
    let (cte, params) = build_filtered_cte(&resolved.days, &resolved.filters, true);
    let cols = aggregate_select_columns();
    let sql = format!("{cte} SELECT u.day_key, {cols} FROM filtered u GROUP BY u.day_key ORDER BY u.day_key ASC");
    let mut stmt = conn
        .prepare(&sql)
        .map_err(|e| format!("Failed to prepare daily trend query: {e}"))?;
    let mut rows = stmt
        .query(params_from_iter(params.iter()))
        .map_err(|e| format!("Failed to execute daily trend query: {e}"))?;
    let mut by_day: HashMap<String, UsageAggregateTotals> = HashMap::new();
    while let Some(row) = rows
        .next()
        .map_err(|e| format!("Failed to read daily trend row: {e}"))?
    {
        let dk: String = row
            .get(0)
            .map_err(|e| format!("Failed to read trend day key: {e}"))?;
        let agg = read_aggregate_totals(row, 1)?;
        by_day.insert(dk, agg);
    }

    Ok(resolved
        .days
        .iter()
        .map(|d| UsageDayPoint {
            day_key: d.day_key.clone(),
            label: d.label.clone(),
            starts_at: d.starts_at,
            ends_at: d.ends_at,
            is_partial: d.is_partial,
            totals: by_day.remove(&d.day_key).unwrap_or_default(),
        })
        .collect())
}

const SUPPORTED_PROVIDER_ORDER: &[&str] = &["codex", "claude", "opencode", "antigravity"];

pub fn usage_provider_series_with_conn(
    conn: &Connection,
    resolved: &ResolvedUsageQuery,
) -> Result<Vec<UsageProviderSeries>, String> {
    let (cte, params) = build_filtered_cte(&resolved.days, &resolved.filters, true);
    let cols = aggregate_select_columns();

    // 1. Bounded grouping by provider (full scope — preserves distinct sessions across midnight).
    let totals_sql = format!(
        "{cte} SELECT u.provider_id, {cols} FROM filtered u GROUP BY u.provider_id"
    );
    let mut totals_stmt = conn
        .prepare(&totals_sql)
        .map_err(|e| format!("Failed to prepare provider series totals query: {e}"))?;
    let mut totals_rows = totals_stmt
        .query(params_from_iter(params.iter()))
        .map_err(|e| format!("Failed to execute provider series totals query: {e}"))?;
    let mut totals_by_provider: HashMap<String, UsageAggregateTotals> = HashMap::new();
    while let Some(row) = totals_rows
        .next()
        .map_err(|e| format!("Failed to read provider series totals row: {e}"))?
    {
        let pid: String = row
            .get(0)
            .map_err(|e| format!("Failed to read provider series provider_id: {e}"))?;
        let agg = read_aggregate_totals(row, 1)?;
        totals_by_provider.insert(pid, agg);
    }

    if totals_by_provider.is_empty() {
        return Ok(Vec::new());
    }

    // 2. Bounded grouping by (provider_id, day_key) aligned to resolved.days.
    let days_sql = format!(
        "{cte} SELECT u.provider_id, u.day_key, {cols} FROM filtered u GROUP BY u.provider_id, u.day_key ORDER BY u.provider_id ASC, u.day_key ASC"
    );
    let mut days_stmt = conn
        .prepare(&days_sql)
        .map_err(|e| format!("Failed to prepare provider daily series query: {e}"))?;
    let mut days_rows = days_stmt
        .query(params_from_iter(params.iter()))
        .map_err(|e| format!("Failed to execute provider daily series query: {e}"))?;
    let mut by_provider_day: HashMap<(String, String), UsageAggregateTotals> = HashMap::new();
    while let Some(row) = days_rows
        .next()
        .map_err(|e| format!("Failed to read provider daily series row: {e}"))?
    {
        let pid: String = row
            .get(0)
            .map_err(|e| format!("Failed to read provider daily series provider_id: {e}"))?;
        let dk: String = row
            .get(1)
            .map_err(|e| format!("Failed to read provider daily series day_key: {e}"))?;
        let agg = read_aggregate_totals(row, 2)?;
        by_provider_day.insert((pid, dk), agg);
    }

    let mut out = Vec::new();
    for pid in SUPPORTED_PROVIDER_ORDER {
        let Some(totals) = totals_by_provider.remove(*pid) else {
            continue;
        };
        if totals.attempts <= 0 {
            continue;
        }
        let days = resolved
            .days
            .iter()
            .map(|d| UsageDayPoint {
                day_key: d.day_key.clone(),
                label: d.label.clone(),
                starts_at: d.starts_at,
                ends_at: d.ends_at,
                is_partial: d.is_partial,
                totals: by_provider_day
                    .remove(&((*pid).to_string(), d.day_key.clone()))
                    .unwrap_or_default(),
            })
            .collect();
        out.push(UsageProviderSeries {
            provider_id: (*pid).to_string(),
            totals,
            days,
        });
    }
    Ok(out)
}

fn extract_latest_snapshot(encoded: Option<String>) -> Option<String> {
    let raw = encoded?;
    let mut parts = raw.splitn(3, '\x1f');
    let _ts = parts.next()?;
    let _id = parts.next()?;
    let snap = parts.next()?.trim();
    if snap.is_empty() {
        None
    } else {
        Some(snap.to_string())
    }
}

pub fn usage_breakdown_with_conn(
    conn: &Connection,
    resolved: &ResolvedUsageQuery,
) -> Result<(Vec<UsageBreakdownRow>, i64), String> {
    if resolved.group_by == "day" {
        let days = usage_days_with_conn(conn, resolved)?;
        let active: Vec<UsageBreakdownRow> = days
            .into_iter()
            .filter(|d| d.totals.attempts > 0)
            .map(|d| UsageBreakdownRow {
                key: d.day_key.clone(),
                filter_value: Some(d.day_key),
                label: d.label,
                secondary_label: if d.is_partial {
                    Some("Partial day".to_string())
                } else {
                    None
                },
                provider_id: None,
                computer_id: None,
                is_unknown: false,
                is_unavailable: false,
                totals: d.totals,
            })
            .collect();
        let total = active.len() as i64;
        let paged = active
            .into_iter()
            .skip(resolved.group_offset)
            .take(GROUP_PAGE_SIZE)
            .collect();
        return Ok((paged, total));
    }

    let (cte, mut params) = build_range_filtered_cte(
        resolved.window.starts_at,
        resolved.window.ends_at,
        &resolved.filters,
        true,
    );
    let cols = aggregate_select_columns();
    let (group_expr, select_meta, count_expr, order_sql) = match resolved.group_by.as_str() {
        "model" => (
            "u.provider_id, u.model_id",
            "u.provider_id AS g_prov, u.model_id AS g_val, NULL AS g_comp, NULL AS g_snap",
            "COUNT(DISTINCT json_array(u.provider_id, COALESCE(u.model_id, '')))",
            "attempts DESC, g_prov ASC, COALESCE(g_val, '') ASC",
        ),
        "bot" => (
            "u.minion_id",
            "NULL AS g_prov, u.minion_id AS g_val, NULL AS g_comp, MAX(CASE WHEN NULLIF(TRIM(u.minion_name_snapshot), '') IS NOT NULL THEN printf('%020lld', u.started_at) || char(31) || u.id || char(31) || u.minion_name_snapshot END) AS g_snap",
            "COUNT(DISTINCT COALESCE(u.minion_id, '__null__'))",
            "attempts DESC, COALESCE(g_val, '') ASC",
        ),
        "account" => (
            "u.computer_id, u.provider_id, u.account_id",
            "u.provider_id AS g_prov, u.account_id AS g_val, u.computer_id AS g_comp, MAX(CASE WHEN NULLIF(TRIM(u.account_name_snapshot), '') IS NOT NULL THEN printf('%020lld', u.started_at) || char(31) || u.id || char(31) || u.account_name_snapshot END) AS g_snap",
            "COUNT(DISTINCT json_array(u.computer_id, u.provider_id, COALESCE(u.account_id, '__null__')))",
            "attempts DESC, g_comp ASC, g_prov ASC, COALESCE(g_val, '') ASC",
        ),
        "computer" => (
            "u.computer_id",
            "NULL AS g_prov, u.computer_id AS g_val, u.computer_id AS g_comp, NULL AS g_snap",
            "COUNT(DISTINCT u.computer_id)",
            "attempts DESC, g_comp ASC",
        ),
        _ => return Err("Unsupported breakdown grouping.".to_string()),
    };

    let count_sql = format!("{cte} SELECT {count_expr} FROM filtered u");
    let group_count: i64 = conn
        .prepare(&count_sql)
        .map_err(|e| format!("Failed to prepare breakdown count: {e}"))?
        .query_row(params_from_iter(params.iter()), |r| r.get(0))
        .map_err(|e| format!("Failed to count breakdown rows: {e}"))?;

    // Lookup live names for bots, accounts, and paired computers so renames appear cleanly.
    let live_bots = load_live_minion_names(conn)?;
    let live_accounts = load_live_account_names(conn)?;
    let live_computers = load_live_computer_names(conn);

    let sql = format!(
        "{cte} SELECT {select_meta}, {cols} FROM filtered u GROUP BY {group_expr} ORDER BY {order_sql} LIMIT ? OFFSET ?"
    );
    params.push(SqlValue::Integer(GROUP_PAGE_SIZE as i64));
    params.push(SqlValue::Integer(resolved.group_offset as i64));

    let mut stmt = conn
        .prepare(&sql)
        .map_err(|e| format!("Failed to prepare breakdown query: {e}"))?;
    let mut rows = stmt
        .query(params_from_iter(params.iter()))
        .map_err(|e| format!("Failed to execute breakdown query: {e}"))?;
    let mut out = Vec::new();
    while let Some(row) = rows
        .next()
        .map_err(|e| format!("Failed to read breakdown row: {e}"))?
    {
        let g_prov: Option<String> = row.get(0).map_err(|e| format!("Breakdown error: {e}"))?;
        let g_val: Option<String> = row.get(1).map_err(|e| format!("Breakdown error: {e}"))?;
        let g_comp: Option<String> = row.get(2).map_err(|e| format!("Breakdown error: {e}"))?;
        let g_snap = extract_latest_snapshot(
            row.get::<_, Option<String>>(3)
                .map_err(|e| format!("Breakdown error: {e}"))?,
        );
        let totals = read_aggregate_totals(row, 4)?;

        let item = match resolved.group_by.as_str() {
            "model" => {
                let prov = g_prov.clone().unwrap_or_default();
                let is_unknown = g_val.as_deref().map(str::trim).unwrap_or("").is_empty();
                let label = if is_unknown {
                    "Unknown model".to_string()
                } else {
                    g_val.clone().unwrap_or_default()
                };
                UsageBreakdownRow {
                    key: format!("{prov}:{}", g_val.as_deref().unwrap_or("__unknown__")),
                    filter_value: if is_unknown { None } else { g_val },
                    label,
                    secondary_label: Some(provider_display_label(&prov)),
                    provider_id: Some(prov),
                    computer_id: None,
                    is_unknown,
                    is_unavailable: false,
                    totals,
                }
            }
            "bot" => {
                let is_unknown = g_val.is_none();
                let (label, secondary, unavailable) = match g_val.as_deref() {
                    None => (
                        "Outside / no bot".to_string(),
                        Some("Unattributed or outside CLI work".to_string()),
                        false,
                    ),
                    Some(mid) => match live_bots.get(mid) {
                        Some(name) => (name.clone(), None, false),
                        None => (
                            g_snap
                                .filter(|s| !s.trim().is_empty())
                                .unwrap_or_else(|| "Archived bot".to_string()),
                            Some("Archived bot".to_string()),
                            true,
                        ),
                    },
                };
                UsageBreakdownRow {
                    key: g_val
                        .clone()
                        .unwrap_or_else(|| "__unknown_bot__".to_string()),
                    filter_value: g_val,
                    label,
                    secondary_label: secondary,
                    provider_id: None,
                    computer_id: None,
                    is_unknown,
                    is_unavailable: unavailable,
                    totals,
                }
            }
            "account" => {
                let comp = g_comp.clone().unwrap_or_else(|| LOCAL_COMPUTER_ID.to_string());
                let prov = g_prov.clone().unwrap_or_default();
                let is_unknown = g_val.is_none();
                let (label, secondary, unavailable) = match g_val.as_deref() {
                    None => (
                        "Unknown account".to_string(),
                        Some(format!(
                            "{} · {}",
                            provider_display_label(&prov),
                            computer_label_for(&live_computers, &comp)
                        )),
                        false,
                    ),
                    Some(aid) => match live_accounts.get(&(comp.clone(), aid.to_string())) {
                        Some(name) => (
                            name.clone(),
                            Some(format!(
                                "{} · {}",
                                provider_display_label(&prov),
                                computer_label_for(&live_computers, &comp)
                            )),
                            false,
                        ),
                        None => (
                            g_snap
                                .filter(|s| !s.trim().is_empty())
                                .unwrap_or_else(|| "Removed account".to_string()),
                            Some(format!(
                                "{} · {} · Removed",
                                provider_display_label(&prov),
                                computer_label_for(&live_computers, &comp)
                            )),
                            true,
                        ),
                    },
                };
                UsageBreakdownRow {
                    key: format!(
                        "{comp}:{prov}:{}",
                        g_val.as_deref().unwrap_or("__unknown__")
                    ),
                    filter_value: g_val,
                    label,
                    secondary_label: secondary,
                    provider_id: Some(prov),
                    computer_id: Some(comp),
                    is_unknown,
                    is_unavailable: unavailable,
                    totals,
                }
            }
            "computer" => {
                let comp = g_comp.clone().unwrap_or_else(|| LOCAL_COMPUTER_ID.to_string());
                let is_local = comp == LOCAL_COMPUTER_ID;
                let label = computer_label_for(&live_computers, &comp);
                let secondary = if is_local {
                    Some("Local computer".to_string())
                } else {
                    Some("Paired computer".to_string())
                };
                UsageBreakdownRow {
                    key: comp.clone(),
                    filter_value: Some(comp.clone()),
                    label,
                    secondary_label: secondary,
                    provider_id: None,
                    computer_id: Some(comp),
                    is_unknown: false,
                    is_unavailable: false,
                    totals,
                }
            }
            _ => unreachable!(),
        };
        out.push(item);
    }

    Ok((out, group_count))
}

pub fn usage_page_with_conn(
    conn: &Connection,
    resolved: &ResolvedUsageQuery,
) -> Result<(Vec<UsageLedgerRow>, Option<UsageCursor>), String> {
    let (cte, mut params) = build_range_filtered_cte(
        resolved.window.starts_at,
        resolved.window.ends_at,
        &resolved.filters,
        true,
    );
    let mut sql = format!(
        "{cte} SELECT u.id, u.source, u.computer_id, u.provider_id, u.account_id,
                u.account_name_snapshot, u.model_id, u.attempt_kind, u.attempt_number,
                u.status, u.minion_id, u.minion_name_snapshot,
                u.uncached_input_tokens, u.cache_read_tokens, u.cache_write_tokens,
                u.output_tokens, u.reasoning_tokens, {ROW_TOTAL_TOKENS_SQL} AS total_tokens,
                u.usage_coverage, u.estimated_cost_usd, u.estimated_cache_savings_usd,
                u.reported_cost_usd, u.pricing_version, u.started_at, u.completed_at, u.duration_ms,
                u.selection_mode, u.selection_reason, u.fallback_state
         FROM filtered u"
    );
    if let Some(ref cursor) = resolved.cursor {
        sql.push_str(" WHERE (u.started_at < ? OR (u.started_at = ? AND u.id < ?))");
        params.push(SqlValue::Integer(cursor.started_at));
        params.push(SqlValue::Integer(cursor.started_at));
        params.push(SqlValue::Text(cursor.id.clone()));
    }
    sql.push_str(" ORDER BY u.started_at DESC, u.id DESC LIMIT ?");
    params.push(SqlValue::Integer((resolved.page_size + 1) as i64));

    let live_bots = load_live_minion_names(conn)?;
    let live_accounts = load_live_account_names(conn)?;
    let live_computers = load_live_computer_names(conn);

    let mut stmt = conn
        .prepare(&sql)
        .map_err(|e| format!("Failed to prepare ledger page query: {e}"))?;
    let mut rows = stmt
        .query(params_from_iter(params.iter()))
        .map_err(|e| format!("Failed to execute ledger page query: {e}"))?;
    let mut out = Vec::with_capacity(resolved.page_size + 1);
    while let Some(row) = rows
        .next()
        .map_err(|e| format!("Failed to read ledger page row: {e}"))?
    {
        let map_err = |e: rusqlite::Error| format!("Ledger row decode error: {e}");
        let computer_id: String = row.get(2).map_err(map_err)?;
        let account_id: Option<String> = row.get(4).map_err(map_err)?;
        let snap_account: String = row.get(5).map_err(map_err)?;
        let minion_id: Option<String> = row.get(10).map_err(map_err)?;
        let snap_minion: Option<String> = row.get(11).map_err(map_err)?;

        let display_account = account_id
            .as_ref()
            .and_then(|aid| live_accounts.get(&(computer_id.clone(), aid.clone())).cloned())
            .unwrap_or(snap_account);
        let display_minion = minion_id
            .as_ref()
            .and_then(|mid| live_bots.get(mid).cloned())
            .or(snap_minion);

        out.push(UsageLedgerRow {
            id: row.get(0).map_err(map_err)?,
            source: row.get(1).map_err(map_err)?,
            computer_label: computer_label_for(&live_computers, &computer_id),
            computer_id,
            provider_id: row.get(3).map_err(map_err)?,
            account_id,
            account_name_snapshot: display_account,
            model_id: row.get(6).map_err(map_err)?,
            attempt_kind: row.get(7).map_err(map_err)?,
            attempt_number: row.get(8).map_err(map_err)?,
            status: row.get(9).map_err(map_err)?,
            minion_id,
            minion_name_snapshot: display_minion,
            uncached_input_tokens: row.get(12).map_err(map_err)?,
            cache_read_tokens: row.get(13).map_err(map_err)?,
            cache_write_tokens: row.get(14).map_err(map_err)?,
            output_tokens: row.get(15).map_err(map_err)?,
            reasoning_tokens: row.get(16).map_err(map_err)?,
            total_tokens: row.get(17).map_err(map_err)?,
            usage_coverage: row.get(18).map_err(map_err)?,
            estimated_cost_micros: usd_opt_to_micros(row.get(19).map_err(map_err)?)?,
            estimated_cache_savings_micros: usd_opt_to_micros(row.get(20).map_err(map_err)?)?,
            reported_cost_micros: usd_opt_to_micros(row.get(21).map_err(map_err)?)?,
            pricing_version: row.get(22).map_err(map_err)?,
            started_at: row.get(23).map_err(map_err)?,
            completed_at: row.get(24).map_err(map_err)?,
            duration_ms: row.get(25).map_err(map_err)?,
            selection_mode: row.get(26).map_err(map_err)?,
            selection_reason: row.get(27).map_err(map_err)?,
            fallback_state: row.get(28).map_err(map_err)?,
        });
    }

    let next_cursor = if out.len() > resolved.page_size {
        out.truncate(resolved.page_size);
        out.last().map(|last| UsageCursor {
            started_at: last.started_at,
            id: last.id.clone(),
        })
    } else {
        None
    };

    Ok((out, next_cursor))
}

pub fn usage_facets_with_conn(
    conn: &Connection,
    resolved: &ResolvedUsageQuery,
) -> Result<UsageDashboardFacets, String> {
    let live_bots = load_live_minion_names(conn)?;
    let live_accounts = load_live_account_names(conn)?;

    // Range-wide effective rows (no field predicates) so filter lists offer all distinct values in range.
    let empty_filters = NormalizedFilters::default();
    let (cte, base_params) = build_range_filtered_cte(
        resolved.window.starts_at,
        resolved.window.ends_at,
        &empty_filters,
        false,
    );

    let search_for = |field: &str| -> (String, usize) {
        if let Some(ref fp) = resolved.facet_page {
            if fp.field == field {
                return (fp.search.to_ascii_lowercase(), fp.offset);
            }
        }
        (String::new(), 0)
    };

    // 1. Providers
    let providers = {
        let (search, offset) = search_for("provider");
        let sql = format!(
            "{cte} SELECT u.provider_id, COUNT(*) AS cnt FROM filtered u GROUP BY u.provider_id ORDER BY cnt DESC, u.provider_id ASC"
        );
        let mut stmt = conn
            .prepare(&sql)
            .map_err(|e| format!("Facet provider query error: {e}"))?;
        let mut rows = stmt
            .query(params_from_iter(base_params.iter()))
            .map_err(|e| format!("Facet provider exec error: {e}"))?;
        let mut all = Vec::new();
        while let Some(r) = rows.next().map_err(|e| format!("Facet error: {e}"))? {
            let pid: String = r.get(0).map_err(|e| format!("Facet error: {e}"))?;
            let cnt: i64 = r.get(1).map_err(|e| format!("Facet error: {e}"))?;
            let label = provider_display_label(&pid);
            if search.is_empty()
                || label.to_ascii_lowercase().contains(&search)
                || pid.to_ascii_lowercase().contains(&search)
            {
                all.push(UsageFacetOption {
                    value: Some(pid),
                    label,
                    secondary_label: None,
                    count: cnt,
                    is_unknown: false,
                });
            }
        }
        page_facet_options(all, offset)
    };

    // 2. Accounts (range records + any accounts with quota/history on selected computers)
    let live_computers_facets = load_live_computer_names(conn);
    let accounts = {
        let (search, offset) = search_for("account");
        let sql = format!(
            "{cte} SELECT u.account_id,
                   MAX(CASE WHEN NULLIF(TRIM(u.account_name_snapshot), '') IS NOT NULL THEN printf('%020lld', u.started_at) || char(31) || u.id || char(31) || u.account_name_snapshot END) AS snap,
                   MIN(u.computer_id) AS comp,
                   MIN(u.provider_id) AS prov,
                   COUNT(*) AS cnt
             FROM filtered u
             GROUP BY u.account_id
             ORDER BY cnt DESC, COALESCE(u.account_id, '') ASC"
        );
        let mut stmt = conn
            .prepare(&sql)
            .map_err(|e| format!("Facet account query error: {e}"))?;
        let mut rows = stmt
            .query(params_from_iter(base_params.iter()))
            .map_err(|e| format!("Facet account exec error: {e}"))?;
        let mut seen_ids: HashSet<String> = HashSet::new();
        let mut all = Vec::new();
        while let Some(r) = rows.next().map_err(|e| format!("Facet error: {e}"))? {
            let aid: Option<String> = r.get(0).map_err(|e| format!("Facet error: {e}"))?;
            let snap = extract_latest_snapshot(
                r.get::<_, Option<String>>(1)
                    .map_err(|e| format!("Facet error: {e}"))?,
            );
            let comp: String = r.get(2).map_err(|e| format!("Facet error: {e}"))?;
            let prov: String = r.get(3).map_err(|e| format!("Facet error: {e}"))?;
            let cnt: i64 = r.get(4).map_err(|e| format!("Facet error: {e}"))?;
            let (label, sec, is_unknown) = match aid.as_deref() {
                None => ("Unknown account".to_string(), None, true),
                Some(id) => {
                    seen_ids.insert(id.to_string());
                    let live = live_accounts.get(&(comp.clone(), id.to_string())).cloned();
                    let name = live.unwrap_or_else(|| {
                        snap.filter(|s| !s.trim().is_empty())
                            .unwrap_or_else(|| "Removed account".to_string())
                    });
                    (
                        name,
                        Some(format!(
                            "{} · {}",
                            provider_display_label(&prov),
                            computer_label_for(&live_computers_facets, &comp)
                        )),
                        false,
                    )
                }
            };
            if search.is_empty()
                || label.to_ascii_lowercase().contains(&search)
                || sec
                    .as_deref()
                    .unwrap_or("")
                    .to_ascii_lowercase()
                    .contains(&search)
            {
                all.push(UsageFacetOption {
                    value: aid,
                    label,
                    secondary_label: sec,
                    count: cnt,
                    is_unknown,
                });
            }
        }
        // Also include live accounts with 0 attempts in range so the owner can inspect their limits.
        let mut acct_stmt = conn
            .prepare("SELECT id, computer_id, provider_id, name FROM provider_accounts ORDER BY computer_id ASC, name ASC")
            .map_err(|e| format!("Live accounts facet error: {e}"))?;
        let mut acct_rows = acct_stmt
            .query([])
            .map_err(|e| format!("Live accounts facet exec error: {e}"))?;
        while let Some(r) = acct_rows.next().map_err(|e| format!("Facet error: {e}"))? {
            let aid: String = r.get(0).map_err(|e| format!("Facet error: {e}"))?;
            if seen_ids.contains(&aid) {
                continue;
            }
            let comp: String = r.get(1).map_err(|e| format!("Facet error: {e}"))?;
            let prov: String = r.get(2).map_err(|e| format!("Facet error: {e}"))?;
            let name: String = r.get(3).map_err(|e| format!("Facet error: {e}"))?;
            let sec = Some(format!(
                "{} · {}",
                provider_display_label(&prov),
                computer_label_for(&live_computers_facets, &comp)
            ));
            if search.is_empty()
                || name.to_ascii_lowercase().contains(&search)
                || sec
                    .as_deref()
                    .unwrap_or("")
                    .to_ascii_lowercase()
                    .contains(&search)
            {
                all.push(UsageFacetOption {
                    value: Some(aid),
                    label: name,
                    secondary_label: sec,
                    count: 0,
                    is_unknown: false,
                });
            }
        }
        page_facet_options(all, offset)
    };

    // 3. Models
    let models = {
        let (search, offset) = search_for("model");
        let sql = format!(
            "{cte} SELECT u.model_id, COUNT(*) AS cnt FROM filtered u GROUP BY u.model_id ORDER BY cnt DESC, COALESCE(u.model_id, '') ASC"
        );
        let mut stmt = conn
            .prepare(&sql)
            .map_err(|e| format!("Facet model query error: {e}"))?;
        let mut rows = stmt
            .query(params_from_iter(base_params.iter()))
            .map_err(|e| format!("Facet model exec error: {e}"))?;
        let mut all = Vec::new();
        while let Some(r) = rows.next().map_err(|e| format!("Facet error: {e}"))? {
            let mid: Option<String> = r.get(0).map_err(|e| format!("Facet error: {e}"))?;
            let cnt: i64 = r.get(1).map_err(|e| format!("Facet error: {e}"))?;
            let is_unknown = mid.as_deref().map(str::trim).unwrap_or("").is_empty();
            let label = if is_unknown {
                "Unknown model".to_string()
            } else {
                mid.clone().unwrap_or_default()
            };
            if search.is_empty() || label.to_ascii_lowercase().contains(&search) {
                all.push(UsageFacetOption {
                    value: if is_unknown { None } else { mid },
                    label,
                    secondary_label: None,
                    count: cnt,
                    is_unknown,
                });
            }
        }
        page_facet_options(all, offset)
    };

    // 4. Bots (including archived bots from range snapshots + live bots)
    let bots = {
        let (search, offset) = search_for("bot");
        let sql = format!(
            "{cte} SELECT u.minion_id,
                   MAX(CASE WHEN NULLIF(TRIM(u.minion_name_snapshot), '') IS NOT NULL THEN printf('%020lld', u.started_at) || char(31) || u.id || char(31) || u.minion_name_snapshot END) AS snap,
                   COUNT(*) AS cnt
             FROM filtered u
             GROUP BY u.minion_id
             ORDER BY cnt DESC, COALESCE(u.minion_id, '') ASC"
        );
        let mut stmt = conn
            .prepare(&sql)
            .map_err(|e| format!("Facet bot query error: {e}"))?;
        let mut rows = stmt
            .query(params_from_iter(base_params.iter()))
            .map_err(|e| format!("Facet bot exec error: {e}"))?;
        let mut seen_ids: HashSet<String> = HashSet::new();
        let mut all = Vec::new();
        while let Some(r) = rows.next().map_err(|e| format!("Facet error: {e}"))? {
            let mid: Option<String> = r.get(0).map_err(|e| format!("Facet error: {e}"))?;
            let snap = extract_latest_snapshot(
                r.get::<_, Option<String>>(1)
                    .map_err(|e| format!("Facet error: {e}"))?,
            );
            let cnt: i64 = r.get(2).map_err(|e| format!("Facet error: {e}"))?;
            let (label, sec, is_unknown) = match mid.as_deref() {
                None => (
                    "Outside / no bot".to_string(),
                    Some("No attributed bot".to_string()),
                    true,
                ),
                Some(id) => {
                    seen_ids.insert(id.to_string());
                    match live_bots.get(id) {
                        Some(name) => (name.clone(), None, false),
                        None => (
                            snap.filter(|s| !s.trim().is_empty())
                                .unwrap_or_else(|| "Archived bot".to_string()),
                            Some("Archived".to_string()),
                            false,
                        ),
                    }
                }
            };
            if search.is_empty() || label.to_ascii_lowercase().contains(&search) {
                all.push(UsageFacetOption {
                    value: mid,
                    label,
                    secondary_label: sec,
                    count: cnt,
                    is_unknown,
                });
            }
        }
        let mut bot_entries: Vec<(&String, &String)> = live_bots.iter().collect();
        bot_entries.sort_by(|a, b| a.1.cmp(b.1).then_with(|| a.0.cmp(b.0)));
        for (id, name) in bot_entries {
            if seen_ids.contains(id) {
                continue;
            }
            if search.is_empty() || name.to_ascii_lowercase().contains(&search) {
                all.push(UsageFacetOption {
                    value: Some(id.clone()),
                    label: name.clone(),
                    secondary_label: None,
                    count: 0,
                    is_unknown: false,
                });
            }
        }
        page_facet_options(all, offset)
    };

    // 5. Computers (union of range records, provider_accounts, paired_computers, and quota snapshots)
    let computers = {
        let (search, offset) = search_for("computer");
        let sql = format!(
            "{cte} SELECT u.computer_id, COUNT(*) AS cnt FROM filtered u GROUP BY u.computer_id ORDER BY cnt DESC, u.computer_id ASC"
        );
        let mut stmt = conn
            .prepare(&sql)
            .map_err(|e| format!("Facet computer query error: {e}"))?;
        let mut rows = stmt
            .query(params_from_iter(base_params.iter()))
            .map_err(|e| format!("Facet computer exec error: {e}"))?;
        let mut counts: BTreeMap<String, i64> = BTreeMap::new();
        counts.insert(LOCAL_COMPUTER_ID.to_string(), 0);
        while let Some(r) = rows.next().map_err(|e| format!("Facet error: {e}"))? {
            let cid: String = r.get(0).map_err(|e| format!("Facet error: {e}"))?;
            let cnt: i64 = r.get(1).map_err(|e| format!("Facet error: {e}"))?;
            counts.insert(cid, cnt);
        }
        for extra_sql in [
            "SELECT DISTINCT computer_id FROM provider_accounts",
            "SELECT DISTINCT computer_id FROM provider_quota_snapshots",
            "SELECT DISTINCT device_id FROM paired_computers WHERE status = 'paired'",
        ] {
            if let Ok(mut s) = conn.prepare(extra_sql) {
                if let Ok(mut rs) = s.query([]) {
                    while let Ok(Some(r)) = rs.next() {
                        if let Ok(cid) = r.get::<_, String>(0) {
                            counts.entry(cid).or_insert(0);
                        }
                    }
                }
            }
        }
        let mut all: Vec<UsageFacetOption> = counts
            .into_iter()
            .filter_map(|(cid, cnt)| {
                let label = computer_label_for(&live_computers_facets, &cid);
                if search.is_empty()
                    || label.to_ascii_lowercase().contains(&search)
                    || cid.to_ascii_lowercase().contains(&search)
                {
                    Some(UsageFacetOption {
                        value: Some(cid),
                        label,
                        secondary_label: None,
                        count: cnt,
                        is_unknown: false,
                    })
                } else {
                    None
                }
            })
            .collect();
        all.sort_by(|a, b| {
            let a_local = a.value.as_deref() == Some(LOCAL_COMPUTER_ID);
            let b_local = b.value.as_deref() == Some(LOCAL_COMPUTER_ID);
            b_local
                .cmp(&a_local)
                .then_with(|| b.count.cmp(&a.count))
                .then_with(|| a.label.cmp(&b.label))
        });
        page_facet_options(all, offset)
    };

    // 6. Sources
    let sources = {
        let sql = format!(
            "{cte} SELECT u.source, COUNT(*) AS cnt FROM filtered u GROUP BY u.source"
        );
        let mut stmt = conn
            .prepare(&sql)
            .map_err(|e| format!("Facet source query error: {e}"))?;
        let mut rows = stmt
            .query(params_from_iter(base_params.iter()))
            .map_err(|e| format!("Facet source exec error: {e}"))?;
        let mut mbots_cnt = 0i64;
        let mut imp_cnt = 0i64;
        while let Some(r) = rows.next().map_err(|e| format!("Facet error: {e}"))? {
            let src: String = r.get(0).map_err(|e| format!("Facet error: {e}"))?;
            let cnt: i64 = r.get(1).map_err(|e| format!("Facet error: {e}"))?;
            if src == "mbots" {
                mbots_cnt = cnt;
            } else if src == "imported" {
                imp_cnt = cnt;
            }
        }
        UsageFacetList {
            options: vec![
                UsageFacetOption {
                    value: Some("mbots".to_string()),
                    label: "M Bots".to_string(),
                    secondary_label: Some("Local attempt log".to_string()),
                    count: mbots_cnt,
                    is_unknown: false,
                },
                UsageFacetOption {
                    value: Some("imported".to_string()),
                    label: "Outside imported".to_string(),
                    secondary_label: Some("Opt-in CLI history".to_string()),
                    count: imp_cnt,
                    is_unknown: false,
                },
            ],
            has_more: false,
            total_options: 2,
        }
    };

    Ok(UsageDashboardFacets {
        providers,
        accounts,
        models,
        bots,
        computers,
        sources,
    })
}

fn page_facet_options(all: Vec<UsageFacetOption>, offset: usize) -> UsageFacetList {
    let total_options = all.len() as i64;
    let slice: Vec<UsageFacetOption> = all
        .into_iter()
        .skip(offset)
        .take(FACET_PAGE_SIZE + 1)
        .collect();
    let has_more = slice.len() > FACET_PAGE_SIZE;
    let options = slice.into_iter().take(FACET_PAGE_SIZE).collect();
    UsageFacetList {
        options,
        has_more,
        total_options,
    }
}

fn load_live_minion_names(conn: &Connection) -> Result<HashMap<String, String>, String> {
    let mut stmt = conn
        .prepare("SELECT id, name FROM minions")
        .map_err(|e| format!("Failed to load bot names: {e}"))?;
    let rows = stmt
        .query_map([], |r| Ok((r.get::<_, String>(0)?, r.get::<_, String>(1)?)))
        .map_err(|e| format!("Failed to query bot names: {e}"))?;
    let mut map = HashMap::new();
    for row in rows {
        let (id, name) = row.map_err(|e| format!("Failed to collect bot name: {e}"))?;
        map.insert(id, name);
    }
    Ok(map)
}

fn load_live_account_names(
    conn: &Connection,
) -> Result<HashMap<(String, String), String>, String> {
    let mut stmt = conn
        .prepare("SELECT computer_id, id, name FROM provider_accounts")
        .map_err(|e| format!("Failed to load account names: {e}"))?;
    let rows = stmt
        .query_map([], |r| {
            Ok((
                r.get::<_, String>(0)?,
                r.get::<_, String>(1)?,
                r.get::<_, String>(2)?,
            ))
        })
        .map_err(|e| format!("Failed to query account names: {e}"))?;
    let mut map = HashMap::new();
    for row in rows {
        let (comp, id, name) = row.map_err(|e| format!("Failed to collect account name: {e}"))?;
        map.insert((comp, id), name);
    }
    if let Ok(mut rstmt) =
        conn.prepare("SELECT computer_id, account_id, name FROM remote_computer_accounts")
    {
        if let Ok(rrows) = rstmt.query_map([], |r| {
            Ok((
                r.get::<_, String>(0)?,
                r.get::<_, String>(1)?,
                r.get::<_, String>(2)?,
            ))
        }) {
            for (comp, aid, name) in rrows.flatten() {
                map.entry((comp, aid)).or_insert(name);
            }
        }
    }
    Ok(map)
}

// -----------------------------------------------------------------------------
// Shared Subscription Quota Collapse (Task 4)
// -----------------------------------------------------------------------------

pub fn is_valid_vendor_fingerprint(raw: Option<&str>) -> Option<&str> {
    let s = raw?.trim();
    let hex = s.strip_prefix("sha256:")?;
    if hex.len() == 64 && hex.bytes().all(|b| b.is_ascii_hexdigit()) {
        Some(s)
    } else {
        None
    }
}

fn canonical_window_label(label: &str) -> String {
    label
        .split_whitespace()
        .collect::<Vec<_>>()
        .join(" ")
        .to_ascii_lowercase()
}

pub fn collapse_quota_windows_with_conn(
    conn: &Connection,
    filters: &NormalizedFilters,
    now_ms_val: i64,
) -> Result<Vec<CollapsedQuotaLimit>, String> {
    // Load accounts matching provider, account, and computer filters (ignores dates, source, model, bot).
    let mut acct_sql = String::from(
        "SELECT computer_id, id, provider_id, name FROM provider_accounts WHERE 1 = 1",
    );
    let mut acct_params: Vec<SqlValue> = Vec::new();
    if !filters.provider_ids.is_empty() {
        acct_sql.push_str(" AND provider_id IN (");
        for (i, p) in filters.provider_ids.iter().enumerate() {
            if i > 0 {
                acct_sql.push(',');
            }
            acct_sql.push('?');
            acct_params.push(SqlValue::Text(p.clone()));
        }
        acct_sql.push(')');
    }
    if !filters.account_ids.is_empty() || filters.account_include_null {
        if filters.account_ids.is_empty() {
            // Only NULL account requested -> no named provider_accounts match.
            acct_sql.push_str(" AND 1 = 0");
        } else {
            acct_sql.push_str(" AND id IN (");
            for (i, a) in filters.account_ids.iter().enumerate() {
                if i > 0 {
                    acct_sql.push(',');
                }
                acct_sql.push('?');
                acct_params.push(SqlValue::Text(a.clone()));
            }
            acct_sql.push(')');
        }
    }
    if !filters.computer_ids.is_empty() {
        acct_sql.push_str(" AND computer_id IN (");
        for (i, c) in filters.computer_ids.iter().enumerate() {
            if i > 0 {
                acct_sql.push(',');
            }
            acct_sql.push('?');
            acct_params.push(SqlValue::Text(c.clone()));
        }
        acct_sql.push(')');
    }
    acct_sql.push_str(" ORDER BY provider_id ASC, computer_id ASC, name ASC");

    let mut acct_stmt = conn
        .prepare(&acct_sql)
        .map_err(|e| format!("Failed to prepare quota accounts query: {e}"))?;
    let mut acct_rows = acct_stmt
        .query(params_from_iter(acct_params.iter()))
        .map_err(|e| format!("Failed to query quota accounts: {e}"))?;
    let mut accounts: Vec<(String, String, String, String)> = Vec::new();
    let mut acct_name_map: HashMap<(String, String), String> = HashMap::new();
    while let Some(r) = acct_rows
        .next()
        .map_err(|e| format!("Failed to read quota account: {e}"))?
    {
        let comp: String = r.get(0).map_err(|e| format!("Quota account error: {e}"))?;
        let id: String = r.get(1).map_err(|e| format!("Quota account error: {e}"))?;
        let prov: String = r.get(2).map_err(|e| format!("Quota account error: {e}"))?;
        let name: String = r.get(3).map_err(|e| format!("Quota account error: {e}"))?;
        acct_name_map.insert((comp.clone(), id.clone()), name.clone());
        accounts.push((comp, id, prov, name));
    }

    // Load cached snapshots across matching providers, accounts, and computers.
    let mut snap_sql = String::from(
        "SELECT id, computer_id, account_id, provider_id, vendor_account_fingerprint,
                plan_label, window_label, used_percent, resets_at, status, note, captured_at
         FROM provider_quota_snapshots
         WHERE 1 = 1",
    );
    let mut snap_params: Vec<SqlValue> = Vec::new();
    if !filters.provider_ids.is_empty() {
        snap_sql.push_str(" AND provider_id IN (");
        for (i, p) in filters.provider_ids.iter().enumerate() {
            if i > 0 {
                snap_sql.push(',');
            }
            snap_sql.push('?');
            snap_params.push(SqlValue::Text(p.clone()));
        }
        snap_sql.push(')');
    }
    if !filters.account_ids.is_empty() || filters.account_include_null {
        if filters.account_ids.is_empty() {
            snap_sql.push_str(" AND 1 = 0");
        } else {
            snap_sql.push_str(" AND account_id IN (");
            for (i, a) in filters.account_ids.iter().enumerate() {
                if i > 0 {
                    snap_sql.push(',');
                }
                snap_sql.push('?');
                snap_params.push(SqlValue::Text(a.clone()));
            }
            snap_sql.push(')');
        }
    }
    if !filters.computer_ids.is_empty() {
        snap_sql.push_str(" AND computer_id IN (");
        for (i, c) in filters.computer_ids.iter().enumerate() {
            if i > 0 {
                snap_sql.push(',');
            }
            snap_sql.push('?');
            snap_params.push(SqlValue::Text(c.clone()));
        }
        snap_sql.push(')');
    }
    snap_sql.push_str(" ORDER BY captured_at DESC, id DESC");

    #[derive(Clone)]
    struct RawSnap {
        id: String,
        computer_id: String,
        account_id: String,
        provider_id: String,
        fingerprint: Option<String>,
        plan_label: Option<String>,
        window_label: String,
        used_percent: Option<f64>,
        resets_at: Option<i64>,
        status: String,
        note: Option<String>,
        captured_at: i64,
    }

    let mut snap_stmt = conn
        .prepare(&snap_sql)
        .map_err(|e| format!("Failed to prepare quota snapshots query: {e}"))?;
    let mut snap_rows = snap_stmt
        .query(params_from_iter(snap_params.iter()))
        .map_err(|e| format!("Failed to query quota snapshots: {e}"))?;
    let mut snaps: Vec<RawSnap> = Vec::new();
    let mut accounts_with_snaps: HashSet<(String, String)> = HashSet::new();
    while let Some(r) = snap_rows
        .next()
        .map_err(|e| format!("Failed to read quota snapshot: {e}"))?
    {
        let map_err = |e: rusqlite::Error| format!("Quota snapshot decode error: {e}");
        let computer_id: String = r.get(1).map_err(map_err)?;
        let account_id: String = r.get(2).map_err(map_err)?;
        accounts_with_snaps.insert((computer_id.clone(), account_id.clone()));
        snaps.push(RawSnap {
            id: r.get(0).map_err(map_err)?,
            computer_id,
            account_id,
            provider_id: r.get(3).map_err(map_err)?,
            fingerprint: r.get(4).map_err(map_err)?,
            plan_label: r.get(5).map_err(map_err)?,
            window_label: r.get(6).map_err(map_err)?,
            used_percent: r.get(7).map_err(map_err)?,
            resets_at: r.get(8).map_err(map_err)?,
            status: r.get(9).map_err(map_err)?,
            note: r.get(10).map_err(map_err)?,
            captured_at: r.get(11).map_err(map_err)?,
        });
    }

    // Group key: (is_fingerprint, provider_id, identity_key) -> (members, window_map)
    #[derive(Hash, PartialEq, Eq, Clone, PartialOrd, Ord)]
    struct GroupKey {
        provider_id: String,
        verified_fp: bool,
        identity: String,
    }

    struct GroupBucket {
        members: BTreeMap<(String, String), QuotaMemberRef>,
        windows: BTreeMap<String, RawSnap>,
    }

    let live_computers = load_live_computer_names(conn);
    let mut groups: BTreeMap<GroupKey, GroupBucket> = BTreeMap::new();
    for snap in snaps {
        let valid_fp = is_valid_vendor_fingerprint(snap.fingerprint.as_deref());
        let gkey = if let Some(fp) = valid_fp {
            GroupKey {
                provider_id: snap.provider_id.clone(),
                verified_fp: true,
                identity: fp.to_ascii_lowercase(),
            }
        } else {
            GroupKey {
                provider_id: snap.provider_id.clone(),
                verified_fp: false,
                identity: format!("{}::{}", snap.computer_id, snap.account_id),
            }
        };

        let bucket = groups.entry(gkey).or_insert_with(|| GroupBucket {
            members: BTreeMap::new(),
            windows: BTreeMap::new(),
        });
        let acct_name = acct_name_map
            .get(&(snap.computer_id.clone(), snap.account_id.clone()))
            .cloned()
            .unwrap_or_else(|| snap.account_id.clone());
        bucket.members.insert(
            (snap.computer_id.clone(), snap.account_id.clone()),
            QuotaMemberRef {
                computer_label: computer_label_for(&live_computers, &snap.computer_id),
                computer_id: snap.computer_id.clone(),
                account_id: snap.account_id.clone(),
                account_name: acct_name,
            },
        );

        let wkey = canonical_window_label(&snap.window_label);
        match bucket.windows.get(&wkey) {
            Some(existing)
                if (existing.captured_at, existing.id.as_str())
                    >= (snap.captured_at, snap.id.as_str()) => {}
            _ => {
                bucket.windows.insert(wkey, snap);
            }
        }
    }

    let mut collapsed: Vec<CollapsedQuotaLimit> = Vec::new();
    let mut seq = 0usize;
    for (gkey, bucket) in groups {
        let members: Vec<QuotaMemberRef> = bucket.members.into_values().collect();
        for (_wkey, win) in bucket.windows {
            seq += 1;
            let (status, used_percent, remaining_percent, note) =
                normalize_quota_reading(&win.status, win.used_percent, win.resets_at, win.note, now_ms_val);
            collapsed.push(CollapsedQuotaLimit {
                id: format!("lim-{seq}-{}", win.id),
                provider_id: gkey.provider_id.clone(),
                shared_verified: gkey.verified_fp,
                plan_label: win.plan_label,
                window_label: win.window_label,
                status,
                used_percent,
                remaining_percent,
                resets_at: win.resets_at,
                captured_at: (win.captured_at > 0).then_some(win.captured_at),
                note,
                members: members.clone(),
            });
        }
    }

    // Keep no-snapshot accounts visible so owners always see unchecked providers/accounts.
    for (comp, aid, prov, name) in accounts {
        if accounts_with_snaps.contains(&(comp.clone(), aid.clone())) {
            continue;
        }
        seq += 1;
        let note = match prov.as_str() {
            "codex" => "No limit snapshot recorded yet. Check quota or run a turn.".to_string(),
            "antigravity" => "No quota check recorded yet. Select Check quota when signed in.".to_string(),
            _ => format!(
                "{} does not report remaining subscription limits locally.",
                provider_display_label(&prov)
            ),
        };
        collapsed.push(CollapsedQuotaLimit {
            id: format!("lim-empty-{seq}-{comp}-{aid}"),
            provider_id: prov,
            shared_verified: false,
            plan_label: None,
            window_label: "Subscription limits".to_string(),
            status: "unknown".to_string(),
            used_percent: None,
            remaining_percent: None,
            resets_at: None,
            captured_at: None,
            note: Some(note),
            members: vec![QuotaMemberRef {
                computer_label: computer_label_for(&live_computers, &comp),
                computer_id: comp,
                account_id: aid,
                account_name: name,
            }],
        });
    }

    collapsed.sort_by(|a, b| {
        provider_sort_rank(&a.provider_id)
            .cmp(&provider_sort_rank(&b.provider_id))
            .then_with(|| b.shared_verified.cmp(&a.shared_verified))
            .then_with(|| a.window_label.cmp(&b.window_label))
            .then_with(|| a.id.cmp(&b.id))
    });

    Ok(collapsed)
}

fn provider_sort_rank(provider_id: &str) -> u8 {
    match provider_id {
        "codex" => 0,
        "claude" => 1,
        "opencode" => 2,
        "antigravity" => 3,
        _ => 4,
    }
}

fn normalize_quota_reading(
    raw_status: &str,
    used_percent: Option<f64>,
    resets_at: Option<i64>,
    raw_note: Option<String>,
    now_ms_val: i64,
) -> (String, Option<f64>, Option<f64>, Option<String>) {
    if raw_status == "error" {
        return (
            "error".to_string(),
            None,
            None,
            raw_note.or_else(|| Some("Could not check remaining quota.".to_string())),
        );
    }
    if raw_status != "available" {
        return (
            "unknown".to_string(),
            None,
            None,
            raw_note.or_else(|| Some("Remaining quota is currently unknown.".to_string())),
        );
    }
    let Some(used) = used_percent.filter(|v| v.is_finite() && (0.0..=100.0).contains(v)) else {
        return (
            "unknown".to_string(),
            None,
            None,
            Some("Provider returned an unreadable usage percentage.".to_string()),
        );
    };
    if let Some(reset_ts) = resets_at {
        if reset_ts <= now_ms_val {
            return (
                "expired".to_string(),
                Some(used),
                None,
                Some("Limit window reset has elapsed — refresh quota to check current allowance.".to_string()),
            );
        }
    }
    let remaining = ((100.0 - used) * 100.0).round() / 100.0;
    (
        "available".to_string(),
        Some(used),
        Some(remaining.clamp(0.0, 100.0)),
        raw_note,
    )
}

// -----------------------------------------------------------------------------
// Full Dashboard Orchestration (one read snapshot)
// -----------------------------------------------------------------------------

pub fn query_usage_dashboard_with_conn(
    conn: &Connection,
    resolved: &ResolvedUsageQuery,
    budget_check_error: Option<String>,
) -> Result<UsageDashboard, String> {
    let (totals, by_source, excluded_overlap_count) = usage_totals_with_conn(conn, resolved)?;
    let days = usage_days_with_conn(conn, resolved)?;
    let provider_series = usage_provider_series_with_conn(conn, resolved)?;
    let (groups, group_count) = usage_breakdown_with_conn(conn, resolved)?;
    let facets = usage_facets_with_conn(conn, resolved)?;
    let (records, next_cursor) = usage_page_with_conn(conn, resolved)?;
    let limits = collapse_quota_windows_with_conn(conn, &resolved.filters, resolved.now_ms)?;
    let history_access = list_provider_history_access_with_conn(conn, Some(LOCAL_COMPUTER_ID))?;

    Ok(UsageDashboard {
        pricing_version: PRICING_VERSION.to_string(),
        window: resolved.window.clone(),
        refreshed_at: resolved.now_ms,
        totals,
        by_source,
        days,
        provider_series,
        groups,
        group_count,
        facets,
        records,
        next_cursor,
        limits,
        history_access,
        excluded_overlap_count,
        budget_check_error,
    })
}

// -----------------------------------------------------------------------------
// Budgets & Once-Per-Period Warnings (Task 4)
// -----------------------------------------------------------------------------

fn validate_budget_input(conn: &Connection, input: &BudgetInput) -> Result<BudgetInput, String> {
    let scope_kind = input.scope_kind.trim().to_string();
    if !VALID_BUDGET_SCOPES.contains(&scope_kind.as_str()) {
        return Err("Unsupported budget scope.".to_string());
    }
    let scope_id = input.scope_id.trim().to_string();
    if scope_kind == "workspace" {
        if !scope_id.is_empty() {
            return Err("Workspace budgets must not set a specific target.".to_string());
        }
    } else if scope_id.is_empty() || scope_id.len() > 120 {
        return Err("Select a valid budget target.".to_string());
    }

    // Verify target exists on create.
    match scope_kind.as_str() {
        "workspace" => {}
        "provider" => {
            const CANONICAL_PROVIDERS: &[&str] = &["codex", "claude", "opencode", "antigravity"];
            if !CANONICAL_PROVIDERS.contains(&scope_id.as_str()) {
                return Err("Unsupported AI provider.".to_string());
            }
        }
        "account" => {
            let exists: bool = conn
                .query_row(
                    "SELECT EXISTS(SELECT 1 FROM provider_accounts WHERE id = ?1)",
                    params![scope_id],
                    |r| r.get::<_, i64>(0),
                )
                .map(|v| v != 0)
                .map_err(|e| format!("Failed to validate account target: {e}"))?;
            if !exists {
                return Err("Selected AI account does not exist.".to_string());
            }
        }
        "bot" => {
            let exists: bool = conn
                .query_row(
                    "SELECT EXISTS(SELECT 1 FROM minions WHERE id = ?1)",
                    params![scope_id],
                    |r| r.get::<_, i64>(0),
                )
                .map(|v| v != 0)
                .map_err(|e| format!("Failed to validate bot target: {e}"))?;
            if !exists {
                return Err("Selected bot does not exist.".to_string());
            }
        }
        _ => unreachable!(),
    }

    let source_mode = input.source_mode.trim().to_string();
    if !VALID_BUDGET_SOURCE_MODES.contains(&source_mode.as_str()) {
        return Err("Unsupported budget source mode.".to_string());
    }
    let metric = input.metric.trim().to_string();
    if !VALID_BUDGET_METRICS.contains(&metric.as_str()) {
        return Err("Unsupported budget measurement metric.".to_string());
    }
    let period = input.period.trim().to_string();
    if !VALID_BUDGET_PERIODS.contains(&period.as_str()) {
        return Err("Unsupported budget period.".to_string());
    }
    validate_budget_limits(input.limit_units, input.warning_percent)?;

    Ok(BudgetInput {
        scope_kind,
        scope_id,
        source_mode,
        metric,
        period,
        limit_units: input.limit_units,
        warning_percent: input.warning_percent,
        enabled: input.enabled,
    })
}

fn validate_budget_limits(limit_units: i64, warning_percent: i64) -> Result<(), String> {
    if !(1..=MAX_SAFE_JS_INT).contains(&limit_units) {
        return Err("Budget limit must be a positive amount within safe bounds.".to_string());
    }
    if !(1..=100).contains(&warning_percent) {
        return Err("Warning threshold must be between 1% and 100%.".to_string());
    }
    Ok(())
}

fn load_budget_rows(conn: &Connection) -> Result<Vec<BudgetRow>, String> {
    let mut stmt = conn
        .prepare(
            "SELECT id, scope_kind, scope_id, source_mode, metric, period,
                    limit_units, warning_percent, enabled, created_at, updated_at
             FROM usage_budgets
             ORDER BY enabled DESC, created_at DESC, id DESC",
        )
        .map_err(|e| format!("Failed to prepare budgets query: {e}"))?;
    let rows = stmt
        .query_map([], |r| {
            let enabled_i: i64 = r.get(8)?;
            Ok(BudgetRow {
                id: r.get(0)?,
                scope_kind: r.get(1)?,
                scope_id: r.get(2)?,
                source_mode: r.get(3)?,
                metric: r.get(4)?,
                period: r.get(5)?,
                limit_units: r.get(6)?,
                warning_percent: r.get(7)?,
                enabled: enabled_i != 0,
                created_at: r.get(9)?,
                updated_at: r.get(10)?,
            })
        })
        .map_err(|e| format!("Failed to query budgets: {e}"))?;
    rows.collect::<Result<Vec<_>, _>>()
        .map_err(|e| format!("Failed to collect budgets: {e}"))
}

fn load_budget_row_by_id(conn: &Connection, id: &str) -> Result<BudgetRow, String> {
    let clean = id.trim();
    if clean.is_empty() {
        return Err("Budget ID is required.".to_string());
    }
    conn.query_row(
        "SELECT id, scope_kind, scope_id, source_mode, metric, period,
                limit_units, warning_percent, enabled, created_at, updated_at
         FROM usage_budgets
         WHERE id = ?1",
        params![clean],
        |r| {
            let enabled_i: i64 = r.get(8)?;
            Ok(BudgetRow {
                id: r.get(0)?,
                scope_kind: r.get(1)?,
                scope_id: r.get(2)?,
                source_mode: r.get(3)?,
                metric: r.get(4)?,
                period: r.get(5)?,
                limit_units: r.get(6)?,
                warning_percent: r.get(7)?,
                enabled: enabled_i != 0,
                created_at: r.get(9)?,
                updated_at: r.get(10)?,
            })
        },
    )
    .optional()
    .map_err(|e| format!("Failed to load budget: {e}"))?
    .ok_or_else(|| "Budget not found.".to_string())
}

#[derive(Debug, Clone, Copy, Default)]
struct BudgetUsageMetrics {
    used_units: Option<i64>,
    known_count: i64,
    partial_count: i64,
    record_count: i64,
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct BudgetEvalWatermark {
    pub records_min_rowid: i64,
    pub records_max_rowid: i64,
    pub records_max_started_at: i64,
    pub records_mutation_rev: i64,
    pub budgets_count: i64,
    pub budgets_max_updated_at: i64,
    pub budgets_sum_limits: i64,
    pub budgets_sum_flags: i64,
    pub alerts_count: i64,
    pub open_alerts_count: i64,
    pub alerts_max_triggered_at: i64,
    pub minions_count: i64,
    pub accounts_count: i64,
}

#[derive(Debug, Clone)]
pub struct BudgetEvalDecision {
    pub budget_id: String,
    pub period_key: String,
    pub period_resets_at: i64,
    pub source_mode: String,
    pub scope_kind: String,
    pub scope_id: String,
    pub qualifies: bool,
    pub authoritative_can_retire: bool,
    pub expected_updated_at: i64,
    pub expected_enabled: bool,
    pub expected_limit_units: i64,
    pub expected_warning_percent: i64,
}

#[derive(Debug, Clone)]
pub struct BudgetEvalPlan {
    pub watermark: BudgetEvalWatermark,
    pub decisions: Vec<BudgetEvalDecision>,
    pub max_period_resets_at: i64,
}

/// Capture an O(log N) indexed boundary watermark (zero full scan on `usage_records`)
/// for concurrent evaluation validation alongside `Database::usage_write_rev`.
pub fn capture_budget_eval_watermark(conn: &Connection) -> Result<BudgetEvalWatermark, String> {
    let records_min_rowid: i64 = conn
        .query_row("SELECT COALESCE(MIN(rowid), 0) FROM usage_records", [], |r| {
            r.get(0)
        })
        .map_err(|_| "Budget check unavailable.".to_string())?;
    let records_max_rowid: i64 = conn
        .query_row("SELECT COALESCE(MAX(rowid), 0) FROM usage_records", [], |r| {
            r.get(0)
        })
        .map_err(|_| "Budget check unavailable.".to_string())?;
    let records_max_started_at: i64 = conn
        .query_row(
            "SELECT COALESCE(MAX(started_at), 0) FROM usage_records",
            [],
            |r| r.get(0),
        )
        .map_err(|_| "Budget check unavailable.".to_string())?;
    let records_mutation_rev: i64 = conn
        .query_row(
            "SELECT COALESCE(CAST(value AS INTEGER), 0) FROM settings WHERE key = 'usage_ledger_rev'",
            [],
            |r| r.get(0),
        )
        .optional()
        .map_err(|_| "Budget check unavailable.".to_string())?
        .unwrap_or(0);
    let (budgets_count, budgets_max_updated_at, budgets_sum_limits, budgets_sum_flags): (
        i64,
        i64,
        i64,
        i64,
    ) = conn
        .query_row(
            "SELECT COUNT(*), COALESCE(MAX(updated_at), 0),
                    COALESCE(SUM(limit_units), 0),
                    COALESCE(SUM(warning_percent * 2 + enabled), 0)
             FROM usage_budgets",
            [],
            |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?, r.get(3)?)),
        )
        .map_err(|_| "Budget check unavailable.".to_string())?;
    let (alerts_count, open_alerts_count, alerts_max_triggered_at): (i64, i64, i64) = conn
        .query_row(
            "SELECT COUNT(*),
                    COALESCE(SUM(CASE WHEN acknowledged_at IS NULL THEN 1 ELSE 0 END), 0),
                    COALESCE(MAX(triggered_at), 0)
             FROM usage_budget_alerts",
            [],
            |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?)),
        )
        .map_err(|_| "Budget check unavailable.".to_string())?;
    let minions_count: i64 = conn
        .query_row("SELECT COUNT(*) FROM minions", [], |r| r.get(0))
        .map_err(|_| "Budget check unavailable.".to_string())?;
    let accounts_count: i64 = conn
        .query_row("SELECT COUNT(*) FROM provider_accounts", [], |r| r.get(0))
        .map_err(|_| "Budget check unavailable.".to_string())?;
    Ok(BudgetEvalWatermark {
        records_min_rowid,
        records_max_rowid,
        records_max_started_at,
        records_mutation_rev,
        budgets_count,
        budgets_max_updated_at,
        budgets_sum_limits,
        budgets_sum_flags,
        alerts_count,
        open_alerts_count,
        alerts_max_triggered_at,
        minions_count,
        accounts_count,
    })
}

fn budget_qualifies_for_warning(
    used_units: Option<i64>,
    measured_or_partial_count: i64,
    limit_units: i64,
    warning_percent: i64,
) -> bool {
    if measured_or_partial_count <= 0 {
        return false;
    }
    let Some(used) = used_units else {
        return false;
    };
    if used < 0 {
        return false;
    }
    (used as i128) * 100 >= (limit_units as i128) * (warning_percent as i128)
}

/// Computes all metrics for a batch of budgets in one grouped SQL query per
/// `(period, source_mode, scope_kind)` bucket instead of N separate table scans (M3).
fn compute_budget_usage_batch<Tz: TimeZone>(
    conn: &Connection,
    tz: &Tz,
    rows: &[BudgetRow],
    now_ms_val: i64,
) -> Result<HashMap<String, BudgetUsageMetrics>, String> {
    if rows.is_empty() {
        return Ok(HashMap::new());
    }
    let day_period = resolve_budget_period_with_tz(tz, "day", now_ms_val)?;
    let month_period = resolve_budget_period_with_tz(tz, "month", now_ms_val)?;

    // Group budgets by (period, source_mode, scope_kind).
    let mut buckets: HashMap<(&str, &str, &str), Vec<&BudgetRow>> = HashMap::new();
    for row in rows {
        buckets
            .entry((
                row.period.as_str(),
                row.source_mode.as_str(),
                row.scope_kind.as_str(),
            ))
            .or_default()
            .push(row);
    }

    let mut result: HashMap<String, BudgetUsageMetrics> = HashMap::with_capacity(rows.len());

    #[derive(Default)]
    struct ScopeAgg {
        tok_sum: Option<i64>,
        tok_measured: i64,
        tok_partial: i64,
        est_sum: Option<i64>,
        est_known: i64,
        rep_sum: Option<i64>,
        rep_known: i64,
        rec_cnt: i64,
    }

    for ((period_kind, source_mode, scope_kind), group_rows) in buckets {
        let period = if period_kind == "day" {
            &day_period
        } else {
            &month_period
        };
        let (group_col, has_scope_filter) = match scope_kind {
            "workspace" => ("''", false),
            "provider" => ("u.provider_id", true),
            "account" => ("u.account_id", true),
            "bot" => ("u.minion_id", true),
            _ => return Err("Unsupported budget scope.".to_string()),
        };

        let mut sql = format!(
            "SELECT {group_col} AS sk,
                    SUM({ROW_TOTAL_TOKENS_SQL}) AS tok_sum,
                    SUM(CASE WHEN u.usage_coverage = 'measured' AND ({ROW_TOTAL_TOKENS_SQL}) IS NOT NULL THEN 1 ELSE 0 END) AS tok_measured,
                    SUM(CASE WHEN u.usage_coverage = 'partial' AND ({ROW_TOTAL_TOKENS_SQL}) IS NOT NULL THEN 1 ELSE 0 END) AS tok_partial,
                    SUM(CASE WHEN u.estimated_cost_usd IS NOT NULL THEN CAST(ROUND(u.estimated_cost_usd * 1000000.0) AS INTEGER) ELSE NULL END) AS est_sum,
                    COUNT(u.estimated_cost_usd) AS est_known,
                    SUM(CASE WHEN u.reported_cost_usd IS NOT NULL THEN CAST(ROUND(u.reported_cost_usd * 1000000.0) AS INTEGER) ELSE NULL END) AS rep_sum,
                    COUNT(u.reported_cost_usd) AS rep_known,
                    COUNT(*) AS rec_cnt
             FROM usage_records u
             WHERE u.started_at >= ? AND u.started_at < ?
               AND {EFFECTIVE_ROW_OVERLAP_SQL}"
        );
        let mut params: Vec<SqlValue> = vec![
            SqlValue::Integer(period.starts_at),
            SqlValue::Integer(period.eval_end_ms),
        ];
        if source_mode == "mbots" {
            sql.push_str(" AND u.source = 'mbots'");
        }
        if has_scope_filter {
            let mut scope_ids: Vec<&str> = group_rows
                .iter()
                .map(|r| r.scope_id.as_str())
                .collect();
            scope_ids.sort_unstable();
            scope_ids.dedup();
            let placeholders = vec!["?"; scope_ids.len()].join(", ");
            sql.push_str(&format!(" AND {group_col} IN ({placeholders}) GROUP BY {group_col}"));
            for sid in scope_ids {
                params.push(SqlValue::Text(sid.to_string()));
            }
        }

        let mut agg_by_scope: HashMap<String, ScopeAgg> = HashMap::new();
        let mut stmt = conn
            .prepare(&sql)
            .map_err(|_| "Budget check unavailable.".to_string())?;
        let mut qrows = stmt
            .query(params_from_iter(params.iter()))
            .map_err(|_| "Budget check unavailable.".to_string())?;
        while let Some(r) = qrows
            .next()
            .map_err(|_| "Budget check unavailable.".to_string())?
        {
            let sk: Option<String> = r.get(0).map_err(|_| "Budget check unavailable.".to_string())?;
            let Some(sk) = sk else {
                continue;
            };
            agg_by_scope.insert(
                sk,
                ScopeAgg {
                    tok_sum: r.get(1).map_err(|_| "Budget check unavailable.".to_string())?,
                    tok_measured: r.get::<_, Option<i64>>(2).map_err(|_| "Budget check unavailable.".to_string())?.unwrap_or(0),
                    tok_partial: r.get::<_, Option<i64>>(3).map_err(|_| "Budget check unavailable.".to_string())?.unwrap_or(0),
                    est_sum: r.get(4).map_err(|_| "Budget check unavailable.".to_string())?,
                    est_known: r.get(5).map_err(|_| "Budget check unavailable.".to_string())?,
                    rep_sum: r.get(6).map_err(|_| "Budget check unavailable.".to_string())?,
                    rep_known: r.get(7).map_err(|_| "Budget check unavailable.".to_string())?,
                    rec_cnt: r.get(8).map_err(|_| "Budget check unavailable.".to_string())?,
                },
            );
        }

        for row in group_rows {
            let key = if has_scope_filter {
                row.scope_id.as_str()
            } else {
                ""
            };
            let agg = agg_by_scope.get(key);
            let metrics = match agg {
                None => BudgetUsageMetrics::default(),
                Some(a) => match row.metric.as_str() {
                    "tokens" => {
                        let any_known = a.tok_measured + a.tok_partial > 0;
                        let used = if any_known {
                            let val = a.tok_sum.unwrap_or(0);
                            if !(-MAX_SAFE_JS_INT..=MAX_SAFE_JS_INT).contains(&val) {
                                return Err("Budget total exceeds safe numeric range.".to_string());
                            }
                            Some(val)
                        } else {
                            None
                        };
                        BudgetUsageMetrics {
                            used_units: used,
                            known_count: a.tok_measured,
                            partial_count: a.tok_partial,
                            record_count: a.rec_cnt,
                        }
                    }
                    "estimated_usd" => {
                        let used = if a.est_known > 0 {
                            let val = a.est_sum.unwrap_or(0);
                            if !(-MAX_SAFE_JS_INT..=MAX_SAFE_JS_INT).contains(&val) {
                                return Err("Budget total exceeds safe numeric range.".to_string());
                            }
                            Some(val)
                        } else {
                            None
                        };
                        BudgetUsageMetrics {
                            used_units: used,
                            known_count: a.est_known,
                            partial_count: 0,
                            record_count: a.rec_cnt,
                        }
                    }
                    "reported_usd" => {
                        let used = if a.rep_known > 0 {
                            let val = a.rep_sum.unwrap_or(0);
                            if !(-MAX_SAFE_JS_INT..=MAX_SAFE_JS_INT).contains(&val) {
                                return Err("Budget total exceeds safe numeric range.".to_string());
                            }
                            Some(val)
                        } else {
                            None
                        };
                        BudgetUsageMetrics {
                            used_units: used,
                            known_count: a.rep_known,
                            partial_count: 0,
                            record_count: a.rec_cnt,
                        }
                    }
                    _ => return Err("Unsupported budget metric.".to_string()),
                },
            };
            result.insert(row.id.clone(), metrics);
        }
    }

    Ok(result)
}

type BudgetAlertMap = HashMap<(String, String), (String, Option<i64>)>;

fn load_budget_alert_map(
    conn: &Connection,
    day_key: &str,
    month_key: &str,
) -> Result<BudgetAlertMap, String> {
    let mut stmt = conn
        .prepare(
            "SELECT id, budget_id, period_key, acknowledged_at
             FROM usage_budget_alerts
             WHERE period_key = ?1 OR period_key = ?2",
        )
        .map_err(|_| "Budget check unavailable.".to_string())?;
    let mut rows = stmt
        .query(params![day_key, month_key])
        .map_err(|_| "Budget check unavailable.".to_string())?;
    let mut map = HashMap::new();
    while let Some(r) = rows
        .next()
        .map_err(|_| "Budget check unavailable.".to_string())?
    {
        let id: String = r.get(0).map_err(|_| "Budget check unavailable.".to_string())?;
        let bid: String = r.get(1).map_err(|_| "Budget check unavailable.".to_string())?;
        let pk: String = r.get(2).map_err(|_| "Budget check unavailable.".to_string())?;
        let ack: Option<i64> = r.get(3).map_err(|_| "Budget check unavailable.".to_string())?;
        map.insert((bid, pk), (id, ack));
    }
    Ok(map)
}

fn resolve_budget_target_label(
    conn: &Connection,
    row: &BudgetRow,
    live_bots: &HashMap<String, String>,
    live_accounts_by_id: &HashMap<String, String>,
) -> (String, bool) {
    match row.scope_kind.as_str() {
        "workspace" => ("All workspace usage".to_string(), true),
        "provider" => (provider_display_label(&row.scope_id), true),
        "account" => {
            if let Some(name) = live_accounts_by_id.get(&row.scope_id) {
                (name.clone(), true)
            } else {
                let snap: Option<String> = conn
                    .query_row(
                        "SELECT account_name_snapshot FROM usage_records
                         WHERE account_id = ?1 ORDER BY started_at DESC, id DESC LIMIT 1",
                        params![row.scope_id],
                        |r| r.get(0),
                    )
                    .optional()
                    .ok()
                    .flatten();
                (
                    snap.filter(|s| !s.trim().is_empty())
                        .map(|s| format!("{s} (Unavailable)"))
                        .unwrap_or_else(|| "Removed account (Unavailable)".to_string()),
                    false,
                )
            }
        }
        "bot" => {
            if let Some(name) = live_bots.get(&row.scope_id) {
                (name.clone(), true)
            } else {
                let snap: Option<String> = conn
                    .query_row(
                        "SELECT minion_name_snapshot FROM usage_records
                         WHERE minion_id = ?1 AND NULLIF(minion_name_snapshot, '') IS NOT NULL
                         ORDER BY started_at DESC, id DESC LIMIT 1",
                        params![row.scope_id],
                        |r| r.get(0),
                    )
                    .optional()
                    .ok()
                    .flatten();
                (
                    snap.filter(|s| !s.trim().is_empty())
                        .map(|s| format!("{s} (Unavailable)"))
                        .unwrap_or_else(|| "Archived bot (Unavailable)".to_string()),
                    false,
                )
            }
        }
        _ => ("Unavailable target".to_string(), false),
    }
}

fn build_budget_progress_from_batch(
    conn: &Connection,
    row: &BudgetRow,
    period: &ResolvedBudgetPeriod,
    metrics: BudgetUsageMetrics,
    alert_row: Option<&(String, Option<i64>)>,
    live_bots: &HashMap<String, String>,
    live_accounts_by_id: &HashMap<String, String>,
) -> BudgetProgress {
    let (label, target_available) =
        resolve_budget_target_label(conn, row, live_bots, live_accounts_by_id);
    let (active_alert_id, alert_dismissed) = match alert_row {
        Some((aid, None)) => (Some(aid.clone()), false),
        Some((_, Some(_))) => (None, true),
        None => (None, false),
    };

    let (remaining_units, overage_units) = match metrics.used_units {
        Some(used) if used <= row.limit_units => (Some(row.limit_units - used), 0),
        Some(used) => (Some(0), used - row.limit_units),
        None => (None, 0),
    };

    let has_measured_or_partial = metrics.known_count + metrics.partial_count > 0;
    let status = if !row.enabled {
        "disabled".to_string()
    } else if !target_available {
        "unavailable".to_string()
    } else if !has_measured_or_partial {
        "unknown".to_string()
    } else if metrics.used_units.unwrap_or(0) >= row.limit_units {
        "exceeded".to_string()
    } else if budget_qualifies_for_warning(
        metrics.used_units,
        metrics.known_count + metrics.partial_count,
        row.limit_units,
        row.warning_percent,
    ) {
        "warning".to_string()
    } else {
        "ok".to_string()
    };

    BudgetProgress {
        id: row.id.clone(),
        scope_kind: row.scope_kind.clone(),
        scope_id: row.scope_id.clone(),
        label,
        target_available,
        source_mode: row.source_mode.clone(),
        metric: row.metric.clone(),
        period: row.period.clone(),
        limit_units: row.limit_units,
        warning_percent: row.warning_percent,
        enabled: row.enabled,
        period_key: period.period_key.clone(),
        starts_at: period.starts_at,
        resets_at: period.resets_at,
        used_units: metrics.used_units,
        remaining_units,
        overage_units,
        known_count: metrics.known_count,
        partial_count: metrics.partial_count,
        record_count: metrics.record_count,
        status,
        active_alert_id,
        alert_dismissed,
        created_at: row.created_at,
        updated_at: row.updated_at,
    }
}

fn build_budget_progress_with_tz<Tz: TimeZone>(
    conn: &Connection,
    tz: &Tz,
    row: &BudgetRow,
    now_ms_val: i64,
    live_bots: &HashMap<String, String>,
    live_accounts_by_id: &HashMap<String, String>,
) -> Result<BudgetProgress, String> {
    let period = resolve_budget_period_with_tz(tz, &row.period, now_ms_val)?;
    let batch = compute_budget_usage_batch(conn, tz, std::slice::from_ref(row), now_ms_val)?;
    let metrics = batch.get(&row.id).copied().unwrap_or_default();
    let alert_row: Option<(String, Option<i64>)> = conn
        .query_row(
            "SELECT id, acknowledged_at FROM usage_budget_alerts
             WHERE budget_id = ?1 AND period_key = ?2",
            params![row.id, period.period_key],
            |r| Ok((r.get(0)?, r.get(1)?)),
        )
        .optional()
        .map_err(|_| "Budget check unavailable.".to_string())?;
    Ok(build_budget_progress_from_batch(
        conn,
        row,
        &period,
        metrics,
        alert_row.as_ref(),
        live_bots,
        live_accounts_by_id,
    ))
}

fn load_live_accounts_by_id(conn: &Connection) -> Result<HashMap<String, String>, String> {
    let mut stmt = conn
        .prepare("SELECT id, name FROM provider_accounts")
        .map_err(|e| format!("Failed to load account map: {e}"))?;
    let rows = stmt
        .query_map([], |r| Ok((r.get::<_, String>(0)?, r.get::<_, String>(1)?)))
        .map_err(|e| format!("Failed to query account map: {e}"))?;
    let mut map = HashMap::new();
    for row in rows {
        let (id, name) = row.map_err(|e| format!("Failed to collect account map: {e}"))?;
        map.insert(id, name);
    }
    Ok(map)
}

pub fn compute_budget_eval_plan_with_conn(
    conn: &Connection,
    now_ms_val: i64,
) -> Result<BudgetEvalPlan, String> {
    compute_budget_eval_plan_with_conn_and_tz(conn, &Local, now_ms_val)
}

pub fn compute_budget_eval_plan_with_conn_and_tz<Tz: TimeZone>(
    conn: &Connection,
    tz: &Tz,
    now_ms_val: i64,
) -> Result<BudgetEvalPlan, String> {
    compute_budget_eval_plan_filtered_with_conn_and_tz(conn, tz, now_ms_val, None)
}

fn compute_budget_eval_plan_filtered_with_conn_and_tz<Tz: TimeZone>(
    conn: &Connection,
    tz: &Tz,
    now_ms_val: i64,
    only_budget_ids: Option<&HashSet<String>>,
) -> Result<BudgetEvalPlan, String> {
    let watermark = capture_budget_eval_watermark(conn)?;
    let mut rows = load_budget_rows(conn)?;
    if let Some(allowed) = only_budget_ids {
        rows.retain(|r| allowed.contains(&r.id));
    }
    if rows.is_empty() {
        return Ok(BudgetEvalPlan {
            watermark,
            decisions: Vec::new(),
            max_period_resets_at: now_ms_val,
        });
    }
    let live_bots = load_live_minion_names(conn)?;
    let live_accounts_by_id = load_live_accounts_by_id(conn)?;
    let day_period = resolve_budget_period_with_tz(tz, "day", now_ms_val)?;
    let month_period = resolve_budget_period_with_tz(tz, "month", now_ms_val)?;
    let max_period_resets_at = day_period.resets_at.max(month_period.resets_at);

    // Only scan the ledger for enabled budgets with available targets.
    let active_rows: Vec<BudgetRow> = rows
        .iter()
        .filter(|row| {
            row.enabled
                && resolve_budget_target_label(conn, row, &live_bots, &live_accounts_by_id).1
        })
        .cloned()
        .collect();
    let batch_metrics = compute_budget_usage_batch(conn, tz, &active_rows, now_ms_val)?;

    let mut decisions = Vec::with_capacity(rows.len());
    for row in &rows {
        let period = if row.period == "day" {
            &day_period
        } else {
            &month_period
        };
        let qualifies = if let Some(m) = batch_metrics.get(&row.id) {
            budget_qualifies_for_warning(
                m.used_units,
                m.known_count + m.partial_count,
                row.limit_units,
                row.warning_percent,
            )
        } else {
            false
        };
        decisions.push(BudgetEvalDecision {
            budget_id: row.id.clone(),
            period_key: period.period_key.clone(),
            period_resets_at: period.resets_at,
            source_mode: row.source_mode.clone(),
            scope_kind: row.scope_kind.clone(),
            scope_id: row.scope_id.clone(),
            qualifies,
            authoritative_can_retire: false,
            expected_updated_at: row.updated_at,
            expected_enabled: row.enabled,
            expected_limit_units: row.limit_units,
            expected_warning_percent: row.warning_percent,
        });
    }
    Ok(BudgetEvalPlan {
        watermark,
        decisions,
        max_period_resets_at,
    })
}

/// Apply a previously computed budget evaluation plan only if the database watermark
/// and per-budget state still match the originating snapshot. Returns `Ok(None)` if
/// a concurrent write invalidated the snapshot so the caller can recompute safely.
pub fn apply_budget_eval_plan_with_conn(
    tx: &Connection,
    plan: &BudgetEvalPlan,
    now_ms_val: i64,
) -> Result<Option<BudgetEvalSummary>, String> {
    apply_budget_eval_plan_inner(tx, plan, now_ms_val, &HashSet::new())
}

fn apply_budget_eval_plan_inner(
    tx: &Connection,
    plan: &BudgetEvalPlan,
    now_ms_val: i64,
    authoritative_budget_ids: &HashSet<String>,
) -> Result<Option<BudgetEvalSummary>, String> {
    let current = capture_budget_eval_watermark(tx)?;
    if current != plan.watermark {
        return Ok(None);
    }
    let mut summary = BudgetEvalSummary::default();
    for d in &plan.decisions {
        let is_authoritative_save = authoritative_budget_ids.contains(&d.budget_id);
        if d.qualifies {
            let alert_id = Database::generate_prefixed_id("uba");
            // Because usage values are non-negative and EFFECTIVE_ROW_OVERLAP_SQL is invariant
            // across evaluation clocks on a validated snapshot (`BudgetEvalWatermark`), any
            // qualifying sum at `now_ms_val` also qualifies at any newer time in the same
            // period. Guard insertion with `updated_at <= ?4` so delayed evaluations cannot
            // predate a newly created or edited budget, while a budget edited to a qualifying
            // threshold after a local clock rollback opens its warning immediately (Review #8 M2).
            let changed = tx
                .execute(
                    "INSERT INTO usage_budget_alerts (id, budget_id, period_key, triggered_at, acknowledged_at, verified_at)
                     SELECT ?1, ?2, ?3, ?4, NULL, ?4
                     WHERE EXISTS (
                         SELECT 1 FROM usage_budgets
                         WHERE id = ?2 AND enabled = 1
                           AND updated_at = ?5 AND limit_units = ?6 AND warning_percent = ?7
                           AND updated_at <= ?4
                     )
                     ON CONFLICT(budget_id, period_key) DO NOTHING",
                    params![
                        alert_id,
                        d.budget_id,
                        d.period_key,
                        now_ms_val,
                        d.expected_updated_at,
                        d.expected_limit_units,
                        d.expected_warning_percent
                    ],
                )
                .map_err(|_| "Budget check unavailable.".to_string())?;
            if changed > 0 {
                summary.inserted_count += changed;
            } else {
                // Monotonically advance `verified_at` when a newer evaluation confirms an
                // already-open warning still qualifies, without altering `triggered_at`,
                // `acknowledged_at`, or triggering UI refresh loops.
                tx.execute(
                    "UPDATE usage_budget_alerts
                     SET verified_at = ?1
                     WHERE budget_id = ?2 AND period_key = ?3 AND acknowledged_at IS NULL
                       AND COALESCE(verified_at, triggered_at) < ?1
                       AND EXISTS (
                           SELECT 1 FROM usage_budgets
                           WHERE id = ?2 AND enabled = 1
                             AND updated_at = ?4 AND limit_units = ?5 AND warning_percent = ?6
                             AND updated_at <= ?1
                       )",
                    params![
                        now_ms_val,
                        d.budget_id,
                        d.period_key,
                        d.expected_updated_at,
                        d.expected_limit_units,
                        d.expected_warning_percent
                    ],
                )
                .map_err(|_| "Budget check unavailable.".to_string())?;
            }
        } else {
            // Retire any still-open alert for the current period without deleting its key.
            // - Disabled budgets retire immediately when their snapshot matches.
            // - Authoritative synchronous edits (`update_usage_budget_with_conn_and_tz` holding
            //   BEGIN IMMEDIATE for the edited budget) retire that budget's own non-qualifying
            //   warning across clock rollbacks (`MAX(?1, triggered_at)`) unless an in-scope
            //   M Bots record exists later in the same period (Review #9 M2).
            // - Background / delayed evaluations enforce all scoped trusted local-clock guards:
            //   alert `triggered_at`/`verified_at`, budget `updated_at`, in-scope M Bots
            //   `started_at`, in-scope `created_at`, and scope-matched imported-removal timestamp
            //   (`usage_ledger_last_mutation_ms[:provider:...|:account:...]`) (Review #9 M1).
            let scoped_mut_key: Option<String> = if d.source_mode == "all" {
                match d.scope_kind.as_str() {
                    "workspace" => Some("usage_ledger_last_mutation_ms".to_string()),
                    "provider" => Some(format!(
                        "usage_ledger_last_mutation_ms:provider:{}",
                        d.scope_id
                    )),
                    "account" => Some(format!(
                        "usage_ledger_last_mutation_ms:account:{}",
                        d.scope_id
                    )),
                    // Imported records never belong to a bot (minion_id IS NULL).
                    _ => None,
                }
            } else {
                None
            };
            let retired = if !d.expected_enabled {
                tx.execute(
                    "UPDATE usage_budget_alerts
                     SET acknowledged_at = MAX(?1, triggered_at)
                     WHERE budget_id = ?2 AND period_key = ?3 AND acknowledged_at IS NULL
                       AND EXISTS (
                           SELECT 1 FROM usage_budgets
                           WHERE id = ?2 AND updated_at = ?4 AND enabled = 0
                             AND limit_units = ?5 AND warning_percent = ?6
                       )",
                    params![
                        now_ms_val,
                        d.budget_id,
                        d.period_key,
                        d.expected_updated_at,
                        d.expected_limit_units,
                        d.expected_warning_percent
                    ],
                )
                .map_err(|_| "Budget check unavailable.".to_string())?
            } else if is_authoritative_save && d.authoritative_can_retire {
                tx.execute(
                    "UPDATE usage_budget_alerts
                     SET acknowledged_at = MAX(?1, triggered_at)
                     WHERE budget_id = ?2 AND period_key = ?3 AND acknowledged_at IS NULL
                       AND EXISTS (
                           SELECT 1 FROM usage_budgets
                           WHERE id = ?2 AND updated_at = ?4 AND enabled = 1
                             AND limit_units = ?5 AND warning_percent = ?6
                       )",
                    params![
                        now_ms_val,
                        d.budget_id,
                        d.period_key,
                        d.expected_updated_at,
                        d.expected_limit_units,
                        d.expected_warning_percent
                    ],
                )
                .map_err(|_| "Budget check unavailable.".to_string())?
            } else if is_authoritative_save {
                // Full-period M Bots usage still qualifies against the edited threshold: keep open.
                0
            } else {
                tx.execute(
                    "UPDATE usage_budget_alerts
                     SET acknowledged_at = ?1
                     WHERE budget_id = ?2 AND period_key = ?3 AND acknowledged_at IS NULL
                       AND triggered_at <= ?1
                       AND COALESCE(verified_at, triggered_at) <= ?1
                       AND EXISTS (
                           SELECT 1 FROM usage_budgets
                           WHERE id = ?2 AND updated_at = ?4 AND enabled = 1
                             AND limit_units = ?5 AND warning_percent = ?6
                             AND updated_at <= ?1
                       )
                       AND NOT EXISTS (
                           SELECT 1 FROM usage_records
                           WHERE source = 'mbots' AND started_at > ?1 AND started_at < ?7
                             AND (
                                 ?9 = 'workspace'
                                 OR (?9 = 'provider' AND provider_id = ?10)
                                 OR (?9 = 'account' AND account_id = ?10)
                                 OR (?9 = 'bot' AND minion_id = ?10)
                             )
                       )
                       AND NOT EXISTS (
                           SELECT 1 FROM usage_records
                           WHERE created_at > ?1 AND created_at < ?7
                             AND (?8 = 'all' OR source = 'mbots')
                             AND (
                                 ?9 = 'workspace'
                                 OR (?9 = 'provider' AND provider_id = ?10)
                                 OR (?9 = 'account' AND account_id = ?10)
                                 OR (?9 = 'bot' AND minion_id = ?10)
                             )
                       )
                       AND (
                           ?11 IS NULL
                           OR NOT EXISTS (
                               SELECT 1 FROM settings
                               WHERE key = ?11
                                 AND CAST(value AS INTEGER) > ?1
                                 AND CAST(value AS INTEGER) < ?7
                           )
                       )",
                    params![
                        now_ms_val,
                        d.budget_id,
                        d.period_key,
                        d.expected_updated_at,
                        d.expected_limit_units,
                        d.expected_warning_percent,
                        d.period_resets_at,
                        d.source_mode,
                        d.scope_kind,
                        d.scope_id,
                        scoped_mut_key
                    ],
                )
                .map_err(|_| "Budget check unavailable.".to_string())?
            };
            if retired > 0 {
                summary.retired_count += retired;
            }
        }
    }
    Ok(Some(summary))
}

pub fn evaluate_usage_budgets_with_conn(
    tx: &Connection,
    now_ms_val: i64,
) -> Result<BudgetEvalSummary, String> {
    evaluate_usage_budgets_with_conn_and_tz(tx, &Local, now_ms_val)
}

pub fn evaluate_usage_budgets_with_conn_and_tz<Tz: TimeZone>(
    tx: &Connection,
    tz: &Tz,
    now_ms_val: i64,
) -> Result<BudgetEvalSummary, String> {
    evaluate_usage_budgets_inner(tx, tz, now_ms_val, &HashSet::new(), None)
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
pub struct PendingRemovalRetirement {
    pub alert_id: String,
    pub budget_id: String,
    pub period_key: String,
    pub rm_ts: i64,
}

/// Read-only computation of open alerts on enabled `source_mode = 'all'` budgets affected by a
/// committed imported-history removal for `(provider_id, account_id)` that no longer qualify
/// (including full-period M Bots usage and currently-eligible imported usage).
/// Capturing exact alert IDs before touching `usage_budget_alerts` lets fault recovery retire
/// the exact removal-time markers even if usage is reimported, the clock rolls back, or
/// overlapping removals occur before retry, without touching unrelated or still-qualifying
/// budgets (Review #13 M1/M2 + Review #14).
pub fn compute_imported_removal_retirements_with_conn(
    conn: &Connection,
    provider_id: &str,
    account_id: &str,
    now_ms_val: i64,
) -> Result<Vec<PendingRemovalRetirement>, String> {
    compute_imported_removal_retirements_with_conn_and_tz(
        conn,
        &Local,
        provider_id,
        account_id,
        now_ms_val,
    )
}

fn compute_imported_removal_retirements_with_conn_and_tz<Tz: TimeZone>(
    conn: &Connection,
    tz: &Tz,
    provider_id: &str,
    account_id: &str,
    now_ms_val: i64,
) -> Result<Vec<PendingRemovalRetirement>, String> {
    let rows = load_budget_rows(conn)?;
    let day_period = resolve_budget_period_with_tz(tz, "day", now_ms_val)?;
    let month_period = resolve_budget_period_with_tz(tz, "month", now_ms_val)?;
    let alert_map = load_budget_alert_map(conn, &day_period.period_key, &month_period.period_key)?;

    let mut open_affected_ids: HashSet<String> = HashSet::new();
    let mut open_alert_by_budget: HashMap<String, (String, String)> = HashMap::new();
    let mut row_by_id: HashMap<String, &BudgetRow> = HashMap::new();
    for r in &rows {
        let matches_target = r.enabled
            && r.source_mode == "all"
            && (r.scope_kind == "workspace"
                || (r.scope_kind == "provider" && r.scope_id == provider_id)
                || (r.scope_kind == "account" && r.scope_id == account_id));
        if !matches_target {
            continue;
        }
        let period_key = if r.period == "day" {
            &day_period.period_key
        } else {
            &month_period.period_key
        };
        if let Some((alert_id, None)) = alert_map.get(&(r.id.clone(), period_key.clone())) {
            open_affected_ids.insert(r.id.clone());
            open_alert_by_budget.insert(r.id.clone(), (alert_id.clone(), period_key.clone()));
            row_by_id.insert(r.id.clone(), r);
        }
    }
    if open_affected_ids.is_empty() {
        return Ok(Vec::new());
    }

    let plan = compute_budget_eval_plan_filtered_with_conn_and_tz(
        conn,
        tz,
        now_ms_val,
        Some(&open_affected_ids),
    )?;
    let mut retirements = Vec::new();
    for d in &plan.decisions {
        if d.qualifies || !d.expected_enabled {
            continue;
        }
        let Some((alert_id, period_key)) = open_alert_by_budget.get(&d.budget_id) else {
            continue;
        };
        if *period_key != d.period_key {
            continue;
        }
        let Some(row) = row_by_id.get(&d.budget_id) else {
            continue;
        };
        if !authoritative_edit_full_period_qualifies(conn, tz, row, now_ms_val)? {
            retirements.push(PendingRemovalRetirement {
                alert_id: alert_id.clone(),
                budget_id: d.budget_id.clone(),
                period_key: d.period_key.clone(),
                rm_ts: now_ms_val,
            });
        }
    }
    Ok(retirements)
}

/// Authoritatively retire exact removal-time alert markers captured before touching
/// `usage_budget_alerts`. Uses `MAX(rm_ts, triggered_at)` so retirement succeeds even across
/// clock rollbacks and subsequent reimports without affecting other alerts or periods.
pub fn apply_pending_removal_retirements_with_conn(
    tx: &Connection,
    retirements: &[PendingRemovalRetirement],
) -> Result<BudgetEvalSummary, String> {
    let mut summary = BudgetEvalSummary::default();
    for item in retirements {
        let retired = tx
            .execute(
                "UPDATE usage_budget_alerts
                 SET acknowledged_at = MAX(?1, triggered_at)
                 WHERE id = ?2
                   AND budget_id = ?3
                   AND period_key = ?4
                   AND acknowledged_at IS NULL",
                params![item.rm_ts, item.alert_id, item.budget_id, item.period_key],
            )
            .map_err(|_| "Budget check unavailable.".to_string())?;
        summary.retired_count += retired;
    }
    Ok(summary)
}

/// Authoritatively reconcile ONLY non-qualifying open alerts on `source_mode = 'all'` budgets
/// affected by a committed imported history removal for `(provider_id, account_id)` inside the
/// same `BEGIN IMMEDIATE` transaction. Unrelated and still-qualifying budgets are untouched so
/// unrelated faults cannot roll back affected alert retirement (Review #12 M2 + Review #13 M1/M2).
#[cfg(test)]
pub fn evaluate_usage_budgets_for_imported_removal_with_conn(
    tx: &Connection,
    provider_id: &str,
    account_id: &str,
    now_ms_val: i64,
) -> Result<BudgetEvalSummary, String> {
    let retirements =
        compute_imported_removal_retirements_with_conn(tx, provider_id, account_id, now_ms_val)?;
    if retirements.is_empty() {
        return Ok(BudgetEvalSummary::default());
    }
    apply_pending_removal_retirements_with_conn(tx, &retirements)
}

/// Check whether an explicitly edited budget still qualifies once all in-scope M Bots
/// records across the full calendar period `[starts_at, resets_at)` are included alongside
/// currently-eligible imported records (`started_at < eval_end_ms`). External future-dated
/// imported records (`started_at >= eval_end_ms`) are excluded so skewed external clocks
/// never block legitimate retirement (Review #10 M2).
fn authoritative_edit_full_period_qualifies<Tz: TimeZone>(
    tx: &Connection,
    tz: &Tz,
    row: &BudgetRow,
    now_ms_val: i64,
) -> Result<bool, String> {
    let period = resolve_budget_period_with_tz(tz, &row.period, now_ms_val)?;
    let scope_clause = match row.scope_kind.as_str() {
        "workspace" => None,
        "provider" => Some("u.provider_id = ?"),
        "account" => Some("u.account_id = ?"),
        "bot" => Some("u.minion_id = ?"),
        _ => return Err("Unsupported budget scope.".to_string()),
    };
    let mut sql = format!(
        "SELECT SUM({ROW_TOTAL_TOKENS_SQL}) AS tok_sum,
                SUM(CASE WHEN u.usage_coverage = 'measured' AND ({ROW_TOTAL_TOKENS_SQL}) IS NOT NULL THEN 1 ELSE 0 END) AS tok_measured,
                SUM(CASE WHEN u.usage_coverage = 'partial' AND ({ROW_TOTAL_TOKENS_SQL}) IS NOT NULL THEN 1 ELSE 0 END) AS tok_partial,
                SUM(CASE WHEN u.estimated_cost_usd IS NOT NULL THEN CAST(ROUND(u.estimated_cost_usd * 1000000.0) AS INTEGER) ELSE NULL END) AS est_sum,
                COUNT(u.estimated_cost_usd) AS est_known,
                SUM(CASE WHEN u.reported_cost_usd IS NOT NULL THEN CAST(ROUND(u.reported_cost_usd * 1000000.0) AS INTEGER) ELSE NULL END) AS rep_sum,
                COUNT(u.reported_cost_usd) AS rep_known
         FROM usage_records u
         WHERE u.started_at >= ? AND u.started_at < ?
           AND (
               u.source = 'mbots'
               OR (? = 'all' AND u.source = 'imported' AND u.started_at < ?)
           )
           AND {EFFECTIVE_ROW_OVERLAP_SQL}"
    );
    let mut bind_params: Vec<SqlValue> = vec![
        SqlValue::Integer(period.starts_at),
        SqlValue::Integer(period.resets_at),
        SqlValue::Text(row.source_mode.clone()),
        SqlValue::Integer(period.eval_end_ms),
    ];
    if let Some(clause) = scope_clause {
        sql.push_str(&format!(" AND {clause}"));
        bind_params.push(SqlValue::Text(row.scope_id.clone()));
    }
    let (tok_sum, tok_measured, tok_partial, est_sum, est_known, rep_sum, rep_known): (
        Option<i64>,
        i64,
        i64,
        Option<i64>,
        i64,
        Option<i64>,
        i64,
    ) = tx
        .query_row(&sql, params_from_iter(bind_params.iter()), |r| {
            Ok((
                r.get(0)?,
                r.get::<_, Option<i64>>(1)?.unwrap_or(0),
                r.get::<_, Option<i64>>(2)?.unwrap_or(0),
                r.get(3)?,
                r.get(4)?,
                r.get(5)?,
                r.get(6)?,
            ))
        })
        .map_err(|_| "Budget check unavailable.".to_string())?;
    let (used_units, known_total) = match row.metric.as_str() {
        "tokens" => {
            let kt = tok_measured + tok_partial;
            (if kt > 0 { Some(tok_sum.unwrap_or(0)) } else { None }, kt)
        }
        "estimated_usd" => (
            if est_known > 0 {
                Some(est_sum.unwrap_or(0))
            } else {
                None
            },
            est_known,
        ),
        "reported_usd" => (
            if rep_known > 0 {
                Some(rep_sum.unwrap_or(0))
            } else {
                None
            },
            rep_known,
        ),
        _ => return Err("Unsupported budget metric.".to_string()),
    };
    Ok(budget_qualifies_for_warning(
        used_units,
        known_total,
        row.limit_units,
        row.warning_percent,
    ))
}

fn evaluate_usage_budgets_inner<Tz: TimeZone>(
    tx: &Connection,
    tz: &Tz,
    now_ms_val: i64,
    authoritative_budget_ids: &HashSet<String>,
    only_budget_ids: Option<&HashSet<String>>,
) -> Result<BudgetEvalSummary, String> {
    let mut plan =
        compute_budget_eval_plan_filtered_with_conn_and_tz(tx, tz, now_ms_val, only_budget_ids)?;
    if !authoritative_budget_ids.is_empty() {
        for d in plan.decisions.iter_mut() {
            if authoritative_budget_ids.contains(&d.budget_id) && !d.qualifies && d.expected_enabled
            {
                let row = load_budget_row_by_id(tx, &d.budget_id)?;
                d.authoritative_can_retire =
                    !authoritative_edit_full_period_qualifies(tx, tz, &row, now_ms_val)?;
            }
        }
    }
    Ok(apply_budget_eval_plan_inner(tx, &plan, now_ms_val, authoritative_budget_ids)?.unwrap_or_default())
}

pub fn list_usage_budgets_with_conn(
    conn: &Connection,
    now_ms_val: i64,
) -> Result<Vec<BudgetProgress>, String> {
    list_usage_budgets_with_conn_and_tz(conn, &Local, now_ms_val)
}

pub fn list_usage_budgets_with_conn_and_tz<Tz: TimeZone>(
    conn: &Connection,
    tz: &Tz,
    now_ms_val: i64,
) -> Result<Vec<BudgetProgress>, String> {
    let rows = load_budget_rows(conn)?;
    if rows.is_empty() {
        return Ok(Vec::new());
    }
    let live_bots = load_live_minion_names(conn)?;
    let live_accounts_by_id = load_live_accounts_by_id(conn)?;
    let day_period = resolve_budget_period_with_tz(tz, "day", now_ms_val)?;
    let month_period = resolve_budget_period_with_tz(tz, "month", now_ms_val)?;
    let batch_metrics = compute_budget_usage_batch(conn, tz, &rows, now_ms_val)?;
    let alert_map = load_budget_alert_map(conn, &day_period.period_key, &month_period.period_key)?;

    let mut out = Vec::with_capacity(rows.len());
    for row in &rows {
        let period = if row.period == "day" {
            &day_period
        } else {
            &month_period
        };
        let metrics = batch_metrics.get(&row.id).copied().unwrap_or_default();
        let alert_row = alert_map.get(&(row.id.clone(), period.period_key.clone()));
        out.push(build_budget_progress_from_batch(
            conn,
            row,
            period,
            metrics,
            alert_row,
            &live_bots,
            &live_accounts_by_id,
        ));
    }
    Ok(out)
}

pub fn create_usage_budget_with_conn(
    tx: &Connection,
    input: &BudgetInput,
    now_ms_val: i64,
) -> Result<BudgetProgress, String> {
    create_usage_budget_with_conn_and_tz(tx, &Local, input, now_ms_val)
}

pub fn create_usage_budget_with_conn_and_tz<Tz: TimeZone>(
    tx: &Connection,
    tz: &Tz,
    input: &BudgetInput,
    now_ms_val: i64,
) -> Result<BudgetProgress, String> {
    let clean = validate_budget_input(tx, input)?;
    let id = Database::generate_prefixed_id("bud");
    tx.execute(
        "INSERT INTO usage_budgets (
            id, scope_kind, scope_id, source_mode, metric, period,
            limit_units, warning_percent, enabled, created_at, updated_at
         ) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?10)",
        params![
            id,
            clean.scope_kind,
            clean.scope_id,
            clean.source_mode,
            clean.metric,
            clean.period,
            clean.limit_units,
            clean.warning_percent,
            if clean.enabled { 1i64 } else { 0i64 },
            now_ms_val
        ],
    )
    .map_err(|e| format!("Failed to save usage budget: {e}"))?;

    let mut auth_ids = HashSet::new();
    auth_ids.insert(id.clone());
    let _ = evaluate_usage_budgets_inner(tx, tz, now_ms_val, &auth_ids, None)?;
    let row = load_budget_row_by_id(tx, &id)?;
    let live_bots = load_live_minion_names(tx)?;
    let live_accounts_by_id = load_live_accounts_by_id(tx)?;
    build_budget_progress_with_tz(tx, tz, &row, now_ms_val, &live_bots, &live_accounts_by_id)
}

pub fn update_usage_budget_with_conn(
    tx: &Connection,
    id: &str,
    patch: &BudgetPatch,
    now_ms_val: i64,
) -> Result<BudgetProgress, String> {
    update_usage_budget_with_conn_and_tz(tx, &Local, id, patch, now_ms_val)
}

pub fn update_usage_budget_with_conn_and_tz<Tz: TimeZone>(
    tx: &Connection,
    tz: &Tz,
    id: &str,
    patch: &BudgetPatch,
    now_ms_val: i64,
) -> Result<BudgetProgress, String> {
    validate_budget_limits(patch.limit_units, patch.warning_percent)?;
    let existing = load_budget_row_by_id(tx, id)?;
    let next_updated_at = now_ms_val;
    tx.execute(
        "UPDATE usage_budgets
         SET limit_units = ?1, warning_percent = ?2, enabled = ?3, updated_at = ?4
         WHERE id = ?5",
        params![
            patch.limit_units,
            patch.warning_percent,
            if patch.enabled { 1i64 } else { 0i64 },
            next_updated_at,
            existing.id
        ],
    )
    .map_err(|e| format!("Failed to update usage budget: {e}"))?;

    let mut auth_ids = HashSet::new();
    auth_ids.insert(existing.id.clone());
    let _ = evaluate_usage_budgets_inner(tx, tz, now_ms_val, &auth_ids, None)?;
    let row = load_budget_row_by_id(tx, &existing.id)?;
    let live_bots = load_live_minion_names(tx)?;
    let live_accounts_by_id = load_live_accounts_by_id(tx)?;
    build_budget_progress_with_tz(tx, tz, &row, now_ms_val, &live_bots, &live_accounts_by_id)
}

pub fn delete_usage_budget_with_conn(tx: &Connection, id: &str) -> Result<(), String> {
    let clean = id.trim();
    if clean.is_empty() {
        return Err("Budget ID is required.".to_string());
    }
    let changed = tx
        .execute("DELETE FROM usage_budgets WHERE id = ?1", params![clean])
        .map_err(|e| format!("Failed to delete usage budget: {e}"))?;
    if changed == 0 {
        return Err("Budget not found.".to_string());
    }
    Ok(())
}

pub fn list_usage_budget_alerts_with_conn(
    conn: &Connection,
    now_ms_val: i64,
) -> Result<Vec<BudgetAlert>, String> {
    list_usage_budget_alerts_with_conn_and_tz(conn, &Local, now_ms_val)
}

pub fn list_usage_budget_alerts_with_conn_and_tz<Tz: TimeZone>(
    conn: &Connection,
    tz: &Tz,
    now_ms_val: i64,
) -> Result<Vec<BudgetAlert>, String> {
    let day_period = resolve_budget_period_with_tz(tz, "day", now_ms_val)?;
    let month_period = resolve_budget_period_with_tz(tz, "month", now_ms_val)?;

    let mut stmt = conn
        .prepare(
            "SELECT a.id, a.budget_id, a.period_key, a.triggered_at,
                    b.scope_kind, b.scope_id, b.source_mode, b.metric, b.period,
                    b.limit_units, b.warning_percent, b.enabled, b.created_at, b.updated_at
             FROM usage_budget_alerts a
             JOIN usage_budgets b ON b.id = a.budget_id
             WHERE a.acknowledged_at IS NULL
               AND b.enabled = 1
               AND ((b.period = 'day' AND a.period_key = ?1)
                 OR (b.period = 'month' AND a.period_key = ?2))
             ORDER BY a.triggered_at DESC, a.id DESC",
        )
        .map_err(|_| "Budget check unavailable.".to_string())?;
    let mut rows = stmt
        .query(params![day_period.period_key, month_period.period_key])
        .map_err(|_| "Budget check unavailable.".to_string())?;

    let mut items: Vec<(String, String, i64, BudgetRow)> = Vec::new();
    while let Some(r) = rows
        .next()
        .map_err(|_| "Budget check unavailable.".to_string())?
    {
        let id: String = r.get(0).map_err(|_| "Budget check unavailable.".to_string())?;
        let budget_id: String = r.get(1).map_err(|_| "Budget check unavailable.".to_string())?;
        let period_key: String = r.get(2).map_err(|_| "Budget check unavailable.".to_string())?;
        let triggered_at: i64 = r.get(3).map_err(|_| "Budget check unavailable.".to_string())?;
        let enabled_i: i64 = r.get(11).map_err(|_| "Budget check unavailable.".to_string())?;
        let budget_row = BudgetRow {
            id: budget_id,
            scope_kind: r.get(4).map_err(|_| "Budget check unavailable.".to_string())?,
            scope_id: r.get(5).map_err(|_| "Budget check unavailable.".to_string())?,
            source_mode: r.get(6).map_err(|_| "Budget check unavailable.".to_string())?,
            metric: r.get(7).map_err(|_| "Budget check unavailable.".to_string())?,
            period: r.get(8).map_err(|_| "Budget check unavailable.".to_string())?,
            limit_units: r.get(9).map_err(|_| "Budget check unavailable.".to_string())?,
            warning_percent: r.get(10).map_err(|_| "Budget check unavailable.".to_string())?,
            enabled: enabled_i != 0,
            created_at: r.get(12).map_err(|_| "Budget check unavailable.".to_string())?,
            updated_at: r.get(13).map_err(|_| "Budget check unavailable.".to_string())?,
        };
        items.push((id, period_key, triggered_at, budget_row));
    }
    if items.is_empty() {
        return Ok(Vec::new());
    }

    let live_bots = load_live_minion_names(conn)?;
    let live_accounts_by_id = load_live_accounts_by_id(conn)?;
    let budget_rows: Vec<BudgetRow> = items.iter().map(|(_, _, _, b)| b.clone()).collect();
    let batch_metrics = compute_budget_usage_batch(conn, tz, &budget_rows, now_ms_val)?;

    let mut out = Vec::with_capacity(items.len());
    for (id, period_key, triggered_at, budget_row) in items {
        let period = if budget_row.period == "day" {
            &day_period
        } else {
            &month_period
        };
        let metrics = batch_metrics.get(&budget_row.id).copied().unwrap_or_default();
        let alert_tuple = (id.clone(), None);
        let progress = build_budget_progress_from_batch(
            conn,
            &budget_row,
            period,
            metrics,
            Some(&alert_tuple),
            &live_bots,
            &live_accounts_by_id,
        );
        if progress.enabled
            && progress.target_available
            && (progress.status == "warning" || progress.status == "exceeded")
        {
            out.push(BudgetAlert {
                id,
                budget_id: budget_row.id,
                period_key,
                triggered_at,
                progress,
            });
        }
    }
    Ok(out)
}

pub fn acknowledge_usage_budget_alert_with_conn(
    tx: &Connection,
    id: &str,
    now_ms_val: i64,
) -> Result<bool, String> {
    let clean = id.trim();
    if clean.is_empty() {
        return Err("Budget warning ID is required.".to_string());
    }
    let exists: bool = tx
        .query_row(
            "SELECT EXISTS(SELECT 1 FROM usage_budget_alerts WHERE id = ?1)",
            params![clean],
            |r| r.get::<_, i64>(0),
        )
        .map(|v| v != 0)
        .map_err(|e| format!("Failed to check budget warning: {e}"))?;
    if !exists {
        return Err("Budget warning not found.".to_string());
    }
    let updated = tx
        .execute(
            "UPDATE usage_budget_alerts
             SET acknowledged_at = ?1
             WHERE id = ?2 AND acknowledged_at IS NULL",
            params![now_ms_val, clean],
        )
        .map_err(|e| format!("Failed to dismiss budget warning: {e}"))?;
    Ok(updated > 0)
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::cli::{CliProviderId, CliTurnOutcome, CliTurnUsage, ProviderAccountsRoot};
    use crate::db::{NewQuotaSnapshot, NewUsageRecord};
    use crate::usage::{
        import_provider_history_for_account, record_mbots_attempt,
        remove_imported_history_for_account, sha256_hex, AttemptUsageContext,
    };
    use chrono::{FixedOffset, Utc};

    fn utc_ms(y: i32, m: u32, d: u32, hh: u32, mm: u32, ss: u32, ms: u32) -> i64 {
        Utc.with_ymd_and_hms(y, m, d, hh, mm, ss)
            .single()
            .unwrap()
            .timestamp_millis()
            + i64::from(ms)
    }

    fn empty_query(range: &str) -> DashboardQuery {
        DashboardQuery {
            range: range.to_string(),
            filters: DashboardFilters::default(),
            facet_page: None,
            day: None,
            group_by: Some("model".to_string()),
            group_offset: Some(0),
            cursor: None,
            page_size: Some(50),
            as_of_ms: None,
        }
    }

    #[allow(clippy::too_many_arguments)]
    fn insert_row(
        db: &Database,
        source: &str,
        dedup_key: Option<&str>,
        computer_id: &str,
        provider_id: &str,
        account_id: Option<&str>,
        account_name: &str,
        model_id: Option<&str>,
        attempt_kind: &str,
        attempt_number: i64,
        status: &str,
        minion_id: Option<&str>,
        minion_name: Option<&str>,
        external_session_id: Option<&str>,
        uncached: Option<i64>,
        cache_read: Option<i64>,
        output: Option<i64>,
        reasoning: Option<i64>,
        est_usd: Option<f64>,
        rep_usd: Option<f64>,
        started_at: i64,
    ) {
        let coverage = match (uncached, output) {
            (Some(_), Some(_)) => "measured",
            (None, None) if cache_read.is_none() && rep_usd.is_none() && est_usd.is_none() => {
                "unknown"
            }
            _ => "partial",
        };
        let input = NewUsageRecord {
            source: source.to_string(),
            dedup_key: dedup_key.map(str::to_string),
            computer_id: computer_id.to_string(),
            provider_id: provider_id.to_string(),
            account_id: account_id.map(str::to_string),
            account_name_snapshot: account_name.to_string(),
            model_id: model_id.map(str::to_string),
            attempt_kind: attempt_kind.to_string(),
            attempt_number,
            status: status.to_string(),
            minion_id: minion_id.map(str::to_string),
            minion_name_snapshot: minion_name.map(str::to_string),
            thread_id: None,
            channel_id: None,
            automation_run_id: None,
            external_session_id: external_session_id.map(str::to_string),
            uncached_input_tokens: uncached,
            cache_read_tokens: cache_read,
            cache_write_tokens: if uncached.is_some() { Some(0) } else { None },
            output_tokens: output,
            reasoning_tokens: reasoning,
            usage_coverage: coverage.to_string(),
            estimated_cost_usd: est_usd,
            estimated_cache_savings_usd: None,
            reported_cost_usd: rep_usd,
            pricing_version: est_usd.map(|_| PRICING_VERSION.to_string()),
            started_at,
            completed_at: Some(started_at + 500),
            duration_ms: Some(500),
            selection_mode: None,
            selection_reason: None,
            fallback_state: None,
        };
        if source == "imported" {
            db.insert_imported_usage_record_at(&input, started_at).unwrap();
        } else {
            db.insert_usage_record_at(&input, started_at).unwrap();
        }
    }

    #[test]
    fn task1_shared_numeric_reconciliation_fixture_across_all_four_ranges() {
        let db = Database::open_in_memory().unwrap();
        let sales = db
            .hire_transaction(|tx| {
                tx.insert_minion(
                    "Sales",
                    "sales",
                    "bramble",
                    "sky",
                    "sales",
                    100,
                    Some("codex"),
                    Some("gpt-5"),
                    Some("full"),
                )
            })
            .unwrap();
        let ops = db
            .hire_transaction(|tx| {
                tx.insert_minion(
                    "Ops",
                    "ops",
                    "dill",
                    "mint",
                    "ops",
                    101,
                    Some("opencode"),
                    Some("opencode/gpt-5"),
                    Some("full"),
                )
            })
            .unwrap();
        let work = db
            .create_provider_account(LOCAL_COMPUTER_ID, "codex", "Codex · Work", Some("gpt-5"), None)
            .unwrap();
        let remote_work = db
            .create_provider_account("studio-mac", "codex", "Codex · Work (Mac)", Some("gpt-5"), None)
            .unwrap();

        // Freeze UTC clock at 2026-12-15 11:59:59.999 so exclusive end is 12:00:00.000.
        let now_utc = utc_ms(2026, 12, 15, 11, 59, 59, 999);

        // Row 1: 15 Dec 10:00 | 100 tok | $1 est | $0.80 rep | 24h
        insert_row(
            &db, "mbots", None, LOCAL_COMPUTER_ID, "codex", Some(&work.id), &work.name,
            Some("gpt-5"), "chat", 1, "completed", Some(&sales.id), Some("Sales"),
            Some("sess-1"), Some(60), Some(0), Some(40), Some(0),
            Some(1.0), Some(0.80), utc_ms(2026, 12, 15, 10, 0, 0, 0),
        );
        // Row 2: 14 Dec 12:00 | 200 tok | $2 est | — rep | 24h
        insert_row(
            &db, "mbots", None, LOCAL_COMPUTER_ID, "codex", Some(&work.id), &work.name,
            Some("gpt-5"), "chat", 1, "completed", Some(&sales.id), Some("Sales"),
            Some("sess-2"), Some(120), Some(0), Some(80), Some(0),
            Some(2.0), None, utc_ms(2026, 12, 14, 12, 0, 0, 0),
        );
        // Row 3: 9 Dec 00:00 | 300 tok | $3 est | $0 rep | 7d (second computer, different account ID)
        insert_row(
            &db, "mbots", None, "studio-mac", "codex", Some(&remote_work.id), &remote_work.name,
            Some("gpt-5"), "chat", 1, "completed", Some(&ops.id), Some("Ops"),
            Some("sess-3"), Some(200), Some(0), Some(100), Some(0),
            Some(3.0), Some(0.0), utc_ms(2026, 12, 9, 0, 0, 0, 0),
        );
        // Row 4: 16 Nov 00:00 | 400 tok | — est | $4 rep | 30d (imported, no bot)
        insert_row(
            &db, "imported", Some("claude:sys-claude:sess-4:1"), LOCAL_COMPUTER_ID, "claude",
            Some("sys-claude"), "Claude Code (System)", Some("claude-sonnet-4"),
            "outside_cli", 1, "completed", None, None, Some("sess-4"),
            Some(250), Some(50), Some(100), None,
            None, Some(4.0), utc_ms(2026, 11, 16, 0, 0, 0, 0),
        );
        // Row 5: 17 Sep 00:00 | 500 tok | $5 est | — rep | 90d (opencode with separate reasoning)
        insert_row(
            &db, "mbots", None, LOCAL_COMPUTER_ID, "opencode", Some("sys-opencode"),
            "OpenCode (System)", Some("opencode/gpt-5"), "chat", 1, "completed",
            Some(&ops.id), Some("Ops"), Some("sess-5"),
            Some(300), Some(0), Some(150), Some(50),
            Some(5.0), None, utc_ms(2026, 9, 17, 0, 0, 0, 0),
        );
        // Row 6: 16 Sep 23:59:59.999 | 600 tok | $6 est | $6 rep | excluded
        insert_row(
            &db, "mbots", None, LOCAL_COMPUTER_ID, "codex", Some(&work.id), &work.name,
            Some("gpt-5"), "chat", 1, "completed", Some(&sales.id), Some("Sales"),
            Some("sess-6"), Some(400), Some(0), Some(200), Some(0),
            Some(6.0), Some(6.0), utc_ms(2026, 9, 16, 23, 59, 59, 999),
        );

        let expected = [
            ("24h", 2, 300, 3_000_000, 800_000),
            ("7d", 3, 600, 6_000_000, 800_000),
            ("30d", 4, 1_000, 6_000_000, 4_800_000),
            ("90d", 5, 1_500, 11_000_000, 4_800_000),
        ];

        for (range, exp_n, exp_tok, exp_est, exp_rep) in expected {
            let resolved = resolve_usage_window_with_tz(&Utc, &empty_query(range), now_utc).unwrap();
            let dash = db.query_usage_dashboard(&resolved).unwrap();
            assert_eq!(dash.totals.attempts, exp_n, "attempts for {range}");
            assert_eq!(dash.totals.sessions, exp_n, "sessions for {range}");
            assert_eq!(dash.totals.total_tokens.value, Some(exp_tok), "tokens for {range}");
            assert_eq!(dash.totals.estimated_cost_micros.value, Some(exp_est), "est for {range}");
            assert_eq!(dash.totals.reported_cost_micros.value, Some(exp_rep), "rep for {range}");

            // Additive reconciliation across days, groups & provider_series.
            let day_sum: i64 = dash.days.iter().map(|d| d.totals.attempts).sum();
            let grp_sum: i64 = dash.groups.iter().map(|g| g.totals.attempts).sum();
            let prov_att_sum: i64 = dash.provider_series.iter().map(|p| p.totals.attempts).sum();
            let prov_tok_sum: i64 = dash
                .provider_series
                .iter()
                .filter_map(|p| p.totals.total_tokens.value)
                .sum();
            let prov_est_sum: i64 = dash
                .provider_series
                .iter()
                .filter_map(|p| p.totals.estimated_cost_micros.value)
                .sum();
            let prov_rep_sum: i64 = dash
                .provider_series
                .iter()
                .filter_map(|p| p.totals.reported_cost_micros.value)
                .sum();
            assert_eq!(day_sum, exp_n, "day sum for {range}");
            assert_eq!(grp_sum, exp_n, "group sum for {range}");
            assert_eq!(prov_att_sum, exp_n, "provider series attempts sum for {range}");
            assert_eq!(prov_tok_sum, exp_tok, "provider series tokens sum for {range}");
            assert_eq!(prov_est_sum, exp_est, "provider series est sum for {range}");
            assert_eq!(prov_rep_sum, exp_rep, "provider series rep sum for {range}");

            for ps in &dash.provider_series {
                assert_eq!(ps.days.len(), dash.days.len(), "aligned day length for {}", ps.provider_id);
                for (pd, gd) in ps.days.iter().zip(dash.days.iter()) {
                    assert_eq!(pd.day_key, gd.day_key);
                    assert_eq!(pd.is_partial, gd.is_partial);
                }
                let ps_day_att: i64 = ps.days.iter().map(|d| d.totals.attempts).sum();
                assert_eq!(ps_day_att, ps.totals.attempts);
            }
            for (i, gd) in dash.days.iter().enumerate() {
                let sum_day_att: i64 = dash.provider_series.iter().map(|p| p.days[i].totals.attempts).sum();
                assert_eq!(sum_day_att, gd.totals.attempts, "day[{i}] provider sum for {range}");
            }

            if range == "24h" {
                // 24h splits across two calendar dates (14 Dec + 15 Dec), both partial.
                assert_eq!(dash.days.len(), 2);
                assert_eq!(dash.days[0].day_key, "2026-12-14");
                assert!(dash.days[0].is_partial);
                assert_eq!(dash.days[0].totals.attempts, 1);
                assert_eq!(dash.days[1].day_key, "2026-12-15");
                assert!(dash.days[1].is_partial);
                assert_eq!(dash.days[1].totals.attempts, 1);
                assert_eq!(dash.provider_series.len(), 1);
                assert_eq!(dash.provider_series[0].provider_id, "codex");
            }
            if range == "90d" {
                assert_eq!(dash.totals.estimated_cost_micros.known_count, 4);
                assert_eq!(dash.totals.reported_cost_micros.known_count, 3);
                let ids: Vec<&str> = dash.provider_series.iter().map(|p| p.provider_id.as_str()).collect();
                assert_eq!(ids, vec!["codex", "claude", "opencode"]);
                let codex = &dash.provider_series[0];
                let claude = &dash.provider_series[1];
                let opencode = &dash.provider_series[2];
                assert_eq!(codex.totals.total_tokens.value, Some(600));
                assert_eq!(codex.totals.sessions, 3);
                assert_eq!(codex.totals.estimated_cost_micros.value, Some(6_000_000));
                assert_eq!(codex.totals.reported_cost_micros, KnownMetric { value: Some(800_000), known_count: 2 });
                // 9 Dec reported $0.00 stays visible as measured zero (Some(0), known_count 1)
                let dec9 = codex.days.iter().find(|d| d.day_key == "2026-12-09").unwrap();
                assert_eq!(dec9.totals.reported_cost_micros, KnownMetric { value: Some(0), known_count: 1 });
                // 14 Dec reported cost is missing -> None (line breaks honestly)
                let dec14 = codex.days.iter().find(|d| d.day_key == "2026-12-14").unwrap();
                assert_eq!(dec14.totals.reported_cost_micros, KnownMetric { value: None, known_count: 0 });
                assert_eq!(claude.totals.total_tokens.value, Some(400));
                assert_eq!(claude.totals.sessions, 1);
                assert_eq!(claude.totals.estimated_cost_micros, KnownMetric { value: None, known_count: 0 });
                assert_eq!(claude.totals.reported_cost_micros.value, Some(4_000_000));
                assert_eq!(opencode.totals.total_tokens.value, Some(500));
                assert_eq!(opencode.totals.sessions, 1);
                assert_eq!(opencode.totals.estimated_cost_micros.value, Some(5_000_000));
                assert_eq!(opencode.totals.reported_cost_micros, KnownMetric { value: None, known_count: 0 });
            }
        }

        // All six first-row filters together yield exactly 2 rows.
        let mut q6 = empty_query("90d");
        q6.filters = DashboardFilters {
            provider_ids: vec!["codex".into()],
            account_ids: vec![Some(work.id.clone())],
            model_ids: vec![Some("gpt-5".into())],
            minion_ids: vec![Some(sales.id.clone())],
            computer_ids: vec![LOCAL_COMPUTER_ID.into()],
            sources: vec!["mbots".into()],
        };
        let r6 = resolve_usage_window_with_tz(&Utc, &q6, now_utc).unwrap();
        let d6 = db.query_usage_dashboard(&r6).unwrap();
        assert_eq!(d6.totals.attempts, 2);
        assert_eq!(d6.records.len(), 2);
        assert_eq!(d6.provider_series.len(), 1);
        assert_eq!(d6.provider_series[0].provider_id, "codex");
        assert_eq!(d6.provider_series[0].totals.attempts, 2);

        // Row placed exactly at exclusive end (15 Dec 12:00:00.000) must be excluded.
        insert_row(
            &db, "mbots", None, LOCAL_COMPUTER_ID, "codex", Some(&work.id), &work.name,
            Some("gpt-5"), "chat", 1, "completed", Some(&sales.id), Some("Sales"),
            Some("sess-after"), Some(999), Some(0), Some(1), Some(0),
            Some(9.0), Some(9.0), utc_ms(2026, 12, 15, 12, 0, 0, 0),
        );
        let r24 = resolve_usage_window_with_tz(&Utc, &empty_query("24h"), now_utc).unwrap();
        assert_eq!(db.query_usage_dashboard(&r24).unwrap().totals.attempts, 2);
    }

    #[test]
    fn provider_series_handles_midnight_sessions_unknown_vs_zero_beyond_500_rows_and_late_overlap() {
        let db = Database::open_in_memory().unwrap();
        let now_utc = utc_ms(2026, 12, 15, 11, 59, 59, 999);

        // 1. Repeated session across midnight + tied timestamps + two computers.
        insert_row(
            &db, "mbots", None, LOCAL_COMPUTER_ID, "codex", Some("sys-codex"), "Codex (System)",
            Some("gpt-5"), "chat", 1, "completed", None, None, Some("midnight-sess"),
            Some(0), Some(0), Some(0), Some(0), Some(0.0), Some(0.0),
            utc_ms(2026, 12, 14, 23, 59, 0, 0),
        );
        insert_row(
            &db, "mbots", None, LOCAL_COMPUTER_ID, "codex", Some("sys-codex"), "Codex (System)",
            Some("gpt-5"), "chat", 2, "completed", None, None, Some("midnight-sess"),
            Some(100), Some(0), Some(50), Some(0), Some(1.0), None,
            utc_ms(2026, 12, 15, 0, 1, 0, 0),
        );
        // Same session string on a second computer is a distinct session.
        insert_row(
            &db, "mbots", None, "studio-mac", "codex", Some("sys-codex"), "Codex (System)",
            Some("gpt-5"), "chat", 1, "completed", None, None, Some("midnight-sess"),
            Some(40), Some(0), Some(10), Some(0), Some(0.5), None,
            utc_ms(2026, 12, 15, 0, 1, 0, 0), // tied timestamp!
        );

        // 2. Unknown-only provider (claude) -> value stays None (breaks line) even though attempts == 1.
        insert_row(
            &db, "mbots", None, LOCAL_COMPUTER_ID, "claude", Some("sys-claude"), "Claude Code (System)",
            Some("sonnet"), "chat", 1, "error", None, None, Some("unk-sess"),
            None, None, None, None, None, None,
            utc_ms(2026, 12, 15, 8, 0, 0, 0),
        );

        // 3. Provider (antigravity) beyond page 1 AND beyond 500 rows (520 newer opencode rows).
        db.with_write_conn(|conn| {
            let tx = conn.transaction().unwrap();
            let mut stmt = tx
                .prepare(
                    "INSERT INTO usage_records (
                        id, source, dedup_key, computer_id, provider_id, account_id,
                        account_name_snapshot, model_id, attempt_kind, attempt_number, status,
                        minion_id, minion_name_snapshot, external_session_id,
                        uncached_input_tokens, cache_read_tokens, cache_write_tokens, output_tokens,
                        reasoning_tokens, usage_coverage, estimated_cost_usd, estimated_cache_savings_usd,
                        reported_cost_usd, pricing_version, started_at, completed_at, duration_ms, created_at
                     ) VALUES (?1, 'mbots', NULL, 'local', 'opencode', 'sys-opencode', 'OpenCode (System)',
                               'opencode/big-pickle', 'chat', 1, 'completed', NULL, NULL, ?2,
                               10, 0, 0, 5, 0, 'measured', 0.01, 0.0, NULL, '2026-12-v1', ?3, ?3, 50, ?3)",
                )
                .unwrap();
            for i in 0..520i64 {
                let ts = utc_ms(2026, 12, 15, 11, 0, 0, 0) - i * 1_000;
                stmt.execute(params![format!("oc-{i:04}"), format!("oc-s-{i}"), ts]).unwrap();
            }
            drop(stmt);
            tx.commit().unwrap();
            Ok(())
        })
        .unwrap();
        insert_row(
            &db, "mbots", None, LOCAL_COMPUTER_ID, "antigravity", Some("sys-antigravity"),
            "Antigravity (System)", Some("gemini-4-neon"), "chat", 1, "completed",
            None, None, Some("agy-deep"), Some(200), Some(0), Some(100), Some(0),
            Some(2.0), Some(0.0), utc_ms(2026, 12, 10, 6, 0, 0, 0),
        );

        // 4. Imported row later superseded by a local M Bots row -> excluded before source filtering!
        insert_row(
            &db, "imported", Some("late-ov:1"), LOCAL_COMPUTER_ID, "claude", Some("sys-claude"),
            "Claude Code (System)", Some("sonnet"), "outside_cli", 1, "completed",
            None, None, Some("late-ov-sess"), Some(900), Some(0), Some(100), Some(0),
            Some(9.0), Some(9.0), utc_ms(2026, 12, 12, 10, 0, 0, 0),
        );
        insert_row(
            &db, "mbots", None, LOCAL_COMPUTER_ID, "claude", Some("sys-claude"),
            "Claude Code (System)", Some("sonnet"), "chat", 1, "completed",
            None, None, Some("late-ov-sess"), Some(30), Some(0), Some(20), Some(0),
            Some(0.3), None, utc_ms(2026, 12, 12, 10, 0, 5, 0),
        );

        let r7 = resolve_usage_window_with_tz(&Utc, &empty_query("7d"), now_utc).unwrap();
        let d7 = db.query_usage_dashboard(&r7).unwrap();
        assert_eq!(d7.records.len(), 50); // Page 1 has only opencode rows!
        assert!(d7.records.iter().all(|r| r.provider_id == "opencode"));
        assert_eq!(d7.excluded_overlap_count, 1);

        let ids: Vec<&str> = d7.provider_series.iter().map(|p| p.provider_id.as_str()).collect();
        assert_eq!(ids, vec!["codex", "claude", "opencode", "antigravity"]);

        // Codex: 3 attempts across 2 days & 2 computers, but only 2 distinct sessions!
        let codex = &d7.provider_series[0];
        assert_eq!(codex.totals.attempts, 3);
        assert_eq!(codex.totals.sessions, 2);
        let c_dec14 = codex.days.iter().find(|d| d.day_key == "2026-12-14").unwrap();
        let c_dec15 = codex.days.iter().find(|d| d.day_key == "2026-12-15").unwrap();
        assert_eq!(c_dec14.totals.sessions, 1);
        assert_eq!(c_dec15.totals.sessions, 2);
        // Measured zero tokens & zero USD stay visible as Some(0), NOT None!
        assert_eq!(c_dec14.totals.total_tokens, KnownMetric { value: Some(0), known_count: 1 });
        assert_eq!(c_dec14.totals.reported_cost_micros, KnownMetric { value: Some(0), known_count: 1 });

        // Claude: Dec 15 unknown row leaves Dec 15 totals None (line break), while Dec 12 local row has 50 tokens.
        let claude = &d7.provider_series[1];
        assert_eq!(claude.totals.attempts, 2);
        let cl_dec15 = claude.days.iter().find(|d| d.day_key == "2026-12-15").unwrap();
        assert_eq!(cl_dec15.totals.attempts, 1);
        assert_eq!(cl_dec15.totals.total_tokens, KnownMetric { value: None, known_count: 0 });
        assert_eq!(cl_dec15.totals.estimated_cost_micros, KnownMetric { value: None, known_count: 0 });

        // Antigravity: beyond 500 rows, still fully present in provider_series!
        let agy = &d7.provider_series[3];
        assert_eq!(agy.totals.attempts, 1);
        assert_eq!(agy.totals.total_tokens.value, Some(300));
        assert_eq!(agy.totals.reported_cost_micros, KnownMetric { value: Some(0), known_count: 1 });

        // Imported-only filter excludes the superseded imported overlap -> 0 attempts & empty provider_series!
        let mut q_imp = empty_query("7d");
        q_imp.filters.sources = vec!["imported".into()];
        let r_imp = resolve_usage_window_with_tz(&Utc, &q_imp, now_utc).unwrap();
        let d_imp = db.query_usage_dashboard(&r_imp).unwrap();
        assert_eq!(d_imp.totals.attempts, 0);
        assert!(d_imp.provider_series.is_empty());
    }

    #[test]
    fn edge_cases_unknowns_real_zero_overlap_midnight_archived_bot_and_renamed_account() {
        let db = Database::open_in_memory().unwrap();
        let bot = db
            .hire_transaction(|tx| {
                tx.insert_minion(
                    "OldBot",
                    "sales",
                    "bramble",
                    "sky",
                    "oldbot",
                    100,
                    Some("codex"),
                    Some("gpt-5"),
                    Some("full"),
                )
            })
            .unwrap();
        let acct = db
            .create_provider_account(LOCAL_COMPUTER_ID, "codex", "Old Name", Some("gpt-5"), None)
            .unwrap();

        let now_utc = utc_ms(2026, 12, 15, 12, 0, 0, 0);

        // 1. Entirely unknown row -> value must stay None (never coerced to 0).
        insert_row(
            &db, "mbots", None, LOCAL_COMPUTER_ID, "antigravity", Some("sys-antigravity"),
            "Antigravity (System)", None, "chat", 1, "stopped", Some(&bot.id), Some("OldBot"),
            None, None, None, None, None, None, None, utc_ms(2026, 12, 15, 9, 0, 0, 0),
        );
        let q_agy = DashboardQuery {
            filters: DashboardFilters {
                provider_ids: vec!["antigravity".into()],
                ..Default::default()
            },
            ..empty_query("7d")
        };
        let d_agy = db
            .query_usage_dashboard(&resolve_usage_window_with_tz(&Utc, &q_agy, now_utc).unwrap())
            .unwrap();
        assert_eq!(d_agy.totals.attempts, 1);
        assert_eq!(d_agy.totals.inferred_sessions, 1);
        assert_eq!(d_agy.totals.total_tokens, KnownMetric { value: None, known_count: 0 });
        assert_eq!(d_agy.totals.estimated_cost_micros, KnownMetric { value: None, known_count: 0 });
        assert_eq!(d_agy.totals.reported_cost_micros, KnownMetric { value: None, known_count: 0 });

        // 2. Repeated session across midnight + same session string on another host.
        insert_row(
            &db, "mbots", None, LOCAL_COMPUTER_ID, "codex", Some(&acct.id), "Old Name",
            Some("gpt-5"), "schedule", 1, "error", Some(&bot.id), Some("OldBot"),
            Some("shared-sess"), None, None, None, None, None, None,
            utc_ms(2026, 12, 14, 23, 55, 0, 0),
        );
        insert_row(
            &db, "mbots", None, LOCAL_COMPUTER_ID, "codex", Some(&acct.id), "Old Name",
            Some("gpt-5"), "schedule_failover", 2, "completed", Some(&bot.id), Some("OldBot"),
            Some("shared-sess"), Some(100), Some(0), Some(50), Some(0), Some(0.5), Some(0.0),
            utc_ms(2026, 12, 15, 0, 5, 0, 0),
        );
        insert_row(
            &db, "mbots", None, "remote-pc", "codex", Some(&acct.id), "Old Name",
            Some("gpt-5"), "chat", 1, "completed", Some(&bot.id), Some("OldBot"),
            Some("shared-sess"), Some(100), Some(0), Some(50), Some(0), Some(0.5), None,
            utc_ms(2026, 12, 15, 1, 0, 0, 0),
        );
        // 3. Prior imported row that now overlaps local M Bots session "shared-sess".
        insert_row(
            &db, "imported", Some("codex:late-overlap:1"), LOCAL_COMPUTER_ID, "codex",
            Some(&acct.id), "Old Name", Some("gpt-5"), "outside_cli", 1, "completed",
            None, None, Some("shared-sess"), Some(999), Some(0), Some(999), Some(0),
            Some(99.0), Some(99.0), utc_ms(2026, 12, 15, 0, 6, 0, 0),
        );

        // Archive bot & rename account -> breakdowns should reflect live renamed account & archived bot.
        db.delete_minion(&bot.id).unwrap();
        db.update_provider_account(&acct.id, "Renamed Work", Some("gpt-5"), None)
            .unwrap();

        let mut q_codex = empty_query("7d");
        q_codex.filters.provider_ids = vec!["codex".into()];
        q_codex.group_by = Some("account".into());
        let d_codex = db
            .query_usage_dashboard(&resolve_usage_window_with_tz(&Utc, &q_codex, now_utc).unwrap())
            .unwrap();
        // Overlap row excluded from totals, reported cost stays real $0.00 (known_count=1).
        assert_eq!(d_codex.totals.attempts, 3);
        assert_eq!(d_codex.totals.sessions, 2); // 1 local cross-midnight + 1 remote host
        assert_eq!(d_codex.totals.failover_count, 1);
        assert_eq!(d_codex.totals.retry_count, 1);
        assert_eq!(d_codex.excluded_overlap_count, 1);
        assert_eq!(d_codex.totals.reported_cost_micros, KnownMetric { value: Some(0), known_count: 1 });
        assert!(d_codex.groups.iter().any(|g| g.label == "Renamed Work"));

        // Bot breakdown labels archived bot as unavailable with snapshot name.
        q_codex.group_by = Some("bot".into());
        let d_bot = db
            .query_usage_dashboard(&resolve_usage_window_with_tz(&Utc, &q_codex, now_utc).unwrap())
            .unwrap();
        assert_eq!(d_bot.groups.len(), 1);
        assert_eq!(d_bot.groups[0].label, "OldBot");
        assert!(d_bot.groups[0].is_unavailable);

        // Legacy overview shares overlap exclusion so switching views cannot restore overlap.
        let ov = crate::usage::build_usage_overview(&db, Some(LOCAL_COMPUTER_ID), None, Some(&acct.id), 50).unwrap();
        assert_eq!(ov.imported_totals.record_count, 0);
        assert_eq!(ov.mbots_totals.record_count, 2);
    }

    #[test]
    fn calendar_boundaries_handle_leap_day_year_end_half_hour_offset_and_dst() {
        // Leap day 2024-02-29 + month rollover.
        let leap_ts = utc_ms(2024, 2, 29, 15, 0, 0, 0);
        let mp = resolve_budget_period_with_tz(&Utc, "month", leap_ts).unwrap();
        assert_eq!(mp.period_key, "month:2024-02");
        assert_eq!(mp.starts_at, utc_ms(2024, 2, 1, 0, 0, 0, 0));
        assert_eq!(mp.resets_at, utc_ms(2024, 3, 1, 0, 0, 0, 0));

        // Year-end rollover 2026-12-31 -> 2027-01-01.
        let ye_ts = utc_ms(2026, 12, 31, 23, 30, 0, 0);
        let ym = resolve_budget_period_with_tz(&Utc, "month", ye_ts).unwrap();
        assert_eq!(ym.period_key, "month:2026-12");
        assert_eq!(ym.resets_at, utc_ms(2027, 1, 1, 0, 0, 0, 0));

        // Half-hour offset (+05:30 IST): 2026-12-14 18:45 UTC is already 2026-12-15 00:15 IST!
        let ist = FixedOffset::east_opt(5 * 3600 + 30 * 60).unwrap();
        let ist_ts = utc_ms(2026, 12, 14, 18, 45, 0, 0);
        let dp = resolve_budget_period_with_tz(&ist, "day", ist_ts).unwrap();
        assert_eq!(dp.period_key, "day:2026-12-15");
        assert_eq!(dp.starts_at, utc_ms(2026, 12, 14, 18, 30, 0, 0));
        assert_eq!(dp.resets_at, utc_ms(2026, 12, 15, 18, 30, 0, 0));

        // Exercise actual OS TZ rules via isolated child env when TZ helper var is set.
        if let Ok(tz_mode) = std::env::var("MBOTS_TEST_TZ_CHECK") {
            if tz_mode == "America/New_York" {
                // 2026-03-08 is a 23-hour spring-forward day in America/New_York.
                let spring_day = resolve_budget_period("day", utc_ms(2026, 3, 8, 12, 0, 0, 0)).unwrap();
                assert_eq!(spring_day.resets_at - spring_day.starts_at, 23 * 3_600_000);
                // 2026-11-01 is a 25-hour fall-back day in America/New_York.
                let fall_day = resolve_budget_period("day", utc_ms(2026, 11, 1, 12, 0, 0, 0)).unwrap();
                assert_eq!(fall_day.resets_at - fall_day.starts_at, 25 * 3_600_000);
            } else if tz_mode == "Asia/Kolkata" {
                let ist_day = resolve_budget_period("day", utc_ms(2026, 12, 14, 18, 45, 0, 0)).unwrap();
                assert_eq!(ist_day.period_key, "day:2026-12-15");
            }
        }
    }

    #[test]
    fn shared_subscription_quota_collapse_dedups_fingerprints_and_labels_expiry_and_errors() {
        let db = Database::open_in_memory().unwrap();
        let a_local = db
            .create_provider_account(LOCAL_COMPUTER_ID, "codex", "Codex · Work", None, None)
            .unwrap();
        let a_remote = db
            .create_provider_account("studio-mac", "codex", "Codex · Work (Mac)", None, None)
            .unwrap();
        let a_other_fp = db
            .create_provider_account("studio-mac", "codex", "Codex · Personal", None, None)
            .unwrap();

        let fp_work = format!("sha256:{}", sha256_hex(b"work-sub-1"));
        let fp_personal = format!("sha256:{}", sha256_hex(b"personal-sub-2"));
        let now_t = 10_000_000i64;

        // Two computers share fp_work: 35% older on local, 40% newer on studio-mac -> 1 window, 60% remaining!
        db.replace_provider_quota_snapshots(
            &a_local.id,
            &[
                NewQuotaSnapshot {
                    vendor_account_fingerprint: Some(fp_work.clone()),
                    plan_label: Some("Plus".into()),
                    window_label: "5-hour window".into(),
                    used_percent: Some(35.0),
                    resets_at: Some(now_t + 3_600_000),
                    status: "available".into(),
                    note: None,
                    captured_at: now_t - 60_000,
                },
                NewQuotaSnapshot {
                    vendor_account_fingerprint: Some(fp_work.clone()),
                    plan_label: Some("Plus".into()),
                    window_label: "7-day window".into(),
                    used_percent: Some(20.0),
                    resets_at: Some(now_t - 1_000), // elapsed reset -> expired!
                    status: "available".into(),
                    note: None,
                    captured_at: now_t - 60_000,
                },
            ],
        )
        .unwrap();
        db.replace_provider_quota_snapshots(
            &a_remote.id,
            &[NewQuotaSnapshot {
                vendor_account_fingerprint: Some(fp_work.clone()),
                plan_label: Some("Plus".into()),
                window_label: "  5-Hour   Window ".into(), // canonical match
                used_percent: Some(40.0),
                resets_at: Some(now_t + 3_600_000),
                status: "available".into(),
                note: None,
                captured_at: now_t - 10_000, // newer
            }],
        )
        .unwrap();
        // Different fingerprint with identical label stays separate.
        db.replace_provider_quota_snapshots(
            &a_other_fp.id,
            &[NewQuotaSnapshot {
                vendor_account_fingerprint: Some(fp_personal),
                plan_label: Some("Plus".into()),
                window_label: "5-hour window".into(),
                used_percent: Some(10.0),
                resets_at: Some(now_t + 3_600_000),
                status: "available".into(),
                note: None,
                captured_at: now_t - 5_000,
            }],
        )
        .unwrap();
        // No fingerprint stays separate & unverified; error status preserved.
        db.replace_provider_quota_snapshots(
            "sys-antigravity",
            &[NewQuotaSnapshot {
                vendor_account_fingerprint: None,
                plan_label: None,
                window_label: "Account quota".into(),
                used_percent: None,
                resets_at: None,
                status: "error".into(),
                note: Some("Could not reach Antigravity.".into()),
                captured_at: now_t - 5_000,
            }],
        )
        .unwrap();

        let limits = db
            .with_read_conn(|conn| {
                collapse_quota_windows_with_conn(conn, &NormalizedFilters::default(), now_t)
            })
            .unwrap();

        // Work subscription 5-hour window collapsed across both computers -> 60% remaining, 2 members!
        let shared_5h = limits
            .iter()
            .find(|l| l.shared_verified && l.members.len() == 2 && canonical_window_label(&l.window_label) == "5-hour window")
            .expect("collapsed shared 5h window");
        assert_eq!(shared_5h.used_percent, Some(40.0));
        assert_eq!(shared_5h.remaining_percent, Some(60.0));
        assert_eq!(shared_5h.status, "available");

        // Work subscription 7-day window stays separate and marks expired.
        let shared_7d = limits
            .iter()
            .find(|l| l.shared_verified && l.members.len() == 2 && canonical_window_label(&l.window_label) == "7-day window")
            .expect("separate 7d window");
        assert_eq!(shared_7d.status, "expired");
        assert_eq!(shared_7d.remaining_percent, None);

        // Personal fingerprint stays distinct.
        let personal_5h = limits
            .iter()
            .find(|l| l.shared_verified && l.members.len() == 1 && l.used_percent == Some(10.0))
            .expect("personal separate 5h window");
        assert_eq!(personal_5h.remaining_percent, Some(90.0));

        // Antigravity error preserved & unverified.
        let agy_err = limits
            .iter()
            .find(|l| l.provider_id == "antigravity")
            .expect("agy error row");
        assert_eq!(agy_err.status, "error");
        assert!(!agy_err.shared_verified);

        // Ensure raw fingerprint never leaks in serialized JSON.
        let json = serde_json::to_string(&limits).unwrap();
        assert!(!json.contains(&fp_work));
    }

    #[test]
    fn budget_warning_fires_once_per_period_survives_dismiss_reimport_edit_restart_and_rollover() {
        let dir = tempfile::tempdir().unwrap();
        let db_path = dir.path().join("budget-lifecycle.db");
        let db = Database::open(&db_path).unwrap();
        let sales = db
            .hire_transaction(|tx| {
                tx.insert_minion(
                    "Sales",
                    "sales",
                    "bramble",
                    "sky",
                    "sales",
                    100,
                    Some("codex"),
                    Some("gpt-5"),
                    Some("full"),
                )
            })
            .unwrap();

        let dec15 = utc_ms(2026, 12, 15, 10, 0, 0, 0);
        // Start at $39.99 estimated for Sales this month.
        insert_row(
            &db, "mbots", None, LOCAL_COMPUTER_ID, "codex", Some("sys-codex"), "Codex (System)",
            Some("gpt-5"), "chat", 1, "completed", Some(&sales.id), Some("Sales"),
            Some("b-sess-1"), Some(100), Some(0), Some(100), Some(0),
            Some(39.99), None, dec15 - 60_000,
        );

        // Create $50/month budget at 80% ($40.00 threshold) -> still ok at $39.99.
        let bud = db
            .with_write_conn(|conn| {
                let tx = conn.transaction().unwrap();
                let res = create_usage_budget_with_conn_and_tz(
                    &tx,
                    &Utc,
                    &BudgetInput {
                        scope_kind: "bot".into(),
                        scope_id: sales.id.clone(),
                        source_mode: "mbots".into(),
                        metric: "estimated_usd".into(),
                        period: "month".into(),
                        limit_units: 50_000_000,
                        warning_percent: 80,
                        enabled: true,
                    },
                    dec15,
                )?;
                tx.commit().unwrap();
                Ok(res)
            })
            .unwrap();
        assert_eq!(bud.status, "ok");
        assert_eq!(bud.used_units, Some(39_990_000));
        assert!(bud.active_alert_id.is_none());

        // Add $0.01 -> exact $40.00 (40_000_000 micros) crosses 80% -> 1 open warning!
        insert_row(
            &db, "mbots", None, LOCAL_COMPUTER_ID, "codex", Some("sys-codex"), "Codex (System)",
            Some("gpt-5"), "chat", 1, "completed", Some(&sales.id), Some("Sales"),
            Some("b-sess-2"), Some(10), Some(0), Some(10), Some(0),
            Some(0.01), None, dec15,
        );
        let eval1 = db
            .with_write_conn(|conn| {
                let tx = conn.transaction().unwrap();
                let s = evaluate_usage_budgets_with_conn_and_tz(&tx, &Utc, dec15)?;
                tx.commit().unwrap();
                Ok(s)
            })
            .unwrap();
        assert_eq!(eval1.inserted_count, 1);

        let alerts = db
            .with_read_conn(|conn| list_usage_budget_alerts_with_conn_and_tz(conn, &Utc, dec15))
            .unwrap();
        assert_eq!(alerts.len(), 1);
        let alert_id = alerts[0].id.clone();

        // Add another attempt -> still only 1 marker.
        insert_row(
            &db, "mbots", None, LOCAL_COMPUTER_ID, "codex", Some("sys-codex"), "Codex (System)",
            Some("gpt-5"), "chat", 1, "completed", Some(&sales.id), Some("Sales"),
            Some("b-sess-3"), Some(10), Some(0), Some(10), Some(0),
            Some(5.00), None, dec15 + 1_000,
        );
        let eval2 = db
            .with_write_conn(|conn| {
                let tx = conn.transaction().unwrap();
                let s = evaluate_usage_budgets_with_conn_and_tz(&tx, &Utc, dec15 + 1_000)?;
                tx.commit().unwrap();
                Ok(s)
            })
            .unwrap();
        assert_eq!(eval2.inserted_count, 0);

        // Dismiss twice -> first returns true, second returns false harmlessly; nonexistent returns Err.
        assert!(db.acknowledge_usage_budget_alert(&alert_id, dec15 + 2_000).unwrap());
        assert!(!db.acknowledge_usage_budget_alert(&alert_id, dec15 + 3_000).unwrap());
        assert!(db.acknowledge_usage_budget_alert("uba-missing", dec15 + 3_000).is_err());

        // Disable, re-enable, edit limit, re-evaluate -> STILL 1 stored marker & 0 open warnings!
        db.with_write_conn(|conn| {
            let tx = conn.transaction().unwrap();
            update_usage_budget_with_conn_and_tz(
                &tx,
                &Utc,
                &bud.id,
                &BudgetPatch {
                    limit_units: 50_000_000,
                    warning_percent: 80,
                    enabled: false,
                },
                dec15 + 4_000,
            )?;
            update_usage_budget_with_conn_and_tz(
                &tx,
                &Utc,
                &bud.id,
                &BudgetPatch {
                    limit_units: 50_000_000,
                    warning_percent: 75,
                    enabled: true,
                },
                dec15 + 5_000,
            )?;
            tx.commit().unwrap();
            Ok(())
        })
        .unwrap();

        // Reopen database (simulating app restart) -> still 1 stored marker & 0 open warnings.
        drop(db);
        let db = Database::open(&db_path).unwrap();
        let open_after_restart = db
            .with_read_conn(|conn| list_usage_budget_alerts_with_conn_and_tz(conn, &Utc, dec15 + 6_000))
            .unwrap();
        assert!(open_after_restart.is_empty());
        let marker_count: i64 = db
            .with_read_conn(|conn| {
                conn.query_row("SELECT COUNT(*) FROM usage_budget_alerts", [], |r| r.get(0))
                    .map_err(|e| e.to_string())
            })
            .unwrap();
        assert_eq!(marker_count, 1);

        // Advance clock to next month (2027-01-05) and cross again -> 1 NEW warning!
        let jan5 = utc_ms(2027, 1, 5, 10, 0, 0, 0);
        insert_row(
            &db, "mbots", None, LOCAL_COMPUTER_ID, "codex", Some("sys-codex"), "Codex (System)",
            Some("gpt-5"), "chat", 1, "completed", Some(&sales.id), Some("Sales"),
            Some("b-sess-jan"), Some(100), Some(0), Some(100), Some(0),
            Some(42.0), None, jan5,
        );
        let eval_jan = db
            .with_write_conn(|conn| {
                let tx = conn.transaction().unwrap();
                let s = evaluate_usage_budgets_with_conn_and_tz(&tx, &Utc, jan5)?;
                tx.commit().unwrap();
                Ok(s)
            })
            .unwrap();
        assert_eq!(eval_jan.inserted_count, 1);
        let jan_alerts = db
            .with_read_conn(|conn| list_usage_budget_alerts_with_conn_and_tz(conn, &Utc, jan5))
            .unwrap();
        assert_eq!(jan_alerts.len(), 1);
        assert_eq!(jan_alerts[0].period_key, "month:2027-01");
    }

    #[test]
    fn budget_import_opt_in_token_threshold_unknown_only_and_pre_ready_gate() {
        let base = std::path::PathBuf::from(env!("CARGO_MANIFEST_DIR")).join("target");
        let _ = std::fs::create_dir_all(&base);
        let dir = tempfile::Builder::new()
            .prefix("mbots-b07-budget-")
            .tempdir_in(base)
            .unwrap();
        let db = Database::open(&dir.path().join("mbots.db")).unwrap();
        let accounts_root = ProviderAccountsRoot::new(dir.path().join("provider-accounts"));
        let work = db
            .create_provider_account(LOCAL_COMPUTER_ID, "codex", "Codex · Work", Some("gpt-5"), None)
            .unwrap();

        let now_t = now_ms();

        // 1. 100-token/day budget for workspace (mbots only): 79 ok -> 80 warning!
        let tok_bud = db
            .create_usage_budget(
                &BudgetInput {
                    scope_kind: "workspace".into(),
                    scope_id: "".into(),
                    source_mode: "mbots".into(),
                    metric: "tokens".into(),
                    period: "day".into(),
                    limit_units: 100,
                    warning_percent: 80,
                    enabled: true,
                },
                now_t,
            )
            .unwrap();
        assert_eq!(tok_bud.status, "unknown"); // 0 records -> unknown, no false warning

        // Test pre-ready gate: when ready=false, record_mbots_attempt only marks dirty, zero alert inserted!
        db.budget_gate().set_ready(false);
        record_mbots_attempt(
            &db,
            &AttemptUsageContext {
                computer_id: LOCAL_COMPUTER_ID.into(),
                provider: CliProviderId::Codex,
                account_id: Some(work.id.clone()),
                account_name: work.name.clone(),
                requested_model: Some("gpt-5".into()),
                attempt_kind: "chat",
                attempt_number: 1,
                minion_id: None,
                minion_name: None,
                thread_id: None,
                channel_id: None,
                automation_run_id: None,
                started_at: now_t,
                selection_mode: None,
                selection_reason: None,
                fallback_state: None,
            },
            &CliTurnOutcome {
                content: "SENTINEL_SECRET_NEVER_LEAK".into(),
                thinking: None,
                tool_events: vec![],
                session_id: Some("tok-s1".into()),
                status: "completed".into(),
                error_text: None,
                usage: CliTurnUsage {
                    model_id: Some("gpt-5".into()),
                    uncached_input_tokens: Some(50),
                    cache_read_tokens: Some(0),
                    cache_write_tokens: Some(0),
                    output_tokens: Some(29), // total = 79
                    reasoning_tokens: Some(0),
                    reported_cost_usd: None,
                    rate_limits: None,
                },
            },
        )
        .unwrap();
        assert!(db.budget_gate().is_dirty());
        // Flush after ready -> still 79 (< 80) -> 0 warnings.
        let flushed = db.budget_gate().flush_after_ready_headless(&db).unwrap().unwrap();
        assert_eq!(flushed.inserted_count, 0);

        // Add 1 more token -> 80 tokens -> fires 1 warning automatically through record_mbots_attempt!
        record_mbots_attempt(
            &db,
            &AttemptUsageContext {
                computer_id: LOCAL_COMPUTER_ID.into(),
                provider: CliProviderId::Codex,
                account_id: Some(work.id.clone()),
                account_name: work.name.clone(),
                requested_model: Some("gpt-5".into()),
                attempt_kind: "chat",
                attempt_number: 1,
                minion_id: None,
                minion_name: None,
                thread_id: None,
                channel_id: None,
                automation_run_id: None,
                started_at: now_t,
                selection_mode: None,
                selection_reason: None,
                fallback_state: None,
            },
            &CliTurnOutcome {
                content: "SENTINEL_SECRET_2".into(),
                thinking: None,
                tool_events: vec![],
                session_id: Some("tok-s2".into()),
                status: "completed".into(),
                error_text: None,
                usage: CliTurnUsage {
                    model_id: Some("gpt-5".into()),
                    uncached_input_tokens: Some(1),
                    cache_read_tokens: Some(0),
                    cache_write_tokens: Some(0),
                    output_tokens: Some(0),
                    reasoning_tokens: Some(0),
                    reported_cost_usd: None,
                    rate_limits: None,
                },
            },
        )
        .unwrap();
        let alerts = db.list_usage_budget_alerts(now_t).unwrap();
        assert_eq!(alerts.len(), 1);
        assert_eq!(alerts[0].budget_id, tok_bud.id);
        let serialized_alerts = serde_json::to_string(&alerts).unwrap();
        assert!(!serialized_alerts.contains("SENTINEL_SECRET"));

        // 2. Separate opt-in budget (source_mode='all') crossed ONLY by Codex import + undated entry skipped!
        let imp_bud = db
            .create_usage_budget(
                &BudgetInput {
                    scope_kind: "account".into(),
                    scope_id: work.id.clone(),
                    source_mode: "all".into(),
                    metric: "tokens".into(),
                    period: "day".into(),
                    limit_units: 500,
                    warning_percent: 80,
                    enabled: true,
                },
                now_t,
            )
            .unwrap();
        assert_eq!(imp_bud.status, "ok");

        let codex_env = crate::cli::resolve_account_exec_env(&accounts_root, &work).unwrap();
        let codex_sessions = std::path::PathBuf::from(
            codex_env
                .env_vars
                .iter()
                .find(|(k, _)| k == "CODEX_HOME")
                .unwrap()
                .1
                .clone(),
        )
        .join("sessions");
        std::fs::create_dir_all(&codex_sessions).unwrap();
        let now_iso = Utc.timestamp_millis_opt(now_t).single().unwrap().format("%Y-%m-%dT%H:%M:%SZ");
        std::fs::write(
            codex_sessions.join("s.jsonl"),
            format!(
                "{{\"type\":\"session_meta\",\"timestamp\":\"{now_iso}\",\"payload\":{{\"id\":\"ext-b07-1\"}}}}\n\
                 {{\"type\":\"turn_context\",\"timestamp\":\"{now_iso}\",\"payload\":{{\"model\":\"gpt-5\"}}}}\n\
                 {{\"type\":\"event_msg\",\"timestamp\":\"not-a-date\",\"payload\":{{\"type\":\"token_count\",\"info\":{{\"total_token_usage\":{{\"total_tokens\":9999}},\"last_token_usage\":{{\"input_tokens\":9000,\"cached_input_tokens\":0,\"output_tokens\":999}}}}}}}}\n\
                 {{\"type\":\"event_msg\",\"timestamp\":\"{now_iso}\",\"payload\":{{\"type\":\"token_count\",\"info\":{{\"total_token_usage\":{{\"total_tokens\":10500}},\"last_token_usage\":{{\"input_tokens\":400,\"cached_input_tokens\":0,\"output_tokens\":50}}}}}}}}\n"
            ),
        )
        .unwrap();
        db.set_provider_history_access(&work.id, true).unwrap();
        let imp_res = import_provider_history_for_account(&db, &accounts_root, &work.id).unwrap();
        assert_eq!(imp_res.added_count, 1);
        assert_eq!(imp_res.skipped_undated_count, 1);
        assert!(imp_res.note.contains("skipped 1 undated"));

        // Import crossed imp_bud (80 + 450 = 530 >= 400)!
        let alerts_after_imp = db.list_usage_budget_alerts(now_ms()).unwrap();
        assert!(alerts_after_imp.iter().any(|a| a.budget_id == imp_bud.id));

        // Removing imported history retires imp_bud's open warning & drops it below threshold,
        // and re-importing does NOT re-warn in the same period!
        let removed = remove_imported_history_for_account(&db, &work.id).unwrap();
        assert_eq!(removed.removed_count, 1);
        let alerts_after_rm = db.list_usage_budget_alerts(now_ms()).unwrap();
        assert!(!alerts_after_rm.iter().any(|a| a.budget_id == imp_bud.id));
        let reimp = import_provider_history_for_account(&db, &accounts_root, &work.id).unwrap();
        assert_eq!(reimp.added_count, 1);
        let alerts_after_reimp = db.list_usage_budget_alerts(now_ms()).unwrap();
        assert!(!alerts_after_reimp.iter().any(|a| a.budget_id == imp_bud.id));
    }

    #[test]
    fn scale_100k_rows_90d_query_plan_and_latency() {
        let dir = tempfile::tempdir().unwrap();
        let db = Database::open(&dir.path().join("scale-100k.db")).unwrap();
        let now_utc = utc_ms(2026, 12, 15, 11, 59, 59, 999);
        let start_90d = utc_ms(2026, 9, 17, 0, 0, 0, 0);

        // Bulk insert 100,000 rows including tied timestamps in one transaction.
        db.with_write_conn(|conn| {
            let tx = conn.transaction().unwrap();
            let mut stmt = tx
                .prepare(
                    "INSERT INTO usage_records (
                        id, source, dedup_key, computer_id, provider_id, account_id,
                        account_name_snapshot, model_id, attempt_kind, attempt_number, status,
                        minion_id, minion_name_snapshot, external_session_id,
                        uncached_input_tokens, cache_read_tokens, cache_write_tokens, output_tokens,
                        reasoning_tokens, usage_coverage, estimated_cost_usd, estimated_cache_savings_usd,
                        reported_cost_usd, pricing_version, started_at, completed_at, duration_ms, created_at
                     ) VALUES (?1, ?2, ?3, 'local', ?4, ?5, 'Acct', ?6, 'chat', 1, 'completed',
                               ?7, 'Bot', ?8, 100, 200, 0, 50, 0, 'measured', 0.001, 0.0002,
                               NULL, '2026-12-v1', ?9, ?9, 200, ?9)",
                )
                .unwrap();
            for i in 0..100_000i64 {
                let ts = start_90d + ((i / 5) * 350_000) % (89 * 86_400_000);
                let src = if i % 4 == 0 { "imported" } else { "mbots" };
                let prov = if i % 2 == 0 { "codex" } else { "claude" };
                let acct = if i % 2 == 0 { "sys-codex" } else { "sys-claude" };
                let model = if i % 2 == 0 { "gpt-5" } else { "claude-sonnet-4" };
                let bot = if src == "mbots" { Some("bot-1") } else { None };
                let dedup = if src == "imported" { Some(format!("imp-{i}")) } else { None };
                let sess = format!("s-{}", i / 2);
                stmt.execute(params![
                    format!("u-{i:06}"),
                    src,
                    dedup,
                    prov,
                    acct,
                    model,
                    bot,
                    sess,
                    ts
                ])
                .unwrap();
            }
            drop(stmt);
            tx.commit().unwrap();
            Ok(())
        })
        .unwrap();

        let t0 = std::time::Instant::now();
        let resolved = resolve_usage_window_with_tz(&Utc, &empty_query("90d"), now_utc).unwrap();
        let dash = db.query_usage_dashboard(&resolved).unwrap();
        let unfiltered_ms = t0.elapsed().as_millis();
        assert_eq!(dash.records.len(), 50);
        assert!(dash.next_cursor.is_some());
        assert!(dash.totals.attempts > 75_000);
        assert_eq!(dash.provider_series.len(), 2);
        let ps_att: i64 = dash.provider_series.iter().map(|p| p.totals.attempts).sum();
        assert_eq!(ps_att, dash.totals.attempts);
        assert_eq!(dash.provider_series[0].days.len(), dash.days.len());
        let response_bytes = serde_json::to_vec(&dash).unwrap().len();

        let mut q_filt = empty_query("90d");
        q_filt.filters.provider_ids = vec!["codex".into()];
        q_filt.filters.sources = vec!["mbots".into()];
        let t1 = std::time::Instant::now();
        let r_filt = resolve_usage_window_with_tz(&Utc, &q_filt, now_utc).unwrap();
        let dash_filt = db.query_usage_dashboard(&r_filt).unwrap();
        let filtered_ms = t1.elapsed().as_millis();
        assert_eq!(dash_filt.records.len(), 50);
        assert_eq!(dash_filt.provider_series.len(), 1);
        assert_eq!(dash_filt.provider_series[0].provider_id, "codex");

        // Verify EXPLAIN QUERY PLAN uses indexes for time bounds & overlap lookup (including provider series).
        let plan_lines: Vec<String> = db
            .with_read_conn(|conn| {
                let (cte, params) = build_filtered_cte(&resolved.days, &resolved.filters, true);
                let cols = aggregate_select_columns();
                let mut lines = Vec::new();
                for suffix in [
                    "SELECT COUNT(*) FROM filtered u".to_string(),
                    format!("SELECT u.provider_id, {cols} FROM filtered u GROUP BY u.provider_id"),
                    format!("SELECT u.provider_id, u.day_key, {cols} FROM filtered u GROUP BY u.provider_id, u.day_key"),
                ] {
                    let sql = format!("EXPLAIN QUERY PLAN {cte} {suffix}");
                    let mut stmt = conn.prepare(&sql).map_err(|e| e.to_string())?;
                    let mut rows = stmt
                        .query(params_from_iter(params.iter()))
                        .map_err(|e| e.to_string())?;
                    while let Some(r) = rows.next().map_err(|e| e.to_string())? {
                        lines.push(r.get::<_, String>(3).unwrap_or_default());
                    }
                }
                Ok(lines)
            })
            .unwrap();
        let plan_joined = plan_lines.join(" | ");
        assert!(
            plan_joined.contains("idx_usage_records_started")
                || plan_joined.contains("SEARCH u USING INDEX"),
            "Expected indexed time-bound scan in query plan: {plan_joined}"
        );
        assert!(
            plan_joined.contains("USING COVERING INDEX idx_usage_records_mbots_overlap"),
            "Expected covering partial overlap lookup in query plan: {plan_joined}"
        );
        // Verify watermark & newer-usage retirement guards NEVER do a full SCAN on usage_records!
        let wm_plans: Vec<String> = db
            .with_read_conn(|conn| {
                let mut out = Vec::new();
                for sql in [
                    "EXPLAIN QUERY PLAN SELECT COALESCE(MIN(rowid), 0) FROM usage_records",
                    "EXPLAIN QUERY PLAN SELECT COALESCE(MAX(rowid), 0) FROM usage_records",
                    "EXPLAIN QUERY PLAN SELECT COALESCE(MAX(started_at), 0) FROM usage_records",
                    "EXPLAIN QUERY PLAN SELECT 1 FROM usage_records WHERE started_at > 100 AND started_at < 200",
                ] {
                    let mut stmt = conn.prepare(sql).map_err(|e| e.to_string())?;
                    let mut rows = stmt.query([]).map_err(|e| e.to_string())?;
                    while let Some(r) = rows.next().map_err(|e| e.to_string())? {
                        out.push(r.get::<_, String>(3).unwrap_or_default());
                    }
                }
                Ok(out)
            })
            .unwrap();
        let wm_joined = wm_plans.join(" | ");
        assert!(
            !wm_joined.contains("SCAN usage_records"),
            "Watermark queries must not full-scan usage_records under writer lock: {wm_joined}"
        );
        eprintln!(
            "100k 90d dashboard: unfiltered={unfiltered_ms}ms filtered={filtered_ms}ms payload={response_bytes}B plan={plan_joined} wm={wm_joined}"
        );

        // Measure turn persistence + batched budget evaluation latency with 100k rows and mixed
        // mbots + all-source budgets (M3 + Review #6 F3).
        let scale_now = now_utc;
        for i in 0..6 {
            db.create_usage_budget(
                &BudgetInput {
                    scope_kind: if i < 2 { "workspace".into() } else { "provider".into() },
                    scope_id: match i {
                        0 | 1 => "".into(),
                        2 => "codex".into(),
                        3 => "claude".into(),
                        4 => "opencode".into(),
                        _ => "antigravity".into(),
                    },
                    source_mode: if i % 2 == 0 { "mbots".into() } else { "all".into() },
                    metric: if i % 2 == 0 { "tokens".into() } else { "estimated_usd".into() },
                    period: if i % 2 == 0 { "day".into() } else { "month".into() },
                    limit_units: 999_999_999,
                    warning_percent: 80,
                    enabled: true,
                },
                scale_now,
            )
            .unwrap();
        }
        // Assert the actual all-source budget aggregation query plan uses the selective covering
        // partial index idx_usage_records_mbots_overlap (zero imported rows scanned per lookup).
        let all_src_plan = db
            .with_read_conn(|conn| {
                let sql = format!(
                    "EXPLAIN QUERY PLAN
                     SELECT '' AS sk, SUM({ROW_TOTAL_TOKENS_SQL}) AS tok_sum
                     FROM usage_records u
                     WHERE u.started_at >= ?1 AND u.started_at < ?2
                       AND {EFFECTIVE_ROW_OVERLAP_SQL}"
                );
                let mut stmt = conn.prepare(&sql).map_err(|e| e.to_string())?;
                let rows = stmt
                    .query_map(params![start_90d, now_utc], |r| r.get::<_, String>(3))
                    .map_err(|e| e.to_string())?;
                let mut out = Vec::new();
                for r in rows {
                    out.push(r.map_err(|e| e.to_string())?);
                }
                Ok(out.join(" | "))
            })
            .unwrap();
        assert!(
            all_src_plan.contains("USING COVERING INDEX idx_usage_records_mbots_overlap"),
            "all-source budget aggregation must use covering partial index idx_usage_records_mbots_overlap, got: {all_src_plan}"
        );
        assert!(
            !all_src_plan.contains("idx_usage_records_source_account")
                && !all_src_plan.contains("idx_usage_records_session_overlap"),
            "all-source budget aggregation must not regress to unfiltered overlap or source_account indexes, got: {all_src_plan}"
        );
        let t_turn = std::time::Instant::now();
        let _ = db
            .insert_usage_record_at(
                &NewUsageRecord {
                    source: "mbots".into(),
                    dedup_key: None,
                    computer_id: "local".into(),
                    provider_id: "codex".into(),
                    account_id: Some("sys-codex".into()),
                    account_name_snapshot: "Codex (System)".into(),
                    model_id: Some("gpt-5".into()),
                    attempt_kind: "chat".into(),
                    attempt_number: 1,
                    status: "completed".into(),
                    minion_id: None,
                    minion_name_snapshot: None,
                    thread_id: None,
                    channel_id: None,
                    automation_run_id: None,
                    external_session_id: Some("sess-turn-100k".into()),
                    uncached_input_tokens: Some(120),
                    cache_read_tokens: Some(30),
                    cache_write_tokens: Some(0),
                    output_tokens: Some(50),
                    reasoning_tokens: Some(0),
                    usage_coverage: "measured".into(),
                    estimated_cost_usd: Some(0.01),
                    estimated_cache_savings_usd: None,
                    reported_cost_usd: None,
                    pricing_version: Some("2026-12-v1".into()),
                    started_at: scale_now - 1000,
                    completed_at: Some(scale_now - 500),
                    duration_ms: Some(500),
                    selection_mode: None,
                    selection_reason: None,
                    fallback_state: None,
                },
                scale_now,
            )
            .unwrap();
        let turn_insert_ms = t_turn.elapsed().as_millis();
        let t_eval = std::time::Instant::now();
        let _ = db.evaluate_usage_budgets(scale_now).unwrap();
        let eval_ms = t_eval.elapsed().as_millis();
        eprintln!("100k turn_insert={turn_insert_ms}ms batched_eval_6_budgets={eval_ms}ms");
    }

    #[test]
    fn quota_atomic_freshness_undated_preservation_and_fingerprint_redaction() {
        let dir = std::env::temp_dir().join(format!(
            "mbots-b07-quota-{}",
            Database::generate_prefixed_id("t")
        ));
        let _ = std::fs::create_dir_all(&dir);
        let db_path = dir.join("mbots.db");
        let db = Arc::new(Database::open(&db_path).unwrap());
        let fp = format!("sha256:{}", "e".repeat(64));

        // 1. Store dated reading (ts = 2000).
        let saved = db
            .replace_provider_quota_snapshots_if_newer(
                "sys-codex",
                &[NewQuotaSnapshot {
                    vendor_account_fingerprint: Some(fp.clone()),
                    plan_label: Some("Plus".into()),
                    window_label: "5-hour window".into(),
                    used_percent: Some(60.0),
                    resets_at: Some(9_000_000_000_000),
                    status: "available".into(),
                    note: None,
                    captured_at: 2000,
                }],
                true,
            )
            .unwrap();
        assert_eq!(saved.len(), 1);
        // Raw vendor fingerprint must NEVER serialize through compatibility IPC responses (M9).
        let json = serde_json::to_string(&saved).unwrap();
        assert!(!json.contains(&fp), "raw fingerprint leaked in JSON: {json}");

        // 2. Undated observation must NOT overwrite dated reading (H4).
        let after_undated = db
            .replace_provider_quota_snapshots_if_newer(
                "sys-codex",
                &[NewQuotaSnapshot {
                    vendor_account_fingerprint: Some(fp.clone()),
                    plan_label: Some("Plus".into()),
                    window_label: "5-hour window".into(),
                    used_percent: Some(15.0),
                    resets_at: None,
                    status: "available".into(),
                    note: Some("Limit observation time unavailable".into()),
                    captured_at: 0,
                }],
                false,
            )
            .unwrap();
        assert_eq!(after_undated[0].used_percent, Some(60.0));
        assert_eq!(after_undated[0].captured_at, 2000);

        // 3. Concurrent independent DB connections: older writer must never overwrite newer writer (H4).
        let db_path_a = db_path.clone();
        let db_path_b = db_path.clone();
        let fp_a = fp.clone();
        let fp_b = fp.clone();
        let t_newer = std::thread::spawn(move || {
            let d = Database::open(&db_path_a).unwrap();
            for step in 0..8 {
                let _ = d.replace_provider_quota_snapshots_if_newer(
                    "sys-codex",
                    &[NewQuotaSnapshot {
                        vendor_account_fingerprint: Some(fp_a.clone()),
                        plan_label: Some("Plus".into()),
                        window_label: "5-hour window".into(),
                        used_percent: Some(75.0 + step as f64),
                        resets_at: Some(9_000_000_000_000),
                        status: "available".into(),
                        note: None,
                        captured_at: 5000 + step,
                    }],
                    true,
                );
            }
        });
        let t_older = std::thread::spawn(move || {
            let d = Database::open(&db_path_b).unwrap();
            for step in 0..8 {
                let _ = d.replace_provider_quota_snapshots_if_newer(
                    "sys-codex",
                    &[NewQuotaSnapshot {
                        vendor_account_fingerprint: Some(fp_b.clone()),
                        plan_label: Some("Plus".into()),
                        window_label: "5-hour window".into(),
                        used_percent: Some(10.0),
                        resets_at: Some(9_000_000_000_000),
                        status: "available".into(),
                        note: None,
                        captured_at: 1000 + step,
                    }],
                    true,
                );
            }
        });
        t_newer.join().unwrap();
        t_older.join().unwrap();
        let final_snaps = db.list_provider_quota_snapshots(Some("local")).unwrap();
        let latest = final_snaps
            .iter()
            .find(|s| s.account_id == "sys-codex")
            .unwrap();
        assert_eq!(latest.captured_at, 5007);
        assert_eq!(latest.used_percent, Some(82.0));

        // 4. Undated available snapshot on an account without prior dated snapshots preserves note
        // and reports captured_at = None on CollapsedQuotaLimit (Medium #5).
        db.replace_provider_quota_snapshots_if_newer(
            "sys-claude",
            &[NewQuotaSnapshot {
                vendor_account_fingerprint: None,
                plan_label: Some("Pro".into()),
                window_label: "5-hour window".into(),
                used_percent: Some(33.0),
                resets_at: Some(9_000_000_000_000),
                status: "available".into(),
                note: Some("Limit observation time unavailable — refresh quota to verify.".into()),
                captured_at: 0,
            }],
            false,
        )
        .unwrap();
        let dash = db
            .query_usage_dashboard(
                &resolve_usage_window_with_tz(&Utc, &empty_query("7d"), 5_000_000_000_000)
                    .unwrap(),
            )
            .unwrap();
        let undated_lim = dash
            .limits
            .iter()
            .find(|l| l.provider_id == "claude" && l.status == "available")
            .expect("undated available limit");
        assert_eq!(undated_lim.captured_at, None);
        assert_eq!(
            undated_lim.note.as_deref(),
            Some("Limit observation time unavailable — refresh quota to verify.")
        );
        let _ = std::fs::remove_dir_all(&dir);
    }

    #[test]
    fn partial_token_coverage_latest_historical_label_account_computer_id_and_canonical_provider() {
        let db = Database::open_in_memory().unwrap();
        let anchor = chrono::Utc
            .with_ymd_and_hms(2026, 12, 15, 11, 59, 59)
            .unwrap()
            .timestamp_millis()
            + 999;

        // Provider aliases / arbitrary strings must be rejected without echoing input (M9).
        let bad = db.create_usage_budget(
            &BudgetInput {
                scope_kind: "provider".into(),
                scope_id: "secret-alias-openai".into(),
                source_mode: "mbots".into(),
                metric: "tokens".into(),
                period: "day".into(),
                limit_units: 100,
                warning_percent: 80,
                enabled: true,
            },
            anchor,
        );
        let err = bad.unwrap_err();
        assert!(!err.contains("secret-alias-openai"), "echoed raw input: {err}");

        // Insert a partial token record + two snapshots for a removed account where the newer name sorts lexicographically BEFORE the older name!
        for (id, started, snap, cov, out_tok) in [
            ("r-old", anchor - 5000, "Zeta Old Name", "measured", Some(20)),
            ("r-new", anchor - 2000, "Alpha Latest Name", "partial", None),
        ] {
            db.insert_usage_record_at(
                &NewUsageRecord {
                    source: "mbots".into(),
                    dedup_key: None,
                    computer_id: "macbook-pro".into(),
                    provider_id: "codex".into(),
                    account_id: Some("acct-gone".into()),
                    account_name_snapshot: snap.into(),
                    model_id: Some("gpt-5".into()),
                    attempt_kind: "chat".into(),
                    attempt_number: 1,
                    status: "completed".into(),
                    minion_id: Some("bot-gone".into()),
                    minion_name_snapshot: Some(snap.into()),
                    thread_id: None,
                    channel_id: None,
                    automation_run_id: None,
                    external_session_id: Some(format!("s-{id}")),
                    uncached_input_tokens: Some(80),
                    cache_read_tokens: Some(0),
                    cache_write_tokens: Some(0),
                    output_tokens: out_tok,
                    reasoning_tokens: Some(0),
                    usage_coverage: cov.into(),
                    estimated_cost_usd: None,
                    estimated_cache_savings_usd: None,
                    reported_cost_usd: None,
                    pricing_version: None,
                    started_at: started,
                    completed_at: Some(started + 100),
                    duration_ms: Some(100),
                    selection_mode: None,
                    selection_reason: None,
                    fallback_state: None,
                },
                started,
            )
            .unwrap();
        }

        // Breakdown by account must carry computer_id (H3) and pick "Alpha Latest Name" (Low)!
        let q = DashboardQuery {
            range: "7d".into(),
            filters: DashboardFilters::default(),
            facet_page: None,
            day: None,
            group_by: Some("account".into()),
            group_offset: None,
            cursor: None,
            page_size: None,
            as_of_ms: Some(anchor + 1),
        };
        let resolved = resolve_usage_window_with_tz(&chrono::Utc, &q, anchor).unwrap();
        let dash = db
            .with_read_conn(|conn| query_usage_dashboard_with_conn(conn, &resolved, None))
            .unwrap();
        let acct_row = dash.groups.iter().find(|g| g.filter_value.as_deref() == Some("acct-gone")).unwrap();
        assert_eq!(acct_row.computer_id.as_deref(), Some("macbook-pro"));
        assert_eq!(acct_row.label, "Alpha Latest Name");

        // Token budget must disclose partial_count = 1 and known_count = 1 (not 2/2 full coverage!) (M7).
        let bud = db
            .with_write_conn(|conn| {
                create_usage_budget_with_conn_and_tz(
                    conn,
                    &chrono::Utc,
                    &BudgetInput {
                        scope_kind: "workspace".into(),
                        scope_id: "".into(),
                        source_mode: "mbots".into(),
                        metric: "tokens".into(),
                        period: "day".into(),
                        limit_units: 200,
                        warning_percent: 80,
                        enabled: true,
                    },
                    anchor,
                )
            })
            .unwrap();
        assert_eq!(bud.record_count, 2);
        assert_eq!(bud.known_count, 1);
        assert_eq!(bud.partial_count, 1);
        assert_eq!(bud.used_units, Some(180));
        assert_eq!(bud.status, "warning");
    }

    #[test]
    fn budget_eval_failure_propagates_safe_error_and_recovers_without_losing_ledger() {
        let dir = std::env::temp_dir().join(format!(
            "mbots-b07-err-{}",
            Database::generate_prefixed_id("t")
        ));
        let _ = std::fs::create_dir_all(&dir);
        let db_path = dir.join("mbots.db");
        let db = Database::open(&db_path).unwrap();
        let anchor = now_ms();

        db.insert_usage_record(&NewUsageRecord {
            source: "mbots".into(),
            dedup_key: None,
            computer_id: "local".into(),
            provider_id: "codex".into(),
            account_id: Some("sys-codex".into()),
            account_name_snapshot: "Codex (System)".into(),
            model_id: Some("gpt-5".into()),
            attempt_kind: "chat".into(),
            attempt_number: 1,
            status: "completed".into(),
            minion_id: None,
            minion_name_snapshot: None,
            thread_id: None,
            channel_id: None,
            automation_run_id: None,
            external_session_id: Some("s-err-1".into()),
            uncached_input_tokens: Some(90),
            cache_read_tokens: Some(0),
            cache_write_tokens: Some(0),
            output_tokens: Some(10),
            reasoning_tokens: Some(0),
            usage_coverage: "measured".into(),
            estimated_cost_usd: None,
            estimated_cache_savings_usd: None,
            reported_cost_usd: None,
            pricing_version: None,
            started_at: anchor - 1000,
            completed_at: Some(anchor - 500),
            duration_ms: Some(500),
            selection_mode: None,
            selection_reason: None,
            fallback_state: None,
        })
        .unwrap();
        db.create_usage_budget(
            &BudgetInput {
                scope_kind: "workspace".into(),
                scope_id: "".into(),
                source_mode: "mbots".into(),
                metric: "tokens".into(),
                period: "day".into(),
                limit_units: 100,
                warning_percent: 80,
                enabled: true,
            },
            anchor,
        )
        .unwrap();

        // Simulate a temporary DB evaluation failure using a failing trigger on usage_budget_alerts,
        // verify list_usage_budget_alerts surfaces safe error & preserves ledger, then drop trigger & recover!
        db.with_write_conn(|conn| {
            conn.execute_batch(
                "DELETE FROM usage_budget_alerts;
                 CREATE TRIGGER fail_alert_insert BEFORE INSERT ON usage_budget_alerts
                 BEGIN SELECT RAISE(ABORT, '/secret/internal/path/boom'); END;",
            )
            .map_err(|e| e.to_string())
        })
        .unwrap();

        let err = db.list_usage_budget_alerts(anchor).unwrap_err();
        assert_eq!(err, "Budget check unavailable.");
        assert_eq!(
            db.budget_gate().last_error().as_deref(),
            Some("Budget check unavailable.")
        );
        // Committed ledger record is 100% preserved.
        let recs = db.list_usage_records(None, None, 10).unwrap();
        assert_eq!(recs.len(), 1);

        // Remove failure -> explicit Retry via list_usage_budget_alerts recovers cleanly!
        db.with_write_conn(|conn| {
            conn.execute_batch("DROP TRIGGER fail_alert_insert;")
                .map_err(|e| e.to_string())
        })
        .unwrap();
        let recovered = db.list_usage_budget_alerts(anchor).unwrap();
        assert_eq!(recovered.len(), 1);
        assert!(db.budget_gate().last_error().is_none());

        let _ = std::fs::remove_dir_all(&dir);
    }

    #[test]
    fn stale_budget_eval_cannot_retire_warning_from_concurrent_edit_or_new_usage() {
        let dir = std::env::temp_dir().join(format!("mbots-b07-stale-eval-{}", Database::generate_prefixed_id("t")));
        let _ = std::fs::remove_dir_all(&dir);
        let db = std::sync::Arc::new(Database::open(&dir.join("mbots.db")).expect("open db"));
        let anchor = chrono::Utc
            .with_ymd_and_hms(2026, 12, 15, 11, 59, 59)
            .unwrap()
            .timestamp_millis()
            + 999;

        // Seed 600 tokens today.
        db.insert_usage_record_at(
            &crate::db::NewUsageRecord {
                source: "mbots".into(),
                dedup_key: None,
                computer_id: "local".into(),
                provider_id: "codex".into(),
                account_id: Some("sys-codex".into()),
                account_name_snapshot: "Codex (System)".into(),
                model_id: Some("gpt-5".into()),
                attempt_kind: "chat".into(),
                attempt_number: 1,
                status: "completed".into(),
                minion_id: None,
                minion_name_snapshot: None,
                thread_id: None,
                channel_id: None,
                automation_run_id: None,
                external_session_id: Some("sess-stale-1".into()),
                uncached_input_tokens: Some(400),
                cache_read_tokens: Some(0),
                cache_write_tokens: Some(0),
                output_tokens: Some(200),
                reasoning_tokens: Some(0),
                usage_coverage: "measured".into(),
                estimated_cost_usd: None,
                estimated_cache_savings_usd: None,
                reported_cost_usd: None,
                pricing_version: None,
                started_at: anchor - 10_000,
                completed_at: Some(anchor - 9_000),
                duration_ms: Some(1000),
                selection_mode: None,
                selection_reason: None,
                fallback_state: None,
            },
            anchor - 10_000,
        )
        .unwrap();

        // Create a daily budget above current usage (limit 2000 @ 80% = 1600 > 600 -> does NOT qualify).
        let bud = db
            .create_usage_budget(
                &BudgetInput {
                    scope_kind: "workspace".into(),
                    scope_id: "".into(),
                    source_mode: "mbots".into(),
                    metric: "tokens".into(),
                    period: "day".into(),
                    limit_units: 2000,
                    warning_percent: 80,
                    enabled: true,
                },
                anchor,
            )
            .unwrap();
        assert_eq!(db.count_open_budget_alerts_raw().unwrap(), 0);

        // 1. Deterministic stale-plan race: capture read-snapshot plan BEFORE budget edit (qualifies = false).
        let stale_plan = db
            .with_read_conn(|conn| compute_budget_eval_plan_with_conn(conn, anchor))
            .unwrap();
        assert_eq!(stale_plan.decisions.len(), 1);
        assert!(!stale_plan.decisions[0].qualifies);

        // Concurrent budget edit in the SAME millisecond lowers limit to 700 @ 80% (560 <= 600 -> opens alert!).
        let updated = db
            .update_usage_budget(
                &bud.id,
                &BudgetPatch {
                    limit_units: 700,
                    warning_percent: 80,
                    enabled: true,
                },
                anchor,
            )
            .unwrap();
        assert!(updated.active_alert_id.is_some());
        assert_eq!(db.count_open_budget_alerts_raw().unwrap(), 1);

        // Applying the stale plan MUST reject cleanly (Ok(None)) and MUST NOT retire the newly opened warning!
        let applied = db
            .with_write_conn(|conn| {
                let tx = conn
                    .transaction_with_behavior(rusqlite::TransactionBehavior::Immediate)
                    .map_err(|e| e.to_string())?;
                let res = apply_budget_eval_plan_with_conn(&tx, &stale_plan, anchor)?;
                tx.commit().map_err(|e| e.to_string())?;
                Ok(res)
            })
            .unwrap();
        assert!(applied.is_none(), "stale plan must not apply after concurrent budget edit");
        assert_eq!(db.count_open_budget_alerts_raw().unwrap(), 1);

        // Subsequent evaluation keeps the warning open!
        db.evaluate_usage_budgets(anchor).unwrap();
        assert_eq!(db.list_usage_budget_alerts(anchor).unwrap().len(), 1);

        // 2. Real multi-threaded race: thread A repeatedly calls evaluate_usage_budgets while thread B
        // creates a fresh budget above usage then immediately lowers it below usage!
        for i in 0..15 {
            let b = db
                .create_usage_budget(
                    &BudgetInput {
                        scope_kind: "provider".into(),
                        scope_id: "codex".into(),
                        source_mode: "mbots".into(),
                        metric: "tokens".into(),
                        period: "day".into(),
                        limit_units: 5000,
                        warning_percent: 80,
                        enabled: true,
                    },
                    anchor + i,
                )
                .unwrap();
            let barrier = std::sync::Arc::new(std::sync::Barrier::new(2));
            let db_eval = std::sync::Arc::clone(&db);
            let b_eval = std::sync::Arc::clone(&barrier);
            let t = std::thread::spawn(move || {
                b_eval.wait();
                for _ in 0..5 {
                    let _ = db_eval.evaluate_usage_budgets(anchor + i);
                }
            });
            barrier.wait();
            db.update_usage_budget(
                &b.id,
                &BudgetPatch {
                    limit_units: 700,
                    warning_percent: 80,
                    enabled: true,
                },
                anchor + i,
            )
            .unwrap();
            t.join().unwrap();

            let alerts = db.list_usage_budget_alerts(anchor + i).unwrap();
            assert!(
                alerts.iter().any(|a| a.budget_id == b.id),
                "concurrent evaluation must never permanently suppress warning for {}",
                b.id
            );
            db.delete_usage_budget(&b.id).unwrap();
        }

        // 3. Stale-clock evaluation (t = anchor) must NEVER retire an alert triggered at a newer
        // timestamp (t = anchor + 3) by newer usage (started_at = anchor + 2) in the same period!
        let fresh_bud = db
            .create_usage_budget(
                &BudgetInput {
                    scope_kind: "provider".into(),
                    scope_id: "claude".into(),
                    source_mode: "mbots".into(),
                    metric: "tokens".into(),
                    period: "day".into(),
                    limit_units: 500,
                    warning_percent: 80,
                    enabled: true,
                },
                anchor,
            )
            .unwrap();
        assert!(fresh_bud.active_alert_id.is_none());

        db.insert_usage_record_at(
            &crate::db::NewUsageRecord {
                source: "mbots".into(),
                dedup_key: None,
                computer_id: "local".into(),
                provider_id: "claude".into(),
                account_id: Some("sys-claude".into()),
                account_name_snapshot: "Claude (System)".into(),
                model_id: Some("claude-sonnet-4".into()),
                attempt_kind: "chat".into(),
                attempt_number: 1,
                status: "completed".into(),
                minion_id: None,
                minion_name_snapshot: None,
                thread_id: None,
                channel_id: None,
                automation_run_id: None,
                external_session_id: Some("sess-newer-clock".into()),
                uncached_input_tokens: Some(450),
                cache_read_tokens: Some(0),
                cache_write_tokens: Some(0),
                output_tokens: Some(50),
                reasoning_tokens: Some(0),
                usage_coverage: "measured".into(),
                estimated_cost_usd: None,
                estimated_cache_savings_usd: None,
                reported_cost_usd: None,
                pricing_version: None,
                started_at: anchor + 2,
                completed_at: Some(anchor + 2),
                duration_ms: Some(1),
                selection_mode: None,
                selection_reason: None,
                fallback_state: None,
            },
            anchor + 2,
        )
        .unwrap();
        db.evaluate_usage_budgets(anchor + 3).unwrap();
        assert!(
            db.list_usage_budget_alerts(anchor + 3)
                .unwrap()
                .iter()
                .any(|a| a.budget_id == fresh_bud.id),
            "newer usage must open alert at anchor + 3"
        );

        // Now run an older evaluation at `anchor` (excluding `started_at = anchor + 2`!):
        // It MUST NOT retire the open alert triggered at `anchor + 3`!
        let older_summary = db.evaluate_usage_budgets(anchor).unwrap();
        assert_eq!(older_summary.retired_count, 0);
        assert!(
            db.list_usage_budget_alerts(anchor + 3)
                .unwrap()
                .iter()
                .any(|a| a.budget_id == fresh_bud.id),
            "stale-clock evaluation at anchor must not retire alert triggered at anchor + 3"
        );

        let _ = std::fs::remove_dir_all(&dir);
    }

    #[test]
    fn two_connection_interior_delete_cannot_commit_stale_warning_and_future_usage_allows_retirement() {
        let dir = std::env::temp_dir().join(format!(
            "mbots-b07-two-conn-{}",
            Database::generate_prefixed_id("t")
        ));
        let _ = std::fs::remove_dir_all(&dir);
        let db_path = dir.join("mbots.db");
        let db_a = Database::open(&db_path).expect("open db_a");
        let db_b = Database::open(&db_path).expect("open db_b");
        let anchor = chrono::Utc
            .with_ymd_and_hms(2026, 12, 15, 11, 0, 0)
            .unwrap()
            .timestamp_millis();

        // Insert 3 rows so row #2 (imported, 450 tok) is strictly an INTERIOR rowid between
        // row #1 (mbots, 50 tok) and row #3 (mbots, 50 tok). Total = 550 tok.
        let make_rec = |src: &str, dedup: Option<&str>, tok: i64, started: i64| crate::db::NewUsageRecord {
            source: src.into(),
            dedup_key: dedup.map(str::to_string),
            computer_id: "local".into(),
            provider_id: "codex".into(),
            account_id: Some("sys-codex".into()),
            account_name_snapshot: "Codex (System)".into(),
            model_id: Some("gpt-5".into()),
            attempt_kind: if src == "imported" { "outside_cli" } else { "chat" }.into(),
            attempt_number: 1,
            status: "completed".into(),
            minion_id: None,
            minion_name_snapshot: None,
            thread_id: None,
            channel_id: None,
            automation_run_id: None,
            external_session_id: None,
            uncached_input_tokens: Some(tok),
            cache_read_tokens: Some(0),
            cache_write_tokens: Some(0),
            output_tokens: Some(0),
            reasoning_tokens: Some(0),
            usage_coverage: "measured".into(),
            estimated_cost_usd: None,
            estimated_cache_savings_usd: None,
            reported_cost_usd: None,
            pricing_version: None,
            started_at: started,
            completed_at: Some(started + 10),
            duration_ms: Some(10),
            selection_mode: None,
            selection_reason: None,
            fallback_state: None,
        };

        db_a.insert_usage_record_at(&make_rec("mbots", None, 50, anchor - 3000), anchor - 3000)
            .unwrap();
        db_a.insert_imported_usage_record_at(
            &make_rec("imported", Some("interior-imp-1"), 450, anchor - 2000),
            anchor - 2000,
        )
        .unwrap();
        db_a.insert_usage_record_at(&make_rec("mbots", None, 50, anchor - 1000), anchor - 1000)
            .unwrap();

        // Insert budget directly without alerting yet (limit 500 @ 80% = 400, source_mode='all').
        db_a.with_write_conn(|conn| {
            conn.execute(
                "INSERT INTO usage_budgets
                 (id, scope_kind, scope_id, source_mode, metric, period, limit_units, warning_percent, enabled, created_at, updated_at)
                 VALUES ('bud-interior', 'workspace', '', 'all', 'tokens', 'day', 500, 80, 1, ?1, ?1)",
                params![anchor - 500],
            )
            .map_err(|e| e.to_string())?;
            Ok(())
        })
        .unwrap();

        // Step 1 on db_a: compute read-snapshot plan BEFORE db_b deletes the interior row!
        let stale_plan = db_a
            .with_read_conn(|conn| compute_budget_eval_plan_with_conn(conn, anchor))
            .unwrap();
        assert_eq!(stale_plan.decisions.len(), 1);
        assert!(stale_plan.decisions[0].qualifies);

        // Step 2 on db_b (a separate Database connection!): delete the INTERIOR imported row!
        // Usage drops from 550 -> 100 while MIN(rowid) and MAX(rowid) stay identical!
        let removed = db_b
            .delete_imported_usage_for_account_at("sys-codex", anchor)
            .unwrap();
        assert_eq!(removed, 1);

        // Step 3 on db_a: apply_budget_eval_plan_with_conn's trigger-backed BudgetEvalWatermark
        // MUST reject the stale plan after db_b's interior delete!
        let stale_applied = db_a
            .with_write_conn(|conn| {
                let tx = conn
                    .transaction_with_behavior(rusqlite::TransactionBehavior::Immediate)
                    .map_err(|e| e.to_string())?;
                let applied = apply_budget_eval_plan_with_conn(&tx, &stale_plan, anchor)?;
                tx.commit().map_err(|e| e.to_string())?;
                Ok(applied)
            })
            .unwrap();
        assert!(
            stale_applied.is_none(),
            "BudgetEvalWatermark must reject stale plan after cross-connection interior delete"
        );
        assert_eq!(db_a.count_open_budget_alerts_raw().unwrap(), 0);

        // Verify key watermark/retirement lookups use covering/indexed seeks (zero full scans).
        let (settings_plan, mbots_plan, created_plan, scoped_created_plan) = db_a
            .with_read_conn(|conn| {
                let explain = |sql: &str| -> Result<String, String> {
                    let mut stmt = conn.prepare(sql).map_err(|e| e.to_string())?;
                    let rows = stmt
                        .query_map([], |r| r.get::<_, String>(3))
                        .map_err(|e| e.to_string())?;
                    let mut out = Vec::new();
                    for row in rows {
                        out.push(row.map_err(|e| e.to_string())?);
                    }
                    Ok(out.join(" | "))
                };
                Ok((
                    explain("EXPLAIN QUERY PLAN SELECT COALESCE(CAST(value AS INTEGER), 0) FROM settings WHERE key = 'usage_ledger_rev'")?,
                    explain("EXPLAIN QUERY PLAN SELECT 1 FROM usage_records WHERE source = 'mbots' AND started_at > 1000 AND started_at < 2000")?,
                    explain("EXPLAIN QUERY PLAN SELECT 1 FROM usage_records WHERE created_at > 1000 AND created_at < 2000")?,
                    explain("EXPLAIN QUERY PLAN SELECT 1 FROM usage_records WHERE created_at > 1000 AND created_at < 2000 AND ('mbots' = 'all' OR source = 'mbots') AND ('provider' = 'workspace' OR ('provider' = 'provider' AND provider_id = 'codex'))")?,
                ))
            })
            .unwrap();
        assert!(
            settings_plan.contains("SEARCH settings USING INDEX"),
            "usage_ledger_rev lookup must use PK index, got: {settings_plan}"
        );
        assert!(
            mbots_plan.contains("USING COVERING INDEX idx_usage_records_source_started"),
            "mbots future-check lookup must use covering index idx_usage_records_source_started, got: {mbots_plan}"
        );
        assert!(
            created_plan.contains("USING COVERING INDEX idx_usage_records_created"),
            "created_at stale-clock lookup must use covering index idx_usage_records_created, got: {created_plan}"
        );
        assert!(
            scoped_created_plan.contains("idx_usage_records_created")
                && !scoped_created_plan.contains("SCAN usage_records"),
            "scoped created_at retirement lookup must use idx_usage_records_created without full scan, got: {scoped_created_plan}"
        );

        // Running evaluate_usage_budgets on db_a now sees 100 tok (< 400) -> 0 alerts inserted!
        db_a.evaluate_usage_budgets(anchor).unwrap();
        assert_eq!(db_a.count_open_budget_alerts_raw().unwrap(), 0);
        // Period key was NOT falsely consumed, so genuine later usage (400 tok -> total 500) triggers cleanly!
        db_a.insert_usage_record_at(&make_rec("mbots", None, 400, anchor + 100), anchor + 100)
            .unwrap();
        db_a.evaluate_usage_budgets(anchor + 200).unwrap();
        assert_eq!(db_a.list_usage_budget_alerts(anchor + 200).unwrap().len(), 1);

        // Review #4 Medium #3: both same-scope AND unrelated-scope future-dated imported usage
        // (imported at local time anchor + 250 with skewed external started_at +1h in the future)
        // MUST NOT prevent retiring an open warning when the budget is edited above current usage!
        let mut unrelated_future = make_rec(
            "imported",
            Some("future-unrelated-claude"),
            500,
            anchor + 3_600_000, // 1 hour in the future, same day, unrelated provider!
        );
        unrelated_future.provider_id = "claude".into();
        unrelated_future.account_id = Some("sys-claude".into());
        unrelated_future.account_name_snapshot = "Claude (System)".into();
        db_a.insert_imported_usage_record_at(&unrelated_future, anchor + 250)
            .unwrap();
        db_a.insert_imported_usage_record_at(
            &make_rec(
                "imported",
                Some("future-skew-imp"),
                100,
                anchor + 3_600_000, // 1 hour in the future, same day!
            ),
            anchor + 250,
        )
        .unwrap();
        db_a.update_usage_budget(
            "bud-interior",
            &BudgetPatch {
                limit_units: 5000,
                warning_percent: 80,
                enabled: true,
            },
            anchor + 300,
        )
        .unwrap();
        assert_eq!(
            db_a.list_usage_budget_alerts(anchor + 300).unwrap().len(),
            0,
            "raising budget limit must retire open warning even when future-dated imported records exist"
        );
        // Lowering budget again in the same period must NOT reopen the retired period warning!
        db_a.update_usage_budget(
            "bud-interior",
            &BudgetPatch {
                limit_units: 500,
                warning_percent: 80,
                enabled: true,
            },
            anchor + 400,
        )
        .unwrap();
        assert_eq!(
            db_a.list_usage_budget_alerts(anchor + 400).unwrap().len(),
            0,
            "retired period key must remain consumed in the same period"
        );

        // Also test an unrelated-scope mbots-only provider budget with unrelated future imported row.
        let codex_mbots_bud = db_a
            .create_usage_budget(
                &BudgetInput {
                    scope_kind: "provider".into(),
                    scope_id: "codex".into(),
                    source_mode: "mbots".into(),
                    metric: "tokens".into(),
                    period: "day".into(),
                    limit_units: 500,
                    warning_percent: 80,
                    enabled: true,
                },
                anchor + 500,
            )
            .unwrap();
        assert!(codex_mbots_bud.active_alert_id.is_some());
        db_a.update_usage_budget(
            &codex_mbots_bud.id,
            &BudgetPatch {
                limit_units: 5000,
                warning_percent: 80,
                enabled: true,
            },
            anchor + 600,
        )
        .unwrap();
        assert_eq!(
            db_a.list_usage_budget_alerts(anchor + 600).unwrap().len(),
            0,
            "unrelated future imported row must not block retirement on mbots-only provider budget"
        );

        let _ = std::fs::remove_dir_all(&dir);
    }

    #[test]
    fn stale_clock_cannot_retire_existing_warning_across_overlap_edit_import_or_concurrent_messages() {
        let dir = std::env::temp_dir().join(format!(
            "mbots-b07-stale-retire-{}",
            Database::generate_prefixed_id("t")
        ));
        let _ = std::fs::remove_dir_all(&dir);
        let db = Database::open(&dir.join("mbots.db")).expect("open db");
        let base = chrono::Utc
            .with_ymd_and_hms(2026, 12, 15, 10, 0, 0)
            .unwrap()
            .timestamp_millis();

        let make_rec = |src: &str,
                        dedup: Option<&str>,
                        ext: Option<&str>,
                        provider: &str,
                        acct: &str,
                        tok: i64,
                        started: i64| crate::db::NewUsageRecord {
            source: src.into(),
            dedup_key: dedup.map(str::to_string),
            computer_id: "local".into(),
            provider_id: provider.into(),
            account_id: Some(acct.into()),
            account_name_snapshot: format!("{provider} ({acct})"),
            model_id: Some("gpt-5".into()),
            attempt_kind: if src == "imported" { "outside_cli" } else { "chat" }.into(),
            attempt_number: 1,
            status: "completed".into(),
            minion_id: None,
            minion_name_snapshot: None,
            thread_id: None,
            channel_id: None,
            automation_run_id: None,
            external_session_id: ext.map(str::to_string),
            uncached_input_tokens: Some(tok),
            cache_read_tokens: Some(0),
            cache_write_tokens: Some(0),
            output_tokens: Some(0),
            reasoning_tokens: Some(0),
            usage_coverage: "measured".into(),
            estimated_cost_usd: None,
            estimated_cache_savings_usd: None,
            reported_cost_usd: None,
            pricing_version: None,
            started_at: started,
            completed_at: Some(started + 10),
            duration_ms: Some(10),
            selection_mode: None,
            selection_reason: None,
            fallback_state: None,
        };

        // ---------------------------------------------------------------------
        // Case 1 (Review #5 High — Overlap replacement with stale clock):
        //   t=10: imported 100 tok triggers 80-tok warning (limit 100 @ 80%)
        //   t=30: matching M Bots session (same external_session_id) supersedes import
        //   t=40: evaluation keeps warning open
        //   t=20: delayed evaluation MUST NOT retire warning (both with and without t=40!)
        //   t=50: warning stays open and is NOT permanently suppressed
        // ---------------------------------------------------------------------
        db.insert_imported_usage_record_at(
            &make_rec(
                "imported",
                Some("ov-imp-1"),
                Some("sess-overlap-1"),
                "codex",
                "sys-codex",
                100,
                base + 5_000,
            ),
            base + 10_000,
        )
        .unwrap();
        let bud_overlap = db
            .create_usage_budget(
                &BudgetInput {
                    scope_kind: "provider".into(),
                    scope_id: "codex".into(),
                    source_mode: "all".into(),
                    metric: "tokens".into(),
                    period: "day".into(),
                    limit_units: 100,
                    warning_percent: 80,
                    enabled: true,
                },
                base + 10_000,
            )
            .unwrap();
        assert!(bud_overlap.active_alert_id.is_some());

        // Matching M Bots usage at t=30 supersedes the imported row.
        db.insert_usage_record_at(
            &make_rec(
                "mbots",
                None,
                Some("sess-overlap-1"),
                "codex",
                "sys-codex",
                100,
                base + 30_000,
            ),
            base + 30_000,
        )
        .unwrap();

        // Even BEFORE t=40 runs, a delayed t=20 evaluation must NOT retire the warning!
        db.evaluate_usage_budgets(base + 20_000).unwrap();
        assert_eq!(
            db.count_open_budget_alerts_raw().unwrap(),
            1,
            "delayed t=20 eval before t=40 must not retire overlap-replaced warning"
        );

        // Now run t=40, then delayed t=20 again, then t=50.
        db.evaluate_usage_budgets(base + 40_000).unwrap();
        db.evaluate_usage_budgets(base + 20_000).unwrap();
        let alerts_t50 = db.list_usage_budget_alerts(base + 50_000).unwrap();
        assert!(
            alerts_t50.iter().any(|a| a.budget_id == bud_overlap.id),
            "overlap-replaced warning must stay open at t=50 after delayed t=20 eval"
        );

        // ---------------------------------------------------------------------
        // Case 2 (Review #5 High — Qualifying budget edit after extra M Bots usage, NO imports):
        //   t=10: mbots 100 tok triggers limit 100 @ 80%
        //   t=30: mbots 100 tok added (total 200)
        //   t=35: edit budget to limit 200 @ 80% (threshold 160; still qualifies!)
        //   t=40: evaluation keeps warning open
        //   t=20: delayed evaluation sees only 100 tok (< 160) and MUST NOT retire warning!
        //   t=50: warning stays open!
        // ---------------------------------------------------------------------
        let dir_edit = std::env::temp_dir().join(format!(
            "mbots-b07-qual-edit-{}",
            Database::generate_prefixed_id("t")
        ));
        let _ = std::fs::remove_dir_all(&dir_edit);
        let db_edit = Database::open(&dir_edit.join("mbots.db")).expect("open db_edit");
        db_edit
            .insert_usage_record_at(
                &make_rec(
                    "mbots",
                    None,
                    None,
                    "claude",
                    "sys-claude",
                    100,
                    base + 5_000,
                ),
                base + 5_000,
            )
            .unwrap();
        let bud_edit = db_edit
            .create_usage_budget(
                &BudgetInput {
                    scope_kind: "provider".into(),
                    scope_id: "claude".into(),
                    source_mode: "mbots".into(),
                    metric: "tokens".into(),
                    period: "day".into(),
                    limit_units: 100,
                    warning_percent: 80,
                    enabled: true,
                },
                base + 10_000,
            )
            .unwrap();
        assert!(bud_edit.active_alert_id.is_some());

        db_edit
            .insert_usage_record_at(
                &make_rec(
                    "mbots",
                    None,
                    None,
                    "claude",
                    "sys-claude",
                    100,
                    base + 30_000,
                ),
                base + 30_000,
            )
            .unwrap();
        let edited = db_edit
            .update_usage_budget(
                &bud_edit.id,
                &BudgetPatch {
                    limit_units: 200,
                    warning_percent: 80,
                    enabled: true,
                },
                base + 35_000,
            )
            .unwrap();
        assert!(edited.active_alert_id.is_some());
        db_edit.evaluate_usage_budgets(base + 40_000).unwrap();

        // Delayed eval at t=20 sees only 100 tok (< 160) but MUST NOT retire!
        db_edit.evaluate_usage_budgets(base + 20_000).unwrap();
        let alerts_after_edit_stale = db_edit.list_usage_budget_alerts(base + 50_000).unwrap();
        assert!(
            alerts_after_edit_stale.iter().any(|a| a.budget_id == bud_edit.id),
            "qualifying budget edit warning must survive delayed t=20 eval and remain open at t=50"
        );
        // Also verify disabling the budget immediately retires the open alert cleanly.
        db_edit
            .update_usage_budget(
                &bud_edit.id,
                &BudgetPatch {
                    limit_units: 200,
                    warning_percent: 80,
                    enabled: false,
                },
                base + 55_000,
            )
            .unwrap();
        let alerts_after_disable = db_edit.list_usage_budget_alerts(base + 55_000).unwrap();
        assert!(
            !alerts_after_disable.iter().any(|a| a.budget_id == bud_edit.id),
            "disabling a budget must retire its open warning immediately"
        );
        let _ = std::fs::remove_dir_all(&dir_edit);

        // ---------------------------------------------------------------------
        // Case 3 (Review #6 Finding #1 — Pure imported replacement BEFORE newer verification!):
        //   t=10: imported account A contributes 100 tok -> warning opens
        //   t=30: imported account B contributes 100 tok (evaluation STILL pending!)
        //   t=35: account A history removed (current usage remains 100 via account B)
        //   t=20 (delayed): sees 0 eligible tok <= t=20 -> MUST NOT retire warning!
        //   t=40, 50: fresh evaluations see 100 tok -> warning remains open!
        // ---------------------------------------------------------------------
        let dir2 = std::env::temp_dir().join(format!(
            "mbots-b07-pure-imp-{}",
            Database::generate_prefixed_id("t")
        ));
        let _ = std::fs::remove_dir_all(&dir2);
        let db_imp = Database::open(&dir2.join("mbots.db")).expect("open db_imp");
        db_imp
            .insert_imported_usage_record_at(
                &make_rec(
                    "imported",
                    Some("imp-acct-a"),
                    None,
                    "opencode",
                    "sys-opencode",
                    100,
                    base + 5_000,
                ),
                base + 10_000,
            )
            .unwrap();
        let bud_imp = db_imp
            .create_usage_budget(
                &BudgetInput {
                    scope_kind: "workspace".into(),
                    scope_id: "".into(),
                    source_mode: "all".into(),
                    metric: "tokens".into(),
                    period: "day".into(),
                    limit_units: 100,
                    warning_percent: 80,
                    enabled: true,
                },
                base + 10_000,
            )
            .unwrap();
        assert!(bud_imp.active_alert_id.is_some());

        // t=30: account B imported (no intermediate evaluation yet!).
        db_imp
            .insert_imported_usage_record_at(
                &make_rec(
                    "imported",
                    Some("imp-acct-b"),
                    None,
                    "codex",
                    "sys-codex",
                    100,
                    base + 30_000,
                ),
                base + 30_000,
            )
            .unwrap();
        // t=35: account A removed (no intermediate evaluation yet!).
        db_imp
            .delete_imported_usage_for_account_at("sys-opencode", base + 35_000)
            .unwrap();
        // t=20 (delayed): sees 0 tokens <= t=20; MUST NOT retire warning!
        db_imp.evaluate_usage_budgets(base + 20_000).unwrap();
        assert_eq!(
            db_imp.count_open_budget_alerts_raw().unwrap(),
            1,
            "delayed t=20 eval before t=40 must not retire warning after pure imported replacement"
        );
        // t=40 and t=50: warning stays open!
        db_imp.evaluate_usage_budgets(base + 40_000).unwrap();
        assert_eq!(
            db_imp.list_usage_budget_alerts(base + 50_000).unwrap().len(),
            1,
            "pure imported replacement warning must remain open at t=50"
        );

        // Future-dated external import (created locally at t=45, skewed started_at +1h)
        // MUST STILL allow legitimate retirement when raising budget limit at t=50!
        db_imp
            .insert_imported_usage_record_at(
                &make_rec(
                    "imported",
                    Some("imp-future-skew"),
                    None,
                    "codex",
                    "sys-codex",
                    500,
                    base + 3_600_000,
                ),
                base + 45_000,
            )
            .unwrap();
        db_imp
            .update_usage_budget(
                &bud_imp.id,
                &BudgetPatch {
                    limit_units: 1000,
                    warning_percent: 80,
                    enabled: true,
                },
                base + 50_000,
            )
            .unwrap();
        assert_eq!(
            db_imp.list_usage_budget_alerts(base + 50_000).unwrap().len(),
            0,
            "raising limit at current clock must retire open alert despite future-dated import"
        );

        // ---------------------------------------------------------------------
        // Case 4 (Review #6 Finding #2 — Delayed evaluation CANNOT insert a false warning and
        // consume the period key, for BOTH a newly created budget AND an existing budget!):
        // ---------------------------------------------------------------------
        let dir3 = std::env::temp_dir().join(format!(
            "mbots-b07-false-insert-{}",
            Database::generate_prefixed_id("t")
        ));
        let _ = std::fs::remove_dir_all(&dir3);
        let db_ins = Database::open(&dir3.join("mbots.db")).expect("open db_ins");

        // 4a. Existing budget created at t=1 (before any usage).
        let existing_bud = db_ins
            .create_usage_budget(
                &BudgetInput {
                    scope_kind: "provider".into(),
                    scope_id: "codex".into(),
                    source_mode: "all".into(),
                    metric: "tokens".into(),
                    period: "day".into(),
                    limit_units: 100,
                    warning_percent: 80,
                    enabled: true,
                },
                base + 1_000,
            )
            .unwrap();
        assert!(existing_bud.active_alert_id.is_none());

        // t=5: imported session contributes 100 tok.
        db_ins
            .insert_imported_usage_record_at(
                &make_rec(
                    "imported",
                    Some("sup-imp-1"),
                    Some("sess-sup-1"),
                    "codex",
                    "sys-codex",
                    100,
                    base + 5_000,
                ),
                base + 5_000,
            )
            .unwrap();
        // Capture a stale plan BEFORE t=30 supersedes the import (qualifies = true on existing_bud).
        let stale_qual_plan = db_ins
            .with_read_conn(|conn| compute_budget_eval_plan_with_conn(conn, base + 20_000))
            .unwrap();
        assert!(stale_qual_plan
            .decisions
            .iter()
            .any(|d| d.budget_id == existing_bud.id && d.qualifies));

        // t=30: matching M Bots session supersedes it with only 10 tok.
        db_ins
            .insert_usage_record_at(
                &make_rec(
                    "mbots",
                    None,
                    Some("sess-sup-1"),
                    "codex",
                    "sys-codex",
                    10,
                    base + 30_000,
                ),
                base + 30_000,
            )
            .unwrap();

        // 4b. Newly created budget at t=40 sees 10 tok and opens no warning.
        let new_bud = db_ins
            .create_usage_budget(
                &BudgetInput {
                    scope_kind: "workspace".into(),
                    scope_id: "".into(),
                    source_mode: "all".into(),
                    metric: "tokens".into(),
                    period: "day".into(),
                    limit_units: 100,
                    warning_percent: 80,
                    enabled: true,
                },
                base + 40_000,
            )
            .unwrap();
        assert!(new_bud.active_alert_id.is_none());

        // Delayed t=20 evaluation (both fresh eval AND stale pre-supersede plan) MUST insert 0 warnings!
        db_ins.evaluate_usage_budgets(base + 20_000).unwrap();
        let stale_ins_res = db_ins
            .with_write_conn(|conn| {
                let tx = conn
                    .transaction_with_behavior(rusqlite::TransactionBehavior::Immediate)
                    .map_err(|e| e.to_string())?;
                let r = apply_budget_eval_plan_with_conn(&tx, &stale_qual_plan, base + 20_000)?;
                tx.commit().map_err(|e| e.to_string())?;
                Ok(r)
            })
            .unwrap();
        assert!(stale_ins_res.is_none());
        assert_eq!(
            db_ins.count_open_budget_alerts_raw().unwrap(),
            0,
            "delayed t=20 evaluation must not insert false warnings for existing or newly created budgets"
        );

        // Fresh t=50 evaluation still sees 10 tok -> 0 alerts and period keys remain unconsumed.
        db_ins.evaluate_usage_budgets(base + 50_000).unwrap();
        let total_alert_rows_t50: i64 = db_ins
            .with_read_conn(|conn| {
                conn.query_row("SELECT COUNT(*) FROM usage_budget_alerts", [], |r| r.get(0))
                    .map_err(|e| e.to_string())
            })
            .unwrap();
        assert_eq!(
            total_alert_rows_t50, 0,
            "period keys must remain completely unconsumed at t=50"
        );

        // Genuine crossing at t=60 (+100 tok -> total 110 >= 80) opens BOTH warnings cleanly!
        db_ins
            .insert_usage_record_at(
                &make_rec(
                    "mbots",
                    None,
                    Some("sess-genuine-60"),
                    "codex",
                    "sys-codex",
                    100,
                    base + 60_000,
                ),
                base + 60_000,
            )
            .unwrap();
        db_ins.evaluate_usage_budgets(base + 60_000).unwrap();
        let alerts_t60 = db_ins.list_usage_budget_alerts(base + 60_000).unwrap();
        assert_eq!(
            alerts_t60.len(),
            2,
            "genuine crossing at t=60 must open warnings for both budgets"
        );
        assert!(alerts_t60.iter().any(|a| a.budget_id == existing_bud.id));
        assert!(alerts_t60.iter().any(|a| a.budget_id == new_bud.id));

        // ---------------------------------------------------------------------
        // Case 5 (Review #6 F3 + Review #7 H2 — Single-account mixed-source & repeated-session
        // benchmark):
        //   5a. 4,000 rows with distinct sessions (2,000 imported + 2,000 mbots).
        //   5b. 4,000 rows with ONE repeated imported session (3,999 imported rows sharing one
        //       external_session_id + 1 mbots row). Previously quadratic (2,873 ms); with
        //       idx_usage_records_mbots_overlap must stay O(N log N) and well under 250 ms!
        // ---------------------------------------------------------------------
        let dir4 = std::env::temp_dir().join(format!(
            "mbots-b07-mixed-perf-{}",
            Database::generate_prefixed_id("t")
        ));
        let _ = std::fs::remove_dir_all(&dir4);
        let db_perf = Database::open(&dir4.join("mbots.db")).expect("open db_perf");
        db_perf
            .with_write_conn(|conn| {
                let tx = conn.transaction().map_err(|e| e.to_string())?;
                let mut stmt = tx
                    .prepare(
                        "INSERT INTO usage_records (
                            id, source, dedup_key, computer_id, provider_id, account_id,
                            account_name_snapshot, model_id, attempt_kind, attempt_number, status,
                            external_session_id, uncached_input_tokens, cache_read_tokens,
                            cache_write_tokens, output_tokens, reasoning_tokens, usage_coverage,
                            started_at, completed_at, duration_ms, created_at
                         ) VALUES (?1, ?2, ?3, 'local', 'codex', 'sys-codex', 'Codex (System)',
                                   'gpt-5', 'chat', 1, 'completed', ?4, 10, 0, 0, 5, 0, 'measured',
                                   ?5, ?5, 10, ?5)",
                    )
                    .map_err(|e| e.to_string())?;
                for i in 0..4_000i64 {
                    let is_imp = i % 2 == 0;
                    let src = if is_imp { "imported" } else { "mbots" };
                    let dedup = if is_imp { Some(format!("mix-imp-{i}")) } else { None };
                    let sess = format!("distinct-sess-{i}");
                    let ts = base + i;
                    stmt.execute(params![format!("mix-{i}"), src, dedup, sess, ts])
                        .map_err(|e| e.to_string())?;
                }
                drop(stmt);
                tx.commit().map_err(|e| e.to_string())?;
                Ok(())
            })
            .unwrap();
        let perf_now = base + 5_000;
        let t_create = std::time::Instant::now();
        let mix_bud = db_perf
            .create_usage_budget(
                &BudgetInput {
                    scope_kind: "account".into(),
                    scope_id: "sys-codex".into(),
                    source_mode: "all".into(),
                    metric: "tokens".into(),
                    period: "day".into(),
                    limit_units: 1_000_000,
                    warning_percent: 80,
                    enabled: true,
                },
                perf_now,
            )
            .unwrap();
        let mix_create_ms = t_create.elapsed().as_millis();
        assert_eq!(mix_bud.used_units, Some(4_000 * 15));
        let t_eval = std::time::Instant::now();
        db_perf.evaluate_usage_budgets(perf_now).unwrap();
        let mix_eval_ms = t_eval.elapsed().as_millis();
        eprintln!(
            "4k single-account distinct-session mixed budget: create={mix_create_ms}ms eval={mix_eval_ms}ms"
        );
        assert!(
            mix_create_ms < 500 && mix_eval_ms < 500,
            "4k distinct-session mixed-source budget regressed: create={mix_create_ms}ms eval={mix_eval_ms}ms"
        );

        // 5b: Repeated single imported session (3,999 imported rows sharing ONE external_session_id).
        let dir5 = std::env::temp_dir().join(format!(
            "mbots-b07-repeated-sess-{}",
            Database::generate_prefixed_id("t")
        ));
        let _ = std::fs::remove_dir_all(&dir5);
        let db_rep = Database::open(&dir5.join("mbots.db")).expect("open db_rep");
        db_rep
            .with_write_conn(|conn| {
                let tx = conn.transaction().map_err(|e| e.to_string())?;
                let mut stmt = tx
                    .prepare(
                        "INSERT INTO usage_records (
                            id, source, dedup_key, computer_id, provider_id, account_id,
                            account_name_snapshot, model_id, attempt_kind, attempt_number, status,
                            external_session_id, uncached_input_tokens, cache_read_tokens,
                            cache_write_tokens, output_tokens, reasoning_tokens, usage_coverage,
                            started_at, completed_at, duration_ms, created_at
                         ) VALUES (?1, ?2, ?3, 'local', 'codex', 'sys-codex', 'Codex (System)',
                                   'gpt-5', 'chat', 1, 'completed', ?4, 10, 0, 0, 5, 0, 'measured',
                                   ?5, ?5, 10, ?5)",
                    )
                    .map_err(|e| e.to_string())?;
                for i in 0..3_999i64 {
                    stmt.execute(params![
                        format!("rep-imp-{i}"),
                        "imported",
                        Some(format!("rep-dedup-{i}")),
                        "shared-codex-session",
                        base + i
                    ])
                    .map_err(|e| e.to_string())?;
                }
                stmt.execute(params![
                    "rep-mbots-1",
                    "mbots",
                    Option::<String>::None,
                    "other-mbots-session",
                    base + 4_000
                ])
                .map_err(|e| e.to_string())?;
                drop(stmt);
                tx.commit().map_err(|e| e.to_string())?;
                Ok(())
            })
            .unwrap();
        let rep_plan = db_rep
            .with_read_conn(|conn| {
                let sql = format!(
                    "EXPLAIN QUERY PLAN
                     SELECT u.account_id AS sk, SUM({ROW_TOTAL_TOKENS_SQL}) AS tok_sum
                     FROM usage_records u
                     WHERE u.started_at >= ?1 AND u.started_at < ?2
                       AND {EFFECTIVE_ROW_OVERLAP_SQL}
                       AND u.account_id IN ('sys-codex')
                     GROUP BY u.account_id"
                );
                let mut stmt = conn.prepare(&sql).map_err(|e| e.to_string())?;
                let rows = stmt
                    .query_map(params![base, perf_now], |r| r.get::<_, String>(3))
                    .map_err(|e| e.to_string())?;
                let mut out = Vec::new();
                for r in rows {
                    out.push(r.map_err(|e| e.to_string())?);
                }
                Ok(out.join(" | "))
            })
            .unwrap();
        assert!(
            rep_plan.contains("USING COVERING INDEX idx_usage_records_mbots_overlap"),
            "repeated-session account budget query must use covering index idx_usage_records_mbots_overlap, got: {rep_plan}"
        );
        let t_rep_create = std::time::Instant::now();
        let rep_bud = db_rep
            .create_usage_budget(
                &BudgetInput {
                    scope_kind: "account".into(),
                    scope_id: "sys-codex".into(),
                    source_mode: "all".into(),
                    metric: "tokens".into(),
                    period: "day".into(),
                    limit_units: 1_000_000,
                    warning_percent: 80,
                    enabled: true,
                },
                perf_now,
            )
            .unwrap();
        let rep_create_ms = t_rep_create.elapsed().as_millis();
        assert_eq!(rep_bud.used_units, Some(4_000 * 15));
        let t_rep_eval = std::time::Instant::now();
        db_rep.evaluate_usage_budgets(perf_now).unwrap();
        let rep_eval_ms = t_rep_eval.elapsed().as_millis();
        eprintln!(
            "4k single-account repeated-session mixed budget: create={rep_create_ms}ms eval={rep_eval_ms}ms"
        );
        // Measured on 2-core i5-7300U with covering partial index idx_usage_records_mbots_overlap:
        // solo create=33ms / eval=18ms; under parallel 100k-row test WAL contention create=273ms /
        // eval=91ms (vs pre-fix quadratic baseline create=2,873ms / eval=7,958ms). Keep the strict
        // 250 ms eval ceiling and a 500 ms ceiling on create (which includes write+WAL fsync).
        assert!(
            rep_create_ms < 500 && rep_eval_ms < 250,
            "4k repeated-session mixed-source budget regressed quadratically: create={rep_create_ms}ms eval={rep_eval_ms}ms"
        );

        // ---------------------------------------------------------------------
        // Case 6 (Review #7 H1 + Review #10 Low — Deterministic queued removal):
        //   Reproduce the exact Review #7 H1 ordering inside the current month:
        //   queued_req_ts < delayed_ts < acct_b_started_at < released_at <= recorded_mut_ts.
        //   Account B becomes eligible BEFORE removal commits (matching Review #7 H1 t=30 < t=35),
        //   while delayed_ts (t=20) sees 0 eligible tokens and MUST NOT retire the warning!
        // ---------------------------------------------------------------------
        let dir6 = std::env::temp_dir().join(format!(
            "mbots-b07-queued-rm-{}",
            Database::generate_prefixed_id("t")
        ));
        let _ = std::fs::remove_dir_all(&dir6);
        let db_q = std::sync::Arc::new(Database::open(&dir6.join("mbots.db")).expect("open db_q"));
        let q_now = now_ms();
        let q_month = resolve_budget_period("month", q_now).unwrap();
        let q_acct_a_ts = q_now.saturating_sub(20_000).max(q_month.starts_at);
        let q_bud_ts = q_now.saturating_sub(10_000).max(q_month.starts_at);
        let q_acct_b_created = q_now.saturating_sub(5_000).max(q_month.starts_at);
        // t0: imported account A contributes 100 tok -> warning opens.
        db_q.insert_imported_usage_record_at(
            &make_rec(
                "imported",
                Some("q-acct-a"),
                None,
                "opencode",
                "sys-opencode",
                100,
                q_acct_a_ts,
            ),
            q_acct_a_ts,
        )
        .unwrap();
        let q_bud = db_q
            .create_usage_budget(
                &BudgetInput {
                    scope_kind: "workspace".into(),
                    scope_id: "".into(),
                    source_mode: "all".into(),
                    metric: "tokens".into(),
                    period: "month".into(),
                    limit_units: 100,
                    warning_percent: 80,
                    enabled: true,
                },
                q_bud_ts,
            )
            .unwrap();
        assert!(q_bud.active_alert_id.is_some());

        let (holder_locked_tx, holder_locked_rx) = std::sync::mpsc::channel::<()>();
        let (remover_ready_tx, remover_ready_rx) = std::sync::mpsc::channel::<i64>();
        let db_q_holder = std::sync::Arc::clone(&db_q);
        let holder = std::thread::spawn(move || {
            let mut released_at = 0i64;
            let mut acct_b_started_at = 0i64;
            db_q_holder
                .with_write_conn(|conn| {
                    let _ = holder_locked_tx.send(());
                    let req_ts = remover_ready_rx.recv().unwrap();
                    acct_b_started_at = req_ts + 15;
                    // Insert Account B with started_at strictly between req_ts+5 and release (>=req_ts+30).
                    conn.execute(
                        "INSERT INTO usage_records (
                            id, source, dedup_key, computer_id, provider_id, account_id,
                            account_name_snapshot, model_id, attempt_kind, attempt_number, status,
                            uncached_input_tokens, cache_read_tokens, cache_write_tokens,
                            output_tokens, reasoning_tokens, usage_coverage,
                            started_at, completed_at, duration_ms, created_at
                         ) VALUES ('q-acct-b-id', 'imported', 'q-acct-b', 'local', 'codex', 'sys-codex',
                                   'Codex (System)', 'gpt-5', 'outside_cli', 1, 'completed',
                                   100, 0, 0, 0, 0, 'measured', ?1, ?1, 10, ?2)",
                        params![acct_b_started_at, q_acct_b_created],
                    )
                    .map_err(|e| e.to_string())?;
                    while now_ms() < req_ts + 30 {
                        std::thread::sleep(std::time::Duration::from_millis(5));
                    }
                    released_at = now_ms();
                    Ok(())
                })
                .unwrap();
            (released_at, acct_b_started_at)
        });
        holder_locked_rx.recv().unwrap();
        let (req_ts_tx, req_ts_rx) = std::sync::mpsc::channel::<i64>();
        let db_q_rm = std::sync::Arc::clone(&db_q);
        let remover = std::thread::spawn(move || {
            let req_ts = now_ms();
            let _ = req_ts_tx.send(req_ts);
            let _ = remover_ready_tx.send(req_ts);
            db_q_rm
                .delete_imported_usage_for_account("sys-opencode")
                .unwrap()
        });
        let queued_req_ts = req_ts_rx.recv().unwrap();
        let (released_at, acct_b_started_at) = holder.join().unwrap();
        let removed_q = remover.join().unwrap();
        assert_eq!(removed_q, 1);

        let recorded_mut_ts: i64 = db_q
            .with_read_conn(|conn| {
                conn.query_row(
                    "SELECT CAST(value AS INTEGER) FROM settings WHERE key = 'usage_ledger_last_mutation_ms'",
                    [],
                    |r| r.get(0),
                )
                .map_err(|e| e.to_string())
            })
            .unwrap();
        let delayed_q_ts = queued_req_ts + 5;
        assert!(
            queued_req_ts < delayed_q_ts
                && delayed_q_ts < acct_b_started_at
                && acct_b_started_at < released_at
                && released_at <= recorded_mut_ts,
            "expected strict causal ordering req({queued_req_ts}) < delayed({delayed_q_ts}) < acct_b({acct_b_started_at}) < released({released_at}) <= recorded({recorded_mut_ts})"
        );
        if recorded_mut_ts < q_month.resets_at {
            // Delayed evaluation strictly before acct_b_started_at & commit sees 0 eligible tokens
            // and MUST NOT retire the warning!
            db_q.evaluate_usage_budgets(delayed_q_ts).unwrap();
            assert_eq!(
                db_q.count_open_budget_alerts_raw().unwrap(),
                1,
                "delayed evaluation before queued removal commit must not retire warning"
            );
            // Fresh evaluation at commit time sees Account B (100 tok) -> warning remains open!
            assert_eq!(
                db_q.list_usage_budget_alerts(recorded_mut_ts).unwrap().len(),
                1,
                "warning must remain open and unconsumed after queued removal"
            );
        }

        // ---------------------------------------------------------------------
        // Case 7 (Review #7 Medium + Review #8 Medium #2 & #3 — Local clock rollback):
        //   7a. Unrelated future-created import at t=80 MUST NOT silence saving a qualifying
        //       M Bots-only codex budget at t=20, MUST NOT prevent raising its limit at t=30
        //       from retiring the warning, and lowering its limit at t=40 must NOT reopen it!
        //   7b. A budget created at t=80 (non-qualifying) then edited to a qualifying threshold
        //       after rollback to t=20 MUST open its warning immediately on save!
        // ---------------------------------------------------------------------
        let dir7 = std::env::temp_dir().join(format!(
            "mbots-b07-clock-rollback-{}",
            Database::generate_prefixed_id("t")
        ));
        let _ = std::fs::remove_dir_all(&dir7);
        let db_rb = Database::open(&dir7.join("mbots.db")).expect("open db_rb");
        // Unrelated imported record created at t=80 (before local clock rolled back to t=20).
        db_rb
            .insert_imported_usage_record_at(
                &make_rec(
                    "imported",
                    Some("rb-unrel-imp"),
                    None,
                    "opencode",
                    "sys-opencode",
                    500,
                    base + 10_000,
                ),
                base + 80_000,
            )
            .unwrap();
        // Qualifying M Bots usage on codex at t=10.
        db_rb
            .insert_usage_record_at(
                &make_rec(
                    "mbots",
                    None,
                    None,
                    "codex",
                    "sys-codex",
                    100,
                    base + 10_000,
                ),
                base + 10_000,
            )
            .unwrap();
        // 7a: Save qualifying M Bots-only codex budget at rolled-back clock t=20 -> opens IMMEDIATELY!
        let rb_bud = db_rb
            .create_usage_budget(
                &BudgetInput {
                    scope_kind: "provider".into(),
                    scope_id: "codex".into(),
                    source_mode: "mbots".into(),
                    metric: "tokens".into(),
                    period: "day".into(),
                    limit_units: 100,
                    warning_percent: 80,
                    enabled: true,
                },
                base + 20_000,
            )
            .unwrap();
        assert!(
            rb_bud.active_alert_id.is_some(),
            "saving a qualifying budget at t=20 after local clock rollback/unrelated import must open warning immediately"
        );
        // Raise threshold at t=30 -> MUST retire immediately despite unrelated opencode import at t=80!
        let rb_raised = db_rb
            .update_usage_budget(
                &rb_bud.id,
                &BudgetPatch {
                    limit_units: 500,
                    warning_percent: 80,
                    enabled: true,
                },
                base + 30_000,
            )
            .unwrap();
        assert!(
            rb_raised.active_alert_id.is_none(),
            "raising codex mbots-only threshold at t=30 must retire warning despite unrelated opencode import at t=80"
        );
        // Lower threshold again at t=40 -> MUST remain retired (one warning per period)!
        let rb_lowered = db_rb
            .update_usage_budget(
                &rb_bud.id,
                &BudgetPatch {
                    limit_units: 100,
                    warning_percent: 80,
                    enabled: true,
                },
                base + 40_000,
            )
            .unwrap();
        assert!(
            rb_lowered.active_alert_id.is_none(),
            "re-lowering threshold at t=40 after t=30 retirement must not reopen consumed period warning"
        );

        // 7b: Budget created at t=80 (non-qualifying limit 500 on claude), then edited to
        // qualifying limit 100 after rollback to t=20 -> MUST open warning immediately!
        db_rb
            .insert_usage_record_at(
                &make_rec(
                    "mbots",
                    None,
                    None,
                    "claude",
                    "sys-claude",
                    100,
                    base + 10_000,
                ),
                base + 10_000,
            )
            .unwrap();
        let rb_pre_bud = db_rb
            .create_usage_budget(
                &BudgetInput {
                    scope_kind: "provider".into(),
                    scope_id: "claude".into(),
                    source_mode: "mbots".into(),
                    metric: "tokens".into(),
                    period: "day".into(),
                    limit_units: 500,
                    warning_percent: 80,
                    enabled: true,
                },
                base + 80_000,
            )
            .unwrap();
        assert!(rb_pre_bud.active_alert_id.is_none());
        let rb_edited_qual = db_rb
            .update_usage_budget(
                &rb_pre_bud.id,
                &BudgetPatch {
                    limit_units: 100,
                    warning_percent: 80,
                    enabled: true,
                },
                base + 20_000,
            )
            .unwrap();
        assert!(
            rb_edited_qual.active_alert_id.is_some(),
            "editing a budget created at t=80 down to a qualifying threshold at rolled-back t=20 must open warning immediately"
        );

        // 7c (Review #9 Medium #2 — Explicit threshold raise after rollback must retire warning
        // even when triggered_at / verified_at was at t=80, and re-lowering at t=40 must NOT revive it!):
        let rb_dir_edit_retire = std::env::temp_dir().join(format!(
            "mbots-b07-rb-edit-retire-{}",
            Database::generate_prefixed_id("t")
        ));
        let _ = std::fs::remove_dir_all(&rb_dir_edit_retire);
        let db_rbe = Database::open(&rb_dir_edit_retire.join("mbots.db")).expect("open db_rbe");
        db_rbe
            .insert_usage_record_at(
                &make_rec("mbots", None, None, "codex", "sys-codex", 100, base + 10_000),
                base + 10_000,
            )
            .unwrap();
        let rbe_bud = db_rbe
            .create_usage_budget(
                &BudgetInput {
                    scope_kind: "provider".into(),
                    scope_id: "codex".into(),
                    source_mode: "mbots".into(),
                    metric: "tokens".into(),
                    period: "day".into(),
                    limit_units: 100,
                    warning_percent: 80,
                    enabled: true,
                },
                base + 80_000, // opened & verified at t=80!
            )
            .unwrap();
        assert!(rbe_bud.active_alert_id.is_some());
        // Clock rolls back to t=30; user explicitly raises limit above usage (limit 500 @ 80% = 400 > 100).
        let rbe_raised = db_rbe
            .update_usage_budget(
                &rbe_bud.id,
                &BudgetPatch {
                    limit_units: 500,
                    warning_percent: 80,
                    enabled: true,
                },
                base + 30_000,
            )
            .unwrap();
        assert!(
            rbe_raised.active_alert_id.is_none(),
            "explicit limit increase at rolled-back t=30 must retire warning opened at t=80"
        );
        // Re-lowering at t=40 must NOT revive the retired period warning!
        let rbe_relowered = db_rbe
            .update_usage_budget(
                &rbe_bud.id,
                &BudgetPatch {
                    limit_units: 100,
                    warning_percent: 80,
                    enabled: true,
                },
                base + 40_000,
            )
            .unwrap();
        assert!(
            rbe_relowered.active_alert_id.is_none(),
            "re-lowering limit at t=40 after t=30 rollback retirement must not revive consumed period warning"
        );
        let _ = std::fs::remove_dir_all(&rb_dir_edit_retire);

        // 7d (Review #9 Medium #1 — Unrelated provider history removal at t=80 must NOT block
        // retiring a Codex-only all-source budget when Codex history is removed at t=30!):
        let rb_dir_unrel_rm = std::env::temp_dir().join(format!(
            "mbots-b07-rb-unrel-rm-{}",
            Database::generate_prefixed_id("t")
        ));
        let _ = std::fs::remove_dir_all(&rb_dir_unrel_rm);
        let db_urm = Database::open(&rb_dir_unrel_rm.join("mbots.db")).expect("open db_urm");
        db_urm
            .insert_imported_usage_record_at(
                &make_rec(
                    "imported",
                    Some("urm-opencode-1"),
                    None,
                    "opencode",
                    "sys-opencode",
                    100,
                    base + 5_000,
                ),
                base + 5_000,
            )
            .unwrap();
        // Step 1: Remove OpenCode history at t=80.
        assert_eq!(
            db_urm
                .delete_imported_usage_for_account_at("sys-opencode", base + 80_000)
                .unwrap(),
            1
        );
        // Step 2: Clock rolls back to t=20; import Codex usage & open Codex-only all-source warning.
        db_urm
            .insert_imported_usage_record_at(
                &make_rec(
                    "imported",
                    Some("urm-codex-1"),
                    None,
                    "codex",
                    "sys-codex",
                    100,
                    base + 15_000,
                ),
                base + 20_000,
            )
            .unwrap();
        let urm_bud = db_urm
            .create_usage_budget(
                &BudgetInput {
                    scope_kind: "provider".into(),
                    scope_id: "codex".into(),
                    source_mode: "all".into(),
                    metric: "tokens".into(),
                    period: "day".into(),
                    limit_units: 100,
                    warning_percent: 80,
                    enabled: true,
                },
                base + 20_000,
            )
            .unwrap();
        assert!(urm_bud.active_alert_id.is_some());
        // Step 3: Remove all Codex history at t=30 -> MUST retire immediately despite t=80 OpenCode removal!
        assert_eq!(
            db_urm
                .delete_imported_usage_for_account_at("sys-codex", base + 30_000)
                .unwrap(),
            1
        );
        db_urm.evaluate_usage_budgets(base + 30_000).unwrap();
        assert_eq!(
            db_urm.count_open_budget_alerts_raw().unwrap(),
            0,
            "removing Codex history at t=30 must retire Codex all-source warning despite unrelated OpenCode removal at t=80"
        );
        // Step 4: Reimport Codex usage at t=40 -> original retired warning MUST NOT reappear!
        db_urm
            .insert_imported_usage_record_at(
                &make_rec(
                    "imported",
                    Some("urm-codex-2"),
                    None,
                    "codex",
                    "sys-codex",
                    100,
                    base + 35_000,
                ),
                base + 40_000,
            )
            .unwrap();
        assert_eq!(
            db_urm.list_usage_budget_alerts(base + 40_000).unwrap().len(),
            0,
            "reimporting Codex usage at t=40 must not revive warning retired at t=30"
        );
        let _ = std::fs::remove_dir_all(&rb_dir_unrel_rm);

        // 7e (Review #10 Medium #1 — Earlier SAME-SCOPE removal at t=80 before rollback must NOT
        // prevent retiring workspace/provider/account warnings on a later t=30 removal!):
        let rb_dir_same_rm = std::env::temp_dir().join(format!(
            "mbots-b07-rb-same-rm-{}",
            Database::generate_prefixed_id("t")
        ));
        let _ = std::fs::remove_dir_all(&rb_dir_same_rm);
        let db_srm = Database::open(&rb_dir_same_rm.join("mbots.db")).expect("open db_srm");
        db_srm
            .insert_imported_usage_record_at(
                &make_rec("imported", Some("srm-c-0"), None, "codex", "sys-codex", 100, base + 5_000),
                base + 5_000,
            )
            .unwrap();
        // Step 1: Remove Codex history at t=80.
        assert_eq!(
            db_srm
                .delete_imported_usage_for_account_at("sys-codex", base + 80_000)
                .unwrap(),
            1
        );
        // Step 2: Roll back to t=20; import Codex and open workspace + provider + account warnings.
        db_srm
            .insert_imported_usage_record_at(
                &make_rec("imported", Some("srm-c-1"), None, "codex", "sys-codex", 100, base + 15_000),
                base + 20_000,
            )
            .unwrap();
        for (sk, sid) in [("workspace", ""), ("provider", "codex"), ("account", "sys-codex")] {
            let b = db_srm
                .create_usage_budget(
                    &BudgetInput {
                        scope_kind: sk.into(),
                        scope_id: sid.into(),
                        source_mode: "all".into(),
                        metric: "tokens".into(),
                        period: "day".into(),
                        limit_units: 100,
                        warning_percent: 80,
                        enabled: true,
                    },
                    base + 20_000,
                )
                .unwrap();
            assert!(b.active_alert_id.is_some());
        }
        // Step 3: Remove Codex at t=30 -> MUST overwrite pre-rollback timestamp & retire ALL 3 warnings!
        assert_eq!(
            db_srm
                .delete_imported_usage_for_account_at("sys-codex", base + 30_000)
                .unwrap(),
            1
        );
        db_srm.evaluate_usage_budgets(base + 30_000).unwrap();
        assert_eq!(
            db_srm.count_open_budget_alerts_raw().unwrap(),
            0,
            "same-scope removal at rolled-back t=30 must retire workspace/provider/account warnings despite earlier t=80 removal"
        );
        // Step 4: Reimport Codex at t=40 -> none of the 3 warnings may revive!
        db_srm
            .insert_imported_usage_record_at(
                &make_rec("imported", Some("srm-c-2"), None, "codex", "sys-codex", 100, base + 35_000),
                base + 40_000,
            )
            .unwrap();
        assert_eq!(
            db_srm.list_usage_budget_alerts(base + 40_000).unwrap().len(),
            0,
            "reimporting Codex at t=40 must not revive warnings retired at t=30"
        );
        let _ = std::fs::remove_dir_all(&rb_dir_same_rm);

        // 7f (Review #10 Medium #2 — Later 1-token M Bots attempt at t=60 MUST NOT block
        // authoritative retirement when raising threshold to 400 at rolled-back t=30; conversely,
        // a 100-token later attempt making full-period total 200 >= 160 MUST keep warning open!):
        let rb_dir_later_mbots = std::env::temp_dir().join(format!(
            "mbots-b07-rb-later-mbots-{}",
            Database::generate_prefixed_id("t")
        ));
        let _ = std::fs::remove_dir_all(&rb_dir_later_mbots);
        let db_lm = Database::open(&rb_dir_later_mbots.join("mbots.db")).expect("open db_lm");
        // 100 tok at t=10 + 1 tok at t=60 -> total 101 tok.
        db_lm
            .insert_usage_record_at(
                &make_rec("mbots", None, None, "codex", "sys-codex", 100, base + 10_000),
                base + 10_000,
            )
            .unwrap();
        db_lm
            .insert_usage_record_at(
                &make_rec("mbots", None, None, "codex", "sys-codex", 1, base + 60_000),
                base + 60_000,
            )
            .unwrap();
        let lm_bud = db_lm
            .create_usage_budget(
                &BudgetInput {
                    scope_kind: "provider".into(),
                    scope_id: "codex".into(),
                    source_mode: "mbots".into(),
                    metric: "tokens".into(),
                    period: "day".into(),
                    limit_units: 100,
                    warning_percent: 80,
                    enabled: true,
                },
                base + 80_000,
            )
            .unwrap();
        assert!(lm_bud.active_alert_id.is_some());
        // Roll back to t=30 and raise threshold to 400 (limit 500 @ 80%): 101 < 400 -> MUST retire!
        let lm_raised = db_lm
            .update_usage_budget(
                &lm_bud.id,
                &BudgetPatch {
                    limit_units: 500,
                    warning_percent: 80,
                    enabled: true,
                },
                base + 30_000,
            )
            .unwrap();
        assert!(
            lm_raised.active_alert_id.is_none(),
            "raising threshold to 400 at rolled-back t=30 must retire warning even with 1-tok attempt at t=60 (101 < 400)"
        );
        // Re-lower to 80 at t=40 -> MUST NOT revive!
        let lm_lowered = db_lm
            .update_usage_budget(
                &lm_bud.id,
                &BudgetPatch {
                    limit_units: 100,
                    warning_percent: 80,
                    enabled: true,
                },
                base + 40_000,
            )
            .unwrap();
        assert!(
            lm_lowered.active_alert_id.is_none(),
            "re-lowering threshold at t=40 must not revive warning retired at t=30"
        );
        // Inverse safety check: 100 tok at t=10 + 100 tok at t=60 (total 200 >= 160) on claude:
        // raising threshold to 160 (limit 200 @ 80%) at rolled-back t=30 MUST keep warning open!
        db_lm
            .insert_usage_record_at(
                &make_rec("mbots", None, None, "claude", "sys-claude", 100, base + 10_000),
                base + 10_000,
            )
            .unwrap();
        db_lm
            .insert_usage_record_at(
                &make_rec("mbots", None, None, "claude", "sys-claude", 100, base + 60_000),
                base + 60_000,
            )
            .unwrap();
        let lm_keep = db_lm
            .create_usage_budget(
                &BudgetInput {
                    scope_kind: "provider".into(),
                    scope_id: "claude".into(),
                    source_mode: "mbots".into(),
                    metric: "tokens".into(),
                    period: "day".into(),
                    limit_units: 100,
                    warning_percent: 80,
                    enabled: true,
                },
                base + 80_000,
            )
            .unwrap();
        assert!(lm_keep.active_alert_id.is_some());
        let lm_still_open = db_lm
            .update_usage_budget(
                &lm_keep.id,
                &BudgetPatch {
                    limit_units: 200,
                    warning_percent: 80,
                    enabled: true,
                },
                base + 30_000,
            )
            .unwrap();
        assert!(
            lm_still_open.active_alert_id.is_some(),
            "when full-period M Bots usage (200) still qualifies against edited threshold (160), warning must stay open"
        );
        let _ = std::fs::remove_dir_all(&rb_dir_later_mbots);

        // 7g (Review #11 Medium — Committed imported removal across clock rollback):
        //   Variant 1: 1-token M Bots attempt at t=60 + rollback removal of imported Codex at t=30
        //     -> all 3 warnings (workspace/provider/account) MUST retire immediately (1 < 80) and
        //        reimport at t=40 must NOT revive them!
        //   Variant 2: Warnings opened at t=20, verified at t=80, rolled back and imported Codex
        //     removed at t=30 -> all 3 MUST retire immediately and reimport at t=40 must NOT revive!
        //   Variant 3 (Inverse): 100-token M Bots attempt at t=60 + rollback removal at t=30 ->
        //     full-period M Bots usage (100 >= 80) still qualifies so all 3 warnings MUST stay open!
        let rb_dir_imp_rm_rb = std::env::temp_dir().join(format!(
            "mbots-b07-rb-imp-rm-{}",
            Database::generate_prefixed_id("t")
        ));
        let _ = std::fs::remove_dir_all(&rb_dir_imp_rm_rb);
        // Variant 1: 1-token M Bots at t=60 + removal at t=30.
        let db_r1 = Database::open(&rb_dir_imp_rm_rb.join("v1.db")).expect("open v1");
        db_r1
            .insert_imported_usage_record_at(
                &make_rec("imported", Some("v1-imp-1"), None, "codex", "sys-codex", 100, base + 15_000),
                base + 20_000,
            )
            .unwrap();
        for (sk, sid) in [("workspace", ""), ("provider", "codex"), ("account", "sys-codex")] {
            let b = db_r1
                .create_usage_budget(
                    &BudgetInput {
                        scope_kind: sk.into(),
                        scope_id: sid.into(),
                        source_mode: "all".into(),
                        metric: "tokens".into(),
                        period: "day".into(),
                        limit_units: 100,
                        warning_percent: 80,
                        enabled: true,
                    },
                    base + 20_000,
                )
                .unwrap();
            assert!(b.active_alert_id.is_some());
        }
        // 1-token M Bots attempt at t=60 before rollback to t=30.
        db_r1
            .insert_usage_record_at(
                &make_rec("mbots", None, None, "codex", "sys-codex", 1, base + 60_000),
                base + 60_000,
            )
            .unwrap();
        assert_eq!(
            db_r1
                .delete_imported_usage_for_account_at("sys-codex", base + 30_000)
                .unwrap(),
            1
        );
        assert_eq!(
            db_r1.count_open_budget_alerts_raw().unwrap(),
            0,
            "Variant 1: removing imported Codex at rolled-back t=30 must retire all 3 warnings despite 1-tok M Bots at t=60"
        );
        db_r1
            .insert_imported_usage_record_at(
                &make_rec("imported", Some("v1-imp-2"), None, "codex", "sys-codex", 100, base + 35_000),
                base + 40_000,
            )
            .unwrap();
        assert_eq!(
            db_r1.list_usage_budget_alerts(base + 40_000).unwrap().len(),
            0,
            "Variant 1: reimporting at t=40 must not revive warnings retired on t=30 removal"
        );

        // Variant 2: Warnings opened at t=20 (and one created at t=80), verified at t=80,
        // rolled back and removed at t=30 -> ALL warnings MUST retire and never revive at t=40!
        let db_r2 = Database::open(&rb_dir_imp_rm_rb.join("v2.db")).expect("open v2");
        db_r2
            .insert_imported_usage_record_at(
                &make_rec("imported", Some("v2-imp-1"), None, "codex", "sys-codex", 100, base + 15_000),
                base + 20_000,
            )
            .unwrap();
        for (idx, (sk, sid)) in [("workspace", ""), ("provider", "codex"), ("account", "sys-codex")]
            .into_iter()
            .enumerate()
        {
            let created_ts = if idx == 2 { base + 80_000 } else { base + 20_000 };
            let b = db_r2
                .create_usage_budget(
                    &BudgetInput {
                        scope_kind: sk.into(),
                        scope_id: sid.into(),
                        source_mode: "all".into(),
                        metric: "tokens".into(),
                        period: "day".into(),
                        limit_units: 100,
                        warning_percent: 80,
                        enabled: true,
                    },
                    created_ts,
                )
                .unwrap();
            assert!(b.active_alert_id.is_some());
        }
        // Advance verified_at to t=80 before rollback to t=30.
        db_r2.evaluate_usage_budgets(base + 80_000).unwrap();
        assert_eq!(
            db_r2
                .delete_imported_usage_for_account_at("sys-codex", base + 30_000)
                .unwrap(),
            1
        );
        assert_eq!(
            db_r2.count_open_budget_alerts_raw().unwrap(),
            0,
            "Variant 2: removing imported Codex at rolled-back t=30 must retire all 3 warnings despite verified_at=80"
        );
        db_r2
            .insert_imported_usage_record_at(
                &make_rec("imported", Some("v2-imp-2"), None, "codex", "sys-codex", 100, base + 35_000),
                base + 40_000,
            )
            .unwrap();
        assert_eq!(
            db_r2.list_usage_budget_alerts(base + 40_000).unwrap().len(),
            0,
            "Variant 2: reimporting at t=40 must not revive warnings retired on t=30 removal"
        );

        // Variant 3 (Inverse): 100-token M Bots replacement at t=60 keeps all 3 warnings open on t=30 removal!
        let db_r3 = Database::open(&rb_dir_imp_rm_rb.join("v3.db")).expect("open v3");
        db_r3
            .insert_imported_usage_record_at(
                &make_rec("imported", Some("v3-imp-1"), None, "codex", "sys-codex", 100, base + 15_000),
                base + 20_000,
            )
            .unwrap();
        for (sk, sid) in [("workspace", ""), ("provider", "codex"), ("account", "sys-codex")] {
            let b = db_r3
                .create_usage_budget(
                    &BudgetInput {
                        scope_kind: sk.into(),
                        scope_id: sid.into(),
                        source_mode: "all".into(),
                        metric: "tokens".into(),
                        period: "day".into(),
                        limit_units: 100,
                        warning_percent: 80,
                        enabled: true,
                    },
                    base + 20_000,
                )
                .unwrap();
            assert!(b.active_alert_id.is_some());
        }
        db_r3
            .insert_usage_record_at(
                &make_rec("mbots", None, None, "codex", "sys-codex", 100, base + 60_000),
                base + 60_000,
            )
            .unwrap();
        assert_eq!(
            db_r3
                .delete_imported_usage_for_account_at("sys-codex", base + 30_000)
                .unwrap(),
            1
        );
        assert_eq!(
            db_r3.count_open_budget_alerts_raw().unwrap(),
            3,
            "Variant 3: qualifying 100-tok M Bots usage at t=60 must keep all 3 warnings open on t=30 removal"
        );

        // Variant 4 (Review #12 Medium #1 + #2 + Low — Fault-injection recovery, unrelated-budget
        // isolation, and open-alert index-driven lookup plan):
        let db_r4 = Database::open(&rb_dir_imp_rm_rb.join("v4.db")).expect("open v4");
        // Verify CROSS JOIN existence check drives from partial index idx_usage_budget_alerts_open.
        let open_check_plan = db_r4
            .with_read_conn(|conn| {
                let mut stmt = conn
                    .prepare(
                        "EXPLAIN QUERY PLAN
                         SELECT EXISTS(
                             SELECT 1
                             FROM usage_budget_alerts a
                             CROSS JOIN usage_budgets b ON b.id = a.budget_id
                             WHERE a.acknowledged_at IS NULL
                               AND b.enabled = 1
                               AND b.source_mode = 'all'
                               AND (b.scope_kind = 'workspace' OR (b.scope_kind = 'provider' AND b.scope_id = 'codex') OR (b.scope_kind = 'account' AND b.scope_id = 'sys-codex'))
                         )",
                    )
                    .map_err(|e| e.to_string())?;
                let rows = stmt
                    .query_map([], |r| r.get::<_, String>(3))
                    .map_err(|e| e.to_string())?;
                let mut out = Vec::new();
                for r in rows {
                    out.push(r.map_err(|e| e.to_string())?);
                }
                Ok(out.join(" | "))
            })
            .unwrap();
        assert!(
            open_check_plan.contains("idx_usage_budget_alerts_open")
                && open_check_plan.contains("SEARCH b USING INDEX sqlite_autoindex_usage_budgets_1"),
            "affected open-alert check must drive from partial index idx_usage_budget_alerts_open + budget PK, got: {open_check_plan}"
        );

        // Seed Codex imported usage + unrelated OpenCode M Bots budget.
        db_r4
            .insert_imported_usage_record_at(
                &make_rec("imported", Some("v4-imp-1"), None, "codex", "sys-codex", 100, base + 15_000),
                base + 20_000,
            )
            .unwrap();
        db_r4
            .insert_usage_record_at(
                &make_rec("mbots", None, None, "opencode", "sys-opencode", 100, base + 15_000),
                base + 20_000,
            )
            .unwrap();
        let v4_ws = db_r4
            .create_usage_budget(
                &BudgetInput {
                    scope_kind: "workspace".into(),
                    scope_id: "".into(),
                    source_mode: "all".into(),
                    metric: "tokens".into(),
                    period: "day".into(),
                    limit_units: 100,
                    warning_percent: 80,
                    enabled: true,
                },
                base + 20_000,
            )
            .unwrap();
        let v4_codex = db_r4
            .create_usage_budget(
                &BudgetInput {
                    scope_kind: "provider".into(),
                    scope_id: "codex".into(),
                    source_mode: "all".into(),
                    metric: "tokens".into(),
                    period: "day".into(),
                    limit_units: 100,
                    warning_percent: 80,
                    enabled: true,
                },
                base + 20_000,
            )
            .unwrap();
        let v4_unrel = db_r4
            .create_usage_budget(
                &BudgetInput {
                    scope_kind: "provider".into(),
                    scope_id: "opencode".into(),
                    source_mode: "mbots".into(),
                    metric: "tokens".into(),
                    period: "day".into(),
                    limit_units: 100,
                    warning_percent: 80,
                    enabled: true,
                },
                base + 20_000,
            )
            .unwrap();
        assert!(v4_ws.active_alert_id.is_some());
        assert!(v4_codex.active_alert_id.is_some());
        assert!(v4_unrel.active_alert_id.is_some());
        // Verify at t=80 before rollback to t=30!
        db_r4.evaluate_usage_budgets(base + 80_000).unwrap();

        // 4a: Unrelated-budget isolation: inject a fault ONLY for v4_unrel's alert row at t=90
        // (where an unfiltered eval WOULD try to bump v4_unrel.verified_at from 80->90 and abort!).
        // Verify direct removal evaluation touches ONLY affected budgets and ignores v4_unrel!
        db_r4
            .with_write_conn(|conn| {
                conn.execute(
                    &format!(
                        "CREATE TRIGGER fail_unrel_alert BEFORE UPDATE ON usage_budget_alerts
                         WHEN OLD.budget_id = '{}'
                         BEGIN SELECT RAISE(ABORT, 'unrelated fault'); END",
                        v4_unrel.id
                    ),
                    [],
                )
                .map_err(|e| e.to_string())?;
                let tx = conn
                    .transaction_with_behavior(rusqlite::TransactionBehavior::Immediate)
                    .map_err(|e| e.to_string())?;
                // Evaluating for an unaffected account ('sys-claude') must not touch v4_unrel even at t=90!
                let _ = evaluate_usage_budgets_for_imported_removal_with_conn(
                    &tx,
                    "claude",
                    "sys-claude",
                    base + 90_000,
                )?;
                tx.commit().map_err(|e| e.to_string())?;
                Ok(())
            })
            .unwrap();
        // 4b: Also inject a global alert-update fault to test durable recovery across rollback!
        db_r4
            .with_write_conn(|conn| {
                conn.execute(
                    "CREATE TRIGGER fail_all_alert_updates BEFORE UPDATE ON usage_budget_alerts
                     BEGIN SELECT RAISE(ABORT, 'injected fault'); END",
                    [],
                )
                .map_err(|e| e.to_string())?;
                Ok(())
            })
            .unwrap();
        // Remove Codex imported usage at rolled-back t=30: savepoint rolls back alert updates,
        // keeps removal committed, sets budget_gate error, and persists pending reconciliation!
        assert_eq!(
            db_r4
                .delete_imported_usage_for_account_at("sys-codex", base + 30_000)
                .unwrap(),
            1
        );
        assert!(
            db_r4.budget_gate().last_error().is_some(),
            "faulted removal reconciliation must surface budget_gate error"
        );
        // Drop global fault (keep unrelated fault!) and retry at t=31!
        db_r4
            .with_write_conn(|conn| {
                conn.execute("DROP TRIGGER fail_all_alert_updates", [])
                    .map_err(|e| e.to_string())?;
                Ok(())
            })
            .unwrap();
        let alerts_retry = db_r4.list_usage_budget_alerts(base + 31_000).unwrap();
        // v4_codex MUST be retired (0 tok) despite verified_at=80 AND despite fail_unrel_alert!
        // v4_ws (100 opencode mbots tok >= 80) and v4_unrel (100 opencode mbots tok >= 80) stay open!
        assert!(
            !alerts_retry.iter().any(|a| a.budget_id == v4_codex.id),
            "retry at t=31 after cleared fault must authoritatively retire v4_codex despite verified_at=80"
        );
        assert!(
            alerts_retry.iter().any(|a| a.budget_id == v4_ws.id),
            "v4_ws still has 100 opencode mbots tokens and must remain open"
        );
        assert!(
            alerts_retry.iter().any(|a| a.budget_id == v4_unrel.id),
            "unrelated opencode budget must remain open and untouched"
        );
        assert!(
            db_r4.budget_gate().last_error().is_none(),
            "successful retry must clear budget_gate error"
        );
        // Reimport Codex at t=40 -> v4_codex MUST NOT revive!
        db_r4
            .insert_imported_usage_record_at(
                &make_rec("imported", Some("v4-imp-2"), None, "codex", "sys-codex", 100, base + 35_000),
                base + 40_000,
            )
            .unwrap();
        let alerts_reimp = db_r4.list_usage_budget_alerts(base + 40_000).unwrap();
        assert!(
            !alerts_reimp.iter().any(|a| a.budget_id == v4_codex.id),
            "reimporting Codex at t=40 must not revive v4_codex retired during fault-recovery retry"
        );

        // Variant 5 (Review #13 Medium #1 — Reimport BEFORE successful recovery must still retire
        // the original removal-time warning marker instead of reviving it):
        let db_r5 = Database::open(&rb_dir_imp_rm_rb.join("v5.db")).expect("open v5");
        db_r5
            .insert_imported_usage_record_at(
                &make_rec("imported", Some("v5-imp-1"), None, "codex", "sys-codex", 100, base + 15_000),
                base + 20_000,
            )
            .unwrap();
        let v5_ws = db_r5
            .create_usage_budget(
                &BudgetInput {
                    scope_kind: "workspace".into(),
                    scope_id: "".into(),
                    source_mode: "all".into(),
                    metric: "tokens".into(),
                    period: "day".into(),
                    limit_units: 100,
                    warning_percent: 80,
                    enabled: true,
                },
                base + 20_000,
            )
            .unwrap();
        let v5_codex = db_r5
            .create_usage_budget(
                &BudgetInput {
                    scope_kind: "provider".into(),
                    scope_id: "codex".into(),
                    source_mode: "all".into(),
                    metric: "tokens".into(),
                    period: "day".into(),
                    limit_units: 100,
                    warning_percent: 80,
                    enabled: true,
                },
                base + 20_000,
            )
            .unwrap();
        assert!(v5_ws.active_alert_id.is_some());
        assert!(v5_codex.active_alert_id.is_some());
        // Verify at t=80, roll back to t=30, inject alert-update fault, remove Codex at t=30.
        db_r5.evaluate_usage_budgets(base + 80_000).unwrap();
        db_r5
            .with_write_conn(|conn| {
                conn.execute(
                    "CREATE TRIGGER fail_v5_alerts BEFORE UPDATE ON usage_budget_alerts
                     BEGIN SELECT RAISE(ABORT, 'injected fault'); END",
                    [],
                )
                .map_err(|e| e.to_string())?;
                Ok(())
            })
            .unwrap();
        assert_eq!(
            db_r5
                .delete_imported_usage_for_account_at("sys-codex", base + 30_000)
                .unwrap(),
            1
        );
        assert!(db_r5.budget_gate().last_error().is_some());
        // Reimport 100 Codex tokens at t=40 BEFORE clearing fault / running recovery!
        db_r5
            .insert_imported_usage_record_at(
                &make_rec("imported", Some("v5-imp-2"), None, "codex", "sys-codex", 100, base + 35_000),
                base + 40_000,
            )
            .unwrap();
        db_r5
            .with_write_conn(|conn| {
                conn.execute("DROP TRIGGER fail_v5_alerts", [])
                    .map_err(|e| e.to_string())?;
                Ok(())
            })
            .unwrap();
        // Recovery at t=41 MUST still retire the original markers (0 open alerts) even though
        // 100 replacement Codex tokens were already reimported at t=40!
        let v5_alerts = db_r5.list_usage_budget_alerts(base + 41_000).unwrap();
        assert!(
            v5_alerts.is_empty(),
            "Variant 5 (Review #13 M1): reimport at t=40 before recovery at t=41 must still retire original warnings, got: {v5_alerts:?}"
        );
        assert_eq!(db_r5.count_open_budget_alerts_raw().unwrap(), 0);
        assert!(db_r5.budget_gate().last_error().is_none());

        // Variant 6 (Review #13 Medium #2 — Overlapping pending removals + delayed evaluation at
        // t=35 must NEVER prematurely retire a continuously qualifying shared workspace warning):
        let db_r6 = Database::open(&rb_dir_imp_rm_rb.join("v6.db")).expect("open v6");
        db_r6
            .insert_imported_usage_record_at(
                &make_rec("imported", Some("v6-codex"), None, "codex", "sys-codex", 100, base + 10_000),
                base + 15_000,
            )
            .unwrap();
        db_r6
            .insert_imported_usage_record_at(
                &make_rec("imported", Some("v6-oc"), None, "opencode", "sys-opencode", 1, base + 10_000),
                base + 15_000,
            )
            .unwrap();
        let v6_ws = db_r6
            .create_usage_budget(
                &BudgetInput {
                    scope_kind: "workspace".into(),
                    scope_id: "".into(),
                    source_mode: "all".into(),
                    metric: "tokens".into(),
                    period: "day".into(),
                    limit_units: 100,
                    warning_percent: 80,
                    enabled: true,
                },
                base + 20_000,
            )
            .unwrap();
        let v6_oc = db_r6
            .create_usage_budget(
                &BudgetInput {
                    scope_kind: "provider".into(),
                    scope_id: "opencode".into(),
                    source_mode: "all".into(),
                    metric: "tokens".into(),
                    period: "day".into(),
                    limit_units: 1,
                    warning_percent: 80,
                    enabled: true,
                },
                base + 20_000,
            )
            .unwrap();
        let v6_codex = db_r6
            .create_usage_budget(
                &BudgetInput {
                    scope_kind: "provider".into(),
                    scope_id: "codex".into(),
                    source_mode: "all".into(),
                    metric: "tokens".into(),
                    period: "day".into(),
                    limit_units: 100,
                    warning_percent: 80,
                    enabled: true,
                },
                base + 20_000,
            )
            .unwrap();
        assert!(v6_ws.active_alert_id.is_some());
        assert!(v6_oc.active_alert_id.is_some());
        assert!(v6_codex.active_alert_id.is_some());
        db_r6
            .with_write_conn(|conn| {
                conn.execute(
                    "CREATE TRIGGER fail_v6_alerts BEFORE UPDATE ON usage_budget_alerts
                     BEGIN SELECT RAISE(ABORT, 'injected fault'); END",
                    [],
                )
                .map_err(|e| e.to_string())?;
                Ok(())
            })
            .unwrap();
        // t=30: OpenCode removal faults on v6_oc (v6_ws still qualifies via 100 Codex tok).
        assert_eq!(
            db_r6
                .delete_imported_usage_for_account_at("sys-opencode", base + 30_000)
                .unwrap(),
            1
        );
        // t=40: Claude contributes 100 replacement tokens while alert updates are still blocked.
        db_r6
            .insert_imported_usage_record_at(
                &make_rec("imported", Some("v6-claude"), None, "claude", "sys-claude", 100, base + 40_000),
                base + 40_000,
            )
            .unwrap();
        // t=50: Codex removal faults on v6_codex (v6_ws still qualifies via 100 Claude tok).
        assert_eq!(
            db_r6
                .delete_imported_usage_for_account_at("sys-codex", base + 50_000)
                .unwrap(),
            1
        );
        db_r6
            .with_write_conn(|conn| {
                conn.execute("DROP TRIGGER fail_v6_alerts", [])
                    .map_err(|e| e.to_string())?;
                Ok(())
            })
            .unwrap();
        // Delayed eval at t=35 drains v6_oc & v6_codex retirements and keeps v6_ws OPEN!
        db_r6.evaluate_usage_budgets(base + 35_000).unwrap();
        let v6_alerts_51 = db_r6.list_usage_budget_alerts(base + 51_000).unwrap();
        assert!(
            v6_alerts_51.iter().any(|a| a.budget_id == v6_ws.id),
            "Variant 6 (Review #13 M2): shared workspace warning must stay open across delayed t=35 eval and fresh t=51 recovery"
        );
        assert!(
            !v6_alerts_51.iter().any(|a| a.budget_id == v6_oc.id)
                && !v6_alerts_51.iter().any(|a| a.budget_id == v6_codex.id),
            "Variant 6: non-qualifying provider warnings v6_oc and v6_codex must be retired"
        );

        // Variant 7 (Review #14 Finding #1 — Overlapping removals with an intermediate threshold
        // drop at t=30: remove A's 100 tok at t=30 leaving B's 1 tok < 80, import C's 100 tok at
        // t=40, remove B at t=50 while recovery stays blocked -> recovery MUST still retire the
        // original workspace warning because of the intermediate drop at t=30!):
        let db_r7 = Database::open(&rb_dir_imp_rm_rb.join("v7.db")).expect("open v7");
        db_r7
            .insert_imported_usage_record_at(
                &make_rec("imported", Some("v7-codex"), None, "codex", "sys-codex", 100, base + 10_000),
                base + 15_000,
            )
            .unwrap();
        db_r7
            .insert_imported_usage_record_at(
                &make_rec("imported", Some("v7-oc"), None, "opencode", "sys-opencode", 1, base + 10_000),
                base + 15_000,
            )
            .unwrap();
        let v7_ws = db_r7
            .create_usage_budget(
                &BudgetInput {
                    scope_kind: "workspace".into(),
                    scope_id: "".into(),
                    source_mode: "all".into(),
                    metric: "tokens".into(),
                    period: "day".into(),
                    limit_units: 100,
                    warning_percent: 80,
                    enabled: true,
                },
                base + 20_000,
            )
            .unwrap();
        assert!(v7_ws.active_alert_id.is_some());
        db_r7
            .with_write_conn(|conn| {
                conn.execute(
                    "CREATE TRIGGER fail_v7_alerts BEFORE UPDATE ON usage_budget_alerts
                     BEGIN SELECT RAISE(ABORT, 'injected fault'); END",
                    [],
                )
                .map_err(|e| e.to_string())?;
                Ok(())
            })
            .unwrap();
        // t=30: Remove Codex's 100 tok (leaving 1 OpenCode tok < 80 -> captures v7_ws retirement!).
        assert_eq!(
            db_r7
                .delete_imported_usage_for_account_at("sys-codex", base + 30_000)
                .unwrap(),
            1
        );
        // t=40: Import Claude's 100 tok while fault is still active.
        db_r7
            .insert_imported_usage_record_at(
                &make_rec("imported", Some("v7-claude"), None, "claude", "sys-claude", 100, base + 40_000),
                base + 40_000,
            )
            .unwrap();
        // t=50: Remove OpenCode's 1 tok (workspace now has 100 Claude tok, must NOT erase t=30 retirement!).
        assert_eq!(
            db_r7
                .delete_imported_usage_for_account_at("sys-opencode", base + 50_000)
                .unwrap(),
            1
        );
        db_r7
            .with_write_conn(|conn| {
                conn.execute("DROP TRIGGER fail_v7_alerts", [])
                    .map_err(|e| e.to_string())?;
                Ok(())
            })
            .unwrap();
        let v7_alerts = db_r7.list_usage_budget_alerts(base + 51_000).unwrap();
        assert!(
            v7_alerts.is_empty(),
            "Variant 7 (Review #14 F1): intermediate threshold drop at t=30 must retire original workspace warning even after C@40 and B@50, got: {v7_alerts:?}"
        );
        assert_eq!(db_r7.count_open_budget_alerts_raw().unwrap(), 0);

        // Variant 8 (Review #14 Finding #2 — Clock rollback between continuously-qualifying
        // removals: remove A's 1 tok at t=50 leaving B's 100 tok, roll back clock, import C's
        // 100 tok at t=35, remove B at t=40 -> recovery at t=51 MUST keep workspace warning OPEN!):
        let db_r8 = Database::open(&rb_dir_imp_rm_rb.join("v8.db")).expect("open v8");
        db_r8
            .insert_imported_usage_record_at(
                &make_rec("imported", Some("v8-oc"), None, "opencode", "sys-opencode", 1, base + 10_000),
                base + 15_000,
            )
            .unwrap();
        db_r8
            .insert_imported_usage_record_at(
                &make_rec("imported", Some("v8-codex"), None, "codex", "sys-codex", 100, base + 10_000),
                base + 15_000,
            )
            .unwrap();
        let v8_ws = db_r8
            .create_usage_budget(
                &BudgetInput {
                    scope_kind: "workspace".into(),
                    scope_id: "".into(),
                    source_mode: "all".into(),
                    metric: "tokens".into(),
                    period: "day".into(),
                    limit_units: 100,
                    warning_percent: 80,
                    enabled: true,
                },
                base + 20_000,
            )
            .unwrap();
        let v8_oc = db_r8
            .create_usage_budget(
                &BudgetInput {
                    scope_kind: "provider".into(),
                    scope_id: "opencode".into(),
                    source_mode: "all".into(),
                    metric: "tokens".into(),
                    period: "day".into(),
                    limit_units: 1,
                    warning_percent: 80,
                    enabled: true,
                },
                base + 20_000,
            )
            .unwrap();
        assert!(v8_ws.active_alert_id.is_some());
        assert!(v8_oc.active_alert_id.is_some());
        db_r8
            .with_write_conn(|conn| {
                conn.execute(
                    "CREATE TRIGGER fail_v8_alerts BEFORE UPDATE ON usage_budget_alerts
                     BEGIN SELECT RAISE(ABORT, 'injected fault'); END",
                    [],
                )
                .map_err(|e| e.to_string())?;
                Ok(())
            })
            .unwrap();
        // t=50: Remove OpenCode (faults on v8_oc; v8_ws still has 100 Codex tok >= 80!).
        assert_eq!(
            db_r8
                .delete_imported_usage_for_account_at("sys-opencode", base + 50_000)
                .unwrap(),
            1
        );
        // Roll back clock: import Claude 100 tok at t=35, drop fault, remove Codex at t=40.
        db_r8
            .insert_imported_usage_record_at(
                &make_rec("imported", Some("v8-claude"), None, "claude", "sys-claude", 100, base + 35_000),
                base + 35_000,
            )
            .unwrap();
        db_r8
            .with_write_conn(|conn| {
                conn.execute("DROP TRIGGER fail_v8_alerts", [])
                    .map_err(|e| e.to_string())?;
                Ok(())
            })
            .unwrap();
        assert_eq!(
            db_r8
                .delete_imported_usage_for_account_at("sys-codex", base + 40_000)
                .unwrap(),
            1
        );
        let v8_alerts = db_r8.list_usage_budget_alerts(base + 51_000).unwrap();
        assert_eq!(
            v8_alerts.len(),
            1,
            "Variant 8 (Review #14 F2): continuously qualifying workspace warning must stay open across rollback + removals, got: {v8_alerts:?}"
        );
        assert_eq!(v8_alerts[0].budget_id, v8_ws.id);

        // Variant 9 (Review #14 Finding #3 — Alert created after removal A and before removal B
        // is retired cleanly by removal B even when reimport precedes recovery, while an alert
        // still qualifying after removal B stays open):
        let db_r9 = Database::open(&rb_dir_imp_rm_rb.join("v9.db")).expect("open v9");
        db_r9
            .insert_imported_usage_record_at(
                &make_rec("imported", Some("v9-oc"), None, "opencode", "sys-opencode", 100, base + 10_000),
                base + 15_000,
            )
            .unwrap();
        db_r9
            .insert_imported_usage_record_at(
                &make_rec("imported", Some("v9-codex"), None, "codex", "sys-codex", 100, base + 10_000),
                base + 15_000,
            )
            .unwrap();
        let v9_oc = db_r9
            .create_usage_budget(
                &BudgetInput {
                    scope_kind: "provider".into(),
                    scope_id: "opencode".into(),
                    source_mode: "all".into(),
                    metric: "tokens".into(),
                    period: "day".into(),
                    limit_units: 100,
                    warning_percent: 80,
                    enabled: true,
                },
                base + 20_000,
            )
            .unwrap();
        assert!(v9_oc.active_alert_id.is_some());
        // Verify v9_oc at t=80 before rollback to t=30 so normal eval at t=35 leaves v9_oc to
        // removal A's pending retirement queue while creating v9_codex_bud at t=35 succeeds.
        db_r9.evaluate_usage_budgets(base + 80_000).unwrap();
        db_r9
            .with_write_conn(|conn| {
                conn.execute(
                    "CREATE TRIGGER fail_v9_alerts BEFORE UPDATE ON usage_budget_alerts
                     BEGIN SELECT RAISE(ABORT, 'injected fault'); END",
                    [],
                )
                .map_err(|e| e.to_string())?;
                Ok(())
            })
            .unwrap();
        // Removal A (OpenCode) faults at t=30 -> queues v9_oc alert retirement.
        assert_eq!(
            db_r9
                .delete_imported_usage_for_account_at("sys-opencode", base + 30_000)
                .unwrap(),
            1
        );
        // Simulate alert created AFTER removal A and BEFORE removal B (while update fault active):
        let v9_codex_bud = db_r9
            .with_write_conn(|conn| {
                let tx = conn
                    .transaction_with_behavior(rusqlite::TransactionBehavior::Immediate)
                    .map_err(|e| e.to_string())?;
                let b = create_usage_budget_with_conn(
                    &tx,
                    &BudgetInput {
                        scope_kind: "provider".into(),
                        scope_id: "codex".into(),
                        source_mode: "all".into(),
                        metric: "tokens".into(),
                        period: "day".into(),
                        limit_units: 100,
                        warning_percent: 80,
                        enabled: true,
                    },
                    base + 35_000,
                )?;
                tx.commit().map_err(|e| e.to_string())?;
                Ok(b)
            })
            .unwrap();
        assert!(v9_codex_bud.active_alert_id.is_some());
        // Removal B (Codex) faults at t=50 -> captures v9_codex_bud alert retirement too!
        assert_eq!(
            db_r9
                .delete_imported_usage_for_account_at("sys-codex", base + 50_000)
                .unwrap(),
            1
        );
        // Reimport Codex at t=55 BEFORE clearing fault / running recovery!
        db_r9
            .insert_imported_usage_record_at(
                &make_rec("imported", Some("v9-codex-2"), None, "codex", "sys-codex", 100, base + 52_000),
                base + 55_000,
            )
            .unwrap();
        db_r9
            .with_write_conn(|conn| {
                conn.execute("DROP TRIGGER fail_v9_alerts", [])
                    .map_err(|e| e.to_string())?;
                Ok(())
            })
            .unwrap();
        // Recovery at t=56 MUST retire BOTH v9_oc and v9_codex_bud without reviving either!
        let v9_alerts = db_r9.list_usage_budget_alerts(base + 56_000).unwrap();
        assert!(
            v9_alerts.is_empty(),
            "Variant 9 (Review #14 F3): alert created between removal A and removal B must be retired by removal B even when reimport precedes recovery, got: {v9_alerts:?}"
        );
        assert_eq!(db_r9.count_open_budget_alerts_raw().unwrap(), 0);
        assert!(db_r9.budget_gate().last_error().is_none());

        // Variant 10 (Read-error atomicity during imported removal — if budget/alert tables cannot
        // be read during removal, roll back the deletion atomically leaving committed usage intact
        // and surfacing "Budget check unavailable."):
        let db_r10 = Database::open(&rb_dir_imp_rm_rb.join("v10.db")).expect("open v10");
        db_r10
            .insert_imported_usage_record_at(
                &make_rec("imported", Some("v10-codex"), None, "codex", "sys-codex", 100, base + 10_000),
                base + 15_000,
            )
            .unwrap();
        db_r10
            .with_write_conn(|conn| {
                conn.execute("ALTER TABLE usage_budgets RENAME TO usage_budgets_offline", [])
                    .map_err(|e| e.to_string())?;
                Ok(())
            })
            .unwrap();
        let rm_err = db_r10
            .delete_imported_usage_for_account_at("sys-codex", base + 30_000)
            .unwrap_err();
        assert_eq!(rm_err, "Budget check unavailable.");
        assert_eq!(
            db_r10.budget_gate().last_error().as_deref(),
            Some("Budget check unavailable.")
        );
        // Committed imported usage row must remain completely intact (atomic rollback)!
        assert_eq!(db_r10.list_usage_records(None, None, 10).unwrap().len(), 1);
        db_r10
            .with_write_conn(|conn| {
                conn.execute("ALTER TABLE usage_budgets_offline RENAME TO usage_budgets", [])
                    .map_err(|e| e.to_string())?;
                Ok(())
            })
            .unwrap();
        assert_eq!(
            db_r10
                .delete_imported_usage_for_account_at("sys-codex", base + 31_000)
                .unwrap(),
            1
        );
        let _ = db_r10.list_usage_budget_alerts(base + 32_000).unwrap();
        assert!(db_r10.budget_gate().last_error().is_none());

        // Variant 11 (Review #15 High #1 — SQLite RAISE(ROLLBACK) / full outer-transaction rollback
        // inside sp_removal_budget_eval, sp_pre_import_reconcile, and sp_pre_delete_reconcile must
        // NEVER persist a pending retirement or continue mutating in autocommit mode!):
        let db_r11 = Database::open(&rb_dir_imp_rm_rb.join("v11.db")).expect("open v11");
        db_r11
            .insert_imported_usage_record_at(
                &make_rec("imported", Some("v11-codex"), None, "codex", "sys-codex", 100, base + 10_000),
                base + 15_000,
            )
            .unwrap();
        let v11_bud = db_r11
            .create_usage_budget(
                &BudgetInput {
                    scope_kind: "provider".into(),
                    scope_id: "codex".into(),
                    source_mode: "all".into(),
                    metric: "tokens".into(),
                    period: "day".into(),
                    limit_units: 100,
                    warning_percent: 80,
                    enabled: true,
                },
                base + 20_000,
            )
            .unwrap();
        assert!(v11_bud.active_alert_id.is_some());
        // 11a: RAISE(ROLLBACK) during sp_removal_budget_eval rolls back the entire outer tx!
        db_r11
            .with_write_conn(|conn| {
                conn.execute(
                    "CREATE TRIGGER fail_v11_rollback BEFORE UPDATE ON usage_budget_alerts
                     BEGIN SELECT RAISE(ROLLBACK, 'full tx rollback'); END",
                    [],
                )
                .map_err(|e| e.to_string())?;
                Ok(())
            })
            .unwrap();
        let rb_err = db_r11
            .delete_imported_usage_for_account_at("sys-codex", base + 30_000)
            .unwrap_err();
        assert_eq!(rb_err, "Budget check unavailable.");
        // Imported usage MUST remain intact, NO pending retirement may be persisted!
        assert_eq!(db_r11.list_usage_records(None, None, 10).unwrap().len(), 1);
        assert!(
            !db_r11.has_pending_removal_reconcile().unwrap(),
            "Variant 11a (Review #15 H1): RAISE(ROLLBACK) must never persist pending retirement in autocommit mode"
        );
        db_r11
            .with_write_conn(|conn| {
                conn.execute("DROP TRIGGER fail_v11_rollback", [])
                    .map_err(|e| e.to_string())?;
                Ok(())
            })
            .unwrap();
        // Original valid warning MUST stay open on recovery!
        let v11_alerts = db_r11.list_usage_budget_alerts(base + 31_000).unwrap();
        assert_eq!(
            v11_alerts.len(),
            1,
            "Variant 11a: valid warning must remain open when deletion rolled back"
        );
        assert_eq!(v11_alerts[0].budget_id, v11_bud.id);

        // 11b: RAISE(ROLLBACK) during sp_pre_import_reconcile and sp_pre_delete_reconcile must
        // also abort cleanly without inserting/deleting in autocommit mode!
        db_r11
            .with_write_conn(|conn| {
                conn.execute(
                    "CREATE TRIGGER fail_v11_abort BEFORE UPDATE ON usage_budget_alerts
                     BEGIN SELECT RAISE(ABORT, 'savepoint abort'); END",
                    [],
                )
                .map_err(|e| e.to_string())?;
                Ok(())
            })
            .unwrap();
        // Queue a genuine pending retirement via RAISE(ABORT).
        assert_eq!(
            db_r11
                .delete_imported_usage_for_account_at("sys-codex", base + 32_000)
                .unwrap(),
            1
        );
        assert!(db_r11.has_pending_removal_reconcile().unwrap());
        db_r11
            .with_write_conn(|conn| {
                conn.execute("DROP TRIGGER fail_v11_abort", [])
                    .map_err(|e| e.to_string())?;
                conn.execute(
                    "CREATE TRIGGER fail_v11_rollback2 BEFORE UPDATE ON usage_budget_alerts
                     BEGIN SELECT RAISE(ROLLBACK, 'full tx rollback'); END",
                    [],
                )
                .map_err(|e| e.to_string())?;
                Ok(())
            })
            .unwrap();
        // Pre-import drain hits RAISE(ROLLBACK) -> MUST return Err without inserting in autocommit!
        assert!(
            db_r11
                .insert_imported_usage_record_at(
                    &make_rec("imported", Some("v11-codex-2"), None, "codex", "sys-codex", 100, base + 33_000),
                    base + 34_000,
                )
                .is_err(),
            "Variant 11b: RAISE(ROLLBACK) in sp_pre_import_reconcile must abort insert cleanly"
        );
        assert_eq!(
            db_r11.list_usage_records(None, None, 10).unwrap().len(),
            0,
            "Variant 11b: aborted insert must not write usage_records in autocommit mode"
        );
        // Pre-delete drain hits RAISE(ROLLBACK) -> MUST return Err cleanly!
        assert_eq!(
            db_r11
                .delete_imported_usage_for_account_at("sys-opencode", base + 35_000)
                .unwrap_err(),
            "Budget check unavailable."
        );
        db_r11
            .with_write_conn(|conn| {
                conn.execute("DROP TRIGGER fail_v11_rollback2", [])
                    .map_err(|e| e.to_string())?;
                Ok(())
            })
            .unwrap();
        // Pending retirement from the earlier committed RAISE(ABORT) removal still drains cleanly!
        assert!(db_r11.list_usage_budget_alerts(base + 36_000).unwrap().is_empty());
        assert!(!db_r11.has_pending_removal_reconcile().unwrap());

        // Variant 12 (Review #15 Medium #2 — Concurrent faulted removal + reimport inside
        // evaluate_usage_budgets_with_mid_hook while acknowledgement updates are blocked must
        // NEVER let evaluation succeed or clear budget_gate, across BOTH the optimistic loop AND
        // the writer-locked contention fallback!):
        let db_r12 = std::sync::Arc::new(
            Database::open(&rb_dir_imp_rm_rb.join("v12.db")).expect("open v12"),
        );
        db_r12
            .insert_imported_usage_record_at(
                &make_rec("imported", Some("v12-codex-1"), None, "codex", "sys-codex", 100, base + 10_000),
                base + 15_000,
            )
            .unwrap();
        let v12_bud = db_r12
            .create_usage_budget(
                &BudgetInput {
                    scope_kind: "provider".into(),
                    scope_id: "codex".into(),
                    source_mode: "all".into(),
                    metric: "tokens".into(),
                    period: "day".into(),
                    limit_units: 100,
                    warning_percent: 80,
                    enabled: true,
                },
                base + 20_000,
            )
            .unwrap();
        assert!(v12_bud.active_alert_id.is_some());
        // Install an acknowledgement-ONLY fault (allows verified_at updates to succeed!).
        db_r12
            .with_write_conn(|conn| {
                conn.execute(
                    "CREATE TRIGGER fail_v12_ack_only BEFORE UPDATE ON usage_budget_alerts
                     WHEN NEW.acknowledged_at IS NOT NULL
                     BEGIN SELECT RAISE(ABORT, 'ack update blocked'); END",
                    [],
                )
                .map_err(|e| e.to_string())?;
                Ok(())
            })
            .unwrap();
        // 12a: Concurrent removal + reimport on first mid-hook (optimistic retry path).
        let fired_12a = std::sync::Arc::new(std::sync::atomic::AtomicBool::new(false));
        let db_12a_hook = std::sync::Arc::clone(&db_r12);
        let fired_12a_hook = std::sync::Arc::clone(&fired_12a);
        let err_12a = db_r12
            .evaluate_usage_budgets_with_mid_hook(base + 41_000, move || {
                if !fired_12a_hook.swap(true, Ordering::AcqRel) {
                    assert_eq!(
                        db_12a_hook
                            .delete_imported_usage_for_account_at("sys-codex", base + 30_000)
                            .unwrap(),
                        1
                    );
                    db_12a_hook
                        .insert_imported_usage_record_at(
                            &make_rec(
                                "imported",
                                Some("v12-codex-2"),
                                None,
                                "codex",
                                "sys-codex",
                                100,
                                base + 35_000,
                            ),
                            base + 40_000,
                        )
                        .unwrap();
                }
            })
            .unwrap_err();
        assert_eq!(
            err_12a, "Budget check unavailable.",
            "Variant 12a (Review #15 M2): evaluation must fail when concurrent removal queued a pending retirement blocked by ack-only fault"
        );
        assert!(db_r12.has_pending_removal_reconcile().unwrap());
        assert_eq!(
            db_r12.budget_gate().last_error().as_deref(),
            Some("Budget check unavailable.")
        );
        // Headless worker trigger MUST also fail and keep error gate set while ack-only fault holds!
        let _ = db_r12.budget_gate().flush_after_ready_headless(&db_r12);
        db_r12.budget_gate().trigger_for_db(&db_r12);
        assert_eq!(
            db_r12.budget_gate().last_error().as_deref(),
            Some("Budget check unavailable.")
        );

        // 12b: Drop fault, recover cleanly -> original warning retired & error gate cleared!
        db_r12
            .with_write_conn(|conn| {
                conn.execute("DROP TRIGGER fail_v12_ack_only", [])
                    .map_err(|e| e.to_string())?;
                Ok(())
            })
            .unwrap();
        let v12_alerts = db_r12.list_usage_budget_alerts(base + 42_000).unwrap();
        assert!(
            v12_alerts.is_empty(),
            "Variant 12a recovery: original warning must retire once ack-only fault clears"
        );
        assert!(db_r12.budget_gate().last_error().is_none());

        // 12c: Contention fallback path (force all 3 optimistic attempts to miss via concurrent
        // Claude writes in `mid_hook`, then inject the faulted OpenCode removal + reimport in
        // `fallback_hook` strictly before the writer-locked contention fallback executes, and
        // assert `budget_eval_retry_count() == 3` and `budget_eval_fallback_count() == 1`!):
        db_r12
            .insert_imported_usage_record_at(
                &make_rec("imported", Some("v12-oc-1"), None, "opencode", "sys-opencode", 100, base + 43_000),
                base + 43_000,
            )
            .unwrap();
        let v12_oc = db_r12
            .create_usage_budget(
                &BudgetInput {
                    scope_kind: "provider".into(),
                    scope_id: "opencode".into(),
                    source_mode: "all".into(),
                    metric: "tokens".into(),
                    period: "day".into(),
                    limit_units: 100,
                    warning_percent: 80,
                    enabled: true,
                },
                base + 44_000,
            )
            .unwrap();
        assert!(v12_oc.active_alert_id.is_some());
        db_r12
            .with_write_conn(|conn| {
                conn.execute(
                    "CREATE TRIGGER fail_v12c_ack_only BEFORE UPDATE ON usage_budget_alerts
                     WHEN NEW.acknowledged_at IS NOT NULL
                     BEGIN SELECT RAISE(ABORT, 'ack update blocked'); END",
                    [],
                )
                .map_err(|e| e.to_string())?;
                Ok(())
            })
            .unwrap();
        db_r12.reset_budget_eval_counters();
        let step_12c = std::sync::Arc::new(std::sync::atomic::AtomicUsize::new(0));
        let db_12c_mid = std::sync::Arc::clone(&db_r12);
        let step_12c_mid = std::sync::Arc::clone(&step_12c);
        let db_12c_fb = std::sync::Arc::clone(&db_r12);
        let err_12c = db_r12
            .evaluate_usage_budgets_with_hooks(
                base + 50_000,
                move || {
                    let s = step_12c_mid.fetch_add(1, Ordering::AcqRel);
                    // Bump usage_write_rev on all 3 optimistic attempts (0, 1, 2) so all 3 miss!
                    db_12c_mid
                        .insert_imported_usage_record_at(
                            &make_rec(
                                "imported",
                                Some(&format!("v12c-bump-{s}")),
                                None,
                                "claude",
                                "sys-claude",
                                1,
                                base + 45_000 + s as i64,
                            ),
                            base + 45_000 + s as i64,
                        )
                        .unwrap();
                },
                move || {
                    // Runs strictly after all 3 optimistic misses, right before the contention fallback!
                    assert_eq!(
                        db_12c_fb
                            .delete_imported_usage_for_account_at("sys-opencode", base + 47_000)
                            .unwrap(),
                        1
                    );
                    db_12c_fb
                        .insert_imported_usage_record_at(
                            &make_rec(
                                "imported",
                                Some("v12-oc-2"),
                                None,
                                "opencode",
                                "sys-opencode",
                                100,
                                base + 48_000,
                            ),
                            base + 49_000,
                        )
                        .unwrap();
                },
            )
            .unwrap_err();
        assert_eq!(err_12c, "Budget check unavailable.");
        assert_eq!(
            db_r12.budget_eval_retry_count(),
            3,
            "Variant 12c (Review #16 Low): all 3 optimistic attempts must miss before fallback"
        );
        assert_eq!(
            db_r12.budget_eval_fallback_count(),
            1,
            "Variant 12c (Review #16 Low): contention fallback must execute and catch pending retirement"
        );
        assert!(db_r12.has_pending_removal_reconcile().unwrap());
        db_r12
            .with_write_conn(|conn| {
                conn.execute("DROP TRIGGER fail_v12c_ack_only", [])
                    .map_err(|e| e.to_string())?;
                Ok(())
            })
            .unwrap();
        let v12c_alerts = db_r12.list_usage_budget_alerts(base + 51_000).unwrap();
        assert!(
            v12c_alerts.is_empty(),
            "Variant 12c recovery: contention-fallback pending retirement must retire original warning cleanly"
        );
        assert!(db_r12.budget_gate().last_error().is_none());

        // 12d (Review #16 Medium — Generation-checked error clearing serialized with removal commits):
        //   (1) An older evaluator holding an earlier generation cannot clear a newer concurrent error.
        //   (2) End-to-end interleaving: a concurrent faulted removal committed during an older
        //       evaluator's mid-hook keeps budget_gate.last_error set (and a read-only no-op
        //       evaluation with a newer concurrent error cannot clear it either!).
        let gate_gen0 = db_r12.budget_gate().error_generation();
        db_r12
            .budget_gate()
            .set_last_error(Some("Budget check unavailable.".to_string()));
        let gate_gen1 = db_r12.budget_gate().error_generation();
        assert_ne!(gate_gen0, gate_gen1);
        // Stale generation clear must be ignored!
        db_r12.budget_gate().clear_last_error_if_generation(gate_gen0);
        assert_eq!(
            db_r12.budget_gate().last_error().as_deref(),
            Some("Budget check unavailable."),
            "Variant 12d: stale generation clear must never wipe a newer error"
        );
        // Exact generation clear succeeds cleanly.
        db_r12.budget_gate().clear_last_error_if_generation(gate_gen1);
        assert!(db_r12.budget_gate().last_error().is_none());

        // End-to-end interleaving: seed a Claude warning, hold a concurrent faulted removal inside
        // evaluate_usage_budgets_with_mid_hook while an older evaluator is in flight -> newer error
        // MUST stay set after the evaluator returns AND after a concurrent list_usage_budgets call!
        let v12_claude = db_r12
            .create_usage_budget(
                &BudgetInput {
                    scope_kind: "provider".into(),
                    scope_id: "claude".into(),
                    source_mode: "all".into(),
                    metric: "tokens".into(),
                    period: "day".into(),
                    limit_units: 3,
                    warning_percent: 80,
                    enabled: true,
                },
                base + 52_000,
            )
            .unwrap();
        assert!(v12_claude.active_alert_id.is_some());
        db_r12
            .with_write_conn(|conn| {
                conn.execute(
                    "CREATE TRIGGER fail_v12d_ack_only BEFORE UPDATE ON usage_budget_alerts
                     WHEN NEW.acknowledged_at IS NOT NULL
                     BEGIN SELECT RAISE(ABORT, 'ack blocked'); END",
                    [],
                )
                .map_err(|e| e.to_string())?;
                Ok(())
            })
            .unwrap();
        // Start an older evaluator (gen before removal), commit faulted Claude removal mid-flight,
        // verify evaluator fails and newer error remains intact across list_usage_budgets too!
        let fired_12d = std::sync::Arc::new(std::sync::atomic::AtomicBool::new(false));
        let db_12d_hook = std::sync::Arc::clone(&db_r12);
        let fired_12d_hook = std::sync::Arc::clone(&fired_12d);
        assert!(db_r12
            .evaluate_usage_budgets_with_mid_hook(base + 55_000, move || {
                if !fired_12d_hook.swap(true, Ordering::AcqRel) {
                    assert!(
                        db_12d_hook
                            .delete_imported_usage_for_account_at("sys-claude", base + 54_000)
                            .unwrap()
                            >= 1
                    );
                }
            })
            .is_err());
        assert_eq!(
            db_r12.budget_gate().last_error().as_deref(),
            Some("Budget check unavailable.")
        );
        // Calling list_usage_budgets while fault persists MUST keep error set!
        let _ = db_r12.list_usage_budgets(base + 56_000).unwrap();
        assert_eq!(
            db_r12.budget_gate().last_error().as_deref(),
            Some("Budget check unavailable.")
        );
        // Drop fault -> list_usage_budgets recovers pending retirement and clears error atomically!
        db_r12
            .with_write_conn(|conn| {
                conn.execute("DROP TRIGGER fail_v12d_ack_only", [])
                    .map_err(|e| e.to_string())?;
                Ok(())
            })
            .unwrap();
        let _ = db_r12.list_usage_budgets(base + 57_000).unwrap();
        assert!(
            db_r12.budget_gate().last_error().is_none(),
            "Variant 12d recovery: list_usage_budgets must drain pending retirement and clear error gate cleanly"
        );
        assert!(db_r12.list_usage_budget_alerts(base + 57_000).unwrap().is_empty());

        // 12e (Review #17 Medium — Successful-but-stale evaluation at T MUST NOT clear a newer
        // insert-only failure published by Evaluator B at T+1 that left the DB watermark unchanged!):
        let db_r12e = std::sync::Arc::new(
            Database::open(&rb_dir_imp_rm_rb.join("v12e.db")).expect("open v12e"),
        );
        // Pre-store an imported record with started_at = T+1s (not yet eligible at T, eligible at T+1s).
        let t_stale = base + 60_000;
        let t_newer = base + 61_000;
        db_r12e
            .insert_imported_usage_record_at(
                &make_rec("imported", Some("v12e-future"), None, "codex", "sys-codex", 100, t_newer),
                base + 55_000,
            )
            .unwrap();
        let v12e_bud = db_r12e
            .create_usage_budget(
                &BudgetInput {
                    scope_kind: "provider".into(),
                    scope_id: "codex".into(),
                    source_mode: "all".into(),
                    metric: "tokens".into(),
                    period: "day".into(),
                    limit_units: 100,
                    warning_percent: 80,
                    enabled: true,
                },
                base + 56_000,
            )
            .unwrap();
        assert!(v12e_bud.active_alert_id.is_none());
        // Install an insert-only fault so Evaluator B fails without changing the DB watermark.
        db_r12e
            .with_write_conn(|conn| {
                conn.execute(
                    "CREATE TRIGGER fail_v12e_insert BEFORE INSERT ON usage_budget_alerts
                     BEGIN SELECT RAISE(ABORT, 'insert blocked'); END",
                    [],
                )
                .map_err(|e| e.to_string())?;
                Ok(())
            })
            .unwrap();
        // Evaluator A computes below-threshold plan at T; during mid-hook, Evaluator B runs at T+1s,
        // hits the insert fault, and publishes the error (leaving DB watermark unchanged).
        // Evaluator A then commits its older T plan and returns Ok — MUST NOT clear B's error!
        let fired_12e = std::sync::Arc::new(std::sync::atomic::AtomicBool::new(false));
        let db_12e_hook = std::sync::Arc::clone(&db_r12e);
        let fired_12e_hook = std::sync::Arc::clone(&fired_12e);
        let a_summary = db_r12e
            .evaluate_usage_budgets_with_mid_hook(t_stale, move || {
                if !fired_12e_hook.swap(true, Ordering::AcqRel) {
                    let b_err = db_12e_hook.list_usage_budget_alerts(t_newer).unwrap_err();
                    assert_eq!(b_err, "Budget check unavailable.");
                }
            })
            .unwrap();
        assert_eq!(a_summary.inserted_count, 0);
        assert_eq!(
            db_r12e.budget_gate().last_error().as_deref(),
            Some("Budget check unavailable."),
            "Variant 12e (Review #17 M): older successful evaluation at T must never clear newer insert failure published at T+1"
        );
        // Once insert fault clears, fresh evaluation at T+1 inserts the warning and clears the gate!
        db_r12e
            .with_write_conn(|conn| {
                conn.execute("DROP TRIGGER fail_v12e_insert", [])
                    .map_err(|e| e.to_string())?;
                Ok(())
            })
            .unwrap();
        let v12e_alerts = db_r12e.list_usage_budget_alerts(t_newer).unwrap();
        assert_eq!(v12e_alerts.len(), 1);
        assert_eq!(v12e_alerts[0].budget_id, v12e_bud.id);
        assert!(
            db_r12e.budget_gate().last_error().is_none(),
            "Variant 12e recovery: fresh evaluation after fault clears must open warning and clear error gate"
        );

        // 12f (Review #18 Medium — Caller-level race in list_usage_budgets: pausing after the
        // preliminary pending-removal lookup before reading last_error while a concurrent
        // list_usage_budget_alerts(T+1s) hits an insert fault MUST NOT let list_usage_budgets(T)
        // clear the newer error during its recovery evaluation!):
        let db_r12f = std::sync::Arc::new(
            Database::open(&rb_dir_imp_rm_rb.join("v12f.db")).expect("open v12f"),
        );
        db_r12f
            .insert_imported_usage_record_at(
                &make_rec("imported", Some("v12f-future"), None, "codex", "sys-codex", 100, t_newer),
                base + 55_000,
            )
            .unwrap();
        let v12f_bud = db_r12f
            .create_usage_budget(
                &BudgetInput {
                    scope_kind: "provider".into(),
                    scope_id: "codex".into(),
                    source_mode: "all".into(),
                    metric: "tokens".into(),
                    period: "day".into(),
                    limit_units: 100,
                    warning_percent: 80,
                    enabled: true,
                },
                base + 56_000,
            )
            .unwrap();
        assert!(v12f_bud.active_alert_id.is_none());
        assert!(db_r12f.budget_gate().last_error().is_none());
        db_r12f
            .with_write_conn(|conn| {
                conn.execute(
                    "CREATE TRIGGER fail_v12f_insert BEFORE INSERT ON usage_budget_alerts
                     BEGIN SELECT RAISE(ABORT, 'insert blocked'); END",
                    [],
                )
                .map_err(|e| e.to_string())?;
                Ok(())
            })
            .unwrap();
        // Caller A enters list_usage_budgets(T), captures generation before has_pending_removal_reconcile,
        // and pauses right after that lookup. Caller B runs list_usage_budget_alerts(T+1s), hits the
        // insert trigger, and publishes a new error. Caller A resumes, sees last_error, runs recovery
        // evaluation at T (succeeds), and MUST preserve Caller B's newer error!
        let fired_12f = std::sync::Arc::new(std::sync::atomic::AtomicBool::new(false));
        let db_12f_hook = std::sync::Arc::clone(&db_r12f);
        let fired_12f_hook = std::sync::Arc::clone(&fired_12f);
        let v12f_budgets_stale = db_r12f
            .list_usage_budgets_with_pre_check_hook(t_stale, move || {
                if !fired_12f_hook.swap(true, Ordering::AcqRel) {
                    let b_err = db_12f_hook.list_usage_budget_alerts(t_newer).unwrap_err();
                    assert_eq!(b_err, "Budget check unavailable.");
                    assert_eq!(
                        db_12f_hook.budget_gate().last_error().as_deref(),
                        Some("Budget check unavailable.")
                    );
                }
            })
            .unwrap();
        assert!(fired_12f.load(Ordering::Acquire));
        assert_eq!(v12f_budgets_stale.len(), 1);
        assert!(v12f_budgets_stale[0].active_alert_id.is_none());
        assert_eq!(
            db_r12f.budget_gate().last_error().as_deref(),
            Some("Budget check unavailable."),
            "Variant 12f (Review #18 M): list_usage_budgets(T) recovery must never clear a newer failure published after its pending lookup"
        );
        // Drop insert fault -> fresh list_usage_budgets(T+1s) recovers cleanly, opens warning,
        // and clears the error gate!
        db_r12f
            .with_write_conn(|conn| {
                conn.execute("DROP TRIGGER fail_v12f_insert", [])
                    .map_err(|e| e.to_string())?;
                Ok(())
            })
            .unwrap();
        let v12f_budgets_recovered = db_r12f.list_usage_budgets(t_newer).unwrap();
        assert_eq!(v12f_budgets_recovered.len(), 1);
        assert!(
            v12f_budgets_recovered[0].active_alert_id.is_some(),
            "Variant 12f recovery: list_usage_budgets(T+1s) must insert the qualifying warning once fault clears"
        );
        assert!(
            db_r12f.budget_gate().last_error().is_none(),
            "Variant 12f recovery: fresh list_usage_budgets(T+1s) must clear error gate cleanly"
        );
        let v12f_alerts = db_r12f.list_usage_budget_alerts(t_newer).unwrap();
        assert_eq!(v12f_alerts.len(), 1);
        assert_eq!(v12f_alerts[0].budget_id, v12f_bud.id);
        let _ = std::fs::remove_dir_all(&rb_dir_imp_rm_rb);

        // ---------------------------------------------------------------------
        // Case 8 (Review #8 High #1 — Two independent Database connections cross-connection
        // BEGIN IMMEDIATE insert):
        //   Hold SQLite's BEGIN IMMEDIATE write lock on db_b while db_a calls production
        //   insert_usage_record (superseding imported session S1 with 1 tok while another
        //   imported record becomes eligible after the lock wait). Production created_at MUST
        //   be captured strictly AFTER acquiring BEGIN IMMEDIATE, preventing delayed evaluation
        //   from permanently retiring the open warning!
        // ---------------------------------------------------------------------
        let dir8 = std::env::temp_dir().join(format!(
            "mbots-b07-cross-conn-ins-{}",
            Database::generate_prefixed_id("t")
        ));
        let _ = std::fs::remove_dir_all(&dir8);
        let db8_path = dir8.join("mbots.db");
        let db8_a = std::sync::Arc::new(Database::open(&db8_path).expect("open db8_a"));
        let db8_b = std::sync::Arc::new(Database::open(&db8_path).expect("open db8_b"));
        let c_now = now_ms();
        let c_month = resolve_budget_period("month", c_now).unwrap();
        let c_imp1_ts = c_now.saturating_sub(20_000).max(c_month.starts_at);
        let c_bud_ts = c_now.saturating_sub(10_000).max(c_month.starts_at);
        let c_imp2_created = c_now.saturating_sub(5_000).max(c_month.starts_at);
        // Imported S1 (100 tok) triggers warning on workspace/all monthly budget (limit 100 @ 80%).
        db8_a
            .insert_imported_usage_record_at(
                &make_rec(
                    "imported",
                    Some("cc-imp-s1"),
                    Some("cc-sess-1"),
                    "codex",
                    "sys-codex",
                    100,
                    c_imp1_ts,
                ),
                c_imp1_ts,
            )
            .unwrap();
        let cc_bud = db8_a
            .create_usage_budget(
                &BudgetInput {
                    scope_kind: "workspace".into(),
                    scope_id: "".into(),
                    source_mode: "all".into(),
                    metric: "tokens".into(),
                    period: "month".into(),
                    limit_units: 100,
                    warning_percent: 80,
                    enabled: true,
                },
                c_bud_ts,
            )
            .unwrap();
        assert!(cc_bud.active_alert_id.is_some());

        // Hold SQLite BEGIN IMMEDIATE write lock on db8_b while db8_a queues production insert_usage_record.
        let (b_locked_tx, b_locked_rx) = std::sync::mpsc::channel::<()>();
        let (a_ready_tx, a_ready_rx) = std::sync::mpsc::channel::<i64>();
        let db8_b_holder = std::sync::Arc::clone(&db8_b);
        let b_holder = std::thread::spawn(move || {
            let mut released_at = 0i64;
            let mut imp2_started_at = 0i64;
            db8_b_holder
                .with_write_conn(|conn| {
                    let tx = conn
                        .transaction_with_behavior(rusqlite::TransactionBehavior::Immediate)
                        .map_err(|e| e.to_string())?;
                    let _ = b_locked_tx.send(());
                    let req_ts = a_ready_rx.recv().unwrap();
                    imp2_started_at = req_ts + 15;
                    // Second imported contribution becomes eligible strictly between req+5 and release (>=req+35).
                    tx.execute(
                        "INSERT INTO usage_records (
                            id, source, dedup_key, computer_id, provider_id, account_id,
                            account_name_snapshot, model_id, attempt_kind, attempt_number, status,
                            external_session_id, uncached_input_tokens, cache_read_tokens,
                            cache_write_tokens, output_tokens, reasoning_tokens, usage_coverage,
                            started_at, completed_at, duration_ms, created_at
                         ) VALUES ('cc-imp-2-id', 'imported', 'cc-imp-2', 'local', 'claude', 'sys-claude',
                                   'Claude (System)', 'gpt-5', 'outside_cli', 1, 'completed',
                                   'cc-sess-2', 100, 0, 0, 0, 0, 'measured', ?1, ?1, 10, ?2)",
                        params![imp2_started_at, c_imp2_created],
                    )
                    .map_err(|e| e.to_string())?;
                    while now_ms() < req_ts + 35 {
                        std::thread::sleep(std::time::Duration::from_millis(5));
                    }
                    released_at = now_ms();
                    tx.commit().map_err(|e| e.to_string())?;
                    Ok(())
                })
                .unwrap();
            (released_at, imp2_started_at)
        });
        b_locked_rx.recv().unwrap();
        let (a_req_tx, a_req_rx) = std::sync::mpsc::channel::<i64>();
        let db8_a_writer = std::sync::Arc::clone(&db8_a);
        let a_writer = std::thread::spawn(move || {
            let req_ts = now_ms();
            let _ = a_req_tx.send(req_ts);
            let _ = a_ready_tx.send(req_ts);
            // Matching M Bots session S1 (1 tok) supersedes imported S1, queued behind db8_b's BEGIN IMMEDIATE!
            db8_a_writer
                .insert_usage_record(&make_rec(
                    "mbots",
                    None,
                    Some("cc-sess-1"),
                    "codex",
                    "sys-codex",
                    1,
                    req_ts,
                ))
                .unwrap()
        });
        let cc_req_ts = a_req_rx.recv().unwrap();
        let (cc_released_at, imp2_started_at) = b_holder.join().unwrap();
        let cc_inserted = a_writer.join().unwrap();
        let cc_delayed_ts = cc_req_ts + 5;
        assert!(
            cc_req_ts < cc_delayed_ts
                && cc_delayed_ts < imp2_started_at
                && imp2_started_at < cc_released_at
                && cc_released_at <= cc_inserted.created_at,
            "cross-connection insert must capture created_at after BEGIN IMMEDIATE release: req({cc_req_ts}) < delayed({cc_delayed_ts}) < imp2({imp2_started_at}) < released({cc_released_at}) <= created_at({})",
            cc_inserted.created_at
        );

        if cc_inserted.created_at < c_month.resets_at {
            // Delayed eval at cc_delayed_ts sees only 1 tok (S1 superseded, imp2 not yet eligible)
            // and MUST NOT retire the warning!
            db8_a.evaluate_usage_budgets(cc_delayed_ts).unwrap();
            assert_eq!(
                db8_a.count_open_budget_alerts_raw().unwrap(),
                1,
                "delayed evaluation after cross-connection queued insert must not retire warning"
            );
            // Fresh evaluation at commit time sees imp2 (101 tok) -> warning stays open!
            assert_eq!(
                db8_a
                    .list_usage_budget_alerts(cc_inserted.created_at)
                    .unwrap()
                    .len(),
                1,
                "warning must remain open at fresh clock after cross-connection queued insert"
            );
        }

        // ---------------------------------------------------------------------
        // Case 9 (Review #6/#7 Perf check — Deterministic mid-flight + concurrent chat worker
        // vs evaluate_usage_budgets):
        //   9a. Deterministic mid-flight hook: inject 10 real chat turns strictly between
        //       read-snapshot computation and BEGIN IMMEDIATE validation -> 0 retries, 0 fallbacks!
        //   9b. Multi-threaded race: 50 real chat turns concurrently with 20 evaluations ->
        //       0 retries, 0 fallbacks!
        // ---------------------------------------------------------------------
        let db_arc = std::sync::Arc::new(db);
        let minion = db_arc
            .hire_transaction(|tx| {
                tx.insert_minion(
                    "Sales Rep",
                    "sales",
                    "bramble",
                    "sky",
                    "sales-rep",
                    100,
                    Some("codex"),
                    Some("gpt-5"),
                    Some("full"),
                )
            })
            .unwrap();
        let thread = db_arc.create_thread(&minion.id, "Pipeline").unwrap();

        // 9a: Deterministic mid-flight injection strictly between snapshot and validation.
        db_arc.reset_budget_eval_counters();
        let db_hook = std::sync::Arc::clone(&db_arc);
        let thread_id_hook = thread.id.clone();
        db_arc
            .evaluate_usage_budgets_with_mid_hook(base + 58_000, move || {
                for idx in 0..10 {
                    let (_u, a) = db_hook
                        .begin_turn(
                            &thread_id_hook,
                            &format!("Mid-flight {idx}"),
                            "codex",
                            Some("gpt-5"),
                        )
                        .unwrap();
                    let _ = db_hook
                        .finalize_message(
                            &a.id,
                            &format!("Mid reply {idx}"),
                            None,
                            &[],
                            "completed",
                            Some("codex"),
                            Some("gpt-5"),
                            None,
                        )
                        .unwrap();
                }
            })
            .unwrap();
        assert_eq!(
            db_arc.budget_eval_retry_count(),
            0,
            "deterministic mid-flight chat writes must cause 0 budget evaluation retries"
        );
        assert_eq!(
            db_arc.budget_eval_fallback_count(),
            0,
            "deterministic mid-flight chat writes must cause 0 writer-locked fallbacks"
        );

        // 9b: Multi-threaded concurrent chat worker vs 20 evaluations.
        db_arc.reset_budget_eval_counters();
        let barrier = std::sync::Arc::new(std::sync::Barrier::new(2));
        let db_chat = std::sync::Arc::clone(&db_arc);
        let b_chat = std::sync::Arc::clone(&barrier);
        let thread_id = thread.id.clone();
        let chat_worker = std::thread::spawn(move || {
            b_chat.wait();
            for idx in 0..50 {
                let (_u, a) = db_chat
                    .begin_turn(&thread_id, &format!("Message {idx}"), "codex", Some("gpt-5"))
                    .unwrap();
                let _ = db_chat
                    .finalize_message(
                        &a.id,
                        &format!("Reply {idx}"),
                        None,
                        &[],
                        "completed",
                        Some("codex"),
                        Some("gpt-5"),
                        None,
                    )
                    .unwrap();
            }
        });
        barrier.wait();
        for step in 0..20 {
            db_arc
                .evaluate_usage_budgets(base + 60_000 + step)
                .unwrap();
        }
        chat_worker.join().unwrap();
        assert_eq!(
            db_arc.budget_eval_retry_count(),
            0,
            "concurrent unrelated chat writes must cause 0 budget evaluation retries"
        );
        assert_eq!(
            db_arc.budget_eval_fallback_count(),
            0,
            "concurrent unrelated chat writes must cause 0 writer-locked fallbacks"
        );

        let _ = std::fs::remove_dir_all(&dir);
        let _ = std::fs::remove_dir_all(&dir2);
        let _ = std::fs::remove_dir_all(&dir3);
        let _ = std::fs::remove_dir_all(&dir4);
        let _ = std::fs::remove_dir_all(&dir5);
        let _ = std::fs::remove_dir_all(&dir6);
        let _ = std::fs::remove_dir_all(&dir7);
        let _ = std::fs::remove_dir_all(&dir8);
    }
}
