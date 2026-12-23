use crate::library::{
    archive_minion_library_items_in_tx, check_library_access_for_minion_with_conn,
    cleanup_role_grants_with_conn, commit_library_version_with_conn,
    create_library_folder_with_conn, delete_library_folder_with_conn,
    delete_library_item_with_conn, get_library_item_version_with_conn, get_library_item_with_conn,
    library_item_signatures_with_conn, list_library_access_events_with_conn,
    list_library_folders_with_conn, list_library_item_grants_with_conn,
    list_library_item_versions_with_conn, list_library_items_with_conn,
    list_permitted_knowledge_for_minion_with_conn, mark_missing_library_items_with_conn,
    next_library_version_number_with_conn, record_library_access_event_with_conn,
    rename_library_folder_with_conn, revoke_library_item_access_with_conn,
    set_library_item_access_with_conn, update_library_item_with_conn,
    update_library_version_location_with_conn, upsert_library_item_with_conn,
    workspace_has_knowledge_tools_with_conn, workspace_requires_knowledge_isolation_with_conn,
    KnowledgeAccessDecision, KnowledgeCitation, LibraryAccessEvent, LibraryAccessGrant,
    LibraryFolder, LibraryItem, LibraryItemVersion, LibraryPage, LibraryQuery,
    SetLibraryAccessInput, UpsertLibraryItemInput,
};
use crate::roles::{
    find_builtin_role, is_builtin_role_modified, validate_role_fields, Role, BUILTIN_ROLES,
};
use crate::usage_dashboard::{
    acknowledge_usage_budget_alert_with_conn, apply_budget_eval_plan_with_conn,
    apply_pending_removal_retirements_with_conn, compute_budget_eval_plan_with_conn,
    compute_imported_removal_retirements_with_conn, create_usage_budget_with_conn,
    delete_usage_budget_with_conn, evaluate_usage_budgets_with_conn,
    list_usage_budget_alerts_with_conn, list_usage_budgets_with_conn,
    query_usage_dashboard_with_conn, update_usage_budget_with_conn, BudgetAlert, BudgetEvalGate,
    BudgetEvalSummary, BudgetInput, BudgetPatch, BudgetProgress, PendingRemovalRetirement,
    ResolvedUsageQuery, UsageDashboard, EFFECTIVE_ROW_OVERLAP_SQL,
};
use rusqlite::{params, Connection, OpenFlags, OptionalExtension};
use serde::{Deserialize, Serialize};
use std::collections::hash_map::RandomState;
use std::collections::HashSet;
use std::hash::{BuildHasher, Hasher};
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicU64, Ordering};
use std::sync::Mutex;
use std::time::{Duration, SystemTime, UNIX_EPOCH};

pub const LATEST_SCHEMA_VERSION: u32 = 28;
pub const LOCAL_COMPUTER_ID: &str = "local";
pub const MAX_PINNED_MINIONS: i64 = 3;
pub const PIN_LIMIT_ERROR: &str = "You can pin up to 3 minions. Unpin one first.";
pub const DEFAULT_PERMISSION_LEVEL: &str = "full";
pub const VALID_PERMISSION_LEVELS: &[&str] = &["full", "auto_edits", "ask"];
pub const VALID_PROVIDER_IDS: &[&str] = &["opencode", "claude", "codex", "antigravity"];
pub const VALID_APP_KINDS: &[&str] = &["composio", "mcp_http", "mcp_stdio"];
pub const VALID_APP_ACCESS_MODES: &[&str] = &["read_only", "ask_to_act"];
pub const VALID_BROWSER_ACCESS_MODES: &[&str] = &["off", "read_only", "interactive"];
pub const VALID_WORKFLOW_STEP_KINDS: &[&str] =
    &["navigate", "click", "fill", "select", "press_key", "wait"];
pub const VALID_SCHEDULE_KINDS: &[&str] =
    &["daily", "weekdays", "weekly", "interval_hours", "monthly"];
pub const VALID_DELIVERY_MODES: &[&str] =
    &["briefing_and_chat", "briefing_only", "dedicated_thread"];
pub const VALID_USAGE_SOURCES: &[&str] = &["mbots", "imported"];
pub const VALID_USAGE_COVERAGE: &[&str] = &["measured", "partial", "unknown"];
pub const VALID_ATTEMPT_KINDS: &[&str] = &[
    "chat",
    "chat_failover",
    "delegation",
    "delegation_failover",
    "delegation_synthesis",
    "channel",
    "channel_failover",
    "schedule",
    "schedule_failover",
    "schedule_retry",
    "briefing_digest",
    "architect",
    "outside_cli",
];
pub const VALID_SELECTION_MODES: &[&str] = &["fixed", "auto"];
pub const VALID_FALLBACK_STATES: &[&str] = &[
    "used_backup",
    "used_auto_fallback",
    "blocked_after_action",
];

static ID_COUNTER: AtomicU64 = AtomicU64::new(1);

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct UsageRecord {
    pub id: String,
    pub source: String, // "mbots" | "imported"
    pub dedup_key: Option<String>,
    pub computer_id: String,
    pub provider_id: String,
    pub account_id: Option<String>,
    pub account_name_snapshot: String,
    pub model_id: Option<String>,
    pub attempt_kind: String,
    pub attempt_number: i64,
    pub status: String, // "completed" | "stopped" | "error"
    pub minion_id: Option<String>,
    pub minion_name_snapshot: Option<String>,
    pub thread_id: Option<String>,
    pub channel_id: Option<String>,
    pub automation_run_id: Option<String>,
    pub external_session_id: Option<String>,
    pub uncached_input_tokens: Option<i64>,
    pub cache_read_tokens: Option<i64>,
    pub cache_write_tokens: Option<i64>,
    pub output_tokens: Option<i64>,
    pub reasoning_tokens: Option<i64>,
    pub usage_coverage: String, // "measured" | "partial" | "unknown"
    pub estimated_cost_usd: Option<f64>,
    pub estimated_cache_savings_usd: Option<f64>,
    pub reported_cost_usd: Option<f64>,
    pub pricing_version: Option<String>,
    pub started_at: i64,
    pub completed_at: Option<i64>,
    pub duration_ms: Option<i64>,
    pub created_at: i64,
    #[serde(default)]
    pub selection_mode: Option<String>,
    #[serde(default)]
    pub selection_reason: Option<String>,
    #[serde(default)]
    pub fallback_state: Option<String>,
}

#[derive(Debug, Clone)]
pub struct NewUsageRecord {
    pub source: String,
    pub dedup_key: Option<String>,
    pub computer_id: String,
    pub provider_id: String,
    pub account_id: Option<String>,
    pub account_name_snapshot: String,
    pub model_id: Option<String>,
    pub attempt_kind: String,
    pub attempt_number: i64,
    pub status: String,
    pub minion_id: Option<String>,
    pub minion_name_snapshot: Option<String>,
    pub thread_id: Option<String>,
    pub channel_id: Option<String>,
    pub automation_run_id: Option<String>,
    pub external_session_id: Option<String>,
    pub uncached_input_tokens: Option<i64>,
    pub cache_read_tokens: Option<i64>,
    pub cache_write_tokens: Option<i64>,
    pub output_tokens: Option<i64>,
    pub reasoning_tokens: Option<i64>,
    pub usage_coverage: String,
    pub estimated_cost_usd: Option<f64>,
    pub estimated_cache_savings_usd: Option<f64>,
    pub reported_cost_usd: Option<f64>,
    pub pricing_version: Option<String>,
    pub started_at: i64,
    pub completed_at: Option<i64>,
    pub duration_ms: Option<i64>,
    pub selection_mode: Option<String>,
    pub selection_reason: Option<String>,
    pub fallback_state: Option<String>,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct UsageBucketTotals {
    pub record_count: i64,
    pub session_count: i64,
    pub retry_count: i64,
    pub failover_count: i64,
    pub measured_count: i64,
    pub partial_count: i64,
    pub unknown_count: i64,
    pub uncached_input_tokens: i64,
    pub cache_read_tokens: i64,
    pub cache_write_tokens: i64,
    pub output_tokens: i64,
    pub reasoning_tokens: i64,
    pub estimated_cost_usd: Option<f64>,
    pub estimated_cache_savings_usd: Option<f64>,
    pub reported_cost_usd: Option<f64>,
    pub estimated_cost_count: i64,
    pub reported_cost_count: i64,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ProviderHistoryAccess {
    pub computer_id: String,
    pub account_id: String,
    pub provider_id: String,
    pub account_name: String,
    pub profile_kind: String,
    pub account_enabled: bool,
    pub enabled: bool,
    pub consent_granted_at: Option<i64>,
    pub last_import_at: Option<i64>,
    pub last_import_status: Option<String>,
    pub last_import_note: Option<String>,
    pub last_added_count: i64,
    pub last_skipped_duplicate_count: i64,
    pub last_skipped_overlap_count: i64,
    pub imported_record_count: i64,
    pub mbots_record_count: i64,
    pub updated_at: i64,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ProviderQuotaSnapshot {
    pub id: String,
    pub computer_id: String,
    pub account_id: String,
    pub provider_id: String,
    #[serde(skip_serializing)]
    pub vendor_account_fingerprint: Option<String>,
    pub plan_label: Option<String>,
    pub window_label: String,
    pub used_percent: Option<f64>,
    pub resets_at: Option<i64>,
    pub status: String, // "available" | "unknown" | "error"
    pub note: Option<String>,
    pub captured_at: i64,
}

#[derive(Debug, Clone)]
pub struct NewQuotaSnapshot {
    pub vendor_account_fingerprint: Option<String>,
    pub plan_label: Option<String>,
    pub window_label: String,
    pub used_percent: Option<f64>,
    pub resets_at: Option<i64>,
    pub status: String,
    pub note: Option<String>,
    pub captured_at: i64,
}

#[derive(Debug, Clone, PartialEq)]
pub enum ImportedInsertOutcome {
    Inserted(Box<UsageRecord>),
    Duplicate,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ProviderAccount {
    pub id: String,
    pub computer_id: String,
    pub provider_id: String,
    pub name: String,
    pub profile_kind: String, // "system" | "isolated"
    pub profile_slug: Option<String>,
    pub binary_override: Option<String>,
    pub default_model: Option<String>,
    pub enabled: bool,
    pub auto_eligible: bool,
    pub created_at: i64,
    pub updated_at: i64,
}

#[derive(Debug, Clone, Copy, Default, PartialEq, Eq, Hash, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum ModelSelectionMode {
    #[default]
    Fixed,
    Auto,
}

impl ModelSelectionMode {
    pub fn as_str(&self) -> &'static str {
        match self {
            Self::Fixed => "fixed",
            Self::Auto => "auto",
        }
    }

    pub fn parse_str(raw: &str) -> Option<Self> {
        match raw.trim().to_ascii_lowercase().as_str() {
            "fixed" => Some(Self::Fixed),
            "auto" => Some(Self::Auto),
            _ => None,
        }
    }
}

#[derive(Debug, Clone, Copy, Default, PartialEq, Eq, Hash, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum AutoCostPreference {
    #[default]
    Balanced,
    SaveCost,
    BestQuality,
}

impl AutoCostPreference {
    pub fn as_str(&self) -> &'static str {
        match self {
            Self::Balanced => "balanced",
            Self::SaveCost => "save_cost",
            Self::BestQuality => "best_quality",
        }
    }

    pub fn parse_str(raw: &str) -> Option<Self> {
        match raw.trim().to_ascii_lowercase().as_str() {
            "balanced" => Some(Self::Balanced),
            "save_cost" => Some(Self::SaveCost),
            "best_quality" => Some(Self::BestQuality),
            _ => None,
        }
    }

    pub fn label(&self) -> &'static str {
        match self {
            Self::Balanced => "Balanced",
            Self::SaveCost => "Save cost",
            Self::BestQuality => "Best quality",
        }
    }
}

#[derive(Debug, Clone, Default, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct RoutingAuditMeta {
    pub selection_mode: Option<String>,
    pub selection_reason: Option<String>,
    pub fallback_state: Option<String>,
    pub fallback_reason: Option<String>,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum ReasoningEffort {
    None,
    Low,
    Medium,
    High,
    Xhigh,
    Max,
}

impl ReasoningEffort {
    pub fn as_str(&self) -> &'static str {
        match self {
            Self::None => "none",
            Self::Low => "low",
            Self::Medium => "medium",
            Self::High => "high",
            Self::Xhigh => "xhigh",
            Self::Max => "max",
        }
    }

    pub fn parse_str(raw: &str) -> Option<Self> {
        match raw.trim().to_ascii_lowercase().as_str() {
            "none" => Some(Self::None),
            "low" => Some(Self::Low),
            "medium" => Some(Self::Medium),
            "high" => Some(Self::High),
            "xhigh" => Some(Self::Xhigh),
            "max" => Some(Self::Max),
            _ => None,
        }
    }

    pub fn allowed_for_provider(provider_id: &str) -> &'static [Self] {
        match provider_id {
            "codex" => &[Self::Low, Self::Medium, Self::High, Self::Xhigh],
            "claude" => &[Self::Low, Self::Medium, Self::High, Self::Xhigh, Self::Max],
            "opencode" => &[Self::Low, Self::Medium, Self::High, Self::Xhigh, Self::Max],
            "antigravity" => &[
                Self::None,
                Self::Low,
                Self::Medium,
                Self::High,
                Self::Xhigh,
                Self::Max,
            ],
            _ => &[],
        }
    }
}

#[derive(Debug, Clone, Default, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct BotChoice {
    #[serde(default)]
    pub selection_mode: Option<ModelSelectionMode>,
    pub account_id: Option<String>,
    pub model_id: Option<String>,
    pub reasoning_effort: Option<ReasoningEffort>,
}

fn default_computer_assignment_mode() -> String {
    "pinned".to_string()
}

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
    pub manager_id: Option<String>,
    pub model_selection_mode: ModelSelectionMode,
    pub provider_id: Option<String>,
    pub provider_account_id: Option<String>,
    pub model_id: Option<String>,
    pub reasoning_effort: Option<ReasoningEffort>,
    pub backup_provider_id: Option<String>,
    pub backup_provider_account_id: Option<String>,
    pub backup_model_id: Option<String>,
    pub permission_level: String,
    #[serde(default = "default_computer_assignment_mode")]
    pub computer_assignment_mode: String,
    #[serde(default)]
    pub assigned_computer_id: Option<String>,
    #[serde(default)]
    pub remote_account_id: Option<String>,
    pub last_message_preview: Option<String>,
    pub last_message_at: Option<i64>,
    pub created_at: i64,
    pub updated_at: i64,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Thread {
    pub id: String,
    pub minion_id: String,
    pub title: String,
    pub is_main: bool,
    pub cli_provider: Option<String>,
    pub cli_account_id: Option<String>,
    pub cli_session_id: Option<String>,
    pub message_count: i64,
    pub created_at: i64,
    pub updated_at: i64,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ToolEvent {
    pub id: String,
    pub name: String,
    pub summary: String,
    pub status: String,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ChatMessage {
    pub id: String,
    pub thread_id: String,
    pub role: String,
    pub content: String,
    pub thinking: Option<String>,
    pub tool_events: Vec<ToolEvent>,
    pub status: String,
    pub provider_id: Option<String>,
    pub model_id: Option<String>,
    pub error_text: Option<String>,
    pub created_at: i64,
    pub completed_at: Option<i64>,
    #[serde(default)]
    pub selection_mode: Option<String>,
    #[serde(default)]
    pub selection_reason: Option<String>,
    #[serde(default)]
    pub fallback_state: Option<String>,
    #[serde(default)]
    pub fallback_reason: Option<String>,
    #[serde(default)]
    pub knowledge_citations: Vec<KnowledgeCitation>,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct MessagePage {
    pub messages: Vec<ChatMessage>,
    pub has_more: bool,
    pub next_before_id: Option<String>,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct DelegationRecord {
    pub id: String,
    pub parent_thread_id: String,
    pub parent_message_id: String,
    pub from_minion_id: Option<String>,
    pub to_minion_id: Option<String>,
    pub to_minion_name: String,
    pub to_role_name: String,
    pub to_character_id: String,
    pub to_palette_id: String,
    pub task: String,
    pub result: String,
    pub thinking: Option<String>,
    pub status: String,
    pub provider_id: Option<String>,
    pub model_id: Option<String>,
    pub error_text: Option<String>,
    pub depth: i64,
    pub created_at: i64,
    pub completed_at: Option<i64>,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Channel {
    pub id: String,
    pub name: String,
    pub description: String,
    pub member_ids: Vec<String>,
    pub last_message_preview: Option<String>,
    pub last_message_at: Option<i64>,
    pub created_at: i64,
    pub updated_at: i64,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ChannelMessage {
    pub id: String,
    pub channel_id: String,
    pub sender_type: String,
    pub sender_minion_id: Option<String>,
    pub sender_name: String,
    pub sender_role_name: Option<String>,
    pub sender_character_id: Option<String>,
    pub sender_palette_id: Option<String>,
    pub handoff_from_minion_id: Option<String>,
    pub handoff_from_name: Option<String>,
    pub content: String,
    pub thinking: Option<String>,
    pub tool_events: Vec<ToolEvent>,
    pub status: String,
    pub provider_id: Option<String>,
    pub model_id: Option<String>,
    pub error_text: Option<String>,
    pub created_at: i64,
    pub completed_at: Option<i64>,
    #[serde(default)]
    pub selection_mode: Option<String>,
    #[serde(default)]
    pub selection_reason: Option<String>,
    #[serde(default)]
    pub fallback_state: Option<String>,
    #[serde(default)]
    pub fallback_reason: Option<String>,
    #[serde(default)]
    pub knowledge_citations: Vec<KnowledgeCitation>,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ChannelMessagePage {
    pub messages: Vec<ChannelMessage>,
    pub has_more: bool,
    pub next_before_id: Option<String>,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct AppToolSummary {
    pub name: String,
    pub title: String,
    pub description: String,
    pub risk_level: String, // "read" | "write" | "send" | "money"
    #[serde(default)]
    pub input_schema: serde_json::Value,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ConnectedApp {
    pub id: String,
    pub kind: String, // "composio" | "mcp_http" | "mcp_stdio"
    pub slug: String,
    pub name: String,
    pub category: String,
    pub icon_key: String,
    pub status: String, // "connected" | "needs_auth" | "error" | "disabled"
    pub config_json: String,
    pub tools: Vec<AppToolSummary>,
    pub last_tested_at: Option<i64>,
    pub last_error: Option<String>,
    pub created_at: i64,
    pub updated_at: i64,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct MinionAppPermission {
    pub minion_id: String,
    pub app_id: String,
    pub access_mode: String, // "read_only" | "ask_to_act"
    pub updated_at: i64,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ApprovalSummaryField {
    pub label: String,
    pub value: String,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ActionApproval {
    pub id: String,
    pub thread_id: Option<String>,
    pub channel_id: Option<String>,
    pub message_id: Option<String>,
    pub minion_id: Option<String>,
    pub minion_name: String,
    pub minion_role_name: String,
    pub minion_character_id: String,
    pub minion_palette_id: String,
    pub app_id: Option<String>,
    pub app_name: String,
    pub app_icon_key: String,
    pub tool_name: String,
    pub action_title: String,
    pub risk_level: String, // "send" | "money" | "write"
    pub summary_fields: Vec<ApprovalSummaryField>,
    pub arguments_json: String,
    pub status: String, // "pending" | "approved" | "running" | "completed" | "declined" | "cancelled" | "error"
    pub decision_note: Option<String>,
    pub result_summary: Option<String>,
    pub created_at: i64,
    pub decided_at: Option<i64>,
    pub completed_at: Option<i64>,
}

#[derive(Debug, Clone)]
pub struct NewActionApproval {
    pub thread_id: Option<String>,
    pub channel_id: Option<String>,
    pub message_id: Option<String>,
    pub minion_id: Option<String>,
    pub minion_name: String,
    pub minion_role_name: String,
    pub minion_character_id: String,
    pub minion_palette_id: String,
    pub app_id: Option<String>,
    pub app_name: String,
    pub app_icon_key: String,
    pub tool_name: String,
    pub action_title: String,
    pub risk_level: String,
    pub summary_fields: Vec<ApprovalSummaryField>,
    pub arguments_json: String,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct MinionBrowserSettings {
    pub minion_id: String,
    pub access_mode: String, // "off" | "read_only" | "interactive"
    pub headless: bool,
    pub start_url: String,
    pub updated_at: i64,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct BrowserWorkflowStep {
    pub id: String,
    pub kind: String, // "navigate" | "click" | "fill" | "select" | "press_key" | "wait"
    pub label: String,
    #[serde(default)]
    pub url: Option<String>,
    #[serde(default)]
    pub selector: Option<String>,
    #[serde(default)]
    pub role: Option<String>,
    #[serde(default)]
    pub target_name: Option<String>,
    #[serde(default)]
    pub value: Option<String>,
    #[serde(default)]
    pub key: Option<String>,
    #[serde(default)]
    pub sensitive: bool,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct BrowserWorkflow {
    pub id: String,
    pub minion_id: String,
    pub name: String,
    pub description: String,
    pub start_url: String,
    pub steps: Vec<BrowserWorkflowStep>,
    pub last_run_at: Option<i64>,
    pub created_at: i64,
    pub updated_at: i64,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct FinishCheckConfig {
    #[serde(default = "default_true")]
    pub require_non_empty: bool,
    #[serde(default)]
    pub required_terms: Vec<String>,
    #[serde(default)]
    pub check_instructions: String,
    #[serde(default = "default_one")]
    pub max_retries: u8,
}

fn default_true() -> bool {
    true
}

fn default_one() -> u8 {
    1
}

impl Default for FinishCheckConfig {
    fn default() -> Self {
        Self {
            require_non_empty: true,
            required_terms: Vec::new(),
            check_instructions: String::new(),
            max_retries: 1,
        }
    }
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Automation {
    pub id: String,
    pub minion_id: String,
    pub name: String,
    pub prompt: String,
    pub workflow_id: Option<String>,
    pub schedule_kind: String, // "daily" | "weekdays" | "weekly" | "interval_hours" | "monthly"
    pub schedule_time: String, // "HH:MM" local wall-clock
    pub schedule_days: Vec<u8>,
    pub interval_hours: u32,
    pub enabled: bool,
    pub catch_up_missed: bool,
    pub delivery_mode: String, // "briefing_and_chat" | "briefing_only" | "dedicated_thread"
    pub finish_check: FinishCheckConfig,
    pub next_run_at: Option<i64>,
    pub last_run_at: Option<i64>,
    pub last_status: Option<String>,
    pub created_at: i64,
    pub updated_at: i64,
}

#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct SaveAutomationInput {
    pub id: Option<String>,
    pub minion_id: String,
    pub name: String,
    pub prompt: String,
    pub workflow_id: Option<String>,
    pub schedule_kind: String,
    pub schedule_time: Option<String>,
    pub schedule_days: Option<Vec<u8>>,
    pub interval_hours: Option<u32>,
    pub enabled: Option<bool>,
    pub catch_up_missed: Option<bool>,
    pub delivery_mode: Option<String>,
    pub finish_check: Option<FinishCheckConfig>,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct AutomationRun {
    pub id: String,
    pub automation_id: Option<String>,
    pub minion_id: Option<String>,
    pub minion_name: String,
    pub minion_role_name: String,
    pub minion_character_id: String,
    pub minion_palette_id: String,
    pub automation_name: String,
    pub trigger_kind: String, // "scheduled" | "manual" | "catch_up" | "briefing"
    pub status: String,       // "running" | "completed" | "needs_approval" | "failed" | "stopped"
    pub provider_id: Option<String>,
    pub model_id: Option<String>,
    pub used_backup_model: bool,
    pub backup_reason: Option<String>,
    pub finish_check_passed: Option<bool>,
    pub finish_check_summary: Option<String>,
    pub retry_count: u8,
    pub summary_markdown: String,
    pub thread_id: Option<String>,
    pub message_id: Option<String>,
    pub error_text: Option<String>,
    pub acknowledged_at: Option<i64>,
    pub started_at: i64,
    pub completed_at: Option<i64>,
    #[serde(default)]
    pub selection_mode: Option<String>,
    #[serde(default)]
    pub selection_reason: Option<String>,
    #[serde(default)]
    pub fallback_state: Option<String>,
    #[serde(default)]
    pub fallback_reason: Option<String>,
    #[serde(default)]
    pub knowledge_citations: Vec<KnowledgeCitation>,
    #[serde(default)]
    pub occurrence_key: Option<String>,
    #[serde(default)]
    pub scheduled_for_at: Option<i64>,
}

pub fn format_occurrence_key(automation_id: &str, scheduled_for_at: i64) -> String {
    format!("auto:{automation_id}:{scheduled_for_at}")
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
    if name.chars().any(char::is_control) {
        return Err("Keep the minion name on one line.".into());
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

pub fn validate_permission_level(level: &str) -> Result<String, String> {
    let clean = level.trim();
    if VALID_PERMISSION_LEVELS.contains(&clean) {
        Ok(clean.to_string())
    } else {
        Err(format!(
            "Unsupported permission level '{clean}'. Expected full, auto_edits, or ask."
        ))
    }
}

pub fn system_account_id(provider_id: &str) -> String {
    format!("sys-{}", provider_id.trim())
}

pub fn system_account_default_name(provider_id: &str) -> &'static str {
    match provider_id {
        "codex" => "Codex (System)",
        "claude" => "Claude Code (System)",
        "opencode" => "OpenCode (System)",
        "antigravity" => "Antigravity (System)",
        _ => "System account",
    }
}

pub fn validate_provider_id(provider: &str) -> Result<String, String> {
    let clean = provider.trim();
    if VALID_PROVIDER_IDS.contains(&clean) {
        Ok(clean.to_string())
    } else {
        Err(format!("Unsupported AI provider '{clean}'."))
    }
}

pub fn validate_computer_id(computer_id: &str) -> Result<String, String> {
    let clean = computer_id.trim();
    if clean.is_empty() || clean.len() > 64 {
        return Err("Enter a valid computer identifier.".to_string());
    }
    if !clean
        .chars()
        .all(|c| c.is_ascii_alphanumeric() || c == '-' || c == '_')
    {
        return Err("Enter a valid computer identifier.".to_string());
    }
    Ok(clean.to_string())
}

pub fn validate_account_name(name: &str) -> Result<String, String> {
    let clean = name.trim();
    if clean.is_empty() {
        return Err("Account name is required.".to_string());
    }
    if clean.chars().any(char::is_control) {
        return Err("Keep the account name on one line.".to_string());
    }
    if clean.chars().count() > 48 {
        return Err("Account name must be 48 characters or fewer.".to_string());
    }
    Ok(clean.to_string())
}

pub fn validate_profile_slug(slug: &str) -> Result<String, String> {
    let clean = slug.trim().to_ascii_lowercase();
    if clean.is_empty() || clean.len() > 48 {
        return Err("Invalid account profile identifier.".to_string());
    }
    if !clean
        .chars()
        .all(|c| c.is_ascii_lowercase() || c.is_ascii_digit() || c == '-' || c == '_')
        || !clean
            .chars()
            .next()
            .is_some_and(|c| c.is_ascii_alphanumeric())
        || !clean
            .chars()
            .last()
            .is_some_and(|c| c.is_ascii_alphanumeric())
    {
        return Err("Invalid account profile identifier.".to_string());
    }
    Ok(clean)
}

fn slugify_account_name(name: &str, unique_id: &str) -> String {
    let mut base = String::new();
    let mut prev_dash = false;
    for ch in name.chars() {
        if ch.is_ascii_alphanumeric() {
            base.push(ch.to_ascii_lowercase());
            prev_dash = false;
        } else if !prev_dash && !base.is_empty() {
            base.push('-');
            prev_dash = true;
        }
        if base.len() >= 24 {
            break;
        }
    }
    let trimmed = base.trim_matches('-');
    let short_id = &unique_id[..unique_id.len().min(8)];
    if trimmed.is_empty() {
        format!("acct-{short_id}")
    } else {
        format!("{trimmed}-{short_id}")
    }
}

pub fn validate_optional_binary_override(path: Option<&str>) -> Result<Option<String>, String> {
    match path.map(str::trim).filter(|s| !s.is_empty()) {
        None => Ok(None),
        Some(raw) => {
            if raw.len() > 512 {
                return Err("Custom program path is too long.".to_string());
            }
            if raw.chars().any(char::is_control)
                || raw.starts_with('-')
                || raw
                    .chars()
                    .any(|c| matches!(c, ';' | '|' | '&' | '`' | '$' | '<' | '>' | '"' | '\''))
            {
                return Err(
                    "Enter an absolute path to the CLI binary without shell characters."
                        .to_string(),
                );
            }
            let p = Path::new(raw);
            if !p.is_absolute() {
                return Err("Custom CLI path must be an absolute file path.".to_string());
            }
            if p.components()
                .any(|c| matches!(c, std::path::Component::ParentDir))
            {
                return Err("Custom CLI path cannot contain '..' segments.".to_string());
            }
            Ok(Some(raw.to_string()))
        }
    }
}

pub fn validate_optional_provider(provider: Option<&str>) -> Result<Option<String>, String> {
    match provider.map(str::trim).filter(|s| !s.is_empty()) {
        None => Ok(None),
        Some(id) if VALID_PROVIDER_IDS.contains(&id) => Ok(Some(id.to_string())),
        Some(other) => Err(format!("Unsupported AI provider '{other}'.")),
    }
}

pub fn validate_optional_model(model: Option<&str>) -> Result<Option<String>, String> {
    match model.map(str::trim).filter(|s| !s.is_empty()) {
        None => Ok(None),
        Some(m)
            if m.starts_with('-')
                || !m
                    .chars()
                    .all(|c| c.is_ascii_alphanumeric() || "._:/@+#-".contains(c)) =>
        {
            Err("Enter a valid model name.".to_string())
        }
        Some(m) if m.len() <= 120 => Ok(Some(m.to_string())),
        Some(_) => Err("Model name must be 120 characters or fewer.".to_string()),
    }
}

pub fn validate_opencode_model_syntax(model: &str) -> Result<(), String> {
    if model.chars().any(char::is_control) || model.len() > 120 {
        return Err("Enter a valid OpenCode model name.".to_string());
    }
    let hash_count = model.matches('#').count();
    if hash_count > 1 {
        return Err("OpenCode model name cannot contain more than one '#' variant separator.".to_string());
    }
    if let Some((base, variant)) = model.split_once('#') {
        if base.is_empty() || variant.is_empty() || base.starts_with('-') || variant.starts_with('-') {
            return Err("OpenCode model variant must include both a base model and a valid variant name.".to_string());
        }
    }
    Ok(())
}

fn provider_label_for_error(provider_id: &str) -> &'static str {
    match provider_id {
        "codex" => "Codex",
        "claude" => "Claude Code",
        "opencode" => "OpenCode",
        "antigravity" => "Antigravity",
        _ => "this provider",
    }
}

#[derive(Debug, Clone, Default, PartialEq, Eq)]
pub struct ValidatedPrimaryChoice {
    pub selection_mode: ModelSelectionMode,
    pub provider_id: Option<String>,
    pub account_id: Option<String>,
    pub model_id: Option<String>,
    pub reasoning_effort: Option<ReasoningEffort>,
}

pub fn validate_primary_choice_with_conn(
    conn: &Connection,
    selection_mode: ModelSelectionMode,
    account_id: Option<&str>,
    model_id: Option<&str>,
    reasoning_effort: Option<ReasoningEffort>,
) -> Result<ValidatedPrimaryChoice, String> {
    if selection_mode == ModelSelectionMode::Auto {
        if reasoning_effort.is_some() {
            return Err(
                "Auto chooses model and effort automatically. Pin a specific AI account to customise effort."
                    .to_string(),
            );
        }
        return Ok(ValidatedPrimaryChoice {
            selection_mode: ModelSelectionMode::Auto,
            provider_id: None,
            account_id: None,
            model_id: None,
            reasoning_effort: None,
        });
    }
    let clean_model = validate_optional_model(model_id)?;
    let trimmed_account = account_id.map(str::trim).filter(|s| !s.is_empty());
    let Some(aid) = trimmed_account else {
        if reasoning_effort.is_some() {
            return Err(
                "Pin a specific AI account to customise effort. App default always uses Default effort."
                    .to_string(),
            );
        }
        return Ok(ValidatedPrimaryChoice {
            selection_mode: ModelSelectionMode::Fixed,
            provider_id: None,
            account_id: None,
            model_id: clean_model,
            reasoning_effort: None,
        });
    };

    let acct = get_provider_account_with_conn(conn, aid)?;
    if !acct.enabled {
        return Err(format!(
            "'{}' is disabled. Re-enable it in AI Providers before assigning it.",
            acct.name
        ));
    }
    if acct.provider_id == "opencode" {
        if let Some(ref m) = clean_model {
            validate_opencode_model_syntax(m)?;
        }
    }
    if let Some(effort) = reasoning_effort {
        if !ReasoningEffort::allowed_for_provider(&acct.provider_id).contains(&effort) {
            return Err(format!(
                "Effort '{}' is not supported by {}.",
                effort.as_str(),
                provider_label_for_error(&acct.provider_id)
            ));
        }
        if acct.provider_id == "opencode" {
            let Some(ref base) = clean_model else {
                return Err(
                    "Choose a specific OpenCode model before setting an effort override."
                        .to_string(),
                );
            };
            if base.contains('#') {
                return Err(
                    "This OpenCode model already specifies an explicit variant. Keep Effort on Default or choose the base model."
                        .to_string(),
                );
            }
            if base.len() + 1 + effort.as_str().len() > 120 {
                return Err(
                    "Composed OpenCode model and variant exceeds the 120-character limit."
                        .to_string(),
                );
            }
            crate::cli::validate_opencode_effort_for_save(
                &acct.id,
                acct.binary_override.as_deref(),
                None,
                base,
                effort,
            )?;
        }
    }
    Ok(ValidatedPrimaryChoice {
        selection_mode: ModelSelectionMode::Fixed,
        provider_id: Some(acct.provider_id),
        account_id: Some(acct.id),
        model_id: clean_model,
        reasoning_effort,
    })
}

pub fn validate_thread_title(title: &str) -> Result<String, String> {
    let trimmed = title.trim();
    if trimmed.is_empty() {
        return Err("Thread title is required.".to_string());
    }
    if trimmed.chars().any(char::is_control) {
        return Err("Keep the thread title on one line.".into());
    }
    if trimmed.chars().count() > 80 {
        return Err("Thread title must be 80 characters or fewer.".to_string());
    }
    Ok(trimmed.to_string())
}

pub fn validate_channel_name(name: &str) -> Result<String, String> {
    let clean = crate::team::strip_delegation_blocks(name);
    let trimmed = clean.trim_start_matches('#').trim();
    if trimmed.is_empty() {
        return Err("Channel name is required.".to_string());
    }
    if trimmed.chars().any(char::is_control) {
        return Err("Keep the channel name on one line.".to_string());
    }
    if trimmed.chars().count() > 60 {
        return Err("Channel name must be 60 characters or fewer.".to_string());
    }
    Ok(trimmed.to_string())
}

pub fn validate_channel_description(desc: &str) -> Result<String, String> {
    let cleaned = crate::team::strip_delegation_blocks(desc)
        .lines()
        .map(str::trim)
        .filter(|l| !l.is_empty())
        .collect::<Vec<_>>()
        .join(" ");
    if cleaned.chars().count() > 240 {
        return Err("Channel topic must be 240 characters or fewer.".to_string());
    }
    Ok(cleaned)
}

pub fn preview_snippet(text: &str) -> String {
    let cleaned = text
        .replace("**", "")
        .replace("__", "")
        .replace('`', "")
        .replace("### ", "")
        .replace("## ", "")
        .replace("# ", "");
    let collapsed = cleaned.split_whitespace().collect::<Vec<_>>().join(" ");
    if collapsed.chars().count() <= 120 {
        collapsed
    } else {
        let head: String = collapsed.chars().take(119).collect();
        let preview = head
            .rsplit_once(' ')
            .map_or(head.as_str(), |(prefix, _)| prefix);
        format!("{preview}…")
    }
}

pub struct Database {
    conn: Mutex<Connection>,
    path: Option<PathBuf>,
    budget_gate: BudgetEvalGate,
    usage_write_rev: AtomicU64,
    #[cfg(test)]
    budget_eval_retry_count: AtomicU64,
    #[cfg(test)]
    budget_eval_fallback_count: AtomicU64,
}

pub(crate) struct HireTransaction<'a>(&'a Connection);

impl HireTransaction<'_> {
    pub fn get_role(&self, id: &str) -> Result<Role, String> {
        get_role_with_conn(self.0, id)
    }

    pub fn list_roles(&self) -> Result<Vec<Role>, String> {
        let conn = self.0;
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

    pub fn create_role(
        &self,
        name: &str,
        purpose: &str,
        instructions: &str,
        tone: &str,
    ) -> Result<Role, String> {
        let (name, purpose, instructions, tone) =
            validate_role_fields(name, purpose, instructions, tone)?;
        let conn = self.0;
        let now = now_unix_ms();
        let id = generate_id();
        let next_sort: i64 = conn
            .query_row("SELECT COALESCE(MAX(sort), 0) + 1 FROM roles", [], |row| {
                row.get(0)
            })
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

    pub fn list_minions(&self) -> Result<Vec<Minion>, String> {
        let conn = self.0;
        let mut stmt = conn
            .prepare(
                "SELECT id, name, role_id, character_id, palette_id, folder, pinned_at,
                        manager_id, provider_id, provider_account_id, model_id,
                        backup_provider_id, backup_provider_account_id, backup_model_id,
                        permission_level, last_message_preview, last_message_at, created_at, updated_at,
                        reasoning_effort, model_selection_mode, assigned_computer_id, remote_account_id,
                        computer_assignment_mode
                 FROM minions
                 ORDER BY COALESCE(last_message_at, created_at) DESC, created_at DESC, rowid DESC",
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

    pub fn next_minion_created_at(&self) -> Result<i64, String> {
        let conn = self.0;
        let max_created_at: i64 = conn
            .query_row(
                "SELECT COALESCE(MAX(created_at), 0) FROM minions",
                [],
                |row| row.get(0),
            )
            .map_err(|e| format!("Failed to read minion timestamps: {e}"))?;
        Ok(now_unix_ms().max(max_created_at.checked_add(1).ok_or("Invalid creation time.")?))
    }

    pub fn list_minion_folders(&self) -> Result<HashSet<String>, String> {
        let conn = self.0;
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

    #[cfg(test)]
    #[allow(clippy::too_many_arguments)]
    pub fn insert_minion(
        &self,
        name: &str,
        role_id: &str,
        character_id: &str,
        palette_id: &str,
        folder: &str,
        created_at: i64,
        provider_id: Option<&str>,
        model_id: Option<&str>,
        permission_level: Option<&str>,
    ) -> Result<Minion, String> {
        let clean_provider = validate_optional_provider(provider_id)?;
        let account_id = clean_provider.as_deref().map(system_account_id);
        let choice = if account_id.is_some() || model_id.is_some() {
            Some(BotChoice {
                selection_mode: Some(ModelSelectionMode::Fixed),
                account_id,
                model_id: model_id.map(str::to_string),
                reasoning_effort: None,
            })
        } else {
            None
        };
        self.insert_minion_with_choice(
            name,
            role_id,
            character_id,
            palette_id,
            folder,
            created_at,
            choice.as_ref(),
            permission_level,
        )
    }

    #[allow(clippy::too_many_arguments)]
    pub fn insert_minion_with_choice(
        &self,
        name: &str,
        role_id: &str,
        character_id: &str,
        palette_id: &str,
        folder: &str,
        created_at: i64,
        choice: Option<&BotChoice>,
        permission_level: Option<&str>,
    ) -> Result<Minion, String> {
        let (name, character_id, palette_id) =
            validate_minion_fields(name, character_id, palette_id)?;
        let clean_permission = match permission_level {
            Some(lvl) => validate_permission_level(lvl)?,
            None => DEFAULT_PERMISSION_LEVEL.to_string(),
        };

        let conn = self.0;
        // Ensure role exists
        let _ = get_role_with_conn(conn, role_id)?;

        let validated = match choice {
            Some(c) => validate_primary_choice_with_conn(
                conn,
                c.selection_mode.unwrap_or(ModelSelectionMode::Fixed),
                c.account_id.as_deref(),
                c.model_id.as_deref(),
                c.reasoning_effort,
            )?,
            None => ValidatedPrimaryChoice::default(),
        };
        let ValidatedPrimaryChoice {
            selection_mode: clean_mode,
            provider_id: clean_provider,
            account_id: clean_provider_account,
            model_id: clean_model,
            reasoning_effort: clean_effort,
        } = validated;

        let id = generate_id();
        let main_thread_id = generate_id();
        let effort_str = clean_effort.map(|e| e.as_str());
        let mode_str = clean_mode.as_str();
        conn.execute(
            "INSERT INTO minions (id, name, role_id, character_id, palette_id, folder, pinned_at,
                                  manager_id, model_selection_mode, provider_id, provider_account_id, model_id, reasoning_effort,
                                  permission_level, last_message_preview, last_message_at, created_at, updated_at)
             VALUES (?1, ?2, ?3, ?4, ?5, ?6, NULL, NULL, ?7, ?8, ?9, ?10, ?11, ?12, NULL, NULL, ?13, ?13)",
            params![
                id,
                name,
                role_id,
                character_id,
                palette_id,
                folder,
                mode_str,
                clean_provider,
                clean_provider_account,
                clean_model,
                effort_str,
                clean_permission,
                created_at
            ],
        )
        .map_err(|e| format!("Failed to save minion: {e}"))?;

        conn.execute(
            "INSERT INTO threads (id, minion_id, title, is_main, cli_provider, cli_account_id, cli_session_id, created_at, updated_at)
             VALUES (?1, ?2, 'Main chat', 1, NULL, NULL, NULL, ?3, ?3)",
            params![main_thread_id, id, created_at],
        )
        .map_err(|e| format!("Failed to create main chat thread: {e}"))?;

        Ok(Minion {
            id,
            name,
            role_id: role_id.to_string(),
            character_id,
            palette_id,
            folder: folder.to_string(),
            pinned_at: None,
            manager_id: None,
            model_selection_mode: clean_mode,
            provider_id: clean_provider,
            provider_account_id: clean_provider_account,
            model_id: clean_model,
            reasoning_effort: clean_effort,
            backup_provider_id: None,
            backup_provider_account_id: None,
            backup_model_id: None,
            permission_level: clean_permission,
            computer_assignment_mode: "pinned".to_string(),
            assigned_computer_id: None,
            remote_account_id: None,
            last_message_preview: None,
            last_message_at: None,
            created_at,
            updated_at: created_at,
        })
    }

    pub fn set_minion_pinned(&self, id: &str, pinned: bool) -> Result<Minion, String> {
        let conn = self.0;
        let existing = get_minion_with_conn(conn, id)?;
        let now = now_unix_ms();

        let next_pinned_at = if pinned {
            if existing.pinned_at.is_some() {
                return Ok(existing);
            }
            let (pinned_count, max_pinned_at): (i64, i64) = conn
                .query_row(
                    "SELECT COUNT(*), COALESCE(MAX(pinned_at), 0) FROM minions WHERE pinned_at IS NOT NULL",
                    [],
                    |row| Ok((row.get(0)?, row.get(1)?)),
                )
                .map_err(|e| format!("Failed to count pinned minions: {e}"))?;
            if pinned_count >= MAX_PINNED_MINIONS {
                return Err(PIN_LIMIT_ERROR.to_string());
            }
            Some(now.max(max_pinned_at.checked_add(1).ok_or("Invalid pin time.")?))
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

    pub fn set_minion_manager(
        &self,
        minion_id: &str,
        manager_id: Option<&str>,
    ) -> Result<Minion, String> {
        let conn = self.0;
        let existing = get_minion_with_conn(conn, minion_id)?;
        let clean_manager = manager_id
            .map(str::trim)
            .filter(|s| !s.is_empty())
            .map(str::to_string);

        if let Some(ref mgr_id) = clean_manager {
            if mgr_id == minion_id {
                return Err("A minion cannot report to itself.".to_string());
            }
            let mut cursor = Some(get_minion_with_conn(conn, mgr_id)?);
            let mut visited = HashSet::new();
            visited.insert(minion_id.to_string());
            while let Some(node) = cursor {
                if !visited.insert(node.id.clone()) {
                    return Err(
                        "That would create a circular reporting loop. Pick a different manager."
                            .to_string(),
                    );
                }
                cursor = match node.manager_id {
                    Some(ref next_id) => Some(get_minion_with_conn(conn, next_id)?),
                    None => None,
                };
            }
        }

        let now = now_unix_ms();
        conn.execute(
            "UPDATE minions SET manager_id = ?1, updated_at = ?2 WHERE id = ?3",
            params![clean_manager, now, minion_id],
        )
        .map_err(|e| format!("Failed to update reporting line: {e}"))?;

        Ok(Minion {
            manager_id: clean_manager,
            updated_at: now,
            ..existing
        })
    }

    pub fn create_channel(
        &self,
        name: &str,
        description: &str,
        member_ids: &[String],
    ) -> Result<Channel, String> {
        let clean_name = validate_channel_name(name)?;
        let clean_desc = validate_channel_description(description)?;
        let conn = self.0;

        let mut deduped_members = Vec::new();
        let mut seen = HashSet::new();
        for raw_id in member_ids {
            let clean = raw_id.trim();
            if clean.is_empty() || !seen.insert(clean.to_string()) {
                continue;
            }
            let _ = get_minion_with_conn(conn, clean)?;
            deduped_members.push(clean.to_string());
        }
        if deduped_members.is_empty() {
            return Err("Add at least one minion to the channel.".to_string());
        }

        let id = generate_id();
        let now = now_unix_ms();
        conn.execute(
            "INSERT INTO channels (id, name, description, last_message_preview, last_message_at, created_at, updated_at)
             VALUES (?1, ?2, ?3, NULL, NULL, ?4, ?4)",
            params![id, clean_name, clean_desc, now],
        )
        .map_err(|e| format!("Failed to create channel: {e}"))?;

        for (idx, mid) in deduped_members.iter().enumerate() {
            conn.execute(
                "INSERT INTO channel_members (channel_id, minion_id, added_at)
                 VALUES (?1, ?2, ?3)",
                params![id, mid, now + idx as i64],
            )
            .map_err(|e| format!("Failed to add teammate to channel: {e}"))?;
        }

        Ok(Channel {
            id,
            name: clean_name,
            description: clean_desc,
            member_ids: deduped_members,
            last_message_preview: None,
            last_message_at: None,
            created_at: now,
            updated_at: now,
        })
    }
}

impl Database {
    // Serialize allocation, role checks and pin limits across windows and processes.
    pub(crate) fn hire_transaction<T>(
        &self,
        work: impl FnOnce(&HireTransaction<'_>) -> Result<T, String>,
    ) -> Result<T, String> {
        let mut conn = self.lock_conn()?;
        let tx = conn.transaction_with_behavior(rusqlite::TransactionBehavior::Immediate)
            .map_err(|e| format!("Cannot begin hire: {e}"))?;
        let result = work(&HireTransaction(&tx))?;
        tx.commit().map_err(|e| format!("Cannot save hire: {e}"))?;
        self.bump_usage_write_rev();
        Ok(result)
    }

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
            path: Some(path.to_path_buf()),
            budget_gate: BudgetEvalGate::default(),
            usage_write_rev: AtomicU64::new(0),
            #[cfg(test)]
            budget_eval_retry_count: AtomicU64::new(0),
            #[cfg(test)]
            budget_eval_fallback_count: AtomicU64::new(0),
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
            path: None,
            budget_gate: BudgetEvalGate::default(),
            usage_write_rev: AtomicU64::new(0),
            budget_eval_retry_count: AtomicU64::new(0),
            budget_eval_fallback_count: AtomicU64::new(0),
        })
    }

    #[cfg(test)]
    pub(crate) fn budget_eval_retry_count(&self) -> u64 {
        self.budget_eval_retry_count.load(Ordering::Acquire)
    }

    #[cfg(test)]
    pub(crate) fn budget_eval_fallback_count(&self) -> u64 {
        self.budget_eval_fallback_count.load(Ordering::Acquire)
    }

    #[cfg(test)]
    pub(crate) fn reset_budget_eval_counters(&self) {
        self.budget_eval_retry_count.store(0, Ordering::Release);
        self.budget_eval_fallback_count.store(0, Ordering::Release);
    }

    fn bump_usage_write_rev(&self) {
        self.usage_write_rev.fetch_add(1, Ordering::AcqRel);
    }

    pub(crate) fn budget_gate(&self) -> &BudgetEvalGate {
        &self.budget_gate
    }

    pub(crate) fn generate_prefixed_id(prefix: &str) -> String {
        format!("{prefix}-{}", generate_id())
    }

    pub(crate) fn with_read_conn<T, F>(&self, work: F) -> Result<T, String>
    where
        F: FnOnce(&Connection) -> Result<T, String>,
    {
        if let Some(ref db_path) = self.path {
            let conn = Connection::open_with_flags(
                db_path,
                OpenFlags::SQLITE_OPEN_READ_ONLY | OpenFlags::SQLITE_OPEN_NO_MUTEX,
            )
            .map_err(|_| "Usage database could not be opened.".to_string())?;
            let _ = conn.busy_timeout(Duration::from_secs(5));
            let _ = conn.execute_batch("PRAGMA query_only = ON; PRAGMA foreign_keys = ON;");
            let _ = conn.execute_batch("BEGIN DEFERRED");
            let res = work(&conn);
            let _ = conn.execute_batch("ROLLBACK");
            return res;
        }
        let conn = self.lock_conn()?;
        work(&conn)
    }

    #[cfg(test)]
    pub(crate) fn with_write_conn<T, F>(&self, work: F) -> Result<T, String>
    where
        F: FnOnce(&mut Connection) -> Result<T, String>,
    {
        let mut conn = self.lock_conn()?;
        let res = work(&mut conn);
        self.bump_usage_write_rev();
        res
    }

    #[cfg(test)]
    pub fn count_open_budget_alerts_raw(&self) -> Result<i64, String> {
        self.with_read_conn(|conn| {
            conn.query_row(
                "SELECT COUNT(*) FROM usage_budget_alerts WHERE acknowledged_at IS NULL",
                [],
                |r| r.get(0),
            )
            .map_err(|e| e.to_string())
        })
    }

    pub fn request_budget_evaluation(&self) {
        self.budget_gate.trigger_for_db(self);
    }

    pub fn emit_usage_changed(&self) {
        self.budget_gate.emit_usage_changed();
    }

    #[cfg(test)]
    pub fn schema_version(&self) -> Result<u32, String> {
        let conn = self.lock_conn()?;
        read_user_version(&conn).map_err(|e| format!("failed to read user_version: {e}"))
    }

    pub(crate) fn lock_conn(&self) -> Result<std::sync::MutexGuard<'_, Connection>, String> {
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

    // ---- Provider Accounts ----

    pub fn list_provider_accounts(
        &self,
        computer_id: Option<&str>,
    ) -> Result<Vec<ProviderAccount>, String> {
        let conn = self.lock_conn()?;
        let filter_computer = match computer_id.map(str::trim).filter(|s| !s.is_empty()) {
            Some(c) => Some(validate_computer_id(c)?),
            None => None,
        };
        let mut accounts = Vec::new();
        if let Some(comp) = filter_computer {
            let mut stmt = conn
                .prepare(
                    "SELECT id, computer_id, provider_id, name, profile_kind, profile_slug,
                            binary_override, default_model, enabled, created_at, updated_at, auto_eligible
                     FROM provider_accounts
                     WHERE computer_id = ?1
                     ORDER BY CASE provider_id
                                WHEN 'codex' THEN 0
                                WHEN 'claude' THEN 1
                                WHEN 'opencode' THEN 2
                                WHEN 'antigravity' THEN 3
                                ELSE 4
                              END ASC,
                              CASE profile_kind WHEN 'system' THEN 0 ELSE 1 END ASC,
                              created_at ASC, rowid ASC",
                )
                .map_err(|e| format!("Failed to prepare provider accounts query: {e}"))?;
            let rows = stmt
                .query_map(params![comp], map_provider_account_row)
                .map_err(|e| format!("Failed to load provider accounts: {e}"))?;
            for row in rows {
                accounts.push(row.map_err(|e| format!("Failed to read provider account: {e}"))?);
            }
        } else {
            let mut stmt = conn
                .prepare(
                    "SELECT id, computer_id, provider_id, name, profile_kind, profile_slug,
                            binary_override, default_model, enabled, created_at, updated_at, auto_eligible
                     FROM provider_accounts
                     ORDER BY computer_id ASC,
                              CASE provider_id
                                WHEN 'codex' THEN 0
                                WHEN 'claude' THEN 1
                                WHEN 'opencode' THEN 2
                                WHEN 'antigravity' THEN 3
                                ELSE 4
                              END ASC,
                              CASE profile_kind WHEN 'system' THEN 0 ELSE 1 END ASC,
                              created_at ASC, rowid ASC",
                )
                .map_err(|e| format!("Failed to prepare provider accounts query: {e}"))?;
            let rows = stmt
                .query_map([], map_provider_account_row)
                .map_err(|e| format!("Failed to load provider accounts: {e}"))?;
            for row in rows {
                accounts.push(row.map_err(|e| format!("Failed to read provider account: {e}"))?);
            }
        }
        Ok(accounts)
    }

    pub fn get_provider_account(&self, id: &str) -> Result<ProviderAccount, String> {
        let conn = self.lock_conn()?;
        get_provider_account_with_conn(&conn, id)
    }

    pub fn create_provider_account(
        &self,
        computer_id: &str,
        provider_id: &str,
        name: &str,
        default_model: Option<&str>,
        binary_override: Option<&str>,
    ) -> Result<ProviderAccount, String> {
        let clean_computer = validate_computer_id(computer_id)?;
        let clean_provider = validate_provider_id(provider_id)?;
        let clean_name = validate_account_name(name)?;
        let clean_model = validate_optional_model(default_model)?;
        let clean_binary = validate_optional_binary_override(binary_override)?;

        let conn = self.lock_conn()?;
        let dup_count: i64 = conn
            .query_row(
                "SELECT COUNT(*) FROM provider_accounts
                 WHERE computer_id = ?1 AND lower(name) = lower(?2)",
                params![clean_computer, clean_name],
                |row| row.get(0),
            )
            .map_err(|e| format!("Failed to check account name uniqueness: {e}"))?;
        if dup_count > 0 {
            return Err(format!(
                "An account named '{}' already exists on this computer.",
                clean_name
            ));
        }

        let id = format!("acct-{}", generate_id());
        let slug = validate_profile_slug(&slugify_account_name(&clean_name, &id[5..]))?;
        let now = now_unix_ms();

        conn.execute(
            "INSERT INTO provider_accounts
             (id, computer_id, provider_id, name, profile_kind, profile_slug,
              binary_override, default_model, enabled, auto_eligible, created_at, updated_at)
             VALUES (?1, ?2, ?3, ?4, 'isolated', ?5, ?6, ?7, 1, 1, ?8, ?8)",
            params![
                id,
                clean_computer,
                clean_provider,
                clean_name,
                slug,
                clean_binary,
                clean_model,
                now
            ],
        )
        .map_err(|e| format!("Failed to create provider account: {e}"))?;
        self.bump_usage_write_rev();

        Ok(ProviderAccount {
            id,
            computer_id: clean_computer,
            provider_id: clean_provider,
            name: clean_name,
            profile_kind: "isolated".to_string(),
            profile_slug: Some(slug),
            binary_override: clean_binary,
            default_model: clean_model,
            enabled: true,
            auto_eligible: true,
            created_at: now,
            updated_at: now,
        })
    }

    pub fn update_provider_account(
        &self,
        id: &str,
        name: &str,
        default_model: Option<&str>,
        binary_override: Option<&str>,
    ) -> Result<ProviderAccount, String> {
        let clean_name = validate_account_name(name)?;
        let clean_model = validate_optional_model(default_model)?;
        let clean_binary = validate_optional_binary_override(binary_override)?;

        let mut conn = self.lock_conn()?;
        let tx = conn
            .transaction_with_behavior(rusqlite::TransactionBehavior::Immediate)
            .map_err(|e| format!("Failed to begin account update: {e}"))?;
        let existing = get_provider_account_with_conn(&tx, id)?;

        let dup_count: i64 = tx
            .query_row(
                "SELECT COUNT(*) FROM provider_accounts
                 WHERE computer_id = ?1 AND id <> ?2 AND lower(name) = lower(?3)",
                params![existing.computer_id, existing.id, clean_name],
                |row| row.get(0),
            )
            .map_err(|e| format!("Failed to check account name uniqueness: {e}"))?;
        if dup_count > 0 {
            return Err(format!(
                "An account named '{}' already exists on this computer.",
                clean_name
            ));
        }

        let now = now_unix_ms();
        tx.execute(
            "UPDATE provider_accounts
             SET name = ?1, default_model = ?2, binary_override = ?3, updated_at = ?4
             WHERE id = ?5",
            params![clean_name, clean_model, clean_binary, now, id],
        )
        .map_err(|e| format!("Failed to update provider account: {e}"))?;

        if existing.profile_kind == "system" && existing.computer_id == LOCAL_COMPUTER_ID {
            let key = format!("default_model:{}", existing.provider_id);
            tx.execute(
                "INSERT INTO settings (key, value) VALUES (?1, ?2)
                 ON CONFLICT(key) DO UPDATE SET value = excluded.value",
                params![key, clean_model.as_deref().unwrap_or("")],
            )
            .map_err(|e| format!("Failed to sync system default model setting: {e}"))?;
        }

        if existing.binary_override != clean_binary {
            tx.execute(
                "UPDATE threads SET cli_provider = NULL, cli_account_id = NULL, cli_session_id = NULL
                 WHERE cli_account_id = ?1", [id],
            ).map_err(|e| format!("Could not reset the account session: {e}"))?;
        }

        tx.commit()
            .map_err(|e| format!("Failed to save provider account update: {e}"))?;
        if existing.provider_id == "opencode" && existing.binary_override != clean_binary {
            crate::cli::invalidate_opencode_capability_snapshot(id);
        }
        self.bump_usage_write_rev();

        Ok(ProviderAccount {
            name: clean_name,
            default_model: clean_model,
            binary_override: clean_binary,
            updated_at: now,
            ..existing
        })
    }

    pub fn set_provider_account_enabled(
        &self,
        id: &str,
        enabled: bool,
    ) -> Result<ProviderAccount, String> {
        let mut conn = self.lock_conn()?;
        let tx = conn
            .transaction_with_behavior(rusqlite::TransactionBehavior::Immediate)
            .map_err(|e| format!("Failed to begin account status update: {e}"))?;
        let existing = get_provider_account_with_conn(&tx, id)?;
        let now = now_unix_ms();
        tx.execute(
            "UPDATE provider_accounts SET enabled = ?1, updated_at = ?2 WHERE id = ?3",
            params![if enabled { 1 } else { 0 }, now, id],
        )
        .map_err(|e| format!("Failed to update account enabled status: {e}"))?;

        // Clear global backup pointer if the global backup account is disabled so
        // schedules do not silently try a disabled backup account.
        if !enabled {
            let current_backup: Option<String> = tx
                .query_row(
                    "SELECT value FROM settings WHERE key = 'backup_provider_account_id'",
                    [],
                    |row| row.get(0),
                )
                .optional()
                .map_err(|e| format!("Failed to inspect backup account setting: {e}"))?;
            if current_backup.as_deref() == Some(id) {
                tx.execute(
                    "INSERT INTO settings (key, value) VALUES ('backup_provider_account_id', '')
                     ON CONFLICT(key) DO UPDATE SET value = ''",
                    [],
                )
                .map_err(|e| format!("Failed to clear disabled backup account: {e}"))?;
                tx.execute(
                    "INSERT INTO settings (key, value) VALUES ('backup_provider', '')
                     ON CONFLICT(key) DO UPDATE SET value = ''",
                    [],
                )
                .map_err(|e| format!("Failed to clear disabled backup provider: {e}"))?;
            }
        }

        tx.commit()
            .map_err(|e| format!("Failed to save account status update: {e}"))?;
        if existing.provider_id == "opencode" && existing.enabled != enabled {
            crate::cli::invalidate_opencode_capability_snapshot(id);
        }

        Ok(ProviderAccount {
            enabled,
            updated_at: now,
            ..existing
        })
    }

    pub fn set_provider_account_auto_eligible(
        &self,
        id: &str,
        auto_eligible: bool,
    ) -> Result<ProviderAccount, String> {
        let mut conn = self.lock_conn()?;
        let tx = conn
            .transaction_with_behavior(rusqlite::TransactionBehavior::Immediate)
            .map_err(|e| format!("Failed to begin Auto eligibility update: {e}"))?;
        let existing = get_provider_account_with_conn(&tx, id)?;
        let now = now_unix_ms();
        tx.execute(
            "UPDATE provider_accounts SET auto_eligible = ?1, updated_at = ?2 WHERE id = ?3",
            params![if auto_eligible { 1 } else { 0 }, now, id],
        )
        .map_err(|e| format!("Failed to update Auto eligibility: {e}"))?;
        tx.commit()
            .map_err(|e| format!("Failed to save Auto eligibility: {e}"))?;
        Ok(ProviderAccount {
            auto_eligible,
            updated_at: now,
            ..existing
        })
    }

    pub fn get_auto_cost_preference(&self) -> Result<AutoCostPreference, String> {
        let raw = self.get_setting("auto_cost_preference")?;
        Ok(raw
            .as_deref()
            .and_then(AutoCostPreference::parse_str)
            .unwrap_or_default())
    }

    pub fn set_auto_cost_preference(
        &self,
        pref: AutoCostPreference,
    ) -> Result<AutoCostPreference, String> {
        self.set_setting("auto_cost_preference", pref.as_str())?;
        Ok(pref)
    }

    pub fn list_open_budget_alert_scopes(&self) -> Result<Vec<(String, String)>, String> {
        let conn = self.lock_conn()?;
        let mut stmt = conn
            .prepare(
                "SELECT DISTINCT b.scope_kind, b.scope_id
                 FROM usage_budget_alerts a
                 JOIN usage_budgets b ON b.id = a.budget_id
                 WHERE a.acknowledged_at IS NULL AND b.enabled = 1",
            )
            .map_err(|e| format!("Failed to query open budget alerts: {e}"))?;
        let rows = stmt
            .query_map([], |row| {
                Ok((row.get::<_, String>(0)?, row.get::<_, String>(1)?))
            })
            .map_err(|e| format!("Failed to read open budget alerts: {e}"))?;
        let mut out = Vec::new();
        for row in rows {
            out.push(row.map_err(|e| format!("Failed to decode open budget alert: {e}"))?);
        }
        Ok(out)
    }

    pub fn list_collapsed_quota_windows(
        &self,
        now_ms_val: i64,
    ) -> Result<Vec<crate::usage_dashboard::CollapsedQuotaLimit>, String> {
        let conn = self.lock_conn()?;
        crate::usage_dashboard::collapse_quota_windows_with_conn(
            &conn,
            &crate::usage_dashboard::NormalizedFilters::default(),
            now_ms_val,
        )
    }

    pub fn list_minions_using_account(
        &self,
        account_id: &str,
    ) -> Result<Vec<(String, String)>, String> {
        let conn = self.lock_conn()?;
        let mut stmt = conn
            .prepare(
                "SELECT id, name FROM minions
                 WHERE provider_account_id = ?1 OR backup_provider_account_id = ?1
                 ORDER BY name ASC",
            )
            .map_err(|e| format!("Failed to check bots using account: {e}"))?;
        let rows = stmt
            .query_map(params![account_id], |row| {
                Ok((row.get::<_, String>(0)?, row.get::<_, String>(1)?))
            })
            .map_err(|e| format!("Failed to read bots using account: {e}"))?;
        let mut out = Vec::new();
        for row in rows {
            out.push(row.map_err(|e| format!("Failed to read bot reference: {e}"))?);
        }
        Ok(out)
    }

    pub fn delete_provider_account(&self, id: &str) -> Result<ProviderAccount, String> {
        self.delete_provider_account_with_cleanup(id, |_| Ok(()))
    }

    pub fn delete_provider_account_with_cleanup(
        &self,
        id: &str,
        cleanup: impl FnOnce(&ProviderAccount) -> Result<(), String>,
    ) -> Result<ProviderAccount, String> {
        let mut conn = self.lock_conn()?;
        let tx = conn
            .transaction_with_behavior(rusqlite::TransactionBehavior::Immediate)
            .map_err(|e| format!("Failed to begin account removal: {e}"))?;
        let existing = get_provider_account_with_conn(&tx, id)?;
        if existing.profile_kind == "system" {
            return Err(
                "Built-in system accounts cannot be removed. Disable the account instead."
                    .to_string(),
            );
        }
        let now = now_unix_ms();

        tx.execute(
            "UPDATE minions
             SET provider_account_id = NULL, provider_id = NULL, model_id = NULL, reasoning_effort = NULL, updated_at = ?1
             WHERE provider_account_id = ?2",
            params![now, id],
        )
        .map_err(|e| format!("Failed to unlink primary bots from removed account: {e}"))?;

        tx.execute(
            "UPDATE minions
             SET backup_provider_account_id = NULL, backup_provider_id = NULL, backup_model_id = NULL, updated_at = ?1
             WHERE backup_provider_account_id = ?2",
            params![now, id],
        )
        .map_err(|e| format!("Failed to unlink backup bots from removed account: {e}"))?;

        tx.execute(
            "UPDATE threads
             SET cli_account_id = NULL, cli_provider = NULL, cli_session_id = NULL, updated_at = ?1
             WHERE cli_account_id = ?2",
            params![now, id],
        )
        .map_err(|e| format!("Failed to clear sessions for removed account: {e}"))?;

        let current_default: Option<String> = tx
            .query_row(
                "SELECT value FROM settings WHERE key = 'default_provider_account_id'",
                [],
                |row| row.get(0),
            )
            .optional()
            .map_err(|e| format!("Failed to read default account setting: {e}"))?;

        if current_default.as_deref() == Some(id) {
            let fallback: Option<(String, String)> = tx
                .query_row(
                    "SELECT id, provider_id FROM provider_accounts
                     WHERE id <> ?1 AND enabled = 1 AND computer_id = ?2
                     ORDER BY CASE WHEN id = ?3 THEN 0 ELSE 1 END ASC,
                              CASE profile_kind WHEN 'system' THEN 0 ELSE 1 END ASC,
                              created_at ASC
                     LIMIT 1",
                    params![
                        id,
                        existing.computer_id,
                        system_account_id(&existing.provider_id)
                    ],
                    |row| Ok((row.get(0)?, row.get(1)?)),
                )
                .optional()
                .map_err(|e| format!("Failed to find replacement default account: {e}"))?;
            if let Some((fb_id, fb_provider)) = fallback {
                tx.execute(
                    "INSERT INTO settings (key, value) VALUES ('default_provider_account_id', ?1)
                     ON CONFLICT(key) DO UPDATE SET value = excluded.value",
                    params![fb_id],
                )
                .map_err(|e| format!("Failed to update default account fallback: {e}"))?;
                tx.execute(
                    "INSERT INTO settings (key, value) VALUES ('default_provider', ?1)
                     ON CONFLICT(key) DO UPDATE SET value = excluded.value",
                    params![fb_provider],
                )
                .map_err(|e| format!("Failed to update default provider fallback: {e}"))?;
            } else {
                tx.execute(
                    "DELETE FROM settings WHERE key IN ('default_provider_account_id', 'default_provider')",
                    [],
                )
                .map_err(|e| format!("Failed to clear default account setting: {e}"))?;
            }
        }

        let current_backup: Option<String> = tx
            .query_row(
                "SELECT value FROM settings WHERE key = 'backup_provider_account_id'",
                [],
                |row| row.get(0),
            )
            .optional()
            .map_err(|e| format!("Failed to read backup account setting: {e}"))?;
        if current_backup.as_deref() == Some(id) {
            tx.execute(
                "INSERT INTO settings (key, value) VALUES ('backup_provider_account_id', '')
                 ON CONFLICT(key) DO UPDATE SET value = ''",
                [],
            )
            .map_err(|e| format!("Failed to clear backup account setting: {e}"))?;
            tx.execute(
                "INSERT INTO settings (key, value) VALUES ('backup_provider', '')
                 ON CONFLICT(key) DO UPDATE SET value = ''",
                [],
            )
            .map_err(|e| format!("Failed to clear backup provider setting: {e}"))?;
        }

        let backup_model_key = format!("backup_model_account:{id}");
        tx.execute(
            "DELETE FROM settings WHERE key = ?1",
            params![backup_model_key],
        )
        .map_err(|e| format!("Failed to clear account backup model setting: {e}"))?;

        tx.execute("DELETE FROM provider_accounts WHERE id = ?1", params![id])
            .map_err(|e| format!("Failed to delete provider account: {e}"))?;

        // Keep the account and its assignments available for retry if a profile
        // cannot be removed. Never report success with credentials left on disk.
        cleanup(&existing)?;
        tx.commit()
            .map_err(|e| format!("Failed to commit account removal: {e}"))?;
        crate::cli::invalidate_opencode_capability_snapshot(id);
        self.bump_usage_write_rev();
        Ok(existing)
    }

    pub fn set_default_provider_account(
        &self,
        account_id: &str,
    ) -> Result<ProviderAccount, String> {
        let mut conn = self.lock_conn()?;
        let tx = conn
            .transaction_with_behavior(rusqlite::TransactionBehavior::Immediate)
            .map_err(|e| format!("Failed to begin default account update: {e}"))?;
        let account = get_provider_account_with_conn(&tx, account_id)?;
        if !account.enabled {
            return Err(format!(
                "'{}' is disabled. Re-enable it before making it the default account.",
                account.name
            ));
        }
        tx.execute(
            "INSERT INTO settings (key, value) VALUES ('default_provider_account_id', ?1)
             ON CONFLICT(key) DO UPDATE SET value = excluded.value",
            params![account.id],
        )
        .map_err(|e| format!("Failed to save default provider account: {e}"))?;
        tx.execute(
            "INSERT INTO settings (key, value) VALUES ('default_provider', ?1)
             ON CONFLICT(key) DO UPDATE SET value = excluded.value",
            params![account.provider_id],
        )
        .map_err(|e| format!("Failed to sync default provider: {e}"))?;
        tx.execute(
            "UPDATE threads SET cli_provider = NULL, cli_account_id = NULL, cli_session_id = NULL
             WHERE cli_account_id IS NOT ?1 AND cli_session_id IS NOT NULL AND minion_id IN
                 (SELECT id FROM minions WHERE provider_account_id IS NULL AND provider_id IS NULL)",
            [&account.id],
        ).map_err(|e| format!("Could not clear previous default sessions: {e}"))?;
        tx.commit()
            .map_err(|e| format!("Failed to commit default provider account: {e}"))?;
        Ok(account)
    }

    pub fn set_backup_provider_account(
        &self,
        account_id: Option<&str>,
        backup_model: Option<&str>,
    ) -> Result<Option<ProviderAccount>, String> {
        let clean_model = validate_optional_model(backup_model)?;
        let mut conn = self.lock_conn()?;
        let tx = conn
            .transaction_with_behavior(rusqlite::TransactionBehavior::Immediate)
            .map_err(|e| format!("Failed to begin backup account update: {e}"))?;

        let clean_id = account_id.map(str::trim).filter(|s| !s.is_empty());
        let account = match clean_id {
            Some(aid) => {
                let acct = get_provider_account_with_conn(&tx, aid)?;
                if !acct.enabled {
                    return Err(format!(
                        "'{}' is disabled. Re-enable it before using it as a backup account.",
                        acct.name
                    ));
                }
                tx.execute(
                    "INSERT INTO settings (key, value) VALUES ('backup_provider_account_id', ?1)
                     ON CONFLICT(key) DO UPDATE SET value = excluded.value",
                    params![acct.id],
                )
                .map_err(|e| format!("Failed to save backup account: {e}"))?;
                tx.execute(
                    "INSERT INTO settings (key, value) VALUES ('backup_provider', ?1)
                     ON CONFLICT(key) DO UPDATE SET value = excluded.value",
                    params![acct.provider_id],
                )
                .map_err(|e| format!("Failed to sync backup provider: {e}"))?;
                let acct_model_key = format!("backup_model_account:{}", acct.id);
                tx.execute(
                    "INSERT INTO settings (key, value) VALUES (?1, ?2)
                     ON CONFLICT(key) DO UPDATE SET value = excluded.value",
                    params![acct_model_key, clean_model.as_deref().unwrap_or("")],
                )
                .map_err(|e| format!("Failed to save backup account model: {e}"))?;
                if acct.profile_kind == "system" {
                    let legacy_key = format!("backup_model:{}", acct.provider_id);
                    tx.execute(
                        "INSERT INTO settings (key, value) VALUES (?1, ?2)
                         ON CONFLICT(key) DO UPDATE SET value = excluded.value",
                        params![legacy_key, clean_model.as_deref().unwrap_or("")],
                    )
                    .map_err(|e| format!("Failed to sync backup model: {e}"))?;
                }
                Some(acct)
            }
            None => {
                tx.execute(
                    "INSERT INTO settings (key, value) VALUES ('backup_provider_account_id', '')
                     ON CONFLICT(key) DO UPDATE SET value = ''",
                    [],
                )
                .map_err(|e| format!("Failed to clear backup account: {e}"))?;
                tx.execute(
                    "INSERT INTO settings (key, value) VALUES ('backup_provider', '')
                     ON CONFLICT(key) DO UPDATE SET value = ''",
                    [],
                )
                .map_err(|e| format!("Failed to clear backup provider: {e}"))?;
                None
            }
        };

        tx.commit()
            .map_err(|e| format!("Failed to commit backup account update: {e}"))?;
        Ok(account)
    }

    pub fn clear_threads_for_account(&self, account_id: &str) -> Result<(), String> {
        let conn = self.lock_conn()?;
        let now = now_unix_ms();
        conn.execute(
            "UPDATE threads
             SET cli_account_id = NULL, cli_provider = NULL, cli_session_id = NULL, updated_at = ?1
             WHERE cli_account_id = ?2",
            params![now, account_id],
        )
        .map_err(|e| format!("Failed to reset account thread sessions: {e}"))?;
        Ok(())
    }

    // ---- Roles ----

    pub fn list_roles(&self) -> Result<Vec<Role>, String> {
        let conn = self.lock_conn()?;
        HireTransaction(&conn).list_roles()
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
        self.hire_transaction(|tx| tx.create_role(name, purpose, instructions, tone))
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

        let _ = cleanup_role_grants_with_conn(&conn, id);
        conn.execute("DELETE FROM roles WHERE id = ?1", params![id])
            .map_err(|e| format!("Failed to delete role: {e}"))?;
        Ok(())
    }

    // ---- Minions ----

    pub fn list_minions(&self) -> Result<Vec<Minion>, String> {
        let conn = self.lock_conn()?;
        HireTransaction(&conn).list_minions()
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
            manager_id: existing.manager_id,
            model_selection_mode: existing.model_selection_mode,
            provider_id: existing.provider_id,
            provider_account_id: existing.provider_account_id,
            model_id: existing.model_id,
            reasoning_effort: existing.reasoning_effort,
            backup_provider_id: existing.backup_provider_id,
            backup_provider_account_id: existing.backup_provider_account_id,
            backup_model_id: existing.backup_model_id,
            permission_level: existing.permission_level,
            computer_assignment_mode: existing.computer_assignment_mode,
            assigned_computer_id: existing.assigned_computer_id,
            remote_account_id: existing.remote_account_id,
            last_message_preview: existing.last_message_preview,
            last_message_at: existing.last_message_at,
            created_at: existing.created_at,
            updated_at: now,
        })
    }

    pub fn set_minion_permission(&self, id: &str, permission_level: &str) -> Result<Minion, String> {
        let clean_level = validate_permission_level(permission_level)?;
        let conn = self.lock_conn()?;
        let existing = get_minion_with_conn(&conn, id)?;
        let now = now_unix_ms();

        conn.execute(
            "UPDATE minions SET permission_level = ?1, updated_at = ?2 WHERE id = ?3",
            params![clean_level, now, id],
        )
        .map_err(|e| format!("Failed to update permission level: {e}"))?;

        Ok(Minion {
            permission_level: clean_level,
            updated_at: now,
            ..existing
        })
    }

    pub fn set_minion_provider(
        &self,
        id: &str,
        provider_id: Option<&str>,
        model_id: Option<&str>,
    ) -> Result<Minion, String> {
        let clean_provider = validate_optional_provider(provider_id)?;
        let clean_account_id = clean_provider.as_deref().map(system_account_id);
        self.set_minion_provider_account(id, clean_account_id.as_deref(), model_id, None)
    }

    pub fn set_minion_provider_account(
        &self,
        id: &str,
        account_id: Option<&str>,
        model_id: Option<&str>,
        reasoning_effort: Option<ReasoningEffort>,
    ) -> Result<Minion, String> {
        self.set_minion_primary_choice(
            id,
            ModelSelectionMode::Fixed,
            account_id,
            model_id,
            reasoning_effort,
        )
    }

    pub fn set_minion_primary_choice(
        &self,
        id: &str,
        selection_mode: ModelSelectionMode,
        account_id: Option<&str>,
        model_id: Option<&str>,
        reasoning_effort: Option<ReasoningEffort>,
    ) -> Result<Minion, String> {
        let mut conn = self.lock_conn()?;
        let tx = conn.transaction().map_err(|e| e.to_string())?;
        let existing = get_minion_with_conn(&tx, id)?;
        let ValidatedPrimaryChoice {
            selection_mode: clean_mode,
            provider_id: clean_provider_id,
            account_id: clean_account_id,
            model_id: clean_model,
            reasoning_effort: clean_effort,
        } = validate_primary_choice_with_conn(
            &tx,
            selection_mode,
            account_id,
            model_id,
            reasoning_effort,
        )?;
        let now = now_unix_ms();
        let effort_str = clean_effort.map(|e| e.as_str());
        let mode_str = clean_mode.as_str();

        tx.execute(
            "UPDATE minions
             SET model_selection_mode = ?1, provider_id = ?2, provider_account_id = ?3,
                 model_id = ?4, reasoning_effort = ?5, updated_at = ?6
             WHERE id = ?7",
            params![
                mode_str,
                clean_provider_id,
                clean_account_id,
                clean_model,
                effort_str,
                now,
                id
            ],
        )
        .map_err(|e| format!("Failed to update minion AI account: {e}"))?;

        if existing.provider_account_id != clean_account_id
            || existing.model_selection_mode != clean_mode
        {
            tx.execute(
                "UPDATE threads SET cli_provider = NULL, cli_account_id = NULL, cli_session_id = NULL
                 WHERE minion_id = ?1",
                [id],
            ).map_err(|e| format!("Could not clear the previous account session: {e}"))?;
        }
        tx.commit().map_err(|e| e.to_string())?;
        Ok(Minion {
            model_selection_mode: clean_mode,
            provider_id: clean_provider_id,
            provider_account_id: clean_account_id,
            model_id: clean_model,
            reasoning_effort: clean_effort,
            updated_at: now,
            ..existing
        })
    }

    pub fn set_minion_backup_provider(
        &self,
        id: &str,
        backup_provider_id: Option<&str>,
        backup_model_id: Option<&str>,
    ) -> Result<Minion, String> {
        let clean_provider = validate_optional_provider(backup_provider_id)?;
        let clean_account_id = clean_provider.as_deref().map(system_account_id);
        let clean_model = if clean_provider.is_some() {
            validate_optional_model(backup_model_id)?
        } else {
            None
        };
        let conn = self.lock_conn()?;
        let existing = get_minion_with_conn(&conn, id)?;
        let now = now_unix_ms();

        conn.execute(
            "UPDATE minions
             SET backup_provider_id = ?1, backup_provider_account_id = ?2, backup_model_id = ?3, updated_at = ?4
             WHERE id = ?5",
            params![clean_provider, clean_account_id, clean_model, now, id],
        )
        .map_err(|e| format!("Failed to update minion backup provider: {e}"))?;

        Ok(Minion {
            backup_provider_id: clean_provider,
            backup_provider_account_id: clean_account_id,
            backup_model_id: clean_model,
            updated_at: now,
            ..existing
        })
    }

    pub fn set_minion_backup_provider_account(
        &self,
        id: &str,
        backup_account_id: Option<&str>,
        backup_model_id: Option<&str>,
    ) -> Result<Minion, String> {
        let conn = self.lock_conn()?;
        let existing = get_minion_with_conn(&conn, id)?;
        let (clean_account_id, clean_provider_id, clean_model) = match backup_account_id
            .map(str::trim)
            .filter(|s| !s.is_empty())
        {
            Some(aid) => {
                let acct = get_provider_account_with_conn(&conn, aid)?;
                if !acct.enabled {
                    return Err(format!(
                        "'{}' is disabled. Re-enable it in AI Providers before assigning it as a backup.",
                        acct.name
                    ));
                }
                let model = validate_optional_model(backup_model_id)?;
                (Some(acct.id), Some(acct.provider_id), model)
            }
            None => (None, None, None),
        };
        let now = now_unix_ms();

        conn.execute(
            "UPDATE minions
             SET backup_provider_id = ?1, backup_provider_account_id = ?2, backup_model_id = ?3, updated_at = ?4
             WHERE id = ?5",
            params![clean_provider_id, clean_account_id, clean_model, now, id],
        )
        .map_err(|e| format!("Failed to update minion backup account: {e}"))?;

        Ok(Minion {
            backup_provider_id: clean_provider_id,
            backup_provider_account_id: clean_account_id,
            backup_model_id: clean_model,
            updated_at: now,
            ..existing
        })
    }

    pub fn set_minion_assigned_computer(
        &self,
        id: &str,
        computer_id: Option<&str>,
        remote_account_id: Option<&str>,
    ) -> Result<Minion, String> {
        let mut conn = self.lock_conn()?;
        let tx = conn.transaction().map_err(|e| e.to_string())?;
        let existing = get_minion_with_conn(&tx, id)?;

        let trimmed_computer = computer_id.map(str::trim).unwrap_or("");
        let (assignment_mode, clean_computer, clean_remote_account) =
            if trimmed_computer.eq_ignore_ascii_case("auto") {
                ("auto".to_string(), None, None)
            } else {
                let target_comp = if trimmed_computer.is_empty()
                    || trimmed_computer == LOCAL_COMPUTER_ID
                {
                    None
                } else {
                    Some(trimmed_computer.to_string())
                };
                let target_remote_acct = if let Some(ref cid) = target_comp {
                    let status: Option<String> = tx
                        .query_row(
                            "SELECT status FROM paired_computers WHERE device_id = ?1 AND revoked_at IS NULL",
                            params![cid],
                            |r| r.get(0),
                        )
                        .optional()
                        .map_err(|e| format!("Failed to verify paired computer: {e}"))?;
                    if status.as_deref() != Some("paired") {
                        return Err(
                            "That computer is not paired or its access was revoked. Pair it first in Paired Computers."
                                .to_string(),
                        );
                    }
                    remote_account_id
                        .map(str::trim)
                        .filter(|s| !s.is_empty())
                        .map(|s| s.chars().take(128).collect::<String>())
                } else {
                    None
                };
                ("pinned".to_string(), target_comp, target_remote_acct)
            };

        let now = now_unix_ms();
        tx.execute(
            "UPDATE minions
             SET computer_assignment_mode = ?1, assigned_computer_id = ?2, remote_account_id = ?3, updated_at = ?4
             WHERE id = ?5",
            params![assignment_mode, clean_computer, clean_remote_account, now, id],
        )
        .map_err(|e| format!("Failed to assign bot computer: {e}"))?;

        if existing.computer_assignment_mode != assignment_mode
            || existing.assigned_computer_id != clean_computer
            || existing.remote_account_id != clean_remote_account
        {
            tx.execute(
                "UPDATE threads SET cli_provider = NULL, cli_account_id = NULL, cli_session_id = NULL
                 WHERE minion_id = ?1",
                params![id],
            )
            .map_err(|e| format!("Failed to clear previous computer session: {e}"))?;
        }
        tx.commit().map_err(|e| e.to_string())?;

        Ok(Minion {
            computer_assignment_mode: assignment_mode,
            assigned_computer_id: clean_computer,
            remote_account_id: clean_remote_account,
            updated_at: now,
            ..existing
        })
    }

    pub fn set_minion_pinned(&self, id: &str, pinned: bool) -> Result<Minion, String> {
        self.hire_transaction(|tx| tx.set_minion_pinned(id, pinned))
    }

    pub fn set_minion_manager(
        &self,
        minion_id: &str,
        manager_id: Option<&str>,
    ) -> Result<Minion, String> {
        self.hire_transaction(|tx| tx.set_minion_manager(minion_id, manager_id))
    }

    pub fn list_direct_reports(&self, manager_id: &str) -> Result<Vec<Minion>, String> {
        let conn = self.lock_conn()?;
        let mut stmt = conn
            .prepare(
                "SELECT id, name, role_id, character_id, palette_id, folder, pinned_at,
                        manager_id, provider_id, provider_account_id, model_id,
                        backup_provider_id, backup_provider_account_id, backup_model_id,
                        permission_level, last_message_preview, last_message_at, created_at, updated_at,
                        reasoning_effort, model_selection_mode, assigned_computer_id, remote_account_id,
                        computer_assignment_mode
                 FROM minions
                 WHERE manager_id = ?1
                 ORDER BY created_at DESC, rowid DESC",
            )
            .map_err(|e| format!("Failed to prepare direct reports query: {e}"))?;
        let rows = stmt
            .query_map(params![manager_id], map_minion_row)
            .map_err(|e| format!("Failed to load direct reports: {e}"))?;
        let mut list = Vec::new();
        for row in rows {
            list.push(row.map_err(|e| format!("Failed to read direct report: {e}"))?);
        }
        Ok(list)
    }

    pub fn auto_organize_team(&self) -> Result<Vec<Minion>, String> {
        self.hire_transaction(|tx| {
            let minions = tx.list_minions()?;
            if minions.len() < 2 {
                return Ok(minions);
            }
            let lead = minions
                .iter()
                .filter(|m| m.manager_id.is_none())
                .min_by_key(|m| (m.role_id != "ceo", m.pinned_at.unwrap_or(i64::MAX)))
                .ok_or("Check your team’s reporting lines.")?;
            let lead_id = lead.id.clone();
            for minion in &minions {
                if minion.id != lead_id && minion.manager_id.is_none() {
                    let _ = tx.set_minion_manager(&minion.id, Some(&lead_id))?;
                }
            }
            tx.list_minions()
        })
    }

    #[cfg(test)]
    pub fn delete_minion(&self, id: &str) -> Result<Minion, String> {
        let conn = self.lock_conn()?;
        let existing = get_minion_with_conn(&conn, id)?;
        conn.execute("DELETE FROM minions WHERE id = ?1", params![id])
            .map_err(|e| format!("Failed to remove minion from database: {e}"))?;
        self.bump_usage_write_rev();
        Ok(existing)
    }

    pub fn delete_minion_and_archive_library(
        &self,
        id: &str,
        old_folder: &str,
        archived_rel_prefix: Option<&str>,
    ) -> Result<Minion, String> {
        let mut conn = self.lock_conn()?;
        let tx = conn
            .transaction_with_behavior(rusqlite::TransactionBehavior::Immediate)
            .map_err(|e| format!("Failed to begin bot archival transaction: {e}"))?;
        let existing = get_minion_with_conn(&tx, id)?;
        let role_name = get_role_with_conn(&tx, &existing.role_id)
            .map(|r| r.name)
            .unwrap_or_else(|_| existing.role_id.clone());
        archive_minion_library_items_in_tx(
            &tx,
            id,
            old_folder,
            archived_rel_prefix,
            &existing.name,
            &role_name,
        )?;
        tx.execute(
            "UPDATE crm_deals
             SET owner_minion_name_snapshot = ?1,
                 owner_minion_role_snapshot = ?2
             WHERE owner_minion_id = ?3",
            params![existing.name, role_name, id],
        )
        .map_err(|e| format!("Failed to preserve CRM deal owner snapshot: {e}"))?;
        tx.execute(
            "UPDATE crm_followups
             SET minion_name_snapshot = ?1,
                 minion_role_snapshot = ?2
             WHERE minion_id = ?3",
            params![existing.name, role_name, id],
        )
        .map_err(|e| format!("Failed to preserve CRM follow-up bot snapshot: {e}"))?;
        tx.execute("DELETE FROM minions WHERE id = ?1", params![id])
            .map_err(|e| format!("Failed to remove minion from database: {e}"))?;
        tx.commit()
            .map_err(|e| format!("Failed to commit bot archival transaction: {e}"))?;
        self.bump_usage_write_rev();
        Ok(existing)
    }

    // ---- Threads & Messages ----

    pub fn list_threads(&self, minion_id: &str) -> Result<Vec<Thread>, String> {
        let conn = self.lock_conn()?;
        let _ = get_minion_with_conn(&conn, minion_id)?;

        // Ensure a main chat thread always exists for this minion.
        let main_exists: i64 = conn
            .query_row(
                "SELECT COUNT(*) FROM threads WHERE minion_id = ?1 AND is_main = 1",
                params![minion_id],
                |row| row.get(0),
            )
            .map_err(|e| format!("Failed to check main thread: {e}"))?;

        if main_exists == 0 {
            let now = now_unix_ms();
            let id = generate_id();
            conn.execute(
                "INSERT INTO threads (id, minion_id, title, is_main, cli_provider, cli_account_id, cli_session_id, created_at, updated_at)
                 VALUES (?1, ?2, 'Main chat', 1, NULL, NULL, NULL, ?3, ?3)",
                params![id, minion_id, now],
            )
            .map_err(|e| format!("Failed to initialize main chat thread: {e}"))?;
        }

        let mut stmt = conn
            .prepare(
                "SELECT t.id, t.minion_id, t.title, t.is_main, t.cli_provider, t.cli_account_id,
                        t.cli_session_id,
                        (SELECT COUNT(*) FROM messages m WHERE m.thread_id = t.id) AS message_count,
                        t.created_at, t.updated_at
                 FROM threads t
                 WHERE t.minion_id = ?1
                 ORDER BY t.is_main DESC, t.updated_at DESC, t.rowid DESC",
            )
            .map_err(|e| format!("Failed to prepare thread query: {e}"))?;

        let rows = stmt
            .query_map(params![minion_id], map_thread_row)
            .map_err(|e| format!("Failed to load threads: {e}"))?;

        let mut threads = Vec::new();
        for row in rows {
            threads.push(row.map_err(|e| format!("Failed to read thread row: {e}"))?);
        }
        Ok(threads)
    }

    pub fn get_thread(&self, thread_id: &str) -> Result<Thread, String> {
        let conn = self.lock_conn()?;
        get_thread_with_conn(&conn, thread_id)
    }

    pub fn create_thread(&self, minion_id: &str, title: &str) -> Result<Thread, String> {
        let clean_title = validate_thread_title(title)?;
        let conn = self.lock_conn()?;
        let _ = get_minion_with_conn(&conn, minion_id)?;
        let id = generate_id();
        let now = now_unix_ms();

        conn.execute(
            "INSERT INTO threads (id, minion_id, title, is_main, cli_provider, cli_account_id, cli_session_id, created_at, updated_at)
             VALUES (?1, ?2, ?3, 0, NULL, NULL, NULL, ?4, ?4)",
            params![id, minion_id, clean_title, now],
        )
        .map_err(|e| format!("Failed to create thread: {e}"))?;

        Ok(Thread {
            id,
            minion_id: minion_id.to_string(),
            title: clean_title,
            is_main: false,
            cli_provider: None,
            cli_account_id: None,
            cli_session_id: None,
            message_count: 0,
            created_at: now,
            updated_at: now,
        })
    }

    pub fn rename_thread(&self, thread_id: &str, title: &str) -> Result<Thread, String> {
        let clean_title = validate_thread_title(title)?;
        let conn = self.lock_conn()?;
        let existing = get_thread_with_conn(&conn, thread_id)?;
        if existing.is_main {
            return Err("The Main chat cannot be renamed.".to_string());
        }
        let now = now_unix_ms();
        conn.execute(
            "UPDATE threads SET title = ?1, updated_at = ?2 WHERE id = ?3",
            params![clean_title, now, thread_id],
        )
        .map_err(|e| format!("Failed to rename thread: {e}"))?;

        Ok(Thread {
            title: clean_title,
            updated_at: now,
            ..existing
        })
    }

    pub fn delete_thread(&self, thread_id: &str) -> Result<Minion, String> {
        let mut conn = self.lock_conn()?;
        let tx = conn.transaction().map_err(|e| e.to_string())?;
        let existing = get_thread_with_conn(&tx, thread_id)?;
        if existing.is_main {
            return Err("The Main chat cannot be deleted.".to_string());
        }
        tx.execute("DELETE FROM threads WHERE id = ?1", params![thread_id])
            .map_err(|e| format!("Failed to delete thread: {e}"))?;
        // A removed conversation must not remain visible in the team list.
        let latest = tx
            .query_row(
                "SELECT m.content, COALESCE(m.completed_at,m.created_at) AS activity
             FROM messages m JOIN threads t ON t.id = m.thread_id
             WHERE t.minion_id = ?1 AND m.content <> ''
             ORDER BY activity DESC, m.rowid DESC LIMIT 1",
                [&existing.minion_id],
                |row| Ok((row.get::<_, String>(0)?, row.get::<_, i64>(1)?)),
            )
            .optional()
            .map_err(|e| e.to_string())?;
        tx.execute(
            "UPDATE minions SET last_message_preview = ?1, last_message_at = ?2 WHERE id = ?3",
            params![
                latest.as_ref().map(|(s, _)| preview_snippet(s)),
                latest.map(|(_, at)| at),
                existing.minion_id
            ],
        )
        .map_err(|e| e.to_string())?;
        let updated = get_minion_with_conn(&tx, &existing.minion_id)?;
        tx.commit().map_err(|e| e.to_string())?;
        Ok(updated)
    }

    #[cfg(test)]
    pub fn update_thread_session(
        &self,
        thread_id: &str,
        cli_provider: Option<&str>,
        cli_session_id: Option<&str>,
    ) -> Result<(), String> {
        let acct = cli_provider.map(system_account_id);
        self.update_thread_account_session(thread_id, cli_provider, acct.as_deref(), cli_session_id)
    }

    pub fn update_thread_account_session(
        &self,
        thread_id: &str,
        cli_provider: Option<&str>,
        cli_account_id: Option<&str>,
        cli_session_id: Option<&str>,
    ) -> Result<(), String> {
        let conn = self.lock_conn()?;
        let now = now_unix_ms();
        conn.execute(
            "UPDATE threads
             SET cli_provider = ?1, cli_account_id = ?2, cli_session_id = ?3, updated_at = ?4
             WHERE id = ?5",
            params![cli_provider, cli_account_id, cli_session_id, now, thread_id],
        )
        .map_err(|e| format!("Failed to update thread session: {e}"))?;
        Ok(())
    }

    pub fn list_messages(
        &self,
        thread_id: &str,
        limit: usize,
        before_id: Option<&str>,
    ) -> Result<MessagePage, String> {
        let conn = self.lock_conn()?;
        conn.query_row("SELECT 1 FROM threads WHERE id = ?1", [thread_id], |_| {
            Ok(())
        })
        .map_err(|_| "Conversation could not be found.".to_string())?;
        let page_size = limit.clamp(1, 200) as i64;
        let fetch_limit = page_size + 1;

        let mut messages = Vec::new();
        if let Some(cursor_id) = before_id.map(str::trim).filter(|s| !s.is_empty()) {
            let before_rowid: Option<i64> = conn
                .query_row(
                    "SELECT rowid FROM messages WHERE id = ?1 AND thread_id = ?2",
                    params![cursor_id, thread_id],
                    |row| row.get(0),
                )
                .optional()
                .map_err(|e| format!("Failed to resolve pagination cursor: {e}"))?;

            if let Some(rowid) = before_rowid {
                let mut stmt = conn
                    .prepare(
                        "SELECT id, thread_id, role, content, thinking, tool_events_json,
                                status, provider_id, model_id, error_text, created_at, completed_at,
                                selection_mode, selection_reason, fallback_state, fallback_reason,
                                knowledge_citations_json
                         FROM messages
                         WHERE thread_id = ?1 AND rowid < ?2
                         ORDER BY rowid DESC
                         LIMIT ?3",
                    )
                    .map_err(|e| format!("Failed to prepare message page query: {e}"))?;
                let rows = stmt
                    .query_map(params![thread_id, rowid, fetch_limit], map_message_row)
                    .map_err(|e| format!("Failed to load messages: {e}"))?;
                for row in rows {
                    messages.push(row.map_err(|e| format!("Failed to read message row: {e}"))?);
                }
            }
        } else {
            let mut stmt = conn
                .prepare(
                    "SELECT id, thread_id, role, content, thinking, tool_events_json,
                            status, provider_id, model_id, error_text, created_at, completed_at,
                            selection_mode, selection_reason, fallback_state, fallback_reason,
                            knowledge_citations_json
                     FROM messages
                     WHERE thread_id = ?1
                     ORDER BY rowid DESC
                     LIMIT ?2",
                )
                .map_err(|e| format!("Failed to prepare message query: {e}"))?;
            let rows = stmt
                .query_map(params![thread_id, fetch_limit], map_message_row)
                .map_err(|e| format!("Failed to load messages: {e}"))?;
            for row in rows {
                messages.push(row.map_err(|e| format!("Failed to read message row: {e}"))?);
            }
        }

        let has_more = (messages.len() as i64) > page_size;
        if has_more {
            messages.truncate(page_size as usize);
        }
        messages.reverse();
        let next_before_id = if has_more {
            messages.first().map(|m| m.id.clone())
        } else {
            None
        };

        Ok(MessagePage {
            messages,
            has_more,
            next_before_id,
        })
    }

    pub fn begin_turn(
        &self,
        thread_id: &str,
        content: &str,
        provider: &str,
        model: Option<&str>,
    ) -> Result<(ChatMessage, ChatMessage), String> {
        let mut conn = self.lock_conn()?;
        let tx = conn.transaction().map_err(|e| e.to_string())?;
        let user = Self::insert_message(&tx, thread_id, "user", content, "completed", None, None)?;
        let assistant = Self::insert_message(
            &tx,
            thread_id,
            "assistant",
            "",
            "streaming",
            Some(provider),
            model,
        )?;
        tx.commit()
            .map_err(|e| format!("Failed to save conversation: {e}"))?;
        Ok((user, assistant))
    }

    fn insert_message(
        conn: &Connection,
        thread_id: &str,
        role: &str,
        content: &str,
        status: &str,
        provider_id: Option<&str>,
        model_id: Option<&str>,
    ) -> Result<ChatMessage, String> {
        let thread = get_thread_with_conn(conn, thread_id)?;
        let id = generate_id();
        let now = now_unix_ms();
        let completed_at = if status == "streaming" {
            None
        } else {
            Some(now)
        };

        conn.execute(
            "INSERT INTO messages
             (id, thread_id, role, content, thinking, tool_events_json, status, provider_id, model_id, error_text, created_at, completed_at)
             VALUES (?1, ?2, ?3, ?4, NULL, '[]', ?5, ?6, ?7, NULL, ?8, ?9)",
            params![id, thread_id, role, content, status, provider_id, model_id, now, completed_at],
        )
        .map_err(|e| format!("Failed to save message: {e}"))?;

        conn.execute(
            "UPDATE threads SET updated_at = ?1 WHERE id = ?2",
            params![now, thread_id],
        )
        .map_err(|e| format!("Failed to update thread timestamp: {e}"))?;

        if !content.trim().is_empty() {
            let preview = preview_snippet(content);
            conn.execute(
                "UPDATE minions SET last_message_preview = ?1, last_message_at = ?2, updated_at = ?2 WHERE id = ?3",
                params![preview, now, thread.minion_id],
            )
            .map_err(|e| format!("Failed to update minion preview: {e}"))?;
        }

        Ok(ChatMessage {
            id,
            thread_id: thread_id.to_string(),
            role: role.to_string(),
            content: content.to_string(),
            thinking: None,
            tool_events: Vec::new(),
            status: status.to_string(),
            provider_id: provider_id.map(str::to_string),
            model_id: model_id.map(str::to_string),
            error_text: None,
            created_at: now,
            completed_at,
            selection_mode: None,
            selection_reason: None,
            fallback_state: None,
            fallback_reason: None,
            knowledge_citations: Vec::new(),
        })
    }

    pub fn set_message_knowledge_citations(
        &self,
        message_id: &str,
        citations: &[KnowledgeCitation],
    ) -> Result<(), String> {
        let conn = self.lock_conn()?;
        let json = if citations.is_empty() {
            None
        } else {
            Some(
                serde_json::to_string(citations)
                    .map_err(|e| format!("Failed to serialize knowledge citations: {e}"))?,
            )
        };
        conn.execute(
            "UPDATE messages SET knowledge_citations_json = ?2 WHERE id = ?1",
            params![message_id, json],
        )
        .map_err(|e| format!("Failed to save message knowledge citations: {e}"))?;
        Ok(())
    }

    #[cfg(test)]
    #[allow(clippy::too_many_arguments)]
    pub fn finalize_message(
        &self,
        message_id: &str,
        content: &str,
        thinking: Option<&str>,
        tool_events: &[ToolEvent],
        status: &str,
        provider_id: Option<&str>,
        model_id: Option<&str>,
        error_text: Option<&str>,
    ) -> Result<ChatMessage, String> {
        self.finalize_message_with_routing(
            message_id,
            content,
            thinking,
            tool_events,
            status,
            provider_id,
            model_id,
            error_text,
            None,
        )
    }

    #[allow(clippy::too_many_arguments)]
    pub fn finalize_message_with_routing(
        &self,
        message_id: &str,
        content: &str,
        thinking: Option<&str>,
        tool_events: &[ToolEvent],
        status: &str,
        provider_id: Option<&str>,
        model_id: Option<&str>,
        error_text: Option<&str>,
        routing: Option<&RoutingAuditMeta>,
    ) -> Result<ChatMessage, String> {
        let conn = self.lock_conn()?;
        let now = now_unix_ms();
        let events_json = serde_json::to_string(tool_events)
            .map_err(|e| format!("Failed to serialize tool events: {e}"))?;
        let clean_thinking = thinking.filter(|t| !t.trim().is_empty());
        let (sel_mode, sel_reason, fb_state, fb_reason) = sanitize_routing_meta(routing);

        conn.execute(
            "UPDATE messages
             SET content = ?1, thinking = ?2, tool_events_json = ?3, status = ?4,
                 provider_id = COALESCE(?5, provider_id), model_id = CASE WHEN ?5 IS NULL THEN COALESCE(?6, model_id) ELSE ?6 END,
                 error_text = ?7, completed_at = ?8,
                 selection_mode = COALESCE(?9, selection_mode),
                 selection_reason = COALESCE(?10, selection_reason),
                 fallback_state = COALESCE(?11, fallback_state),
                 fallback_reason = COALESCE(?12, fallback_reason)
             WHERE id = ?13",
            params![
                content,
                clean_thinking,
                events_json,
                status,
                provider_id,
                model_id,
                error_text,
                now,
                sel_mode,
                sel_reason,
                fb_state,
                fb_reason,
                message_id
            ],
        )
        .map_err(|e| format!("Failed to update message: {e}"))?;

        let msg = get_message_with_conn(&conn, message_id)?;
        let thread = get_thread_with_conn(&conn, &msg.thread_id)?;

        conn.execute(
            "UPDATE threads SET updated_at = ?1 WHERE id = ?2",
            params![now, thread.id],
        )
        .map_err(|e| format!("Failed to update thread timestamp: {e}"))?;

        if !content.trim().is_empty() {
            let preview = preview_snippet(content);
            conn.execute(
                "UPDATE minions SET last_message_preview = ?1, last_message_at = ?2, updated_at = ?2 WHERE id = ?3",
                params![preview, now, thread.minion_id],
            )
            .map_err(|e| format!("Failed to update minion last message: {e}"))?;
        }

        Ok(msg)
    }

    pub fn mark_interrupted_streams_stopped(&self) -> Result<(), String> {
        let mut guard = self.lock_conn()?;
        let conn = guard
            .transaction()
            .map_err(|_| "Could not recover unfinished replies.")?;
        let now = now_unix_ms();
        conn.execute(
            "UPDATE messages
             SET status = 'stopped', completed_at = COALESCE(completed_at, ?1)
             WHERE status = 'streaming'",
            params![now],
        )
        .map_err(|e| format!("Failed to finalize interrupted streams: {e}"))?;
        conn.execute(
            "UPDATE delegations
             SET status = 'stopped', completed_at = COALESCE(completed_at, ?1)
             WHERE status IN ('queued', 'running')",
            params![now],
        )
        .map_err(|e| format!("Failed to finalize interrupted delegations: {e}"))?;
        conn.execute(
            "UPDATE channel_messages
             SET status = 'stopped', completed_at = COALESCE(completed_at, ?1)
             WHERE status = 'streaming'",
            params![now],
        )
        .map_err(|e| format!("Failed to finalize interrupted channel streams: {e}"))?;
        conn.execute(
            "UPDATE action_approvals
             SET status = CASE WHEN status = 'running' THEN 'error' ELSE 'cancelled' END,
                 decided_at = COALESCE(decided_at, ?1),
                 completed_at = COALESCE(completed_at, ?1),
                 result_summary = COALESCE(result_summary, CASE WHEN status = 'running' THEN 'M Bots restarted. Check the app before trying again.' ELSE 'Cancelled when M Bots restarted.' END)
             WHERE status IN ('pending', 'approved', 'running')",
            params![now],
        )
        .map_err(|e| format!("Failed to finalize interrupted action approvals: {e}"))?;
        conn.execute(
            "UPDATE automation_runs
             SET status = 'stopped',
                 completed_at = COALESCE(completed_at, ?1),
                 error_text = COALESCE(error_text, 'Stopped when M Bots restarted.')
             WHERE status IN ('running', 'needs_approval')",
            params![now],
        )
        .map_err(|e| format!("Failed to finalize interrupted automation runs: {e}"))?;
        conn.execute("UPDATE automations SET last_status = 'stopped'
                      WHERE last_status IN ('running', 'needs_approval')", [])
            .map_err(|_| "Could not recover scheduled work.")?;
        conn.commit()
            .map_err(|_| "Could not recover unfinished replies.".into())
    }

    // ---- Delegations ----

    pub fn list_thread_delegations(
        &self,
        thread_id: &str,
        message_ids: &[String],
    ) -> Result<Vec<DelegationRecord>, String> {
        if message_ids.is_empty() {
            return Ok(Vec::new());
        }
        if message_ids.len() > 200 {
            return Err("Open fewer messages at once.".into());
        }
        let ids =
            serde_json::to_string(message_ids).map_err(|_| "Could not open the team’s work.")?;
        let conn = self.lock_conn()?;
        let mut stmt = conn
            .prepare(
                "SELECT id, parent_thread_id, parent_message_id, from_minion_id, to_minion_id,
                        to_minion_name, to_role_name, to_character_id, to_palette_id,
                        task, result, thinking, status, provider_id, model_id, error_text,
                        depth, created_at, completed_at
                 FROM delegations
                 WHERE parent_thread_id = ?1 AND parent_message_id IN (SELECT value FROM json_each(?2))
                 ORDER BY rowid ASC",
            )
            .map_err(|e| format!("Failed to prepare delegations query: {e}"))?;
        let rows = stmt
            .query_map(params![thread_id, ids], map_delegation_row)
            .map_err(|e| format!("Failed to load delegations: {e}"))?;
        let mut list = Vec::new();
        for row in rows {
            list.push(row.map_err(|e| format!("Failed to read delegation row: {e}"))?);
        }
        Ok(list)
    }

    #[allow(clippy::too_many_arguments)]
    pub fn create_delegation(
        &self,
        parent_thread_id: &str,
        parent_message_id: &str,
        from_minion_id: &str,
        to_minion: &Minion,
        to_role_name: &str,
        task: &str,
        depth: i64,
        provider_id: Option<&str>,
        model_id: Option<&str>,
    ) -> Result<DelegationRecord, String> {
        let conn = self.lock_conn()?;
        let id = generate_id();
        let now = now_unix_ms();
        conn.execute(
            "INSERT INTO delegations (
                 id, parent_thread_id, parent_message_id, from_minion_id, to_minion_id,
                 to_minion_name, to_role_name, to_character_id, to_palette_id,
                 task, result, thinking, status, provider_id, model_id, error_text,
                 depth, created_at, completed_at
             )
             VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, '', NULL, 'queued', ?11, ?12, NULL, ?13, ?14, NULL)",
            params![
                id,
                parent_thread_id,
                parent_message_id,
                from_minion_id,
                to_minion.id,
                to_minion.name,
                to_role_name,
                to_minion.character_id,
                to_minion.palette_id,
                task,
                provider_id,
                model_id,
                depth,
                now
            ],
        )
        .map_err(|e| format!("Failed to save delegated task: {e}"))?;

        Ok(DelegationRecord {
            id,
            parent_thread_id: parent_thread_id.to_string(),
            parent_message_id: parent_message_id.to_string(),
            from_minion_id: Some(from_minion_id.to_string()),
            to_minion_id: Some(to_minion.id.clone()),
            to_minion_name: to_minion.name.clone(),
            to_role_name: to_role_name.to_string(),
            to_character_id: to_minion.character_id.clone(),
            to_palette_id: to_minion.palette_id.clone(),
            task: task.to_string(),
            result: String::new(),
            thinking: None,
            status: "queued".to_string(),
            provider_id: provider_id.map(str::to_string),
            model_id: model_id.map(str::to_string),
            error_text: None,
            depth,
            created_at: now,
            completed_at: None,
        })
    }

    #[allow(clippy::too_many_arguments)]
    pub fn update_delegation(
        &self,
        id: &str,
        status: &str,
        result: &str,
        thinking: Option<&str>,
        provider_id: Option<&str>,
        model_id: Option<&str>,
        error_text: Option<&str>,
    ) -> Result<DelegationRecord, String> {
        let conn = self.lock_conn()?;
        let completed_at = if matches!(status, "completed" | "stopped" | "error") {
            Some(now_unix_ms())
        } else {
            None
        };
        let clean_thinking = thinking.filter(|t| !t.trim().is_empty());
        conn.execute(
            "UPDATE delegations
             SET status = ?1, result = ?2, thinking = COALESCE(?3, thinking),
                 provider_id = COALESCE(?4, provider_id), model_id = COALESCE(?5, model_id),
                 error_text = ?6, completed_at = COALESCE(?7, completed_at)
             WHERE id = ?8",
            params![
                status,
                result,
                clean_thinking,
                provider_id,
                model_id,
                error_text,
                completed_at,
                id
            ],
        )
        .map_err(|e| format!("Failed to update delegated task: {e}"))?;

        conn.query_row(
            "SELECT id, parent_thread_id, parent_message_id, from_minion_id, to_minion_id,
                    to_minion_name, to_role_name, to_character_id, to_palette_id,
                    task, result, thinking, status, provider_id, model_id, error_text,
                    depth, created_at, completed_at
             FROM delegations
             WHERE id = ?1",
            params![id],
            map_delegation_row,
        )
        .map_err(|e| format!("Failed to reload delegated task: {e}"))
    }

    // ---- Channels & Group Chat ----

    pub fn list_channels(&self) -> Result<Vec<Channel>, String> {
        let conn = self.lock_conn()?;
        let mut stmt = conn
            .prepare(
                "SELECT id, name, description, last_message_preview, last_message_at, created_at, updated_at
                 FROM channels
                 ORDER BY COALESCE(last_message_at, created_at) DESC, created_at DESC, rowid DESC",
            )
            .map_err(|e| format!("Failed to prepare channels query: {e}"))?;
        let rows = stmt
            .query_map([], |row| {
                Ok((
                    row.get::<_, String>(0)?,
                    row.get::<_, String>(1)?,
                    row.get::<_, String>(2)?,
                    row.get::<_, Option<String>>(3)?,
                    row.get::<_, Option<i64>>(4)?,
                    row.get::<_, i64>(5)?,
                    row.get::<_, i64>(6)?,
                ))
            })
            .map_err(|e| format!("Failed to load channels: {e}"))?;

        let mut channels = Vec::new();
        for row in rows {
            let (id, name, description, last_message_preview, last_message_at, created_at, updated_at) =
                row.map_err(|e| format!("Failed to read channel row: {e}"))?;
            let member_ids = list_channel_member_ids_with_conn(&conn, &id)?;
            channels.push(Channel {
                id,
                name,
                description,
                member_ids,
                last_message_preview,
                last_message_at,
                created_at,
                updated_at,
            });
        }
        Ok(channels)
    }

    pub fn get_channel(&self, id: &str) -> Result<Channel, String> {
        let conn = self.lock_conn()?;
        get_channel_with_conn(&conn, id)
    }

    pub fn create_channel(
        &self,
        name: &str,
        description: &str,
        member_ids: &[String],
    ) -> Result<Channel, String> {
        self.hire_transaction(|tx| tx.create_channel(name, description, member_ids))
    }

    pub fn update_channel(
        &self,
        id: &str,
        name: &str,
        description: &str,
        member_ids: &[String],
    ) -> Result<Channel, String> {
        let clean_name = validate_channel_name(name)?;
        let clean_desc = validate_channel_description(description)?;
        let mut conn = self.lock_conn()?;
        let tx = conn
            .transaction()
            .map_err(|e| format!("Failed to begin channel update: {e}"))?;
        let existing = get_channel_with_conn(&tx, id)?;

        let mut deduped = Vec::new();
        let mut seen = HashSet::new();
        for raw in member_ids {
            let clean = raw.trim();
            if clean.is_empty() || !seen.insert(clean.to_string()) {
                continue;
            }
            let _ = get_minion_with_conn(&tx, clean)?;
            deduped.push(clean.to_string());
        }
        if deduped.is_empty() {
            return Err("Keep at least one minion in the channel.".to_string());
        }

        let now = now_unix_ms();
        tx.execute(
            "UPDATE channels SET name = ?1, description = ?2, updated_at = ?3 WHERE id = ?4",
            params![clean_name, clean_desc, now, id],
        )
        .map_err(|e| format!("Failed to update channel: {e}"))?;

        tx.execute("DELETE FROM channel_members WHERE channel_id = ?1", params![id])
            .map_err(|e| format!("Failed to update channel members: {e}"))?;
        for (idx, mid) in deduped.iter().enumerate() {
            tx.execute(
                "INSERT INTO channel_members (channel_id, minion_id, added_at) VALUES (?1, ?2, ?3)",
                params![id, mid, now + idx as i64],
            )
            .map_err(|e| format!("Failed to save channel member: {e}"))?;
        }
        tx.commit()
            .map_err(|e| format!("Failed to save channel update: {e}"))?;

        Ok(Channel {
            name: clean_name,
            description: clean_desc,
            member_ids: deduped,
            updated_at: now,
            ..existing
        })
    }

    pub fn delete_channel(&self, id: &str) -> Result<(), String> {
        let conn = self.lock_conn()?;
        let _ = get_channel_with_conn(&conn, id)?;
        conn.execute("DELETE FROM channels WHERE id = ?1", params![id])
            .map_err(|e| format!("Failed to delete channel: {e}"))?;
        Ok(())
    }

    pub fn list_channel_messages(
        &self,
        channel_id: &str,
        limit: usize,
        before_id: Option<&str>,
    ) -> Result<ChannelMessagePage, String> {
        let conn = self.lock_conn()?;
        let _ = get_channel_with_conn(&conn, channel_id)?;
        let page_size = limit.clamp(1, 200) as i64;
        let fetch_limit = page_size + 1;

        let mut messages = Vec::new();
        if let Some(cursor_id) = before_id.map(str::trim).filter(|s| !s.is_empty()) {
            let before_rowid: Option<i64> = conn
                .query_row(
                    "SELECT rowid FROM channel_messages WHERE id = ?1 AND channel_id = ?2",
                    params![cursor_id, channel_id],
                    |row| row.get(0),
                )
                .optional()
                .map_err(|e| format!("Failed to resolve channel cursor: {e}"))?;
            if let Some(rowid) = before_rowid {
                let mut stmt = conn
                    .prepare(
                        "SELECT id, channel_id, sender_type, sender_minion_id, sender_name,
                                sender_role_name, sender_character_id, sender_palette_id,
                                handoff_from_minion_id, handoff_from_name, content, thinking,
                                tool_events_json, status, provider_id, model_id, error_text,
                                created_at, completed_at,
                                selection_mode, selection_reason, fallback_state, fallback_reason,
                                knowledge_citations_json
                         FROM channel_messages
                         WHERE channel_id = ?1 AND rowid < ?2
                         ORDER BY rowid DESC
                         LIMIT ?3",
                    )
                    .map_err(|e| format!("Failed to prepare channel message query: {e}"))?;
                let rows = stmt
                    .query_map(params![channel_id, rowid, fetch_limit], map_channel_message_row)
                    .map_err(|e| format!("Failed to load channel messages: {e}"))?;
                for row in rows {
                    messages.push(row.map_err(|e| format!("Failed to read channel message: {e}"))?);
                }
            }
        } else {
            let mut stmt = conn
                .prepare(
                    "SELECT id, channel_id, sender_type, sender_minion_id, sender_name,
                            sender_role_name, sender_character_id, sender_palette_id,
                            handoff_from_minion_id, handoff_from_name, content, thinking,
                            tool_events_json, status, provider_id, model_id, error_text,
                            created_at, completed_at,
                            selection_mode, selection_reason, fallback_state, fallback_reason,
                            knowledge_citations_json
                     FROM channel_messages
                     WHERE channel_id = ?1
                     ORDER BY rowid DESC
                     LIMIT ?2",
                )
                .map_err(|e| format!("Failed to prepare channel message query: {e}"))?;
            let rows = stmt
                .query_map(params![channel_id, fetch_limit], map_channel_message_row)
                .map_err(|e| format!("Failed to load channel messages: {e}"))?;
            for row in rows {
                messages.push(row.map_err(|e| format!("Failed to read channel message: {e}"))?);
            }
        }

        let has_more = (messages.len() as i64) > page_size;
        if has_more {
            messages.truncate(page_size as usize);
        }
        messages.reverse();
        let next_before_id = if has_more {
            messages.first().map(|m| m.id.clone())
        } else {
            None
        };
        Ok(ChannelMessagePage {
            messages,
            has_more,
            next_before_id,
        })
    }

    pub fn list_recent_channel_messages(
        &self,
        channel_id: &str,
        limit: usize,
    ) -> Result<Vec<ChannelMessage>, String> {
        Ok(self.list_channel_messages(channel_id, limit, None)?.messages)
    }

    pub fn insert_channel_user_message(
        &self,
        channel_id: &str,
        content: &str,
    ) -> Result<ChannelMessage, String> {
        let conn = self.lock_conn()?;
        let _ = get_channel_with_conn(&conn, channel_id)?;
        let id = generate_id();
        let now = now_unix_ms();
        conn.execute(
            "INSERT INTO channel_messages (
                 id, channel_id, sender_type, sender_minion_id, sender_name,
                 sender_role_name, sender_character_id, sender_palette_id,
                 handoff_from_minion_id, handoff_from_name, content, thinking,
                 tool_events_json, status, provider_id, model_id, error_text,
                 created_at, completed_at
             )
             VALUES (?1, ?2, 'user', NULL, 'You', NULL, NULL, NULL, NULL, NULL, ?3, NULL, '[]', 'completed', NULL, NULL, NULL, ?4, ?4)",
            params![id, channel_id, content, now],
        )
        .map_err(|e| format!("Failed to save channel message: {e}"))?;

        let preview = preview_snippet(content);
        conn.execute(
            "UPDATE channels SET last_message_preview = ?1, last_message_at = ?2, updated_at = ?2 WHERE id = ?3",
            params![preview, now, channel_id],
        )
        .map_err(|e| format!("Failed to update channel activity: {e}"))?;

        Ok(ChannelMessage {
            id,
            channel_id: channel_id.to_string(),
            sender_type: "user".to_string(),
            sender_minion_id: None,
            sender_name: "You".to_string(),
            sender_role_name: None,
            sender_character_id: None,
            sender_palette_id: None,
            handoff_from_minion_id: None,
            handoff_from_name: None,
            content: content.to_string(),
            thinking: None,
            tool_events: Vec::new(),
            status: "completed".to_string(),
            provider_id: None,
            model_id: None,
            error_text: None,
            created_at: now,
            completed_at: Some(now),
            selection_mode: None,
            selection_reason: None,
            fallback_state: None,
            fallback_reason: None,
            knowledge_citations: Vec::new(),
        })
    }

    pub fn begin_channel_minion_message(
        &self,
        channel_id: &str,
        minion: &Minion,
        role_name: &str,
        handoff_from: Option<(&str, &str)>,
        provider: Option<&str>,
        model: Option<&str>,
    ) -> Result<ChannelMessage, String> {
        let conn = self.lock_conn()?;
        let _ = get_channel_with_conn(&conn, channel_id)?;
        let id = generate_id();
        let now = now_unix_ms();
        let (hf_id, hf_name) = match handoff_from {
            Some((hid, hname)) => (Some(hid.to_string()), Some(hname.to_string())),
            None => (None, None),
        };
        conn.execute(
            "INSERT INTO channel_messages (
                 id, channel_id, sender_type, sender_minion_id, sender_name,
                 sender_role_name, sender_character_id, sender_palette_id,
                 handoff_from_minion_id, handoff_from_name, content, thinking,
                 tool_events_json, status, provider_id, model_id, error_text,
                 created_at, completed_at
             )
             VALUES (?1, ?2, 'minion', ?3, ?4, ?5, ?6, ?7, ?8, ?9, '', NULL, '[]', 'streaming', ?10, ?11, NULL, ?12, NULL)",
            params![
                id,
                channel_id,
                minion.id,
                minion.name,
                role_name,
                minion.character_id,
                minion.palette_id,
                hf_id,
                hf_name,
                provider,
                model,
                now
            ],
        )
        .map_err(|e| format!("Failed to start minion channel reply: {e}"))?;

        Ok(ChannelMessage {
            id,
            channel_id: channel_id.to_string(),
            sender_type: "minion".to_string(),
            sender_minion_id: Some(minion.id.clone()),
            sender_name: minion.name.clone(),
            sender_role_name: Some(role_name.to_string()),
            sender_character_id: Some(minion.character_id.clone()),
            sender_palette_id: Some(minion.palette_id.clone()),
            handoff_from_minion_id: hf_id,
            handoff_from_name: hf_name,
            content: String::new(),
            thinking: None,
            tool_events: Vec::new(),
            status: "streaming".to_string(),
            provider_id: provider.map(str::to_string),
            model_id: model.map(str::to_string),
            error_text: None,
            created_at: now,
            completed_at: None,
            selection_mode: None,
            selection_reason: None,
            fallback_state: None,
            fallback_reason: None,
            knowledge_citations: Vec::new(),
        })
    }

    pub fn set_channel_message_knowledge_citations(
        &self,
        message_id: &str,
        citations: &[KnowledgeCitation],
    ) -> Result<(), String> {
        let conn = self.lock_conn()?;
        let json = if citations.is_empty() {
            None
        } else {
            Some(
                serde_json::to_string(citations)
                    .map_err(|e| format!("Failed to serialize channel knowledge citations: {e}"))?,
            )
        };
        conn.execute(
            "UPDATE channel_messages SET knowledge_citations_json = ?2 WHERE id = ?1",
            params![message_id, json],
        )
        .map_err(|e| format!("Failed to save channel knowledge citations: {e}"))?;
        Ok(())
    }

    #[cfg(test)]
    #[allow(clippy::too_many_arguments)]
    pub fn finalize_channel_message(
        &self,
        message_id: &str,
        content: &str,
        thinking: Option<&str>,
        tool_events: &[ToolEvent],
        status: &str,
        provider_id: Option<&str>,
        model_id: Option<&str>,
        error_text: Option<&str>,
    ) -> Result<ChannelMessage, String> {
        self.finalize_channel_message_with_routing(
            message_id,
            content,
            thinking,
            tool_events,
            status,
            provider_id,
            model_id,
            error_text,
            None,
        )
    }

    #[allow(clippy::too_many_arguments)]
    pub fn finalize_channel_message_with_routing(
        &self,
        message_id: &str,
        content: &str,
        thinking: Option<&str>,
        tool_events: &[ToolEvent],
        status: &str,
        provider_id: Option<&str>,
        model_id: Option<&str>,
        error_text: Option<&str>,
        routing: Option<&RoutingAuditMeta>,
    ) -> Result<ChannelMessage, String> {
        let conn = self.lock_conn()?;
        let now = now_unix_ms();
        let events_json = serde_json::to_string(tool_events)
            .map_err(|e| format!("Failed to serialize channel tool events: {e}"))?;
        let clean_thinking = thinking.filter(|t| !t.trim().is_empty());
        let (sel_mode, sel_reason, fb_state, fb_reason) = sanitize_routing_meta(routing);

        conn.execute(
            "UPDATE channel_messages
             SET content = ?1, thinking = ?2, tool_events_json = ?3, status = ?4,
                 provider_id = COALESCE(?5, provider_id), model_id = CASE WHEN ?5 IS NULL THEN COALESCE(?6, model_id) ELSE ?6 END,
                 error_text = ?7, completed_at = ?8,
                 selection_mode = COALESCE(?9, selection_mode),
                 selection_reason = COALESCE(?10, selection_reason),
                 fallback_state = COALESCE(?11, fallback_state),
                 fallback_reason = COALESCE(?12, fallback_reason)
             WHERE id = ?13",
            params![
                content,
                clean_thinking,
                events_json,
                status,
                provider_id,
                model_id,
                error_text,
                now,
                sel_mode,
                sel_reason,
                fb_state,
                fb_reason,
                message_id
            ],
        )
        .map_err(|e| format!("Failed to finalize channel message: {e}"))?;

        let msg = get_channel_message_with_conn(&conn, message_id)?;
        if !content.trim().is_empty() {
            let preview = format!("{}: {}", msg.sender_name, preview_snippet(content));
            let trimmed_preview = preview_snippet(&preview);
            conn.execute(
                "UPDATE channels SET last_message_preview = ?1, last_message_at = ?2, updated_at = ?2 WHERE id = ?3",
                params![trimmed_preview, now, msg.channel_id],
            )
            .map_err(|e| format!("Failed to update channel preview: {e}"))?;
        }
        Ok(msg)
    }

    // ---- Connected Apps & Minion Permissions ----

    pub fn list_connected_apps(&self) -> Result<Vec<ConnectedApp>, String> {
        let conn = self.lock_conn()?;
        let mut stmt = conn
            .prepare(
                "SELECT id, kind, slug, name, category, icon_key, status, config_json,
                        tools_cache_json, last_tested_at, last_error, created_at, updated_at
                 FROM connected_apps
                 ORDER BY created_at ASC, name ASC",
            )
            .map_err(|e| format!("Failed to query connected apps: {e}"))?;
        let rows = stmt
            .query_map([], map_connected_app_row)
            .map_err(|e| format!("Failed to read connected apps: {e}"))?;
        rows.collect::<Result<Vec<_>, _>>()
            .map_err(|e| format!("Failed to load connected apps: {e}"))
    }

    pub fn get_connected_app(&self, id: &str) -> Result<ConnectedApp, String> {
        let conn = self.lock_conn()?;
        get_connected_app_with_conn(&conn, id)
    }

    pub fn find_connected_app_by_slug(&self, slug: &str) -> Result<Option<ConnectedApp>, String> {
        let conn = self.lock_conn()?;
        conn.query_row(
            "SELECT id, kind, slug, name, category, icon_key, status, config_json,
                    tools_cache_json, last_tested_at, last_error, created_at, updated_at
             FROM connected_apps
             WHERE lower(slug) = lower(?1)",
            params![slug.trim()],
            map_connected_app_row,
        )
        .optional()
        .map_err(|e| format!("Failed to look up connected app: {e}"))
    }

    #[allow(clippy::too_many_arguments)]
    pub fn create_connected_app(
        &self,
        kind: &str,
        slug: &str,
        name: &str,
        category: &str,
        icon_key: &str,
        status: &str,
        config_json: &str,
        tools: &[AppToolSummary],
        last_tested_at: Option<i64>,
        last_error: Option<&str>,
    ) -> Result<ConnectedApp, String> {
        let clean_kind = kind.trim();
        if !VALID_APP_KINDS.contains(&clean_kind) {
            return Err("Unsupported connected app type.".into());
        }
        let clean_name = name.trim();
        if clean_name.is_empty() || clean_name.chars().count() > 60 {
            return Err("App name must be between 1 and 60 characters.".into());
        }
        if clean_name.chars().any(char::is_control) {
            return Err("Keep the app name on one line.".into());
        }
        let clean_slug = sanitize_app_slug(slug);
        if clean_slug.is_empty() {
            return Err("App identifier is required.".into());
        }
        let tools_json = serde_json::to_string(tools)
            .map_err(|e| format!("Failed to serialize app tools: {e}"))?;
        let conn = self.lock_conn()?;
        let id = generate_id();
        let now = now_unix_ms();
        conn.execute(
            "INSERT INTO connected_apps
             (id, kind, slug, name, category, icon_key, status, config_json,
              tools_cache_json, last_tested_at, last_error, created_at, updated_at)
             VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11, ?12, ?12)",
            params![
                id,
                clean_kind,
                clean_slug,
                clean_name,
                category.trim(),
                icon_key.trim(),
                status.trim(),
                config_json,
                tools_json,
                last_tested_at,
                last_error,
                now
            ],
        )
        .map_err(|e| {
            let msg = e.to_string();
            if msg.contains("UNIQUE") {
                "An app with that name or identifier is already connected.".to_string()
            } else {
                format!("Failed to save connected app: {e}")
            }
        })?;
        get_connected_app_with_conn(&conn, &id)
    }

    #[allow(clippy::too_many_arguments)]
    pub fn update_connected_app(
        &self,
        id: &str,
        name: &str,
        category: &str,
        icon_key: &str,
        status: &str,
        config_json: &str,
        tools: &[AppToolSummary],
        last_tested_at: Option<i64>,
        last_error: Option<&str>,
    ) -> Result<ConnectedApp, String> {
        let clean_name = name.trim();
        if clean_name.is_empty() || clean_name.chars().count() > 60 {
            return Err("App name must be between 1 and 60 characters.".into());
        }
        if clean_name.chars().any(char::is_control) {
            return Err("Keep the app name on one line.".into());
        }
        let tools_json = serde_json::to_string(tools)
            .map_err(|e| format!("Failed to serialize app tools: {e}"))?;
        let conn = self.lock_conn()?;
        let now = now_unix_ms();
        let changed = conn
            .execute(
                "UPDATE connected_apps
                 SET name = ?1, category = ?2, icon_key = ?3, status = ?4,
                     config_json = ?5, tools_cache_json = ?6, last_tested_at = ?7,
                     last_error = ?8, updated_at = MAX(updated_at + 1, ?9)
                 WHERE id = ?10",
                params![
                    clean_name,
                    category.trim(),
                    icon_key.trim(),
                    status.trim(),
                    config_json,
                    tools_json,
                    last_tested_at,
                    last_error,
                    now,
                    id
                ],
            )
            .map_err(|e| format!("Failed to update connected app: {e}"))?;
        if changed == 0 {
            return Err("Connected app was not found.".into());
        }
        get_connected_app_with_conn(&conn, id)
    }

    pub fn update_connected_app_discovery(
        &self,
        id: &str,
        status: &str,
        tools: &[AppToolSummary],
        last_error: Option<&str>,
    ) -> Result<ConnectedApp, String> {
        let tools_json = serde_json::to_string(tools)
            .map_err(|e| format!("Failed to serialize app tools: {e}"))?;
        let conn = self.lock_conn()?;
        let now = now_unix_ms();
        let changed = conn
            .execute(
                "UPDATE connected_apps
                 SET status = ?1, tools_cache_json = ?2, last_tested_at = ?3,
                     last_error = ?4, updated_at = MAX(updated_at + 1, ?3)
                 WHERE id = ?5",
                params![status.trim(), tools_json, now, last_error, id],
            )
            .map_err(|e| format!("Failed to update app status: {e}"))?;
        if changed == 0 {
            return Err("Connected app was not found.".into());
        }
        get_connected_app_with_conn(&conn, id)
    }

    pub fn delete_connected_app(&self, id: &str) -> Result<(), String> {
        let conn = self.lock_conn()?;
        let changed = conn
            .execute("DELETE FROM connected_apps WHERE id = ?1", params![id])
            .map_err(|e| format!("Failed to remove connected app: {e}"))?;
        if changed == 0 {
            return Err("Connected app was not found.".into());
        }
        Ok(())
    }

    pub fn list_minion_app_permissions(
        &self,
        minion_id: &str,
    ) -> Result<Vec<MinionAppPermission>, String> {
        let conn = self.lock_conn()?;
        let mut stmt = conn
            .prepare(
                "SELECT minion_id, app_id, access_mode, updated_at
                 FROM minion_app_permissions
                 WHERE minion_id = ?1
                 ORDER BY app_id ASC",
            )
            .map_err(|e| format!("Failed to query minion app permissions: {e}"))?;
        let rows = stmt
            .query_map(params![minion_id], map_minion_app_permission_row)
            .map_err(|e| format!("Failed to read minion app permissions: {e}"))?;
        rows.collect::<Result<Vec<_>, _>>()
            .map_err(|e| format!("Failed to load minion app permissions: {e}"))
    }

    pub fn list_all_minion_app_permissions(&self) -> Result<Vec<MinionAppPermission>, String> {
        let conn = self.lock_conn()?;
        let mut stmt = conn
            .prepare(
                "SELECT minion_id, app_id, access_mode, updated_at
                 FROM minion_app_permissions
                 ORDER BY minion_id ASC, app_id ASC",
            )
            .map_err(|e| format!("Failed to query all minion app permissions: {e}"))?;
        let rows = stmt
            .query_map([], map_minion_app_permission_row)
            .map_err(|e| format!("Failed to read all minion app permissions: {e}"))?;
        rows.collect::<Result<Vec<_>, _>>()
            .map_err(|e| format!("Failed to load all minion app permissions: {e}"))
    }

    pub fn set_minion_app_permission(
        &self,
        minion_id: &str,
        app_id: &str,
        access_mode: &str,
    ) -> Result<Option<MinionAppPermission>, String> {
        let conn = self.lock_conn()?;
        let _ = get_minion_with_conn(&conn, minion_id)?;
        let _ = get_connected_app_with_conn(&conn, app_id)?;
        let mode = access_mode.trim();
        if mode == "off" || mode.is_empty() {
            conn.execute(
                "DELETE FROM minion_app_permissions WHERE minion_id = ?1 AND app_id = ?2",
                params![minion_id, app_id],
            )
            .map_err(|e| format!("Failed to turn off app for minion: {e}"))?;
            return Ok(None);
        }
        if !VALID_APP_ACCESS_MODES.contains(&mode) {
            return Err("Unsupported app access level. Choose Off, Read only, or Can act.".into());
        }
        let now = now_unix_ms();
        conn.execute(
            "INSERT INTO minion_app_permissions (minion_id, app_id, access_mode, updated_at)
             VALUES (?1, ?2, ?3, ?4)
             ON CONFLICT(minion_id, app_id) DO UPDATE SET
               access_mode = excluded.access_mode,
               updated_at = excluded.updated_at",
            params![minion_id, app_id, mode, now],
        )
        .map_err(|e| format!("Failed to save app access level: {e}"))?;
        Ok(Some(MinionAppPermission {
            minion_id: minion_id.to_string(),
            app_id: app_id.to_string(),
            access_mode: mode.to_string(),
            updated_at: now,
        }))
    }

    // ---- Action Approvals ----

    pub fn create_action_approval(
        &self,
        input: &NewActionApproval,
    ) -> Result<ActionApproval, String> {
        let conn = self.lock_conn()?;
        let id = generate_id();
        let now = now_unix_ms();
        let fields_json = serde_json::to_string(&input.summary_fields)
            .map_err(|e| format!("Failed to serialize approval summary: {e}"))?;
        let risk = if matches!(input.risk_level.as_str(), "send" | "money" | "write") {
            input.risk_level.as_str()
        } else {
            "write"
        };
        conn.execute(
            "INSERT INTO action_approvals
             (id, thread_id, channel_id, message_id, minion_id, minion_name,
              minion_role_name, minion_character_id, minion_palette_id,
              app_id, app_name, app_icon_key, tool_name, action_title,
              risk_level, summary_fields_json, arguments_json, status,
              decision_note, result_summary, created_at, decided_at, completed_at)
             VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11, ?12, ?13, ?14,
                     ?15, ?16, ?17, 'pending', NULL, NULL, ?18, NULL, NULL)",
            params![
                id,
                input.thread_id,
                input.channel_id,
                input.message_id,
                input.minion_id,
                input.minion_name,
                input.minion_role_name,
                input.minion_character_id,
                input.minion_palette_id,
                input.app_id,
                input.app_name,
                input.app_icon_key,
                input.tool_name,
                input.action_title,
                risk,
                fields_json,
                input.arguments_json,
                now
            ],
        )
        .map_err(|e| format!("Failed to create approval card: {e}"))?;
        get_action_approval_with_conn(&conn, &id)
    }

    pub fn get_action_approval(&self, id: &str) -> Result<ActionApproval, String> {
        let conn = self.lock_conn()?;
        get_action_approval_with_conn(&conn, id)
    }

    pub fn app_access_active(&self, minion: &str, app: &str, revision: i64, write: bool) -> Result<bool, String> {
        self.lock_conn()?.query_row(
            "SELECT EXISTS(SELECT 1 FROM minion_app_permissions p JOIN connected_apps a ON a.id = p.app_id
             WHERE p.minion_id = ?1 AND a.id = ?2 AND a.updated_at = ?3 AND a.status = 'connected'
               AND (p.access_mode = 'ask_to_act' OR (NOT ?4 AND p.access_mode = 'read_only')))",
            params![minion, app, revision, write], |row| row.get(0)
        ).map_err(|_| "Could not verify app access.".into())
    }

    // The conditional update is the dispatch boundary. A deleted card, a new
    // server configuration, or revoked access must never reach the connector.
    pub fn claim_approved_action(&self, id: &str, app_revision: i64) -> Result<ActionApproval, String> {
        let conn = self.lock_conn()?;
        let changed = conn.execute(
            "UPDATE action_approvals SET status = 'running'
             WHERE id = ?1 AND status = 'approved' AND EXISTS (
                 SELECT 1 FROM minion_app_permissions p
                 JOIN connected_apps a ON a.id = p.app_id
                 WHERE p.minion_id = action_approvals.minion_id
                   AND p.app_id = action_approvals.app_id AND p.access_mode = 'ask_to_act'
                   AND a.status = 'connected' AND a.updated_at = ?2
             )", params![id, app_revision]
        ).map_err(|_| "Could not verify approval.")?;
        if changed != 1 { return Err("This action is no longer available.".into()); }
        get_action_approval_with_conn(&conn, id)
    }

    // Atomic single-use dispatch boundary for Minion Browser interactive actions.
    pub fn claim_approved_browser_action(&self, id: &str) -> Result<ActionApproval, String> {
        let conn = self.lock_conn()?;
        let changed = conn
            .execute(
                "UPDATE action_approvals SET status = 'running'
                 WHERE id = ?1 AND status = 'approved' AND app_id IS NULL
                   AND app_name = 'Minion Browser'
                   AND tool_name IN ('browser_click','browser_press_key','browser_run_workflow','browser_type')
                   AND EXISTS (
                     SELECT 1 FROM minion_browser_settings b
                     WHERE b.minion_id = action_approvals.minion_id
                       AND b.access_mode = 'interactive'
                 )",
                params![id],
            )
            .map_err(|_| "Could not verify browser action approval.")?;
        if changed != 1 {
            return Err("This browser action is no longer available.".into());
        }
        get_action_approval_with_conn(&conn, id)
    }

    pub fn update_action_approval_status(
        &self,
        id: &str,
        status: &str,
        decision_note: Option<&str>,
        result_summary: Option<&str>,
        mark_decided: bool,
        mark_completed: bool,
    ) -> Result<ActionApproval, String> {
        let conn = self.lock_conn()?;
        let now = now_unix_ms();
        let decided_at = mark_decided.then_some(now);
        let completed_at = mark_completed.then_some(now);
        let clean_note = decision_note
            .map(str::trim)
            .filter(|s| !s.is_empty())
            .map(|s| s.chars().take(500).collect::<String>());
        let clean_result = result_summary
            .map(str::trim)
            .filter(|s| !s.is_empty())
            .map(|s| s.chars().take(1500).collect::<String>());
        let changed = conn
            .execute(
                "UPDATE action_approvals
                 SET status = ?1,
                     decision_note = COALESCE(?2, decision_note),
                     result_summary = COALESCE(?3, result_summary),
                     decided_at = COALESCE(decided_at, ?4),
                     completed_at = COALESCE(completed_at, ?5)
                 WHERE id = ?6 AND (
                     (status = 'pending' AND ?1 IN ('approved', 'declined', 'cancelled')) OR
                     (status = 'approved' AND ?1 = 'cancelled') OR
                     (status = 'running' AND ?1 IN ('completed', 'error'))
                 )",
                params![status, clean_note, clean_result, decided_at, completed_at, id],
            )
            .map_err(|e| format!("Failed to update approval card: {e}"))?;
        if changed == 0 {
            return Err("Approval card was not found.".into());
        }
        get_action_approval_with_conn(&conn, id)
    }

    pub fn list_thread_approvals(&self, thread_id: &str) -> Result<Vec<ActionApproval>, String> {
        let conn = self.lock_conn()?;
        let mut stmt = conn
            .prepare(
                "SELECT id, thread_id, channel_id, message_id, minion_id, minion_name,
                        minion_role_name, minion_character_id, minion_palette_id,
                        app_id, app_name, app_icon_key, tool_name, action_title,
                        risk_level, summary_fields_json, arguments_json, status,
                        decision_note, result_summary, created_at, decided_at, completed_at
                 FROM action_approvals
                 WHERE thread_id = ?1
                 ORDER BY created_at ASC, rowid ASC
                 LIMIT 100",
            )
            .map_err(|e| format!("Failed to query thread approvals: {e}"))?;
        let rows = stmt
            .query_map(params![thread_id], map_action_approval_row)
            .map_err(|e| format!("Failed to read thread approvals: {e}"))?;
        rows.collect::<Result<Vec<_>, _>>()
            .map_err(|e| format!("Failed to load thread approvals: {e}"))
    }

    pub fn list_channel_approvals(&self, channel_id: &str) -> Result<Vec<ActionApproval>, String> {
        let conn = self.lock_conn()?;
        let mut stmt = conn
            .prepare(
                "SELECT id, thread_id, channel_id, message_id, minion_id, minion_name,
                        minion_role_name, minion_character_id, minion_palette_id,
                        app_id, app_name, app_icon_key, tool_name, action_title,
                        risk_level, summary_fields_json, arguments_json, status,
                        decision_note, result_summary, created_at, decided_at, completed_at
                 FROM action_approvals
                 WHERE channel_id = ?1
                 ORDER BY created_at ASC, rowid ASC
                 LIMIT 100",
            )
            .map_err(|e| format!("Failed to query channel approvals: {e}"))?;
        let rows = stmt
            .query_map(params![channel_id], map_action_approval_row)
            .map_err(|e| format!("Failed to read channel approvals: {e}"))?;
        rows.collect::<Result<Vec<_>, _>>()
            .map_err(|e| format!("Failed to load channel approvals: {e}"))
    }

    pub fn list_pending_approvals(&self) -> Result<Vec<ActionApproval>, String> {
        let conn = self.lock_conn()?;
        let mut stmt = conn
            .prepare(
                "SELECT id, thread_id, channel_id, message_id, minion_id, minion_name,
                        minion_role_name, minion_character_id, minion_palette_id,
                        app_id, app_name, app_icon_key, tool_name, action_title,
                        risk_level, summary_fields_json, arguments_json, status,
                        decision_note, result_summary, created_at, decided_at, completed_at
                 FROM action_approvals
                 WHERE status IN ('pending', 'approved', 'running')
                 ORDER BY created_at ASC, rowid ASC
                 LIMIT 100",
            )
            .map_err(|e| format!("Failed to query pending approvals: {e}"))?;
        let rows = stmt
            .query_map([], map_action_approval_row)
            .map_err(|e| format!("Failed to read pending approvals: {e}"))?;
        rows.collect::<Result<Vec<_>, _>>()
            .map_err(|e| format!("Failed to load pending approvals: {e}"))
    }

    // ---- Minion Browser Settings & Show Me Workflows (B6) ----

    pub fn get_minion_browser_settings(
        &self,
        minion_id: &str,
    ) -> Result<MinionBrowserSettings, String> {
        let conn = self.lock_conn()?;
        let _ = get_minion_with_conn(&conn, minion_id)?;
        let existing = conn
            .query_row(
                "SELECT minion_id, access_mode, headless, start_url, updated_at
                 FROM minion_browser_settings
                 WHERE minion_id = ?1",
                params![minion_id],
                map_minion_browser_settings_row,
            )
            .optional()
            .map_err(|e| format!("Failed to read browser settings: {e}"))?;
        Ok(existing.unwrap_or_else(|| MinionBrowserSettings {
            minion_id: minion_id.to_string(),
            access_mode: "off".to_string(),
            headless: false,
            start_url: String::new(),
            updated_at: 0,
        }))
    }

    pub fn list_all_minion_browser_settings(&self) -> Result<Vec<MinionBrowserSettings>, String> {
        let conn = self.lock_conn()?;
        let mut stmt = conn
            .prepare(
                "SELECT minion_id, access_mode, headless, start_url, updated_at
                 FROM minion_browser_settings
                 ORDER BY minion_id ASC",
            )
            .map_err(|e| format!("Failed to query browser settings: {e}"))?;
        let rows = stmt
            .query_map([], map_minion_browser_settings_row)
            .map_err(|e| format!("Failed to read browser settings: {e}"))?;
        rows.collect::<Result<Vec<_>, _>>()
            .map_err(|e| format!("Failed to load browser settings: {e}"))
    }

    pub fn set_minion_browser_settings(
        &self,
        minion_id: &str,
        access_mode: &str,
        headless: bool,
        start_url: &str,
    ) -> Result<MinionBrowserSettings, String> {
        let clean_mode = access_mode.trim();
        if !VALID_BROWSER_ACCESS_MODES.contains(&clean_mode) {
            return Err("Choose Off, Browse & read, or Can interact for browser access.".into());
        }
        let clean_url = clean_optional_browser_url(start_url)?;
        let conn = self.lock_conn()?;
        let _ = get_minion_with_conn(&conn, minion_id)?;
        let now = now_unix_ms();
        conn.execute(
            "INSERT INTO minion_browser_settings (minion_id, access_mode, headless, start_url, updated_at)
             VALUES (?1, ?2, ?3, ?4, ?5)
             ON CONFLICT(minion_id) DO UPDATE SET
                 access_mode = excluded.access_mode,
                 headless = excluded.headless,
                 start_url = excluded.start_url,
                 updated_at = MAX(minion_browser_settings.updated_at + 1, excluded.updated_at)",
            params![minion_id, clean_mode, if headless { 1 } else { 0 }, clean_url, now],
        )
        .map_err(|e| format!("Failed to save browser settings: {e}"))?;
        conn.query_row(
            "SELECT minion_id, access_mode, headless, start_url, updated_at
             FROM minion_browser_settings
             WHERE minion_id = ?1",
            params![minion_id],
            map_minion_browser_settings_row,
        )
        .map_err(|e| format!("Failed to reload browser settings: {e}"))
    }

    pub fn browser_access_active(
        &self,
        minion_id: &str,
        require_interactive: bool,
    ) -> Result<bool, String> {
        let conn = self.lock_conn()?;
        conn.query_row(
            "SELECT EXISTS(
                 SELECT 1 FROM minion_browser_settings
                 WHERE minion_id = ?1
                   AND (access_mode = 'interactive' OR (NOT ?2 AND access_mode = 'read_only'))
             )",
            params![minion_id, require_interactive],
            |row| row.get(0),
        )
        .map_err(|_| "Could not verify browser access.".into())
    }

    pub fn list_browser_workflows(&self, minion_id: &str) -> Result<Vec<BrowserWorkflow>, String> {
        let conn = self.lock_conn()?;
        let mut stmt = conn
            .prepare(
                "SELECT id, minion_id, name, description, start_url, steps_json,
                        last_run_at, created_at, updated_at
                 FROM browser_workflows
                 WHERE minion_id = ?1
                 ORDER BY updated_at DESC, created_at DESC",
            )
            .map_err(|e| format!("Failed to query saved workflows: {e}"))?;
        let rows = stmt
            .query_map(params![minion_id], map_browser_workflow_row)
            .map_err(|e| format!("Failed to read saved workflows: {e}"))?;
        rows.collect::<Result<Vec<_>, _>>()
            .map_err(|e| format!("Failed to load saved workflows: {e}"))
    }

    pub fn list_all_browser_workflows(&self) -> Result<Vec<BrowserWorkflow>, String> {
        let conn = self.lock_conn()?;
        let mut stmt = conn
            .prepare(
                "SELECT id, minion_id, name, description, start_url, steps_json,
                        last_run_at, created_at, updated_at
                 FROM browser_workflows
                 ORDER BY updated_at DESC, created_at DESC",
            )
            .map_err(|e| format!("Failed to query saved workflows: {e}"))?;
        let rows = stmt
            .query_map([], map_browser_workflow_row)
            .map_err(|e| format!("Failed to read saved workflows: {e}"))?;
        rows.collect::<Result<Vec<_>, _>>()
            .map_err(|e| format!("Failed to load saved workflows: {e}"))
    }

    pub fn get_browser_workflow(&self, id: &str) -> Result<BrowserWorkflow, String> {
        let conn = self.lock_conn()?;
        get_browser_workflow_with_conn(&conn, id)
    }

    pub fn create_browser_workflow(
        &self,
        minion_id: &str,
        name: &str,
        description: &str,
        start_url: &str,
        steps: &[BrowserWorkflowStep],
    ) -> Result<BrowserWorkflow, String> {
        let (clean_name, clean_desc, clean_url, clean_steps) =
            validate_workflow_fields(name, description, start_url, steps)?;
        let steps_json = serde_json::to_string(&clean_steps)
            .map_err(|e| format!("Failed to encode workflow steps: {e}"))?;
        let conn = self.lock_conn()?;
        let _ = get_minion_with_conn(&conn, minion_id)?;
        let id = generate_id();
        let now = now_unix_ms();
        conn.execute(
            "INSERT INTO browser_workflows
             (id, minion_id, name, description, start_url, steps_json, last_run_at, created_at, updated_at)
             VALUES (?1, ?2, ?3, ?4, ?5, ?6, NULL, ?7, ?7)",
            params![id, minion_id, clean_name, clean_desc, clean_url, steps_json, now],
        )
        .map_err(|e| format!("Failed to save workflow: {e}"))?;
        get_browser_workflow_with_conn(&conn, &id)
    }

    pub fn update_browser_workflow(
        &self,
        id: &str,
        name: &str,
        description: &str,
        start_url: &str,
        steps: &[BrowserWorkflowStep],
    ) -> Result<BrowserWorkflow, String> {
        let (clean_name, clean_desc, clean_url, clean_steps) =
            validate_workflow_fields(name, description, start_url, steps)?;
        let steps_json = serde_json::to_string(&clean_steps)
            .map_err(|e| format!("Failed to encode workflow steps: {e}"))?;
        let conn = self.lock_conn()?;
        let now = now_unix_ms();
        let changed = conn
            .execute(
                "UPDATE browser_workflows
                 SET name = ?1, description = ?2, start_url = ?3, steps_json = ?4,
                     updated_at = MAX(updated_at + 1, ?5)
                 WHERE id = ?6",
                params![clean_name, clean_desc, clean_url, steps_json, now, id],
            )
            .map_err(|e| format!("Failed to update workflow: {e}"))?;
        if changed == 0 {
            return Err("Saved workflow was not found.".into());
        }
        get_browser_workflow_with_conn(&conn, id)
    }

    pub fn mark_browser_workflow_ran(&self, id: &str) -> Result<BrowserWorkflow, String> {
        let conn = self.lock_conn()?;
        let now = now_unix_ms();
        let changed = conn
            .execute(
                "UPDATE browser_workflows SET last_run_at = ?1 WHERE id = ?2",
                params![now, id],
            )
            .map_err(|e| format!("Failed to record workflow run: {e}"))?;
        if changed == 0 {
            return Err("Saved workflow was not found.".into());
        }
        get_browser_workflow_with_conn(&conn, id)
    }

    pub fn delete_browser_workflow(&self, id: &str) -> Result<(), String> {
        let conn = self.lock_conn()?;
        let changed = conn
            .execute("DELETE FROM browser_workflows WHERE id = ?1", params![id])
            .map_err(|e| format!("Failed to delete workflow: {e}"))?;
        if changed == 0 {
            return Err("Saved workflow was not found.".into());
        }
        Ok(())
    }

    // ---- Scheduled Automations & Morning Briefing (B7) ----

    pub fn list_automations(&self) -> Result<Vec<Automation>, String> {
        let conn = self.lock_conn()?;
        let mut stmt = conn
            .prepare(
                "SELECT id, minion_id, name, prompt, workflow_id, schedule_kind, schedule_time,
                        schedule_days_json, interval_hours, enabled, catch_up_missed, delivery_mode,
                        finish_check_json, next_run_at, last_run_at, last_status, created_at, updated_at
                 FROM automations
                 ORDER BY enabled DESC, COALESCE(next_run_at, 9223372036854775807) ASC, updated_at DESC",
            )
            .map_err(|e| format!("Failed to query automations: {e}"))?;
        let rows = stmt
            .query_map([], map_automation_row)
            .map_err(|e| format!("Failed to read automations: {e}"))?;
        rows.collect::<Result<Vec<_>, _>>()
            .map_err(|e| format!("Failed to load automations: {e}"))
    }

    pub fn get_automation(&self, id: &str) -> Result<Automation, String> {
        let conn = self.lock_conn()?;
        get_automation_with_conn(&conn, id)
    }

    pub fn save_automation(
        &self,
        input: &SaveAutomationInput,
        next_run_at: Option<i64>,
    ) -> Result<Automation, String> {
        let validated = validate_automation_input(input)?;
        let conn = self.lock_conn()?;
        let _ = get_minion_with_conn(&conn, &validated.minion_id)?;
        if let Some(ref wf_id) = validated.workflow_id {
            let wf = get_browser_workflow_with_conn(&conn, wf_id)?;
            if wf.minion_id != validated.minion_id {
                return Err("Choose a Show Me workflow that belongs to this teammate.".into());
            }
        }
        let days_json = serde_json::to_string(&validated.schedule_days)
            .map_err(|_| "Could not encode schedule days.")?;
        let check_json = serde_json::to_string(&validated.finish_check)
            .map_err(|_| "Could not encode finish check rules.")?;
        let now = now_unix_ms();
        let effective_next = if validated.enabled { next_run_at } else { None };

        if let Some(ref existing_id) = input.id {
            let changed = conn
                .execute(
                    "UPDATE automations
                     SET minion_id = ?1, name = ?2, prompt = ?3, workflow_id = ?4,
                         schedule_kind = ?5, schedule_time = ?6, schedule_days_json = ?7,
                         interval_hours = ?8, enabled = ?9, catch_up_missed = ?10,
                         delivery_mode = ?11, finish_check_json = ?12, next_run_at = ?13,
                         updated_at = MAX(updated_at + 1, ?14)
                     WHERE id = ?15",
                    params![
                        validated.minion_id,
                        validated.name,
                        validated.prompt,
                        validated.workflow_id,
                        validated.schedule_kind,
                        validated.schedule_time,
                        days_json,
                        validated.interval_hours as i64,
                        if validated.enabled { 1 } else { 0 },
                        if validated.catch_up_missed { 1 } else { 0 },
                        validated.delivery_mode,
                        check_json,
                        effective_next,
                        now,
                        existing_id
                    ],
                )
                .map_err(|e| format!("Failed to update automation: {e}"))?;
            if changed == 0 {
                return Err("Automation was not found.".into());
            }
            get_automation_with_conn(&conn, existing_id)
        } else {
            let id = generate_id();
            conn.execute(
                "INSERT INTO automations
                 (id, minion_id, name, prompt, workflow_id, schedule_kind, schedule_time,
                  schedule_days_json, interval_hours, enabled, catch_up_missed, delivery_mode,
                  finish_check_json, next_run_at, last_run_at, last_status, created_at, updated_at)
                 VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11, ?12, ?13, ?14, NULL, NULL, ?15, ?15)",
                params![
                    id,
                    validated.minion_id,
                    validated.name,
                    validated.prompt,
                    validated.workflow_id,
                    validated.schedule_kind,
                    validated.schedule_time,
                    days_json,
                    validated.interval_hours as i64,
                    if validated.enabled { 1 } else { 0 },
                    if validated.catch_up_missed { 1 } else { 0 },
                    validated.delivery_mode,
                    check_json,
                    effective_next,
                    now
                ],
            )
            .map_err(|e| format!("Failed to create automation: {e}"))?;
            get_automation_with_conn(&conn, &id)
        }
    }

    pub fn set_automation_enabled(
        &self,
        id: &str,
        enabled: bool,
    ) -> Result<Automation, String> {
        let conn = self.lock_conn()?;
        let now = now_unix_ms();
        let mut item = get_automation_with_conn(&conn, id)?;
        item.enabled = enabled;
        let effective_next = crate::scheduler::compute_next_for_automation(&item, now);
        let changed = conn
            .execute(
                "UPDATE automations
                 SET enabled = ?1, next_run_at = ?2, updated_at = MAX(updated_at + 1, ?3)
                 WHERE id = ?4",
                params![if enabled { 1 } else { 0 }, effective_next, now, id],
            )
            .map_err(|e| format!("Failed to update automation: {e}"))?;
        if changed == 0 {
            return Err("Automation was not found.".into());
        }
        get_automation_with_conn(&conn, id)
    }

    pub fn delete_automation(&self, id: &str) -> Result<(), String> {
        let conn = self.lock_conn()?;
        let changed = conn
            .execute("DELETE FROM automations WHERE id = ?1 AND NOT EXISTS (
                SELECT 1 FROM automation_runs WHERE automation_id = ?1 AND status IN ('running','needs_approval'))", params![id])
            .map_err(|e| format!("Failed to delete automation: {e}"))?;
        if changed == 0 {
            return Err("Stop the active run before deleting this schedule.".into());
        }
        Ok(())
    }

    /// Atomically claims due enabled automations, advances their `next_run_at`, and
    /// classifies overdue runs as `"catch_up"` (within `catch_up_window_ms`) or skips stale runs.
    pub fn claim_due_automations<F>(
        &self,
        now_ms: i64,
        catch_up_window_ms: i64,
        compute_next: F,
    ) -> Result<Vec<(Automation, AutomationRun)>, String>
    where
        F: Fn(&Automation, i64) -> Option<i64>,
    {
        let mut guard = self.lock_conn()?;
        let tx = guard
            .transaction_with_behavior(rusqlite::TransactionBehavior::Immediate)
            .map_err(|_| "Could not check scheduled automations.")?;
        let due: Vec<Automation> = {
            let mut stmt = tx
                .prepare(
                    "SELECT a.id, a.minion_id, a.name, a.prompt, a.workflow_id, a.schedule_kind,
                            a.schedule_time, a.schedule_days_json, a.interval_hours, a.enabled,
                            a.catch_up_missed, a.delivery_mode, a.finish_check_json, a.next_run_at,
                            a.last_run_at, a.last_status, a.created_at, a.updated_at
                     FROM automations a
                     WHERE a.enabled = 1
                       AND a.next_run_at IS NOT NULL
                       AND a.next_run_at <= ?1
                       AND NOT EXISTS (
                           SELECT 1 FROM automation_runs r
                           WHERE r.automation_id = a.id AND r.status IN ('running', 'needs_approval')
                       )
                     ORDER BY a.next_run_at ASC
                     LIMIT 8",
                )
                .map_err(|e| format!("Failed to query due automations: {e}"))?;
            let rows = stmt
                .query_map(params![now_ms], map_automation_row)
                .map_err(|e| format!("Failed to read due automations: {e}"))?;
            rows.collect::<Result<Vec<_>, _>>()
                .map_err(|e| format!("Failed to load due automations: {e}"))?
        };

        let mut claimed = Vec::new();
        for mut item in due {
            let scheduled_for = item.next_run_at.unwrap_or(now_ms);
            let occ_key = format_occurrence_key(&item.id, scheduled_for);
            let next_after = compute_next(&item, now_ms);
            tx.execute(
                "UPDATE automations SET next_run_at = ?1 WHERE id = ?2",
                params![next_after, item.id],
            )
            .map_err(|e| format!("Failed to advance automation schedule: {e}"))?;
            item.next_run_at = next_after;

            let lag_ms = now_ms.saturating_sub(scheduled_for);
            if lag_ms > 5 * 60 * 1000 {
                if !item.catch_up_missed || lag_ms > catch_up_window_ms {
                    let reason = if !item.catch_up_missed {
                        "Missed while M Bots was closed (catch-up is turned off)."
                    } else {
                        "Missed by more than 12 hours while M Bots was closed."
                    };
                    let _ = Self::insert_missed_run(&tx, &item, scheduled_for, now_ms, &occ_key, reason);
                    continue;
                }
                let run = Self::insert_run_with_occurrence(
                    &tx,
                    &item,
                    "catch_up",
                    Some(&occ_key),
                    Some(scheduled_for),
                )?;
                claimed.push((item, run));
            } else {
                let run = Self::insert_run_with_occurrence(
                    &tx,
                    &item,
                    "scheduled",
                    Some(&occ_key),
                    Some(scheduled_for),
                )?;
                claimed.push((item, run));
            }
        }
        tx.commit()
            .map_err(|_| "Could not commit claimed automations.")?;
        Ok(claimed)
    }

    pub fn update_automation_next_run_at(
        &self,
        id: &str,
        next_run_at: Option<i64>,
    ) -> Result<(), String> {
        let conn = self.lock_conn()?;
        conn.execute(
            "UPDATE automations SET next_run_at = ?1 WHERE id = ?2",
            params![next_run_at, id],
        )
        .map_err(|e| format!("Failed to reconcile automation schedule: {e}"))?;
        Ok(())
    }

    pub fn begin_automation_run(&self, item: &Automation, trigger: &str) -> Result<AutomationRun, String> {
        let mut guard = self.lock_conn()?;
        let tx = guard.transaction_with_behavior(rusqlite::TransactionBehavior::Immediate)
            .map_err(|_| "Could not start this run.")?;
        let mut consumed_due: Option<i64> = None;
        if !item.id.is_empty() {
            let current = get_automation_with_conn(&tx, &item.id)?;
            if &current != item {
                return Err("This schedule changed. Refresh and try again.".into());
            }
            // A manual run at the scheduled time consumes that occurrence too.
            let now = now_unix_ms();
            if current.enabled && current.next_run_at.is_some_and(|due| due <= now) {
                consumed_due = current.next_run_at;
                let next = crate::scheduler::compute_next_for_automation(item, now);
                tx.execute("UPDATE automations SET next_run_at = ?1 WHERE id = ?2", params![next, item.id])
                    .map_err(|_| "Could not advance this schedule.")?;
            }
        }
        let occ_key = consumed_due.map(|due| format_occurrence_key(&item.id, due));
        let run = Self::insert_run_with_occurrence(
            &tx,
            item,
            trigger,
            occ_key.as_deref(),
            consumed_due,
        )?;
        tx.commit().map_err(|_| "Could not save this run.")?;
        Ok(run)
    }

    fn insert_missed_run(
        conn: &Connection,
        item: &Automation,
        scheduled_for: i64,
        recorded_at: i64,
        occurrence_key: &str,
        reason: &str,
    ) -> Result<(), String> {
        let exists: bool = conn
            .query_row(
                "SELECT EXISTS(SELECT 1 FROM automation_runs WHERE occurrence_key = ?1)",
                params![occurrence_key],
                |row| row.get(0),
            )
            .map_err(|_| "Could not check missed run history.")?;
        if exists {
            return Ok(());
        }
        let minion = get_minion_with_conn(conn, &item.minion_id)?;
        let role = get_role_with_conn(conn, &minion.role_id)?;
        let id = generate_id();
        conn.execute(
            "INSERT INTO automation_runs
             (id, automation_id, minion_id, minion_name, minion_role_name,
              minion_character_id, minion_palette_id, automation_name, trigger_kind,
              status, provider_id, model_id, used_backup_model, backup_reason,
              finish_check_passed, finish_check_summary, retry_count, summary_markdown,
              thread_id, message_id, error_text, acknowledged_at, started_at, completed_at,
              occurrence_key, scheduled_for_at)
             VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, 'missed', 'missed', ?9, ?10, 0, NULL,
                     NULL, NULL, 0, '', NULL, NULL, ?11, ?12, ?13, ?12, ?14, ?13)",
            params![
                id,
                item.id,
                minion.id,
                minion.name,
                role.name,
                minion.character_id,
                minion.palette_id,
                item.name,
                minion.provider_id,
                minion.model_id,
                reason,
                recorded_at,
                scheduled_for,
                occurrence_key,
            ],
        )
        .map_err(|e| format!("Failed to record missed automation run: {e}"))?;
        Ok(())
    }

    fn insert_run_with_occurrence(
        conn: &Connection,
        item: &Automation,
        trigger: &str,
        occurrence_key: Option<&str>,
        scheduled_for_at: Option<i64>,
    ) -> Result<AutomationRun, String> {
        let auto_id = (!item.id.is_empty()).then_some(&item.id);
        let active: bool = conn.query_row(
            "SELECT EXISTS(SELECT 1 FROM automation_runs WHERE automation_id IS ?1
             AND status IN ('running','needs_approval'))", params![auto_id], |row| row.get(0))
            .map_err(|_| "Could not check the current run.")?;
        if active {
            return Err("This automation is already running.".into());
        }
        let minion = get_minion_with_conn(conn, &item.minion_id)?;
        let role = get_role_with_conn(conn, &minion.role_id)?;
        let id = generate_id();
        let now = now_unix_ms();
        conn.execute(
            "INSERT INTO automation_runs
             (id, automation_id, minion_id, minion_name, minion_role_name,
              minion_character_id, minion_palette_id, automation_name, trigger_kind,
              status, provider_id, model_id, used_backup_model, backup_reason,
              finish_check_passed, finish_check_summary, retry_count, summary_markdown,
              thread_id, message_id, error_text, acknowledged_at, started_at, completed_at,
              occurrence_key, scheduled_for_at)
             VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, 'running', ?10, ?11, 0, NULL,
                     NULL, NULL, 0, '', NULL, NULL, NULL, NULL, ?12, NULL, ?13, ?14)",
            params![
                id,
                auto_id,
                minion.id,
                minion.name,
                role.name,
                minion.character_id,
                minion.palette_id,
                item.name,
                trigger,
                minion.provider_id,
                minion.model_id,
                now,
                occurrence_key,
                scheduled_for_at,
            ],
        )
        .map_err(|e| format!("Failed to start automation run: {e}"))?;
        if let Some(auto_id) = auto_id {
            conn.execute(
                "UPDATE automations SET last_run_at = ?1, last_status = 'running' WHERE id = ?2",
                params![now, auto_id],
            ).map_err(|_| "Could not update this schedule.")?;
        }
        get_automation_run_with_conn(conn, &id)
    }

    pub fn set_run_waiting(&self, run_id: &str, waiting: bool) -> Result<AutomationRun, String> {
        let conn = self.lock_conn()?;
        let status = if waiting { "needs_approval" } else { "running" };
        let changed = conn.execute(
            "UPDATE automation_runs SET status = ?2 WHERE id = ?1
             AND status IN ('running', 'needs_approval') AND status != ?2",
            params![run_id, status],
        ).map_err(|_| "Could not update the approval status.")?;
        let run = get_automation_run_with_conn(&conn, run_id)?;
        if changed > 0 {
            conn.execute("UPDATE automations SET last_status = ?1 WHERE id = ?2",
                params![status, run.automation_id]).map_err(|_| "Could not update this schedule.")?;
        }
        Ok(run)
    }

    #[allow(clippy::too_many_arguments)]
    pub fn finalize_automation_run(
        &self,
        run_id: &str,
        status: &str,
        provider_id: Option<&str>,
        model_id: Option<&str>,
        used_backup_model: bool,
        backup_reason: Option<&str>,
        finish_check_passed: Option<bool>,
        finish_check_summary: Option<&str>,
        retry_count: u8,
        summary_markdown: &str,
        thread_id: Option<&str>,
        message_id: Option<&str>,
        error_text: Option<&str>,
    ) -> Result<AutomationRun, String> {
        self.finalize_automation_run_with_routing(
            run_id,
            status,
            provider_id,
            model_id,
            used_backup_model,
            backup_reason,
            finish_check_passed,
            finish_check_summary,
            retry_count,
            summary_markdown,
            thread_id,
            message_id,
            error_text,
            None,
        )
    }

    #[allow(clippy::too_many_arguments)]
    pub fn finalize_automation_run_with_routing(
        &self,
        run_id: &str,
        status: &str,
        provider_id: Option<&str>,
        model_id: Option<&str>,
        used_backup_model: bool,
        backup_reason: Option<&str>,
        finish_check_passed: Option<bool>,
        finish_check_summary: Option<&str>,
        retry_count: u8,
        summary_markdown: &str,
        thread_id: Option<&str>,
        message_id: Option<&str>,
        error_text: Option<&str>,
        routing: Option<&RoutingAuditMeta>,
    ) -> Result<AutomationRun, String> {
        let conn = self.lock_conn()?;
        let now = now_unix_ms();
        let clean_summary: String = summary_markdown.chars().take(12_000).collect();
        let clean_error = error_text
            .map(str::trim)
            .filter(|s| !s.is_empty())
            .map(|s| s.chars().take(500).collect::<String>());
        let clean_backup = backup_reason
            .map(str::trim)
            .filter(|s| !s.is_empty())
            .map(|s| s.chars().take(300).collect::<String>());
        let clean_fc = finish_check_summary
            .map(str::trim)
            .filter(|s| !s.is_empty())
            .map(|s| s.chars().take(400).collect::<String>());
        let (sel_mode, sel_reason, fb_state, fb_reason) = sanitize_routing_meta(routing);

        let changed = conn
            .execute(
                "UPDATE automation_runs
                 SET status = ?1,
                     provider_id = COALESCE(?2, provider_id),
                     model_id = ?3,
                     used_backup_model = ?4,
                     backup_reason = ?5,
                     finish_check_passed = ?6,
                     finish_check_summary = ?7,
                     retry_count = ?8,
                     summary_markdown = ?9,
                     thread_id = (SELECT id FROM threads WHERE id = ?10),
                     message_id = COALESCE(?11, message_id),
                     error_text = ?12,
                     completed_at = ?13,
                     selection_mode = COALESCE(?14, selection_mode),
                     selection_reason = COALESCE(?15, selection_reason),
                     fallback_state = COALESCE(?16, fallback_state),
                     fallback_reason = COALESCE(?17, fallback_reason)
                 WHERE id = ?18 AND status IN ('running', 'needs_approval')" ,
                params![
                    status,
                    provider_id,
                    model_id,
                    if used_backup_model { 1 } else { 0 },
                    clean_backup,
                    finish_check_passed.map(|b| if b { 1i64 } else { 0i64 }),
                    clean_fc,
                    retry_count as i64,
                    clean_summary,
                    thread_id,
                    message_id,
                    clean_error,
                    now,
                    sel_mode,
                    sel_reason,
                    fb_state,
                    fb_reason,
                    run_id
                ],
            )
            .map_err(|e| format!("Failed to finalize automation run: {e}"))?;
        if changed == 0 {
            return Err("Automation run was not found.".into());
        }
        let run = get_automation_run_with_conn(&conn, run_id)?;
        if let Some(ref auto_id) = run.automation_id {
            let _ = conn.execute(
                "UPDATE automations SET last_run_at = ?1, last_status = ?2 WHERE id = ?3",
                params![now, status, auto_id],
            );
        }
        Ok(run)
    }

    pub fn set_automation_run_knowledge_citations(
        &self,
        run_id: &str,
        citations: &[KnowledgeCitation],
    ) -> Result<(), String> {
        let conn = self.lock_conn()?;
        let json = if citations.is_empty() {
            None
        } else {
            Some(
                serde_json::to_string(citations)
                    .map_err(|e| format!("Failed to serialize run knowledge citations: {e}"))?,
            )
        };
        conn.execute(
            "UPDATE automation_runs SET knowledge_citations_json = ?2 WHERE id = ?1",
            params![run_id, json],
        )
        .map_err(|e| format!("Failed to save automation run knowledge citations: {e}"))?;
        Ok(())
    }

    pub fn list_automation_runs(
        &self,
        automation_id: Option<&str>,
        limit: usize,
    ) -> Result<Vec<AutomationRun>, String> {
        let conn = self.lock_conn()?;
        let cap = limit.clamp(1, 100) as i64;
        if let Some(auto_id) = automation_id {
            let mut stmt = conn
                .prepare(
                    "SELECT id, automation_id, minion_id, minion_name, minion_role_name,
                            minion_character_id, minion_palette_id, automation_name, trigger_kind,
                            status, provider_id, model_id, used_backup_model, backup_reason,
                            finish_check_passed, finish_check_summary, retry_count, summary_markdown,
                            thread_id, message_id, error_text, acknowledged_at, started_at, completed_at,
                            selection_mode, selection_reason, fallback_state, fallback_reason,
                            knowledge_citations_json, occurrence_key, scheduled_for_at
                     FROM automation_runs
                     WHERE automation_id = ?1
                     ORDER BY COALESCE(scheduled_for_at, started_at) DESC, rowid DESC
                     LIMIT ?2",
                )
                .map_err(|e| format!("Failed to query automation runs: {e}"))?;
            let rows = stmt
                .query_map(params![auto_id, cap], map_automation_run_row)
                .map_err(|e| format!("Failed to read automation runs: {e}"))?;
            rows.collect::<Result<Vec<_>, _>>()
                .map_err(|e| format!("Failed to load automation runs: {e}"))
        } else {
            let mut stmt = conn
                .prepare(
                    "SELECT id, automation_id, minion_id, minion_name, minion_role_name,
                            minion_character_id, minion_palette_id, automation_name, trigger_kind,
                            status, provider_id, model_id, used_backup_model, backup_reason,
                            finish_check_passed, finish_check_summary, retry_count, summary_markdown,
                            thread_id, message_id, error_text, acknowledged_at, started_at, completed_at,
                            selection_mode, selection_reason, fallback_state, fallback_reason,
                            knowledge_citations_json, occurrence_key, scheduled_for_at
                     FROM automation_runs
                     ORDER BY COALESCE(scheduled_for_at, started_at) DESC, rowid DESC
                     LIMIT ?1",
                )
                .map_err(|e| format!("Failed to query recent automation runs: {e}"))?;
            let rows = stmt
                .query_map(params![cap], map_automation_run_row)
                .map_err(|e| format!("Failed to read recent automation runs: {e}"))?;
            rows.collect::<Result<Vec<_>, _>>()
                .map_err(|e| format!("Failed to load recent automation runs: {e}"))
        }
    }

    pub fn list_automation_runs_in_range(
        &self,
        start_ms: i64,
        end_ms: i64,
        limit: usize,
    ) -> Result<Vec<AutomationRun>, String> {
        let conn = self.lock_conn()?;
        let cap = limit.clamp(1, 500) as i64;
        let mut stmt = conn
            .prepare(
                "SELECT id, automation_id, minion_id, minion_name, minion_role_name,
                        minion_character_id, minion_palette_id, automation_name, trigger_kind,
                        status, provider_id, model_id, used_backup_model, backup_reason,
                        finish_check_passed, finish_check_summary, retry_count, summary_markdown,
                        thread_id, message_id, error_text, acknowledged_at, started_at, completed_at,
                        selection_mode, selection_reason, fallback_state, fallback_reason,
                        knowledge_citations_json, occurrence_key, scheduled_for_at
                 FROM automation_runs
                 WHERE (COALESCE(scheduled_for_at, started_at) >= ?1 AND COALESCE(scheduled_for_at, started_at) <= ?2)
                    OR status IN ('running', 'needs_approval')
                 ORDER BY COALESCE(scheduled_for_at, started_at) ASC, rowid ASC
                 LIMIT ?3",
            )
            .map_err(|e| format!("Failed to query calendar automation runs: {e}"))?;
        let rows = stmt
            .query_map(params![start_ms, end_ms, cap], map_automation_run_row)
            .map_err(|e| format!("Failed to read calendar automation runs: {e}"))?;
        rows.collect::<Result<Vec<_>, _>>()
            .map_err(|e| format!("Failed to load calendar automation runs: {e}"))
    }

    pub fn list_recent_briefing_runs(
        &self,
        since_ms: i64,
        limit: usize,
    ) -> Result<Vec<AutomationRun>, String> {
        let conn = self.lock_conn()?;
        let cap = limit.clamp(1, 60) as i64;
        let mut stmt = conn
            .prepare(
                "SELECT id, automation_id, minion_id, minion_name, minion_role_name,
                        minion_character_id, minion_palette_id, automation_name, trigger_kind,
                        status, provider_id, model_id, used_backup_model, backup_reason,
                        finish_check_passed, finish_check_summary, retry_count, summary_markdown,
                        thread_id, message_id, error_text, acknowledged_at, started_at, completed_at,
                        selection_mode, selection_reason, fallback_state, fallback_reason,
                        knowledge_citations_json, occurrence_key, scheduled_for_at
                 FROM automation_runs
                 WHERE status != 'missed' AND (started_at >= ?1 OR acknowledged_at IS NULL)
                 ORDER BY started_at DESC, rowid DESC
                 LIMIT ?2",
            )
            .map_err(|e| format!("Failed to query briefing runs: {e}"))?;
        let rows = stmt
            .query_map(params![since_ms, cap], map_automation_run_row)
            .map_err(|e| format!("Failed to read briefing runs: {e}"))?;
        rows.collect::<Result<Vec<_>, _>>()
            .map_err(|e| format!("Failed to load briefing runs: {e}"))
    }

    pub fn acknowledge_briefing_runs(&self, run_ids: Option<&[String]>) -> Result<usize, String> {
        let conn = self.lock_conn()?;
        let now = now_unix_ms();
        match run_ids {
            Some(ids) => {
                let mut total = 0usize;
                for id in ids {
                    total += conn
                        .execute(
                            "UPDATE automation_runs SET acknowledged_at = ?1 WHERE id = ?2 AND acknowledged_at IS NULL AND status NOT IN ('running','needs_approval')",
                            params![now, id],
                        )
                        .map_err(|e| format!("Failed to mark briefing read: {e}"))?;
                }
                Ok(total)
            }
            _ => conn
                .execute(
                    "UPDATE automation_runs SET acknowledged_at = ?1 WHERE acknowledged_at IS NULL AND status NOT IN ('running','needs_approval')",
                    params![now],
                )
                .map_err(|e| format!("Failed to mark briefing read: {e}")),
        }
    }

    // -------------------------------------------------------------------------
    // B.06 · Usage records, opt-in outside history access & quota snapshots
    // -------------------------------------------------------------------------

    pub fn insert_usage_record(&self, input: &NewUsageRecord) -> Result<UsageRecord, String> {
        self.insert_usage_record_inner(input, None)
    }

    #[cfg(test)]
    pub fn insert_usage_record_at(
        &self,
        input: &NewUsageRecord,
        created_at: i64,
    ) -> Result<UsageRecord, String> {
        self.insert_usage_record_inner(input, Some(created_at))
    }

    fn insert_usage_record_inner(
        &self,
        input: &NewUsageRecord,
        created_at_override: Option<i64>,
    ) -> Result<UsageRecord, String> {
        let validated = validate_usage_record(input)?;
        let mut conn = self.lock_conn()?;
        let tx = conn
            .transaction_with_behavior(rusqlite::TransactionBehavior::Immediate)
            .map_err(|e| format!("Failed to begin usage record write: {e}"))?;
        let id = format!("use-{}", generate_id());
        // Capture production local clock strictly AFTER acquiring SQLite's BEGIN IMMEDIATE
        // write lock so cross-connection writers cannot delay commit past created_at (Review #8 H1).
        let created_at = created_at_override.unwrap_or_else(now_unix_ms);
        // If a prior removal left pending reconciliation in SQLite and the transient fault has
        // since cleared, drain it inside a savepoint BEFORE inserting new imported usage so
        // pre-removal warnings retire before the reimported rows land. If the fault is still
        // active, roll back only the savepoint so the imported usage commit stays intact.
        if tx
            .query_row(
                "SELECT EXISTS(SELECT 1 FROM settings WHERE key = 'usage_pending_removal_reconcile')",
                [],
                |r| r.get::<_, i64>(0),
            )
            .map_err(|e| format!("Failed to check pending removal reconciliation: {e}"))?
            != 0
        {
            if tx.is_autocommit()
                || tx.execute_batch("SAVEPOINT sp_pre_import_reconcile").is_err()
                || tx.is_autocommit()
            {
                return Err("Failed to prepare pending budget reconciliation.".to_string());
            }
            match drain_pending_removal_reconcile_in_tx(&tx) {
                Ok(_) => {
                    tx.execute_batch("RELEASE SAVEPOINT sp_pre_import_reconcile")
                        .map_err(|e| format!("Failed to release pre-import savepoint: {e}"))?;
                }
                Err(_) => {
                    if tx.is_autocommit()
                        || tx
                            .execute_batch(
                                "ROLLBACK TO SAVEPOINT sp_pre_import_reconcile;
                                 RELEASE SAVEPOINT sp_pre_import_reconcile;",
                            )
                            .is_err()
                        || tx.is_autocommit()
                    {
                        return Err(
                            "Failed to recover transaction after pre-import budget reconciliation."
                                .to_string(),
                        );
                    }
                }
            }
        }
        tx.execute(
            "INSERT INTO usage_records (
                id, source, dedup_key, computer_id, provider_id, account_id,
                account_name_snapshot, model_id, attempt_kind, attempt_number,
                status, minion_id, minion_name_snapshot, thread_id, channel_id,
                automation_run_id, external_session_id,
                uncached_input_tokens, cache_read_tokens, cache_write_tokens,
                output_tokens, reasoning_tokens, usage_coverage,
                estimated_cost_usd, estimated_cache_savings_usd, reported_cost_usd,
                pricing_version, started_at, completed_at, duration_ms, created_at,
                selection_mode, selection_reason, fallback_state
             ) VALUES (
                ?1, ?2, ?3, ?4, ?5, ?6,
                ?7, ?8, ?9, ?10,
                ?11, ?12, ?13, ?14, ?15,
                ?16, ?17,
                ?18, ?19, ?20,
                ?21, ?22, ?23,
                ?24, ?25, ?26,
                ?27, ?28, ?29, ?30, ?31,
                ?32, ?33, ?34
             )",
            params![
                id,
                validated.source,
                validated.dedup_key,
                validated.computer_id,
                validated.provider_id,
                validated.account_id,
                validated.account_name_snapshot,
                validated.model_id,
                validated.attempt_kind,
                validated.attempt_number,
                validated.status,
                validated.minion_id,
                validated.minion_name_snapshot,
                validated.thread_id,
                validated.channel_id,
                validated.automation_run_id,
                validated.external_session_id,
                validated.uncached_input_tokens,
                validated.cache_read_tokens,
                validated.cache_write_tokens,
                validated.output_tokens,
                validated.reasoning_tokens,
                validated.usage_coverage,
                validated.estimated_cost_usd,
                validated.estimated_cache_savings_usd,
                validated.reported_cost_usd,
                validated.pricing_version,
                validated.started_at,
                validated.completed_at,
                validated.duration_ms,
                created_at,
                validated.selection_mode,
                validated.selection_reason,
                validated.fallback_state
            ],
        )
        .map_err(|e| format!("Failed to record usage attempt: {e}"))?;
        let record = get_usage_record_with_conn(&tx, &id)?;
        tx.commit()
            .map_err(|e| format!("Failed to commit usage record: {e}"))?;
        self.bump_usage_write_rev();
        Ok(record)
    }

    /// Idempotent cross-computer usage ingestion keyed by `remote_job_id`.
    /// Returns `(record, true)` when newly inserted or `(existing_record, false)` on duplicate replay.
    pub fn insert_remote_usage_record(
        &self,
        remote_job_id: &str,
        input: &NewUsageRecord,
    ) -> Result<(UsageRecord, bool), String> {
        let clean_job = remote_job_id.trim();
        if clean_job.is_empty() {
            return Err("Remote usage record requires a durable job id.".to_string());
        }
        let validated = validate_usage_record(input)?;
        let mut conn = self.lock_conn()?;
        let tx = conn
            .transaction_with_behavior(rusqlite::TransactionBehavior::Immediate)
            .map_err(|e| format!("Failed to begin remote usage record write: {e}"))?;

        if let Some(existing_id) = tx
            .query_row(
                "SELECT id FROM usage_records WHERE remote_job_id = ?1 LIMIT 1",
                params![clean_job],
                |r| r.get::<_, String>(0),
            )
            .optional()
            .map_err(|e| format!("Failed to check existing remote usage record: {e}"))?
        {
            let existing = get_usage_record_with_conn(&tx, &existing_id)?;
            tx.commit()
                .map_err(|e| format!("Failed to finish remote usage dedup check: {e}"))?;
            return Ok((existing, false));
        }

        let id = format!("use-{}", generate_id());
        let created_at = now_unix_ms();
        tx.execute(
            "INSERT INTO usage_records (
                id, source, dedup_key, computer_id, provider_id, account_id,
                account_name_snapshot, model_id, attempt_kind, attempt_number,
                status, minion_id, minion_name_snapshot, thread_id, channel_id,
                automation_run_id, external_session_id,
                uncached_input_tokens, cache_read_tokens, cache_write_tokens,
                output_tokens, reasoning_tokens, usage_coverage,
                estimated_cost_usd, estimated_cache_savings_usd, reported_cost_usd,
                pricing_version, started_at, completed_at, duration_ms, created_at,
                selection_mode, selection_reason, fallback_state, remote_job_id
             ) VALUES (
                ?1, ?2, ?3, ?4, ?5, ?6,
                ?7, ?8, ?9, ?10,
                ?11, ?12, ?13, ?14, ?15,
                ?16, ?17,
                ?18, ?19, ?20,
                ?21, ?22, ?23,
                ?24, ?25, ?26,
                ?27, ?28, ?29, ?30, ?31,
                ?32, ?33, ?34, ?35
             )",
            params![
                id,
                validated.source,
                validated.dedup_key,
                validated.computer_id,
                validated.provider_id,
                validated.account_id,
                validated.account_name_snapshot,
                validated.model_id,
                validated.attempt_kind,
                validated.attempt_number,
                validated.status,
                validated.minion_id,
                validated.minion_name_snapshot,
                validated.thread_id,
                validated.channel_id,
                validated.automation_run_id,
                validated.external_session_id,
                validated.uncached_input_tokens,
                validated.cache_read_tokens,
                validated.cache_write_tokens,
                validated.output_tokens,
                validated.reasoning_tokens,
                validated.usage_coverage,
                validated.estimated_cost_usd,
                validated.estimated_cache_savings_usd,
                validated.reported_cost_usd,
                validated.pricing_version,
                validated.started_at,
                validated.completed_at,
                validated.duration_ms,
                created_at,
                validated.selection_mode,
                validated.selection_reason,
                validated.fallback_state,
                clean_job
            ],
        )
        .map_err(|e| format!("Failed to record remote usage attempt: {e}"))?;
        let record = get_usage_record_with_conn(&tx, &id)?;
        tx.commit()
            .map_err(|e| format!("Failed to commit remote usage record: {e}"))?;
        self.bump_usage_write_rev();
        Ok((record, true))
    }

    /// Upserts a non-local read-only mirror entry in `provider_accounts` (with `auto_eligible = 0`)
    /// so `provider_quota_snapshots` can track shared subscription limits across paired computers
    /// without exposing credentials or letting local routing select a remote account directly.
    pub fn upsert_remote_mirror_account(
        &self,
        computer_id: &str,
        remote_account_id: &str,
        provider_id: &str,
        name: &str,
        default_model: Option<&str>,
    ) -> Result<String, String> {
        let clean_comp = validate_computer_id(computer_id)?;
        if clean_comp == LOCAL_COMPUTER_ID {
            return Err("Remote mirror account requires a non-local computer id.".to_string());
        }
        let clean_prov = validate_provider_id(provider_id)?;
        let clean_aid = remote_account_id.trim();
        if clean_aid.is_empty() {
            return Err("Remote account id is required.".to_string());
        }
        let mirror_id = format!("rem:{clean_comp}:{clean_aid}");
        let clean_name: String = name
            .trim()
            .chars()
            .filter(|c| !c.is_control())
            .take(80)
            .collect();
        let display_name = if clean_name.is_empty() {
            clean_aid.to_string()
        } else {
            clean_name
        };
        let clean_model = validate_optional_model(default_model)?;
        let now = now_unix_ms();
        let conn = self.lock_conn()?;
        conn.execute(
            "INSERT INTO provider_accounts (
                 id, computer_id, provider_id, name, profile_kind, profile_slug,
                 binary_override, default_model, enabled, auto_eligible, created_at, updated_at
             ) VALUES (?1, ?2, ?3, ?4, 'system', NULL, NULL, ?5, 1, 0, ?6, ?6)
             ON CONFLICT(id) DO UPDATE SET
                 provider_id = excluded.provider_id,
                 name = excluded.name,
                 default_model = excluded.default_model,
                 updated_at = excluded.updated_at",
            params![mirror_id, clean_comp, clean_prov, display_name, clean_model, now],
        )
        .map_err(|e| format!("Failed to mirror remote provider account: {e}"))?;
        Ok(mirror_id)
    }

    pub fn insert_imported_usage_record(
        &self,
        input: &NewUsageRecord,
    ) -> Result<ImportedInsertOutcome, String> {
        self.insert_imported_usage_record_inner(input, None)
    }

    #[cfg(test)]
    pub fn insert_imported_usage_record_at(
        &self,
        input: &NewUsageRecord,
        created_at: i64,
    ) -> Result<ImportedInsertOutcome, String> {
        self.insert_imported_usage_record_inner(input, Some(created_at))
    }

    fn insert_imported_usage_record_inner(
        &self,
        input: &NewUsageRecord,
        created_at_override: Option<i64>,
    ) -> Result<ImportedInsertOutcome, String> {
        let mut normalized = input.clone();
        normalized.source = "imported".to_string();
        let dedup_key = normalized
            .dedup_key
            .as_deref()
            .map(str::trim)
            .filter(|s| !s.is_empty())
            .ok_or_else(|| "Imported usage records require a dedup key.".to_string())?
            .to_string();
        normalized.dedup_key = Some(dedup_key);
        let validated = validate_usage_record(&normalized)?;

        let mut conn = self.lock_conn()?;
        let tx = conn
            .transaction_with_behavior(rusqlite::TransactionBehavior::Immediate)
            .map_err(|e| format!("Failed to begin imported usage write: {e}"))?;
        let id = format!("use-{}", generate_id());
        // Capture production local clock strictly AFTER acquiring SQLite's BEGIN IMMEDIATE
        // write lock so cross-connection writers cannot delay commit past created_at (Review #8 H1).
        let created_at = created_at_override.unwrap_or_else(now_unix_ms);
        // If a prior removal left pending reconciliation in SQLite and the transient fault has
        // since cleared, drain it inside a savepoint BEFORE inserting new imported usage so
        // pre-removal warnings retire before the reimported rows land. If the fault is still
        // active, roll back only the savepoint so the imported usage commit stays intact.
        if tx
            .query_row(
                "SELECT EXISTS(SELECT 1 FROM settings WHERE key = 'usage_pending_removal_reconcile')",
                [],
                |r| r.get::<_, i64>(0),
            )
            .map_err(|e| format!("Failed to check pending removal reconciliation: {e}"))?
            != 0
        {
            if tx.is_autocommit()
                || tx.execute_batch("SAVEPOINT sp_pre_import_reconcile").is_err()
                || tx.is_autocommit()
            {
                return Err("Failed to prepare pending budget reconciliation.".to_string());
            }
            match drain_pending_removal_reconcile_in_tx(&tx) {
                Ok(_) => {
                    tx.execute_batch("RELEASE SAVEPOINT sp_pre_import_reconcile")
                        .map_err(|e| format!("Failed to release pre-import savepoint: {e}"))?;
                }
                Err(_) => {
                    if tx.is_autocommit()
                        || tx
                            .execute_batch(
                                "ROLLBACK TO SAVEPOINT sp_pre_import_reconcile;
                                 RELEASE SAVEPOINT sp_pre_import_reconcile;",
                            )
                            .is_err()
                        || tx.is_autocommit()
                    {
                        return Err(
                            "Failed to recover transaction after pre-import budget reconciliation."
                                .to_string(),
                        );
                    }
                }
            }
        }
        let affected = tx
            .execute(
                "INSERT OR IGNORE INTO usage_records (
                    id, source, dedup_key, computer_id, provider_id, account_id,
                    account_name_snapshot, model_id, attempt_kind, attempt_number,
                    status, minion_id, minion_name_snapshot, thread_id, channel_id,
                    automation_run_id, external_session_id,
                    uncached_input_tokens, cache_read_tokens, cache_write_tokens,
                    output_tokens, reasoning_tokens, usage_coverage,
                    estimated_cost_usd, estimated_cache_savings_usd, reported_cost_usd,
                    pricing_version, started_at, completed_at, duration_ms, created_at,
                    selection_mode, selection_reason, fallback_state
                 ) VALUES (
                    ?1, ?2, ?3, ?4, ?5, ?6,
                    ?7, ?8, ?9, ?10,
                    ?11, ?12, ?13, ?14, ?15,
                    ?16, ?17,
                    ?18, ?19, ?20,
                    ?21, ?22, ?23,
                    ?24, ?25, ?26,
                    ?27, ?28, ?29, ?30, ?31,
                    ?32, ?33, ?34
                 )",
                params![
                    id,
                    validated.source,
                    validated.dedup_key,
                    validated.computer_id,
                    validated.provider_id,
                    validated.account_id,
                    validated.account_name_snapshot,
                    validated.model_id,
                    validated.attempt_kind,
                    validated.attempt_number,
                    validated.status,
                    validated.minion_id,
                    validated.minion_name_snapshot,
                    validated.thread_id,
                    validated.channel_id,
                    validated.automation_run_id,
                    validated.external_session_id,
                    validated.uncached_input_tokens,
                    validated.cache_read_tokens,
                    validated.cache_write_tokens,
                    validated.output_tokens,
                    validated.reasoning_tokens,
                    validated.usage_coverage,
                    validated.estimated_cost_usd,
                    validated.estimated_cache_savings_usd,
                    validated.reported_cost_usd,
                    validated.pricing_version,
                    validated.started_at,
                    validated.completed_at,
                    validated.duration_ms,
                    created_at,
                    validated.selection_mode,
                    validated.selection_reason,
                    validated.fallback_state
                ],
            )
            .map_err(|e| format!("Failed to store imported usage record: {e}"))?;
        if affected == 0 {
            let _ = tx.rollback();
            return Ok(ImportedInsertOutcome::Duplicate);
        }
        let record = get_usage_record_with_conn(&tx, &id)?;
        tx.commit()
            .map_err(|e| format!("Failed to commit imported usage record: {e}"))?;
        self.bump_usage_write_rev();
        Ok(ImportedInsertOutcome::Inserted(Box::new(record)))
    }

    pub fn list_mbots_external_sessions(
        &self,
        computer_id: &str,
        account_id: &str,
    ) -> Result<HashSet<String>, String> {
        let conn = self.lock_conn()?;
        let mut stmt = conn
            .prepare(
                "SELECT DISTINCT external_session_id
                 FROM usage_records
                 WHERE source = 'mbots'
                   AND computer_id = ?1
                   AND account_id = ?2
                   AND external_session_id IS NOT NULL
                   AND external_session_id <> ''",
            )
            .map_err(|e| format!("Failed to prepare M Bots session lookup: {e}"))?;
        let rows = stmt
            .query_map(params![computer_id, account_id], |row| row.get::<_, String>(0))
            .map_err(|e| format!("Failed to read M Bots sessions: {e}"))?;
        let mut out = HashSet::new();
        for r in rows {
            out.insert(r.map_err(|e| format!("Failed to collect M Bots session: {e}"))?);
        }
        Ok(out)
    }

    #[cfg(test)]
    pub fn list_usage_records(
        &self,
        source_filter: Option<&str>,
        account_id: Option<&str>,
        limit: usize,
    ) -> Result<Vec<UsageRecord>, String> {
        self.list_usage_records_for_computer(None, source_filter, account_id, limit)
    }

    pub fn list_usage_records_for_computer(
        &self,
        computer_id: Option<&str>,
        source_filter: Option<&str>,
        account_id: Option<&str>,
        limit: usize,
    ) -> Result<Vec<UsageRecord>, String> {
        if let Some(src) = source_filter {
            if !VALID_USAGE_SOURCES.contains(&src) {
                return Err("Unsupported usage source filter.".to_string());
            }
        }
        let cap = limit.clamp(1, 500) as i64;
        let sql = format!(
            "SELECT u.id, u.source, u.dedup_key, u.computer_id, u.provider_id, u.account_id,
                    u.account_name_snapshot, u.model_id, u.attempt_kind, u.attempt_number,
                    u.status, u.minion_id, u.minion_name_snapshot, u.thread_id, u.channel_id,
                    u.automation_run_id, u.external_session_id,
                    u.uncached_input_tokens, u.cache_read_tokens, u.cache_write_tokens,
                    u.output_tokens, u.reasoning_tokens, u.usage_coverage,
                    u.estimated_cost_usd, u.estimated_cache_savings_usd, u.reported_cost_usd,
                    u.pricing_version, u.started_at, u.completed_at, u.duration_ms, u.created_at,
                    u.selection_mode, u.selection_reason, u.fallback_state
             FROM usage_records u
             WHERE (?1 IS NULL OR u.computer_id = ?1)
               AND (?2 IS NULL OR u.source = ?2)
               AND (?3 IS NULL OR u.account_id = ?3)
               AND {EFFECTIVE_ROW_OVERLAP_SQL}
             ORDER BY u.started_at DESC, u.id DESC
             LIMIT ?4"
        );
        self.with_read_conn(|conn| {
            let mut stmt = conn
                .prepare(&sql)
                .map_err(|e| format!("Failed to prepare usage record query: {e}"))?;
            let rows = stmt
                .query_map(
                    params![computer_id, source_filter, account_id, cap],
                    map_usage_record_row,
                )
                .map_err(|e| format!("Failed to list usage records: {e}"))?;
            rows.collect::<Result<Vec<_>, _>>()
                .map_err(|e| format!("Failed to collect usage records: {e}"))
        })
    }

    #[cfg(test)]
    pub fn get_usage_bucket_totals(
        &self,
        source_filter: Option<&str>,
        account_id: Option<&str>,
    ) -> Result<UsageBucketTotals, String> {
        self.get_usage_bucket_totals_for_computer(None, source_filter, account_id)
    }

    pub fn get_usage_bucket_totals_for_computer(
        &self,
        computer_id: Option<&str>,
        source_filter: Option<&str>,
        account_id: Option<&str>,
    ) -> Result<UsageBucketTotals, String> {
        if let Some(src) = source_filter {
            if !VALID_USAGE_SOURCES.contains(&src) {
                return Err("Unsupported usage source filter.".to_string());
            }
        }
        let sql = format!(
            "SELECT
                COUNT(*),
                COUNT(DISTINCT json_array(
                    u.source,
                    u.computer_id,
                    u.provider_id,
                    COALESCE(u.account_id, ''),
                    CASE
                        WHEN NULLIF(u.external_session_id, '') IS NOT NULL THEN 'external'
                        WHEN NULLIF(u.thread_id, '') IS NOT NULL THEN 'thread'
                        WHEN NULLIF(u.channel_id, '') IS NOT NULL THEN 'channel'
                        WHEN NULLIF(u.automation_run_id, '') IS NOT NULL THEN 'automation'
                        ELSE 'record'
                    END,
                    COALESCE(
                        NULLIF(u.external_session_id, ''),
                        NULLIF(u.thread_id, ''),
                        NULLIF(u.channel_id, ''),
                        NULLIF(u.automation_run_id, ''),
                        u.id
                    )
                )),
                COALESCE(SUM(CASE WHEN u.attempt_number > 1 OR u.attempt_kind = 'schedule_retry' THEN 1 ELSE 0 END), 0),
                COALESCE(SUM(CASE WHEN u.attempt_kind IN ('schedule_failover', 'chat_failover', 'delegation_failover', 'channel_failover') THEN 1 ELSE 0 END), 0),
                COALESCE(SUM(CASE WHEN u.usage_coverage = 'measured' THEN 1 ELSE 0 END), 0),
                COALESCE(SUM(CASE WHEN u.usage_coverage = 'partial' THEN 1 ELSE 0 END), 0),
                COALESCE(SUM(CASE WHEN u.usage_coverage = 'unknown' THEN 1 ELSE 0 END), 0),
                COALESCE(SUM(COALESCE(u.uncached_input_tokens, 0)), 0),
                COALESCE(SUM(COALESCE(u.cache_read_tokens, 0)), 0),
                COALESCE(SUM(COALESCE(u.cache_write_tokens, 0)), 0),
                COALESCE(SUM(COALESCE(u.output_tokens, 0)), 0),
                COALESCE(SUM(COALESCE(u.reasoning_tokens, 0)), 0),
                CASE WHEN COUNT(u.estimated_cost_usd) > 0 THEN SUM(u.estimated_cost_usd) ELSE NULL END,
                CASE WHEN COUNT(u.estimated_cache_savings_usd) > 0 THEN SUM(u.estimated_cache_savings_usd) ELSE NULL END,
                CASE WHEN COUNT(u.reported_cost_usd) > 0 THEN SUM(u.reported_cost_usd) ELSE NULL END,
                COUNT(u.estimated_cost_usd),
                COUNT(u.reported_cost_usd)
             FROM usage_records u
             WHERE (?1 IS NULL OR u.computer_id = ?1)
               AND (?2 IS NULL OR u.source = ?2)
               AND (?3 IS NULL OR u.account_id = ?3)
               AND {EFFECTIVE_ROW_OVERLAP_SQL}"
        );
        self.with_read_conn(|conn| {
            conn.query_row(
                &sql,
                params![computer_id, source_filter, account_id],
                |row| {
                    Ok(UsageBucketTotals {
                        record_count: row.get(0)?,
                        session_count: row.get(1)?,
                        retry_count: row.get(2)?,
                        failover_count: row.get(3)?,
                        measured_count: row.get(4)?,
                        partial_count: row.get(5)?,
                        unknown_count: row.get(6)?,
                        uncached_input_tokens: row.get(7)?,
                        cache_read_tokens: row.get(8)?,
                        cache_write_tokens: row.get(9)?,
                        output_tokens: row.get(10)?,
                        reasoning_tokens: row.get(11)?,
                        estimated_cost_usd: row.get(12)?,
                        estimated_cache_savings_usd: row.get(13)?,
                        reported_cost_usd: row.get(14)?,
                        estimated_cost_count: row.get(15)?,
                        reported_cost_count: row.get(16)?,
                    })
                },
            )
            .map_err(|e| format!("Failed to summarize usage records: {e}"))
        })
    }

    pub fn list_provider_history_access(
        &self,
        computer_id: Option<&str>,
    ) -> Result<Vec<ProviderHistoryAccess>, String> {
        self.with_read_conn(|conn| list_provider_history_access_with_conn(conn, computer_id))
    }

    pub fn get_provider_history_access(
        &self,
        account_id: &str,
    ) -> Result<ProviderHistoryAccess, String> {
        let conn = self.lock_conn()?;
        get_provider_history_access_with_conn(&conn, account_id)
    }

    pub fn set_provider_history_access(
        &self,
        account_id: &str,
        enabled: bool,
    ) -> Result<ProviderHistoryAccess, String> {
        let mut conn = self.lock_conn()?;
        let tx = conn
            .transaction_with_behavior(rusqlite::TransactionBehavior::Immediate)
            .map_err(|e| format!("Failed to begin history access update: {e}"))?;
        let account = get_provider_account_with_conn(&tx, account_id)?;
        let now = now_unix_ms();
        let consent_ts = if enabled { Some(now) } else { None };
        tx.execute(
            "INSERT INTO provider_history_access (
                computer_id, account_id, provider_id, enabled, consent_granted_at, updated_at
             ) VALUES (?1, ?2, ?3, ?4, ?5, ?6)
             ON CONFLICT(computer_id, account_id) DO UPDATE SET
                enabled = excluded.enabled,
                consent_granted_at = CASE
                    WHEN excluded.enabled = 1 THEN COALESCE(provider_history_access.consent_granted_at, excluded.consent_granted_at)
                    ELSE NULL
                END,
                updated_at = excluded.updated_at",
            params![
                account.computer_id,
                account.id,
                account.provider_id,
                if enabled { 1i64 } else { 0i64 },
                consent_ts,
                now
            ],
        )
        .map_err(|e| format!("Failed to update history access consent: {e}"))?;
        let updated = get_provider_history_access_with_conn(&tx, account_id)?;
        tx.commit()
            .map_err(|e| format!("Failed to commit history access update: {e}"))?;
        Ok(updated)
    }

    pub fn record_provider_history_import_result(
        &self,
        account_id: &str,
        status: &str,
        note: Option<&str>,
        added: i64,
        skipped_duplicate: i64,
        skipped_overlap: i64,
    ) -> Result<ProviderHistoryAccess, String> {
        let mut conn = self.lock_conn()?;
        let tx = conn
            .transaction_with_behavior(rusqlite::TransactionBehavior::Immediate)
            .map_err(|e| format!("Failed to begin import summary update: {e}"))?;
        let account = get_provider_account_with_conn(&tx, account_id)?;
        let now = now_unix_ms();
        let clean_note = note
            .map(str::trim)
            .filter(|s| !s.is_empty())
            .map(|s| s.chars().take(240).collect::<String>());
        tx.execute(
            "INSERT INTO provider_history_access (
                computer_id, account_id, provider_id, enabled, consent_granted_at,
                last_import_at, last_import_status, last_import_note,
                last_added_count, last_skipped_duplicate_count, last_skipped_overlap_count,
                updated_at
             ) VALUES (?1, ?2, ?3, 1, ?4, ?4, ?5, ?6, ?7, ?8, ?9, ?4)
             ON CONFLICT(computer_id, account_id) DO UPDATE SET
                last_import_at = excluded.last_import_at,
                last_import_status = excluded.last_import_status,
                last_import_note = excluded.last_import_note,
                last_added_count = excluded.last_added_count,
                last_skipped_duplicate_count = excluded.last_skipped_duplicate_count,
                last_skipped_overlap_count = excluded.last_skipped_overlap_count,
                updated_at = excluded.updated_at",
            params![
                account.computer_id,
                account.id,
                account.provider_id,
                now,
                status,
                clean_note,
                added.max(0),
                skipped_duplicate.max(0),
                skipped_overlap.max(0)
            ],
        )
        .map_err(|e| format!("Failed to save history import result: {e}"))?;
        let updated = get_provider_history_access_with_conn(&tx, account_id)?;
        tx.commit()
            .map_err(|e| format!("Failed to commit history import result: {e}"))?;
        Ok(updated)
    }

    pub fn delete_imported_usage_for_account(&self, account_id: &str) -> Result<usize, String> {
        self.delete_imported_usage_for_account_inner(account_id, None)
    }

    #[cfg(test)]
    pub fn delete_imported_usage_for_account_at(
        &self,
        account_id: &str,
        now_ms: i64,
    ) -> Result<usize, String> {
        self.delete_imported_usage_for_account_inner(account_id, Some(now_ms))
    }

    fn delete_imported_usage_for_account_inner(
        &self,
        account_id: &str,
        now_ms_override: Option<i64>,
    ) -> Result<usize, String> {
        let mut conn = self.lock_conn()?;
        let tx = conn
            .transaction_with_behavior(rusqlite::TransactionBehavior::Immediate)
            .map_err(|e| format!("Failed to begin imported usage removal: {e}"))?;
        let account = get_provider_account_with_conn(&tx, account_id)?;
        // If a prior removal left pending reconciliation and the transient fault has cleared,
        // drain it inside a savepoint BEFORE deleting additional imported rows.
        if tx
            .query_row(
                "SELECT EXISTS(SELECT 1 FROM settings WHERE key = 'usage_pending_removal_reconcile')",
                [],
                |r| r.get::<_, i64>(0),
            )
            .map_err(|e| format!("Failed to check pending removal reconciliation: {e}"))?
            != 0
        {
            if tx.is_autocommit()
                || tx.execute_batch("SAVEPOINT sp_pre_delete_reconcile").is_err()
                || tx.is_autocommit()
            {
                self.budget_gate
                    .set_last_error(Some("Budget check unavailable.".to_string()));
                return Err("Budget check unavailable.".to_string());
            }
            match drain_pending_removal_reconcile_in_tx(&tx) {
                Ok(_) => {
                    tx.execute_batch("RELEASE SAVEPOINT sp_pre_delete_reconcile")
                        .map_err(|e| format!("Failed to release pre-delete savepoint: {e}"))?;
                }
                Err(_) => {
                    if tx.is_autocommit()
                        || tx
                            .execute_batch(
                                "ROLLBACK TO SAVEPOINT sp_pre_delete_reconcile;
                                 RELEASE SAVEPOINT sp_pre_delete_reconcile;",
                            )
                            .is_err()
                        || tx.is_autocommit()
                    {
                        self.budget_gate
                            .set_last_error(Some("Budget check unavailable.".to_string()));
                        return Err("Budget check unavailable.".to_string());
                    }
                }
            }
        }
        let removed = tx
            .execute(
                "DELETE FROM usage_records
                 WHERE source = 'imported' AND computer_id = ?1 AND account_id = ?2",
                params![account.computer_id, account.id],
            )
            .map_err(|e| format!("Failed to remove imported usage records: {e}"))?;
        // Capture production local mutation timestamp INSIDE the immediate write transaction
        // right before recording mutation metadata and committing (Review #7 H1).
        let now_ms = now_ms_override.unwrap_or_else(now_unix_ms);
        tx.execute(
            "UPDATE provider_history_access
             SET last_import_at = NULL,
                 last_import_status = NULL,
                 last_import_note = NULL,
                 last_added_count = 0,
                 last_skipped_duplicate_count = 0,
                 last_skipped_overlap_count = 0,
                 updated_at = ?1
             WHERE computer_id = ?2 AND account_id = ?3",
            params![now_ms, account.computer_id, account.id],
        )
        .map_err(|e| format!("Failed to reset history import metadata: {e}"))?;
        let mut removal_eval_err = false;
        if removed > 0 {
            let provider_key = format!("usage_ledger_last_mutation_ms:provider:{}", account.provider_id);
            let account_key = format!("usage_ledger_last_mutation_ms:account:{}", account.id);
            // Inside BEGIN IMMEDIATE, commits are strictly serialized; overwrite with the
            // latest committed removal timestamp (not MAX) so an earlier pre-rollback removal
            // never pins a stale future timestamp across clock rollbacks (Review #10 M1).
            for mut_key in [
                "usage_ledger_last_mutation_ms",
                provider_key.as_str(),
                account_key.as_str(),
            ] {
                tx.execute(
                    "INSERT INTO settings (key, value) VALUES (?1, CAST(?2 AS TEXT))
                     ON CONFLICT(key) DO UPDATE SET value = CAST(?2 AS TEXT)",
                    params![mut_key, now_ms],
                )
                .map_err(|e| format!("Failed to record usage ledger mutation timestamp: {e}"))?;
            }
            // Drive the open-alert check from partial index `idx_usage_budget_alerts_open`
            // (CROSS JOIN enforces left-to-right join order so 0 open alerts terminates in O(1)
            // without touching budgets or historical acknowledged alerts). Read-query failures
            // roll back the removal atomically (leaving committed usage intact) rather than
            // committing an un-reconcilable deletion with lossy state (Review #12 Low + #14).
            let has_open_affected: bool = match tx
                .query_row(
                    "SELECT EXISTS(
                         SELECT 1
                         FROM usage_budget_alerts a
                         CROSS JOIN usage_budgets b ON b.id = a.budget_id
                         WHERE a.acknowledged_at IS NULL
                           AND b.enabled = 1
                           AND b.source_mode = 'all'
                           AND (
                               b.scope_kind = 'workspace'
                               OR (b.scope_kind = 'provider' AND b.scope_id = ?1)
                               OR (b.scope_kind = 'account' AND b.scope_id = ?2)
                           )
                     )",
                    params![account.provider_id, account.id],
                    |r| r.get::<_, i64>(0),
                )
                .map(|v| v != 0)
            {
                Ok(v) => v,
                Err(_) => {
                    self.budget_gate
                        .set_last_error(Some("Budget check unavailable.".to_string()));
                    return Err("Budget check unavailable.".to_string());
                }
            };
            let mut pending_retirements_to_persist: Vec<PendingRemovalRetirement> = Vec::new();
            if has_open_affected {
                let retirements = match compute_imported_removal_retirements_with_conn(
                    &tx,
                    &account.provider_id,
                    &account.id,
                    now_ms,
                ) {
                    Ok(list) => list,
                    Err(_) => {
                        self.budget_gate
                            .set_last_error(Some("Budget check unavailable.".to_string()));
                        return Err("Budget check unavailable.".to_string());
                    }
                };
                if !retirements.is_empty() {
                    if tx.is_autocommit()
                        || tx.execute_batch("SAVEPOINT sp_removal_budget_eval").is_err()
                        || tx.is_autocommit()
                    {
                        self.budget_gate
                            .set_last_error(Some("Budget check unavailable.".to_string()));
                        return Err("Budget check unavailable.".to_string());
                    }
                    match apply_pending_removal_retirements_with_conn(&tx, &retirements) {
                        Ok(_) => {
                            if tx
                                .execute_batch("RELEASE SAVEPOINT sp_removal_budget_eval")
                                .is_err()
                                || tx.is_autocommit()
                            {
                                self.budget_gate
                                    .set_last_error(Some("Budget check unavailable.".to_string()));
                                return Err("Budget check unavailable.".to_string());
                            }
                        }
                        Err(_) => {
                            // If SQLite aborted the entire outer transaction (e.g. RAISE(ROLLBACK)
                            // or SQLITE_FULL), `tx.is_autocommit()` is true and ROLLBACK TO SAVEPOINT
                            // fails. Bail immediately so we never persist a retirement in autocommit
                            // mode for a deletion that never committed (Review #15 High #1).
                            if tx.is_autocommit()
                                || tx
                                    .execute_batch(
                                        "ROLLBACK TO SAVEPOINT sp_removal_budget_eval;
                                         RELEASE SAVEPOINT sp_removal_budget_eval;",
                                    )
                                    .is_err()
                                || tx.is_autocommit()
                            {
                                self.budget_gate
                                    .set_last_error(Some("Budget check unavailable.".to_string()));
                                return Err("Budget check unavailable.".to_string());
                            }
                            removal_eval_err = true;
                            pending_retirements_to_persist = retirements;
                        }
                    }
                }
            }
            if removal_eval_err {
                if tx.is_autocommit() {
                    self.budget_gate
                        .set_last_error(Some("Budget check unavailable.".to_string()));
                    return Err("Budget check unavailable.".to_string());
                }
                // Persist exact removal-time alert retirements atomically with the committed
                // removal so recovery retires the exact original markers even across intervening
                // reimports, overlapping removals, clock rollbacks, or app restart (Review #13/#14).
                let existing_raw: Option<String> = tx
                    .query_row(
                        "SELECT value FROM settings WHERE key = 'usage_pending_removal_reconcile'",
                        [],
                        |r| r.get(0),
                    )
                    .optional()
                    .map_err(|e| format!("Failed to read pending removal reconcile state: {e}"))?;
                let mut retire_alerts: Vec<PendingRemovalRetirement> = match existing_raw.as_deref()
                {
                    Some(s) => serde_json::from_str(s).map_err(|e| {
                        format!("Failed to parse pending removal reconcile state: {e}")
                    })?,
                    None => Vec::new(),
                };
                for ret in pending_retirements_to_persist {
                    // Preserve the earliest removal decision per alert ID so an intermediate
                    // threshold drop is never overwritten or lost.
                    if !retire_alerts
                        .iter()
                        .any(|existing| existing.alert_id == ret.alert_id)
                    {
                        retire_alerts.push(ret);
                    }
                }
                let serialized = serde_json::to_string(&retire_alerts)
                    .map_err(|e| format!("Failed to serialize pending removal reconcile: {e}"))?;
                tx.execute(
                    "INSERT INTO settings (key, value) VALUES ('usage_pending_removal_reconcile', ?1)
                     ON CONFLICT(key) DO UPDATE SET value = ?1",
                    params![serialized],
                )
                .map_err(|e| format!("Failed to persist pending removal reconcile state: {e}"))?;
            }
        }
        tx.commit()
            .map_err(|e| format!("Failed to commit imported usage removal: {e}"))?;
        if removal_eval_err {
            self.budget_gate
                .set_last_error(Some("Budget check unavailable.".to_string()));
        }
        if removed > 0 {
            self.bump_usage_write_rev();
        }
        Ok(removed)
    }

    fn write_quota_snapshots_in_tx(
        tx: &rusqlite::Transaction<'_>,
        account: &ProviderAccount,
        snapshots: &[NewQuotaSnapshot],
    ) -> Result<Vec<ProviderQuotaSnapshot>, String> {
        tx.execute(
            "DELETE FROM provider_quota_snapshots WHERE computer_id = ?1 AND account_id = ?2",
            params![account.computer_id, account.id],
        )
        .map_err(|e| format!("Failed to clear old quota snapshots: {e}"))?;

        let mut inserted = Vec::with_capacity(snapshots.len());
        for snap in snapshots {
            let id = format!("qta-{}", generate_id());
            let clean_note = snap
                .note
                .as_deref()
                .map(str::trim)
                .filter(|s| !s.is_empty())
                .map(|s| s.chars().take(200).collect::<String>());
            tx.execute(
                "INSERT INTO provider_quota_snapshots (
                    id, computer_id, account_id, provider_id, vendor_account_fingerprint,
                    plan_label, window_label, used_percent, resets_at, status, note, captured_at
                 ) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11, ?12)",
                params![
                    id,
                    account.computer_id,
                    account.id,
                    account.provider_id,
                    snap.vendor_account_fingerprint,
                    snap.plan_label,
                    snap.window_label,
                    snap.used_percent,
                    snap.resets_at,
                    snap.status,
                    clean_note,
                    snap.captured_at
                ],
            )
            .map_err(|e| format!("Failed to store quota snapshot: {e}"))?;
            inserted.push(ProviderQuotaSnapshot {
                id,
                computer_id: account.computer_id.clone(),
                account_id: account.id.clone(),
                provider_id: account.provider_id.clone(),
                vendor_account_fingerprint: snap.vendor_account_fingerprint.clone(),
                plan_label: snap.plan_label.clone(),
                window_label: snap.window_label.clone(),
                used_percent: snap.used_percent,
                resets_at: snap.resets_at,
                status: snap.status.clone(),
                note: clean_note,
                captured_at: snap.captured_at,
            });
        }
        Ok(inserted)
    }

    pub fn replace_provider_quota_snapshots(
        &self,
        account_id: &str,
        snapshots: &[NewQuotaSnapshot],
    ) -> Result<Vec<ProviderQuotaSnapshot>, String> {
        let mut conn = self.lock_conn()?;
        let tx = conn
            .transaction_with_behavior(rusqlite::TransactionBehavior::Immediate)
            .map_err(|e| format!("Failed to begin quota update: {e}"))?;
        let account = get_provider_account_with_conn(&tx, account_id)?;
        let inserted = Self::write_quota_snapshots_in_tx(&tx, &account, snapshots)?;
        tx.commit()
            .map_err(|e| format!("Failed to commit quota snapshots: {e}"))?;
        Ok(inserted)
    }

    pub fn replace_provider_quota_snapshots_if_newer(
        &self,
        account_id: &str,
        snapshots: &[NewQuotaSnapshot],
        incoming_has_timestamp: bool,
    ) -> Result<Vec<ProviderQuotaSnapshot>, String> {
        let incoming_ts = snapshots.iter().map(|s| s.captured_at).max().unwrap_or(0);
        let mut conn = self.lock_conn()?;
        let tx = conn
            .transaction_with_behavior(rusqlite::TransactionBehavior::Immediate)
            .map_err(|e| format!("Failed to begin quota update: {e}"))?;
        let account = get_provider_account_with_conn(&tx, account_id)?;
        let existing_max: Option<i64> = tx
            .query_row(
                "SELECT MAX(captured_at) FROM provider_quota_snapshots
                 WHERE computer_id = ?1 AND account_id = ?2 AND status = 'available'",
                params![account.computer_id, account.id],
                |r| r.get(0),
            )
            .map_err(|e| format!("Failed to check existing quota timestamp: {e}"))?;
        if let Some(prev_ts) = existing_max {
            // Preserve dated observations whenever incoming timing is unknown or strictly older.
            let should_keep_existing =
                (!incoming_has_timestamp && prev_ts > 0) || incoming_ts < prev_ts;
            if should_keep_existing {
                let mut stmt = tx
                    .prepare(
                        "SELECT id, computer_id, account_id, provider_id, vendor_account_fingerprint,
                                plan_label, window_label, used_percent, resets_at, status, note, captured_at
                         FROM provider_quota_snapshots
                         WHERE computer_id = ?1 AND account_id = ?2
                         ORDER BY captured_at DESC, window_label ASC",
                    )
                    .map_err(|e| format!("Failed to read existing quota snapshots: {e}"))?;
                let rows = stmt
                    .query_map(
                        params![account.computer_id, account.id],
                        map_provider_quota_snapshot_row,
                    )
                    .map_err(|e| format!("Failed to collect existing quota snapshots: {e}"))?;
                let kept = rows
                    .collect::<Result<Vec<_>, _>>()
                    .map_err(|e| format!("Failed to read existing quota snapshot: {e}"))?;
                return Ok(kept);
            }
        }
        // Perform replacement atomically inside the SAME IMMEDIATE transaction.
        let inserted = Self::write_quota_snapshots_in_tx(&tx, &account, snapshots)?;
        tx.commit()
            .map_err(|e| format!("Failed to commit quota snapshots: {e}"))?;
        Ok(inserted)
    }

    pub fn list_provider_quota_snapshots(
        &self,
        computer_id: Option<&str>,
    ) -> Result<Vec<ProviderQuotaSnapshot>, String> {
        self.with_read_conn(|conn| {
            let mut stmt = conn
                .prepare(
                    "SELECT id, computer_id, account_id, provider_id, vendor_account_fingerprint,
                            plan_label, window_label, used_percent, resets_at, status, note, captured_at
                     FROM provider_quota_snapshots
                     WHERE (?1 IS NULL OR computer_id = ?1)
                     ORDER BY captured_at DESC, window_label ASC",
                )
                .map_err(|e| format!("Failed to prepare quota query: {e}"))?;
            let rows = stmt
                .query_map(params![computer_id], map_provider_quota_snapshot_row)
                .map_err(|e| format!("Failed to load quota snapshots: {e}"))?;
            rows.collect::<Result<Vec<_>, _>>()
                .map_err(|e| format!("Failed to collect quota snapshots: {e}"))
        })
    }

    // -------------------------------------------------------------------------
    // B.07 · Usage dashboard analytics, budgets & once-per-period warnings
    // -------------------------------------------------------------------------

    pub fn query_usage_dashboard(
        &self,
        resolved: &ResolvedUsageQuery,
    ) -> Result<UsageDashboard, String> {
        let eval_err = self.budget_gate.last_error();
        self.with_read_conn(|conn| query_usage_dashboard_with_conn(conn, resolved, eval_err))
    }

    pub(crate) fn has_pending_removal_reconcile(&self) -> Result<bool, String> {
        self.with_read_conn(|conn| {
            conn.query_row(
                "SELECT EXISTS(SELECT 1 FROM settings WHERE key = 'usage_pending_removal_reconcile')",
                [],
                |r| r.get::<_, i64>(0),
            )
            .map(|v| v != 0)
            .map_err(|_| "Budget check unavailable.".to_string())
        })
    }

    pub fn list_usage_budgets_now(&self) -> Result<Vec<BudgetProgress>, String> {
        let entry_err_gen = self.budget_gate.error_generation();
        let now_ms = now_unix_ms();
        self.list_usage_budgets_inner(now_ms, Some(entry_err_gen), None)
    }

    #[cfg(test)]
    pub fn list_usage_budgets(&self, now_ms: i64) -> Result<Vec<BudgetProgress>, String> {
        self.list_usage_budgets_inner(now_ms, None, None)
    }

    #[cfg(test)]
    pub(crate) fn list_usage_budgets_with_pre_check_hook(
        &self,
        now_ms: i64,
        mut pre_check_hook: impl FnMut(),
    ) -> Result<Vec<BudgetProgress>, String> {
        self.list_usage_budgets_inner(now_ms, None, Some(&mut pre_check_hook))
    }

    fn list_usage_budgets_inner(
        &self,
        now_ms: i64,
        expected_err_gen: Option<u64>,
        mut pre_check_hook: Option<&mut dyn FnMut()>,
    ) -> Result<Vec<BudgetProgress>, String> {
        // Capture the error-gate generation BEFORE the preliminary pending-removal lookup so a
        // newer failure published concurrently (e.g. a parallel alerts refresh at a later clock)
        // can never be cleared by this caller's recovery evaluation (Review #18 Medium).
        let entry_err_gen =
            expected_err_gen.unwrap_or_else(|| self.budget_gate.error_generation());
        // If a prior background budget check failed or a durable pending removal reconciliation
        // remains in SQLite (including across app restart), attempt recovery on explicit load/retry.
        // `evaluate_usage_budgets_inner` clears any prior error atomically inside its writer lock
        // only when the error generation still matches `entry_err_gen`.
        let has_pending = self.has_pending_removal_reconcile().unwrap_or(true);
        if let Some(ref mut hook) = pre_check_hook {
            hook();
        }
        if (self.budget_gate.last_error().is_some() || has_pending)
            && self
                .evaluate_usage_budgets_inner(now_ms, Some(entry_err_gen), None, None)
                .is_err()
        {
            self.budget_gate
                .set_last_error(Some("Budget check unavailable.".to_string()));
        }
        self.with_read_conn(|conn| list_usage_budgets_with_conn(conn, now_ms))
    }

    pub fn create_usage_budget_now(&self, input: &BudgetInput) -> Result<BudgetProgress, String> {
        self.create_usage_budget_inner(input, None)
    }

    #[cfg(test)]
    pub fn create_usage_budget(
        &self,
        input: &BudgetInput,
        now_ms: i64,
    ) -> Result<BudgetProgress, String> {
        self.create_usage_budget_inner(input, Some(now_ms))
    }

    fn create_usage_budget_inner(
        &self,
        input: &BudgetInput,
        now_ms_override: Option<i64>,
    ) -> Result<BudgetProgress, String> {
        let mut conn = self.lock_conn()?;
        let tx = conn
            .transaction_with_behavior(rusqlite::TransactionBehavior::Immediate)
            .map_err(|e| format!("Failed to begin budget creation: {e}"))?;
        let now_ms = now_ms_override.unwrap_or_else(now_unix_ms);
        let _ = drain_pending_removal_reconcile_in_tx(&tx)?;
        let progress = create_usage_budget_with_conn(&tx, input, now_ms)?;
        tx.commit()
            .map_err(|e| format!("Failed to commit usage budget: {e}"))?;
        self.bump_usage_write_rev();
        drop(conn);
        self.emit_usage_changed();
        Ok(progress)
    }

    pub fn update_usage_budget_now(
        &self,
        id: &str,
        patch: &BudgetPatch,
    ) -> Result<BudgetProgress, String> {
        self.update_usage_budget_inner(id, patch, None)
    }

    #[cfg(test)]
    pub fn update_usage_budget(
        &self,
        id: &str,
        patch: &BudgetPatch,
        now_ms: i64,
    ) -> Result<BudgetProgress, String> {
        self.update_usage_budget_inner(id, patch, Some(now_ms))
    }

    fn update_usage_budget_inner(
        &self,
        id: &str,
        patch: &BudgetPatch,
        now_ms_override: Option<i64>,
    ) -> Result<BudgetProgress, String> {
        let mut conn = self.lock_conn()?;
        let tx = conn
            .transaction_with_behavior(rusqlite::TransactionBehavior::Immediate)
            .map_err(|e| format!("Failed to begin budget update: {e}"))?;
        let now_ms = now_ms_override.unwrap_or_else(now_unix_ms);
        let _ = drain_pending_removal_reconcile_in_tx(&tx)?;
        let progress = update_usage_budget_with_conn(&tx, id, patch, now_ms)?;
        tx.commit()
            .map_err(|e| format!("Failed to commit usage budget update: {e}"))?;
        self.bump_usage_write_rev();
        drop(conn);
        self.emit_usage_changed();
        Ok(progress)
    }

    pub fn delete_usage_budget(&self, id: &str) -> Result<(), String> {
        let mut conn = self.lock_conn()?;
        let tx = conn
            .transaction_with_behavior(rusqlite::TransactionBehavior::Immediate)
            .map_err(|e| format!("Failed to begin budget deletion: {e}"))?;
        delete_usage_budget_with_conn(&tx, id)?;
        tx.commit()
            .map_err(|e| format!("Failed to commit budget deletion: {e}"))?;
        self.bump_usage_write_rev();
        drop(conn);
        self.emit_usage_changed();
        Ok(())
    }

    pub fn evaluate_usage_budgets_now(&self) -> Result<BudgetEvalSummary, String> {
        let entry_err_gen = self.budget_gate.error_generation();
        let now_ms = now_unix_ms();
        self.evaluate_usage_budgets_inner(now_ms, Some(entry_err_gen), None, None)
    }

    pub(crate) fn evaluate_usage_budgets_with_expected_gen(
        &self,
        now_ms: i64,
        expected_err_gen: u64,
    ) -> Result<BudgetEvalSummary, String> {
        self.evaluate_usage_budgets_inner(now_ms, Some(expected_err_gen), None, None)
    }

    #[cfg(test)]
    pub fn evaluate_usage_budgets(&self, now_ms: i64) -> Result<BudgetEvalSummary, String> {
        self.evaluate_usage_budgets_inner(now_ms, None, None, None)
    }

    #[cfg(test)]
    pub(crate) fn evaluate_usage_budgets_with_mid_hook(
        &self,
        now_ms: i64,
        hook: impl FnMut(),
    ) -> Result<BudgetEvalSummary, String> {
        let mut hook = hook;
        self.evaluate_usage_budgets_inner(now_ms, None, Some(&mut hook), None)
    }

    #[cfg(test)]
    pub(crate) fn evaluate_usage_budgets_with_hooks(
        &self,
        now_ms: i64,
        mut mid_hook: impl FnMut(),
        mut fallback_hook: impl FnMut(),
    ) -> Result<BudgetEvalSummary, String> {
        self.evaluate_usage_budgets_inner(
            now_ms,
            None,
            Some(&mut mid_hook),
            Some(&mut fallback_hook),
        )
    }

    fn evaluate_usage_budgets_inner(
        &self,
        now_ms: i64,
        expected_err_gen: Option<u64>,
        mut mid_hook: Option<&mut dyn FnMut()>,
        mut fallback_hook: Option<&mut dyn FnMut()>,
    ) -> Result<BudgetEvalSummary, String> {
        // Capture the error-gate generation BEFORE reading any snapshot (or reuse the caller's
        // entry generation captured before its preliminary lookup/clock read) so a newer failure
        // published concurrently (even one that leaves the DB watermark unchanged, such as a
        // later-clock insert fault) can never be cleared by this older evaluation (Review #17/#18).
        let eval_start_err_gen =
            expected_err_gen.unwrap_or_else(|| self.budget_gate.error_generation());
        // First drain any durable pending authoritative removal reconciliation left behind by a
        // prior savepoint fault during imported-history removal (Review #12 M1 + Review #13 M1/M2).
        // O(1) PK lookup returns false immediately in normal operation without touching the writer lock.
        let mut pending_summary = BudgetEvalSummary::default();
        if self.has_pending_removal_reconcile()? {
            let mut conn = self.lock_conn()?;
            let tx = conn
                .transaction_with_behavior(rusqlite::TransactionBehavior::Immediate)
                .map_err(|_| "Budget check unavailable.".to_string())?;
            let (drained, did_mutate) = drain_pending_removal_reconcile_in_tx(&tx)?;
            if did_mutate {
                pending_summary = drained;
                tx.commit()
                    .map_err(|_| "Budget check unavailable.".to_string())?;
                self.bump_usage_write_rev();
            }
        }

        // Compute batched evaluation decisions on a read snapshot first so the writer lock
        // is never held across ledger aggregation scans (M3). Validate the in-process
        // usage revision counter and the O(log N) / trigger-backed `BudgetEvalWatermark`
        // inside BEGIN IMMEDIATE so concurrent writes to usage/budgets/alerts from ANY
        // connection or process cannot apply stale plans, while unrelated writes (such as
        // chat messages) never invalidate or force the writer-locked fallback.
        let start_wall = now_unix_ms();
        let mut eval_now = now_ms;
        for attempt in 0..3 {
            if attempt > 0 {
                let elapsed = now_unix_ms().saturating_sub(start_wall);
                eval_now = eval_now.max(now_ms.saturating_add(elapsed));
            }
            let rev_before = self.usage_write_rev.load(Ordering::Acquire);
            let (plan, has_pending_snap) = self.with_read_conn(|conn| {
                let has_pending: bool = conn
                    .query_row(
                        "SELECT EXISTS(SELECT 1 FROM settings WHERE key = 'usage_pending_removal_reconcile')",
                        [],
                        |r| r.get::<_, i64>(0),
                    )
                    .map(|v| v != 0)
                    .map_err(|_| "Budget check unavailable.".to_string())?;
                let needs_work: bool = has_pending
                    || conn
                        .query_row(
                            "SELECT EXISTS(SELECT 1 FROM usage_budgets WHERE enabled = 1)
                                 OR EXISTS(SELECT 1 FROM usage_budget_alerts WHERE acknowledged_at IS NULL)",
                            [],
                            |r| r.get::<_, i64>(0),
                        )
                        .map(|v| v != 0)
                        .map_err(|_| "Budget check unavailable.".to_string())?;
                if !needs_work {
                    return Ok((None, false));
                }
                let p = compute_budget_eval_plan_with_conn(conn, eval_now)?;
                Ok((Some(p), has_pending))
            })?;
            let early_noop = match plan.as_ref() {
                None => true,
                Some(p) => {
                    p.decisions.is_empty()
                        && p.watermark.open_alerts_count == 0
                        && !has_pending_snap
                }
            };
            if early_noop {
                if self.budget_gate.last_error().is_some() {
                    // Serialize error-gate clearing with removal commits under the writer mutex
                    // and verify generation so an older success can never clear a newer failure.
                    let mut conn = self.lock_conn()?;
                    let tx = conn
                        .transaction_with_behavior(rusqlite::TransactionBehavior::Immediate)
                        .map_err(|_| "Budget check unavailable.".to_string())?;
                    let (drained_noop, did_drain_noop) = drain_pending_removal_reconcile_in_tx(&tx)?;
                    if did_drain_noop {
                        pending_summary.inserted_count += drained_noop.inserted_count;
                        pending_summary.retired_count += drained_noop.retired_count;
                        tx.commit()
                            .map_err(|_| "Budget check unavailable.".to_string())?;
                        self.bump_usage_write_rev();
                        drop(conn);
                        continue;
                    }
                    drop(tx);
                    self.budget_gate
                        .clear_last_error_if_generation(eval_start_err_gen);
                }
                return Ok(pending_summary);
            }
            let plan = plan.expect("checked non-empty plan");
            if let Some(ref mut hook) = mid_hook {
                hook();
            }
            let mut conn = self.lock_conn()?;
            let tx = conn
                .transaction_with_behavior(rusqlite::TransactionBehavior::Immediate)
                .map_err(|_| "Budget check unavailable.".to_string())?;
            // Recheck and drain any pending removal retirements inside the writer transaction
            // before applying the plan or returning Ok, so a concurrent faulted removal + reimport
            // during evaluation can never slip past recovery or clear the error gate (Review #15 M2).
            let (drained_mid, did_drain_mid) = drain_pending_removal_reconcile_in_tx(&tx)?;
            if did_drain_mid {
                pending_summary.inserted_count += drained_mid.inserted_count;
                pending_summary.retired_count += drained_mid.retired_count;
                tx.commit()
                    .map_err(|_| "Budget check unavailable.".to_string())?;
                self.bump_usage_write_rev();
                drop(conn);
                continue;
            }
            let rev_now = self.usage_write_rev.load(Ordering::Acquire);
            if rev_now == rev_before {
                if let Some(mut summary) = apply_budget_eval_plan_with_conn(&tx, &plan, eval_now)? {
                    tx.commit()
                        .map_err(|_| "Budget check unavailable.".to_string())?;
                    if summary.inserted_count > 0 || summary.retired_count > 0 {
                        self.bump_usage_write_rev();
                    }
                    // Clear any prior error atomically while still holding the writer mutex and
                    // checking the pre-snapshot generation so a newer concurrent failure can never
                    // be overwritten by an older successful plan (Review #16 M + Review #17 M).
                    self.budget_gate
                        .clear_last_error_if_generation(eval_start_err_gen);
                    summary.inserted_count += pending_summary.inserted_count;
                    summary.retired_count += pending_summary.retired_count;
                    return Ok(summary);
                }
            }
            // Concurrent usage/budget write detected: refresh eval_now using only trusted
            // local-clock timestamps within the current period (never external imported `started_at`).
            #[cfg(test)]
            self.budget_eval_retry_count.fetch_add(1, Ordering::AcqRel);
            let max_alert_ts: i64 = tx
                .query_row(
                    "SELECT COALESCE(MAX(COALESCE(verified_at, triggered_at)), 0)
                     FROM usage_budget_alerts
                     WHERE COALESCE(verified_at, triggered_at) < ?1",
                    params![plan.max_period_resets_at],
                    |r| r.get(0),
                )
                .unwrap_or(0);
            let max_mbots_ts: i64 = tx
                .query_row(
                    "SELECT COALESCE(MAX(started_at), 0)
                     FROM usage_records
                     WHERE source = 'mbots' AND started_at < ?1",
                    params![plan.max_period_resets_at],
                    |r| r.get(0),
                )
                .unwrap_or(0);
            let max_created_ts: i64 = tx
                .query_row(
                    "SELECT COALESCE(MAX(created_at), 0)
                     FROM usage_records
                     WHERE created_at < ?1",
                    params![plan.max_period_resets_at],
                    |r| r.get(0),
                )
                .unwrap_or(0);
            let max_budget_ts: i64 = tx
                .query_row(
                    "SELECT COALESCE(MAX(updated_at), 0)
                     FROM usage_budgets
                     WHERE updated_at < ?1",
                    params![plan.max_period_resets_at],
                    |r| r.get(0),
                )
                .unwrap_or(0);
            let last_mut_ts: i64 = tx
                .query_row(
                    "SELECT COALESCE(CAST(value AS INTEGER), 0)
                     FROM settings
                     WHERE key = 'usage_ledger_last_mutation_ms'
                       AND CAST(value AS INTEGER) < ?1",
                    params![plan.max_period_resets_at],
                    |r| r.get(0),
                )
                .optional()
                .unwrap_or(None)
                .unwrap_or(0);
            eval_now = eval_now
                .max(max_alert_ts)
                .max(max_mbots_ts)
                .max(max_created_ts)
                .max(max_budget_ts)
                .max(last_mut_ts);
            drop(tx);
            drop(conn);
        }

        // Under sustained concurrent contention, converge atomically inside the writer transaction
        // with the refreshed evaluation clock.
        if let Some(ref mut hook) = fallback_hook {
            hook();
        }
        #[cfg(test)]
        self.budget_eval_fallback_count
            .fetch_add(1, Ordering::AcqRel);
        let elapsed = now_unix_ms().saturating_sub(start_wall);
        eval_now = eval_now.max(now_ms.saturating_add(elapsed));
        let mut conn = self.lock_conn()?;
        let tx = conn
            .transaction_with_behavior(rusqlite::TransactionBehavior::Immediate)
            .map_err(|_| "Budget check unavailable.".to_string())?;
        let (drained_fb, did_drain_fb) = drain_pending_removal_reconcile_in_tx(&tx)?;
        let mut summary = evaluate_usage_budgets_with_conn(&tx, eval_now)?;
        tx.commit()
            .map_err(|_| "Budget check unavailable.".to_string())?;
        if did_drain_fb || summary.inserted_count > 0 || summary.retired_count > 0 {
            self.bump_usage_write_rev();
        }
        self.budget_gate
            .clear_last_error_if_generation(eval_start_err_gen);
        summary.inserted_count += pending_summary.inserted_count + drained_fb.inserted_count;
        summary.retired_count += pending_summary.retired_count + drained_fb.retired_count;
        Ok(summary)
    }

    pub fn list_usage_budget_alerts_now(&self) -> Result<Vec<BudgetAlert>, String> {
        let entry_err_gen = self.budget_gate.error_generation();
        let now_ms = now_unix_ms();
        self.list_usage_budget_alerts_inner(now_ms, Some(entry_err_gen))
    }

    #[cfg(test)]
    pub fn list_usage_budget_alerts(&self, now_ms: i64) -> Result<Vec<BudgetAlert>, String> {
        self.list_usage_budget_alerts_inner(now_ms, None)
    }

    fn list_usage_budget_alerts_inner(
        &self,
        now_ms: i64,
        expected_err_gen: Option<u64>,
    ) -> Result<Vec<BudgetAlert>, String> {
        // Reconcile current period on open/resume/retry and propagate safe evaluation errors (H5).
        // Error clearing happens atomically inside `evaluate_usage_budgets_inner` under the writer mutex.
        let entry_err_gen =
            expected_err_gen.unwrap_or_else(|| self.budget_gate.error_generation());
        if self
            .evaluate_usage_budgets_inner(now_ms, Some(entry_err_gen), None, None)
            .is_err()
        {
            self.budget_gate
                .set_last_error(Some("Budget check unavailable.".to_string()));
            return Err("Budget check unavailable.".to_string());
        }
        self.with_read_conn(|conn| list_usage_budget_alerts_with_conn(conn, now_ms))
    }

    pub fn acknowledge_usage_budget_alert(
        &self,
        id: &str,
        now_ms: i64,
    ) -> Result<bool, String> {
        let mut conn = self.lock_conn()?;
        let tx = conn
            .transaction_with_behavior(rusqlite::TransactionBehavior::Immediate)
            .map_err(|e| format!("Failed to begin warning dismissal: {e}"))?;
        let changed = acknowledge_usage_budget_alert_with_conn(&tx, id, now_ms)?;
        tx.commit()
            .map_err(|e| format!("Failed to commit warning dismissal: {e}"))?;
        if changed {
            self.bump_usage_write_rev();
        }
        drop(conn);
        self.emit_usage_changed();
        Ok(changed)
    }

    // ---- Library (Bucket B.09) ----

    pub fn list_library_folders(&self) -> Result<Vec<LibraryFolder>, String> {
        let conn = self.lock_conn()?;
        list_library_folders_with_conn(&conn)
    }

    pub fn create_library_folder(
        &self,
        name: &str,
        parent_id: Option<&str>,
    ) -> Result<LibraryFolder, String> {
        let conn = self.lock_conn()?;
        create_library_folder_with_conn(&conn, name, parent_id)
    }

    pub fn rename_library_folder(&self, id: &str, name: &str) -> Result<LibraryFolder, String> {
        let conn = self.lock_conn()?;
        rename_library_folder_with_conn(&conn, id, name)
    }

    pub fn delete_library_folder(&self, id: &str) -> Result<(), String> {
        let conn = self.lock_conn()?;
        delete_library_folder_with_conn(&conn, id)
    }

    pub fn list_library_items(&self, query: &LibraryQuery) -> Result<LibraryPage, String> {
        let conn = self.lock_conn()?;
        list_library_items_with_conn(&conn, query)
    }

    pub fn get_library_item(&self, id: &str) -> Result<LibraryItem, String> {
        let conn = self.lock_conn()?;
        get_library_item_with_conn(&conn, id)
    }

    pub fn upsert_library_item(&self, input: &UpsertLibraryItemInput) -> Result<LibraryItem, String> {
        let conn = self.lock_conn()?;
        upsert_library_item_with_conn(&conn, input)
    }

    pub fn update_library_item(
        &self,
        id: &str,
        title: Option<&str>,
        folder_id: Option<Option<&str>>,
    ) -> Result<LibraryItem, String> {
        let conn = self.lock_conn()?;
        update_library_item_with_conn(&conn, id, title, folder_id)
    }

    pub fn delete_library_item(&self, id: &str) -> Result<LibraryItem, String> {
        let conn = self.lock_conn()?;
        delete_library_item_with_conn(&conn, id)
    }

    pub fn library_item_signatures(
        &self,
        storage_kind: &str,
        rel_prefix: Option<&str>,
    ) -> Result<std::collections::HashMap<String, (i64, i64, bool)>, String> {
        let conn = self.lock_conn()?;
        library_item_signatures_with_conn(&conn, storage_kind, rel_prefix)
    }

    pub fn mark_missing_library_items(
        &self,
        storage_kind: &str,
        rel_prefix: Option<&str>,
        seen_rel_paths: &HashSet<String>,
    ) -> Result<usize, String> {
        let conn = self.lock_conn()?;
        mark_missing_library_items_with_conn(&conn, storage_kind, rel_prefix, seen_rel_paths)
    }

    // ---- Library Versions & Shared Company Knowledge (Bucket B.10) ----

    pub fn list_library_item_versions(&self, item_id: &str) -> Result<Vec<LibraryItemVersion>, String> {
        let conn = self.lock_conn()?;
        list_library_item_versions_with_conn(&conn, item_id)
    }

    pub fn get_library_item_version(
        &self,
        item_id: &str,
        version_number: i64,
    ) -> Result<LibraryItemVersion, String> {
        let conn = self.lock_conn()?;
        get_library_item_version_with_conn(&conn, item_id, version_number)
    }

    pub fn next_library_version_number(&self, item_id: &str) -> Result<i64, String> {
        let conn = self.lock_conn()?;
        next_library_version_number_with_conn(&conn, item_id)
    }

    pub fn update_library_version_location(
        &self,
        item_id: &str,
        version_number: i64,
        storage_kind: &str,
        rel_path: &str,
    ) -> Result<(), String> {
        let conn = self.lock_conn()?;
        update_library_version_location_with_conn(
            &conn,
            item_id,
            version_number,
            storage_kind,
            rel_path,
        )
    }

    #[allow(clippy::too_many_arguments)]
    pub fn commit_library_version(
        &self,
        item_id: &str,
        version_number: i64,
        next_title: Option<&str>,
        filename: &str,
        ext: &str,
        file_category: &str,
        mime_type: &str,
        byte_size: i64,
        sha256: Option<&str>,
        storage_kind: &str,
        rel_path: &str,
        snippet: &str,
        change_note: &str,
        restored_from_version: Option<i64>,
        created_by: &str,
        audit_action: &str,
    ) -> Result<LibraryItem, String> {
        let mut conn = self.lock_conn()?;
        commit_library_version_with_conn(
            &mut conn,
            item_id,
            version_number,
            next_title,
            filename,
            ext,
            file_category,
            mime_type,
            byte_size,
            sha256,
            storage_kind,
            rel_path,
            snippet,
            change_note,
            restored_from_version,
            created_by,
            audit_action,
        )
    }

    pub fn list_library_item_grants(&self, item_id: &str) -> Result<Vec<LibraryAccessGrant>, String> {
        let conn = self.lock_conn()?;
        list_library_item_grants_with_conn(&conn, item_id)
    }

    pub fn set_library_item_access(
        &self,
        input: &SetLibraryAccessInput,
    ) -> Result<LibraryItem, String> {
        let mut conn = self.lock_conn()?;
        set_library_item_access_with_conn(&mut conn, input)
    }

    pub fn revoke_library_item_access(&self, item_id: &str) -> Result<LibraryItem, String> {
        let mut conn = self.lock_conn()?;
        revoke_library_item_access_with_conn(&mut conn, item_id)
    }

    pub fn list_library_access_events(
        &self,
        item_id: Option<&str>,
        limit: usize,
    ) -> Result<Vec<LibraryAccessEvent>, String> {
        let conn = self.lock_conn()?;
        list_library_access_events_with_conn(&conn, item_id, limit)
    }

    #[allow(clippy::too_many_arguments)]
    pub fn record_library_access_event(
        &self,
        item_id: Option<&str>,
        item_title_snapshot: Option<&str>,
        version_number: Option<i64>,
        minion_id: Option<&str>,
        minion_name_snapshot: Option<&str>,
        role_name_snapshot: Option<&str>,
        action: &str,
        outcome: &str,
        provider_id: Option<&str>,
        reason: &str,
        thread_id: Option<&str>,
        message_id: Option<&str>,
    ) -> Result<LibraryAccessEvent, String> {
        let conn = self.lock_conn()?;
        record_library_access_event_with_conn(
            &conn,
            item_id,
            item_title_snapshot,
            version_number,
            minion_id,
            minion_name_snapshot,
            role_name_snapshot,
            action,
            outcome,
            provider_id,
            reason,
            thread_id,
            message_id,
        )
    }

    pub fn workspace_requires_knowledge_isolation(&self) -> Result<bool, String> {
        let conn = self.lock_conn()?;
        workspace_requires_knowledge_isolation_with_conn(&conn)
    }

    pub fn workspace_has_knowledge_tools(&self) -> Result<bool, String> {
        let conn = self.lock_conn()?;
        workspace_has_knowledge_tools_with_conn(&conn)
    }

    #[allow(clippy::too_many_arguments)]
    pub fn check_library_access_for_minion(
        &self,
        minion_id: &str,
        item_id: &str,
        action: &str,
        thread_id: Option<&str>,
        message_id: Option<&str>,
        provider_id: Option<&str>,
        record_audit: bool,
    ) -> Result<KnowledgeAccessDecision, String> {
        let conn = self.lock_conn()?;
        check_library_access_for_minion_with_conn(
            &conn,
            minion_id,
            item_id,
            action,
            thread_id,
            message_id,
            provider_id,
            record_audit,
        )
    }

    pub fn list_permitted_knowledge_for_minion(
        &self,
        minion_id: &str,
        search: Option<&str>,
        limit: usize,
    ) -> Result<Vec<LibraryItem>, String> {
        let conn = self.lock_conn()?;
        list_permitted_knowledge_for_minion_with_conn(&conn, minion_id, search, limit)
    }
}

fn drain_pending_removal_reconcile_in_tx(
    tx: &rusqlite::Transaction<'_>,
) -> Result<(BudgetEvalSummary, bool), String> {
    let raw: Option<String> = tx
        .query_row(
            "SELECT value FROM settings WHERE key = 'usage_pending_removal_reconcile'",
            [],
            |r| r.get(0),
        )
        .optional()
        .map_err(|_| "Budget check unavailable.".to_string())?;
    let Some(json) = raw else {
        return Ok((BudgetEvalSummary::default(), false));
    };
    let retire_alerts: Vec<PendingRemovalRetirement> =
        serde_json::from_str(&json).map_err(|_| "Budget check unavailable.".to_string())?;
    let summary = if retire_alerts.is_empty() {
        BudgetEvalSummary::default()
    } else {
        apply_pending_removal_retirements_with_conn(tx, &retire_alerts)?
    };
    tx.execute(
        "DELETE FROM settings WHERE key = 'usage_pending_removal_reconcile'",
        [],
    )
    .map_err(|_| "Budget check unavailable.".to_string())?;
    Ok((summary, true))
}

fn validate_usage_record(input: &NewUsageRecord) -> Result<NewUsageRecord, String> {
    let source = input.source.trim().to_string();
    if !VALID_USAGE_SOURCES.contains(&source.as_str()) {
        return Err("Unsupported usage record source.".to_string());
    }
    let provider_id = input.provider_id.trim().to_string();
    if !VALID_PROVIDER_IDS.contains(&provider_id.as_str()) {
        return Err("Unsupported provider ID for usage record.".to_string());
    }
    let attempt_kind = input.attempt_kind.trim().to_string();
    if !VALID_ATTEMPT_KINDS.contains(&attempt_kind.as_str()) {
        return Err("Unsupported attempt kind for usage record.".to_string());
    }
    let usage_coverage = input.usage_coverage.trim().to_string();
    if !VALID_USAGE_COVERAGE.contains(&usage_coverage.as_str()) {
        return Err("Unsupported usage coverage level.".to_string());
    }
    let status = match input.status.trim() {
        "completed" | "stopped" | "error" => input.status.trim().to_string(),
        _ => "completed".to_string(),
    };
    let clean_non_neg = |v: Option<i64>| v.map(|n| n.max(0));
    let clean_usd = |v: Option<f64>| {
        v.filter(|n| n.is_finite() && *n >= 0.0)
            .map(|n| (n * 1_000_000.0).round() / 1_000_000.0)
    };
    let clean_short = |s: &Option<String>, max_len: usize| -> Option<String> {
        s.as_deref()
            .map(str::trim)
            .filter(|v| !v.is_empty())
            .map(|v| v.chars().take(max_len).collect())
    };
    let account_name_snapshot = {
        let trimmed = input.account_name_snapshot.trim();
        if trimmed.is_empty() {
            system_account_default_name(&provider_id).to_string()
        } else {
            trimmed.chars().take(120).collect()
        }
    };
    let clean_sel_mode = input
        .selection_mode
        .as_deref()
        .map(str::trim)
        .filter(|s| VALID_SELECTION_MODES.contains(s))
        .map(str::to_string);
    let clean_sel_reason = clean_short(&input.selection_reason, 240);
    let clean_fb_state = input
        .fallback_state
        .as_deref()
        .map(str::trim)
        .filter(|s| VALID_FALLBACK_STATES.contains(s))
        .map(str::to_string);
    Ok(NewUsageRecord {
        source,
        dedup_key: clean_short(&input.dedup_key, 240),
        computer_id: if input.computer_id.trim().is_empty() {
            LOCAL_COMPUTER_ID.to_string()
        } else {
            input.computer_id.trim().chars().take(80).collect()
        },
        provider_id,
        account_id: clean_short(&input.account_id, 120),
        account_name_snapshot,
        model_id: clean_short(&input.model_id, 120),
        attempt_kind,
        attempt_number: input.attempt_number.max(1),
        status,
        minion_id: clean_short(&input.minion_id, 120),
        minion_name_snapshot: clean_short(&input.minion_name_snapshot, 120),
        thread_id: clean_short(&input.thread_id, 120),
        channel_id: clean_short(&input.channel_id, 120),
        automation_run_id: clean_short(&input.automation_run_id, 120),
        external_session_id: clean_short(&input.external_session_id, 200),
        uncached_input_tokens: clean_non_neg(input.uncached_input_tokens),
        cache_read_tokens: clean_non_neg(input.cache_read_tokens),
        cache_write_tokens: clean_non_neg(input.cache_write_tokens),
        output_tokens: clean_non_neg(input.output_tokens),
        reasoning_tokens: clean_non_neg(input.reasoning_tokens),
        usage_coverage,
        estimated_cost_usd: clean_usd(input.estimated_cost_usd),
        estimated_cache_savings_usd: clean_usd(input.estimated_cache_savings_usd),
        reported_cost_usd: clean_usd(input.reported_cost_usd),
        pricing_version: clean_short(&input.pricing_version, 40),
        started_at: input.started_at,
        completed_at: input.completed_at,
        duration_ms: clean_non_neg(input.duration_ms),
        selection_mode: clean_sel_mode,
        selection_reason: clean_sel_reason,
        fallback_state: clean_fb_state,
    })
}

fn sanitize_routing_meta(
    routing: Option<&RoutingAuditMeta>,
) -> (Option<String>, Option<String>, Option<String>, Option<String>) {
    let Some(r) = routing else {
        return (None, None, None, None);
    };
    let clean = |s: &Option<String>, max_len: usize| -> Option<String> {
        s.as_deref()
            .map(str::trim)
            .filter(|v| !v.is_empty())
            .map(|v| {
                v.chars()
                    .filter(|c| !c.is_control())
                    .take(max_len)
                    .collect()
            })
    };
    let mode = r
        .selection_mode
        .as_deref()
        .map(str::trim)
        .filter(|s| VALID_SELECTION_MODES.contains(s))
        .map(str::to_string);
    let reason = clean(&r.selection_reason, 240);
    let fb_state = r
        .fallback_state
        .as_deref()
        .map(str::trim)
        .filter(|s| VALID_FALLBACK_STATES.contains(s))
        .map(str::to_string);
    let fb_reason = clean(&r.fallback_reason, 320);
    (mode, reason, fb_state, fb_reason)
}

fn map_usage_record_row(row: &rusqlite::Row<'_>) -> Result<UsageRecord, rusqlite::Error> {
    Ok(UsageRecord {
        id: row.get(0)?,
        source: row.get(1)?,
        dedup_key: row.get(2)?,
        computer_id: row.get(3)?,
        provider_id: row.get(4)?,
        account_id: row.get(5)?,
        account_name_snapshot: row.get(6)?,
        model_id: row.get(7)?,
        attempt_kind: row.get(8)?,
        attempt_number: row.get(9)?,
        status: row.get(10)?,
        minion_id: row.get(11)?,
        minion_name_snapshot: row.get(12)?,
        thread_id: row.get(13)?,
        channel_id: row.get(14)?,
        automation_run_id: row.get(15)?,
        external_session_id: row.get(16)?,
        uncached_input_tokens: row.get(17)?,
        cache_read_tokens: row.get(18)?,
        cache_write_tokens: row.get(19)?,
        output_tokens: row.get(20)?,
        reasoning_tokens: row.get(21)?,
        usage_coverage: row.get(22)?,
        estimated_cost_usd: row.get(23)?,
        estimated_cache_savings_usd: row.get(24)?,
        reported_cost_usd: row.get(25)?,
        pricing_version: row.get(26)?,
        started_at: row.get(27)?,
        completed_at: row.get(28)?,
        duration_ms: row.get(29)?,
        created_at: row.get(30)?,
        selection_mode: row.get(31)?,
        selection_reason: row.get(32)?,
        fallback_state: row.get(33)?,
    })
}

fn get_usage_record_with_conn(conn: &Connection, id: &str) -> Result<UsageRecord, String> {
    conn.query_row(
        "SELECT id, source, dedup_key, computer_id, provider_id, account_id,
                account_name_snapshot, model_id, attempt_kind, attempt_number,
                status, minion_id, minion_name_snapshot, thread_id, channel_id,
                automation_run_id, external_session_id,
                uncached_input_tokens, cache_read_tokens, cache_write_tokens,
                output_tokens, reasoning_tokens, usage_coverage,
                estimated_cost_usd, estimated_cache_savings_usd, reported_cost_usd,
                pricing_version, started_at, completed_at, duration_ms, created_at,
                selection_mode, selection_reason, fallback_state
         FROM usage_records
         WHERE id = ?1",
        params![id],
        map_usage_record_row,
    )
    .optional()
    .map_err(|e| format!("Failed to load usage record '{id}': {e}"))?
    .ok_or_else(|| format!("Usage record '{id}' was not found."))
}

fn map_provider_history_access_row(
    row: &rusqlite::Row<'_>,
) -> Result<ProviderHistoryAccess, rusqlite::Error> {
    let acct_enabled: i64 = row.get(5)?;
    let hist_enabled: i64 = row.get(6)?;
    Ok(ProviderHistoryAccess {
        computer_id: row.get(0)?,
        account_id: row.get(1)?,
        provider_id: row.get(2)?,
        account_name: row.get(3)?,
        profile_kind: row.get(4)?,
        account_enabled: acct_enabled != 0,
        enabled: hist_enabled != 0,
        consent_granted_at: row.get(7)?,
        last_import_at: row.get(8)?,
        last_import_status: row.get(9)?,
        last_import_note: row.get(10)?,
        last_added_count: row.get(11)?,
        last_skipped_duplicate_count: row.get(12)?,
        last_skipped_overlap_count: row.get(13)?,
        imported_record_count: row.get(14)?,
        mbots_record_count: row.get(15)?,
        updated_at: row.get(16)?,
    })
}

pub(crate) fn list_provider_history_access_with_conn(
    conn: &Connection,
    computer_id: Option<&str>,
) -> Result<Vec<ProviderHistoryAccess>, String> {
    let mut stmt = conn
        .prepare(
            "SELECT
                pa.computer_id,
                pa.id,
                pa.provider_id,
                pa.name,
                pa.profile_kind,
                pa.enabled,
                COALESCE(pha.enabled, 0),
                pha.consent_granted_at,
                pha.last_import_at,
                pha.last_import_status,
                pha.last_import_note,
                COALESCE(pha.last_added_count, 0),
                COALESCE(pha.last_skipped_duplicate_count, 0),
                COALESCE(pha.last_skipped_overlap_count, 0),
                (SELECT COUNT(*) FROM usage_records ur WHERE ur.computer_id = pa.computer_id AND ur.account_id = pa.id AND ur.source = 'imported'),
                (SELECT COUNT(*) FROM usage_records ur WHERE ur.computer_id = pa.computer_id AND ur.account_id = pa.id AND ur.source = 'mbots'),
                COALESCE(pha.updated_at, pa.updated_at)
             FROM provider_accounts pa
             LEFT JOIN provider_history_access pha
               ON pha.computer_id = pa.computer_id AND pha.account_id = pa.id
             WHERE (?1 IS NULL OR pa.computer_id = ?1)
             ORDER BY
                CASE pa.provider_id
                    WHEN 'codex' THEN 0
                    WHEN 'claude' THEN 1
                    WHEN 'opencode' THEN 2
                    WHEN 'antigravity' THEN 3
                    ELSE 4
                END ASC,
                CASE pa.profile_kind WHEN 'system' THEN 0 ELSE 1 END ASC,
                pa.created_at ASC",
        )
        .map_err(|e| format!("Failed to query provider history access: {e}"))?;
    let rows = stmt
        .query_map(params![computer_id], map_provider_history_access_row)
        .map_err(|e| format!("Failed to read provider history access: {e}"))?;
    rows.collect::<Result<Vec<_>, _>>()
        .map_err(|e| format!("Failed to collect provider history access: {e}"))
}

fn get_provider_history_access_with_conn(
    conn: &Connection,
    account_id: &str,
) -> Result<ProviderHistoryAccess, String> {
    conn.query_row(
        "SELECT
            pa.computer_id,
            pa.id,
            pa.provider_id,
            pa.name,
            pa.profile_kind,
            pa.enabled,
            COALESCE(pha.enabled, 0),
            pha.consent_granted_at,
            pha.last_import_at,
            pha.last_import_status,
            pha.last_import_note,
            COALESCE(pha.last_added_count, 0),
            COALESCE(pha.last_skipped_duplicate_count, 0),
            COALESCE(pha.last_skipped_overlap_count, 0),
            (SELECT COUNT(*) FROM usage_records ur WHERE ur.computer_id = pa.computer_id AND ur.account_id = pa.id AND ur.source = 'imported'),
            (SELECT COUNT(*) FROM usage_records ur WHERE ur.computer_id = pa.computer_id AND ur.account_id = pa.id AND ur.source = 'mbots'),
            COALESCE(pha.updated_at, pa.updated_at)
         FROM provider_accounts pa
         LEFT JOIN provider_history_access pha
           ON pha.computer_id = pa.computer_id AND pha.account_id = pa.id
         WHERE pa.id = ?1",
        params![account_id],
        map_provider_history_access_row,
    )
    .optional()
    .map_err(|e| format!("Failed to read history access for '{account_id}': {e}"))?
    .ok_or_else(|| format!("AI provider account '{account_id}' was not found."))
}

fn map_provider_quota_snapshot_row(
    row: &rusqlite::Row<'_>,
) -> Result<ProviderQuotaSnapshot, rusqlite::Error> {
    Ok(ProviderQuotaSnapshot {
        id: row.get(0)?,
        computer_id: row.get(1)?,
        account_id: row.get(2)?,
        provider_id: row.get(3)?,
        vendor_account_fingerprint: row.get(4)?,
        plan_label: row.get(5)?,
        window_label: row.get(6)?,
        used_percent: row.get(7)?,
        resets_at: row.get(8)?,
        status: row.get(9)?,
        note: row.get(10)?,
        captured_at: row.get(11)?,
    })
}

struct ValidatedAutomation {
    minion_id: String,
    name: String,
    prompt: String,
    workflow_id: Option<String>,
    schedule_kind: String,
    schedule_time: String,
    schedule_days: Vec<u8>,
    interval_hours: u32,
    enabled: bool,
    catch_up_missed: bool,
    delivery_mode: String,
    finish_check: FinishCheckConfig,
}

fn validate_schedule_time(raw: &str) -> Result<String, String> {
    let trimmed = raw.trim();
    let Some((h_str, m_str)) = trimmed.split_once(':') else {
        return Err("Enter a valid time in HH:MM format (for example, 08:00).".into());
    };
    let h: u32 = h_str
        .parse()
        .map_err(|_| "Enter a valid hour between 00 and 23.".to_string())?;
    let m: u32 = m_str
        .parse()
        .map_err(|_| "Enter a valid minute between 00 and 59.".to_string())?;
    if h > 23 || m > 59 {
        return Err("Enter a valid time between 00:00 and 23:59.".into());
    }
    Ok(format!("{h:02}:{m:02}"))
}

fn validate_automation_input(input: &SaveAutomationInput) -> Result<ValidatedAutomation, String> {
    let name = input.name.trim();
    if name.is_empty() || name.chars().count() > 80 {
        return Err("Automation name must be between 1 and 80 characters.".into());
    }
    if name.chars().any(char::is_control) {
        return Err("Keep the automation name on one line.".into());
    }
    let prompt = input.prompt.trim();
    if prompt.is_empty() || prompt.chars().count() > 8_000 {
        return Err("Tell your teammate what to do (up to 8,000 characters).".into());
    }
    let schedule_kind = input.schedule_kind.trim().to_string();
    if !VALID_SCHEDULE_KINDS.contains(&schedule_kind.as_str()) {
        return Err("Choose a supported schedule frequency.".into());
    }
    let schedule_time = validate_schedule_time(input.schedule_time.as_deref().unwrap_or("08:00"))?;
    let interval_hours = input.interval_hours.unwrap_or(4).clamp(1, 24);
    let mut schedule_days = input.schedule_days.clone().unwrap_or_default();
    if schedule_kind == "weekly" {
        schedule_days.retain(|&d| d <= 6);
        schedule_days.sort_unstable();
        schedule_days.dedup();
        if schedule_days.is_empty() {
            schedule_days.push(1); // Monday default
        }
    } else if schedule_kind == "monthly" {
        let day = schedule_days.first().copied().unwrap_or(1).clamp(1, 31);
        schedule_days = vec![day];
    } else {
        schedule_days.clear();
    }

    let delivery_mode = input
        .delivery_mode
        .as_deref()
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .unwrap_or("briefing_and_chat")
        .to_string();
    if !VALID_DELIVERY_MODES.contains(&delivery_mode.as_str()) {
        return Err("Choose a valid delivery option.".into());
    }

    let mut fc = input.finish_check.clone().unwrap_or_default();
    fc.required_terms = fc
        .required_terms
        .into_iter()
        .map(|s| s.trim().chars().filter(|c| !c.is_control()).take(80).collect::<String>())
        .filter(|s| !s.is_empty())
        .take(10)
        .collect();
    fc.check_instructions = fc
        .check_instructions
        .trim()
        .chars()
        .filter(|c| !c.is_control() || *c == '\n')
        .take(400)
        .collect();
    fc.max_retries = fc.max_retries.min(1);

    let workflow_id = input
        .workflow_id
        .as_deref()
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .map(str::to_string);

    Ok(ValidatedAutomation {
        minion_id: input.minion_id.trim().to_string(),
        name: name.to_string(),
        prompt: prompt.to_string(),
        workflow_id,
        schedule_kind,
        schedule_time,
        schedule_days,
        interval_hours,
        enabled: input.enabled.unwrap_or(true),
        catch_up_missed: input.catch_up_missed.unwrap_or(true),
        delivery_mode,
        finish_check: fc,
    })
}

fn map_automation_row(row: &rusqlite::Row<'_>) -> Result<Automation, rusqlite::Error> {
    let days_json: String = row.get(7)?;
    let check_json: String = row.get(12)?;
    let interval_raw: i64 = row.get(8)?;
    let enabled_int: i64 = row.get(9)?;
    let catchup_int: i64 = row.get(10)?;
    Ok(Automation {
        id: row.get(0)?,
        minion_id: row.get(1)?,
        name: row.get(2)?,
        prompt: row.get(3)?,
        workflow_id: row.get(4)?,
        schedule_kind: row.get(5)?,
        schedule_time: row.get(6)?,
        schedule_days: serde_json::from_str::<Vec<u8>>(&days_json).unwrap_or_default(),
        interval_hours: interval_raw.clamp(1, 24) as u32,
        enabled: enabled_int != 0,
        catch_up_missed: catchup_int != 0,
        delivery_mode: row.get(11)?,
        finish_check: serde_json::from_str::<FinishCheckConfig>(&check_json).unwrap_or_default(),
        next_run_at: row.get(13)?,
        last_run_at: row.get(14)?,
        last_status: row.get(15)?,
        created_at: row.get(16)?,
        updated_at: row.get(17)?,
    })
}

fn get_automation_with_conn(conn: &Connection, id: &str) -> Result<Automation, String> {
    conn.query_row(
        "SELECT id, minion_id, name, prompt, workflow_id, schedule_kind, schedule_time,
                schedule_days_json, interval_hours, enabled, catch_up_missed, delivery_mode,
                finish_check_json, next_run_at, last_run_at, last_status, created_at, updated_at
         FROM automations
         WHERE id = ?1",
        params![id],
        map_automation_row,
    )
    .optional()
    .map_err(|e| format!("Failed to load automation '{id}': {e}"))?
    .ok_or_else(|| "Automation was not found.".to_string())
}

fn parse_knowledge_citations(raw: Option<String>) -> Vec<KnowledgeCitation> {
    raw.as_deref()
        .and_then(|json| serde_json::from_str::<Vec<KnowledgeCitation>>(json).ok())
        .unwrap_or_default()
}

fn map_automation_run_row(row: &rusqlite::Row<'_>) -> Result<AutomationRun, rusqlite::Error> {
    let used_backup_int: i64 = row.get(12)?;
    let fc_passed: Option<i64> = row.get(14)?;
    let retry_raw: i64 = row.get(16)?;
    let raw_citations: Option<String> = row.get(28)?;
    Ok(AutomationRun {
        id: row.get(0)?,
        automation_id: row.get(1)?,
        minion_id: row.get(2)?,
        minion_name: row.get(3)?,
        minion_role_name: row.get(4)?,
        minion_character_id: row.get(5)?,
        minion_palette_id: row.get(6)?,
        automation_name: row.get(7)?,
        trigger_kind: row.get(8)?,
        status: row.get(9)?,
        provider_id: row.get(10)?,
        model_id: row.get(11)?,
        used_backup_model: used_backup_int != 0,
        backup_reason: row.get(13)?,
        finish_check_passed: fc_passed.map(|v| v != 0),
        finish_check_summary: row.get(15)?,
        retry_count: retry_raw.clamp(0, 10) as u8,
        summary_markdown: row.get(17)?,
        thread_id: row.get(18)?,
        message_id: row.get(19)?,
        error_text: row.get(20)?,
        acknowledged_at: row.get(21)?,
        started_at: row.get(22)?,
        completed_at: row.get(23)?,
        selection_mode: row.get(24)?,
        selection_reason: row.get(25)?,
        fallback_state: row.get(26)?,
        fallback_reason: row.get(27)?,
        knowledge_citations: parse_knowledge_citations(raw_citations),
        occurrence_key: row.get(29)?,
        scheduled_for_at: row.get(30)?,
    })
}

fn get_automation_run_with_conn(conn: &Connection, id: &str) -> Result<AutomationRun, String> {
    conn.query_row(
        "SELECT id, automation_id, minion_id, minion_name, minion_role_name,
                minion_character_id, minion_palette_id, automation_name, trigger_kind,
                status, provider_id, model_id, used_backup_model, backup_reason,
                finish_check_passed, finish_check_summary, retry_count, summary_markdown,
                thread_id, message_id, error_text, acknowledged_at, started_at, completed_at,
                selection_mode, selection_reason, fallback_state, fallback_reason,
                knowledge_citations_json, occurrence_key, scheduled_for_at
         FROM automation_runs
         WHERE id = ?1",
        params![id],
        map_automation_run_row,
    )
    .optional()
    .map_err(|e| format!("Failed to load automation run '{id}': {e}"))?
    .ok_or_else(|| "Automation run was not found.".to_string())
}

pub fn is_sensitive_field_hint(raw: &str) -> bool {
    let lower = raw.to_ascii_lowercase();
    const SENSITIVE_HINTS: &[&str] = &[
        "password",
        "passcode",
        "passwd",
        "pwd",
        "secret",
        "token",
        "api key",
        "apikey",
        "api_key",
        "cvv",
        "cvc",
        "security code",
        "card number",
        "credit card",
        "debit card",
        "ssn",
        "social security",
        "routing number",
        "account number",
        "pin code",
        "one-time",
        "otp",
        "2fa",
        "verification code",
        "mfa",
    ];
    let compact = lower.replace(|c: char| !c.is_ascii_alphanumeric(), "");
    SENSITIVE_HINTS
        .iter()
        .any(|hint| compact.contains(&hint.replace([' ', '-', '_'], "")))
        || [
            "card", "ccnum", "ccname", "ccsc", "cccsc", "ccexp", "authcode",
        ]
        .iter()
        .any(|h| compact.contains(h))
        || lower
            .split(|c: char| !c.is_ascii_alphanumeric())
            .any(|w| matches!(w, "cc" | "pin" | "pan"))
}

fn clean_optional_browser_url(raw: &str) -> Result<String, String> {
    let trimmed = raw.trim();
    if trimmed.is_empty() {
        return Ok(String::new());
    }
    crate::browser::validate_owner_start_url(trimmed)
}

pub fn scrub_workflow_step(step: &BrowserWorkflowStep) -> Result<BrowserWorkflowStep, String> {
    let kind = step.kind.trim().to_ascii_lowercase();
    if !VALID_WORKFLOW_STEP_KINDS.contains(&kind.as_str()) {
        return Err("Unsupported workflow step.".into());
    }
    let id = if step.id.trim().is_empty() {
        generate_id()
    } else {
        step.id.trim().chars().take(64).collect()
    };
    let label: String = step
        .label
        .trim()
        .chars()
        .filter(|c| !c.is_control())
        .take(200)
        .collect();
    let url = if kind == "navigate" {
        Some(crate::browser::validate_owner_start_url(
            step.url.as_deref().unwrap_or_default(),
        )?)
    } else {
        None
    };
    let selector = step
        .selector
        .as_deref()
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .map(|s| s.chars().filter(|c| !c.is_control()).take(500).collect());
    let role = step
        .role
        .as_deref()
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .map(|s| s.chars().filter(|c| !c.is_control()).take(60).collect());
    let target_name = step
        .target_name
        .as_deref()
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .map(|s| s.chars().filter(|c| !c.is_control()).take(200).collect());
    let key = step
        .key
        .as_deref()
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .map(|s| s.chars().filter(|c| !c.is_control()).take(40).collect());

    let looks_sensitive = step.sensitive
        || (matches!(kind.as_str(), "fill" | "select")
            && (is_sensitive_field_hint(&step.label)
                || [&step.selector, &step.target_name, &step.role]
                    .iter()
                    .any(|s| s.as_deref().is_some_and(is_sensitive_field_hint))
                || step.value.as_deref().is_some_and(|v| {
                    let digits = v.replace([' ', '-'], "");
                    matches!(digits.len(),3..=8|12..=19)
                        && digits.bytes().all(|b| b.is_ascii_digit())
                })));
    // Older recordings could copy the value into the display label, selector
    // or target name. A skipped step needs none of those fields.
    if looks_sensitive {
        return Ok(BrowserWorkflowStep {
            id,
            kind,
            label: "Private field skipped".into(),
            url: None,
            selector: None,
            role: None,
            target_name: None,
            value: None,
            key: None,
            sensitive: true,
        });
    }
    let value = if matches!(kind.as_str(), "fill" | "select") {
        step.value.as_deref().map(|s| {
            s.chars()
                .filter(|c| !c.is_control() || *c == '\n')
                .take(500)
                .collect()
        })
    } else {
        None
    };

    let final_label = if label.is_empty() {
        match kind.as_str() {
            "navigate" => format!("Go to {}", url.as_deref().unwrap_or("website")),
            "click" => format!("Click {}", target_name.as_deref().unwrap_or("button")),
            "fill" => format!("Fill {}", target_name.as_deref().unwrap_or("field")),
            "select" => format!(
                "Select option in {}",
                target_name.as_deref().unwrap_or("menu")
            ),
            "press_key" => format!("Press {}", key.as_deref().unwrap_or("Enter")),
            _ => "Wait briefly".to_string(),
        }
    } else {
        label
    };

    Ok(BrowserWorkflowStep {
        id,
        kind,
        label: final_label,
        url,
        selector,
        role,
        target_name,
        value,
        key,
        sensitive: looks_sensitive,
    })
}

fn validate_workflow_fields(
    name: &str,
    description: &str,
    start_url: &str,
    steps: &[BrowserWorkflowStep],
) -> Result<(String, String, String, Vec<BrowserWorkflowStep>), String> {
    let clean_name = name.trim();
    if clean_name.is_empty() || clean_name.chars().count() > 80 {
        return Err("Workflow name must be between 1 and 80 characters.".into());
    }
    if clean_name.chars().any(char::is_control) {
        return Err("Keep the workflow name on one line.".into());
    }
    let clean_desc: String = description.trim().chars().take(400).collect();
    let clean_url = clean_optional_browser_url(start_url)?;
    if steps.is_empty() {
        return Err("Record or add at least one step before saving this workflow.".into());
    }
    if steps.len() > 100 {
        return Err("A workflow can hold up to 100 steps.".into());
    }
    let mut clean_steps = Vec::with_capacity(steps.len());
    for step in steps {
        clean_steps.push(scrub_workflow_step(step)?);
    }
    Ok((clean_name.to_string(), clean_desc, clean_url, clean_steps))
}

fn map_minion_browser_settings_row(
    row: &rusqlite::Row<'_>,
) -> Result<MinionBrowserSettings, rusqlite::Error> {
    let headless_int: i64 = row.get(2)?;
    Ok(MinionBrowserSettings {
        minion_id: row.get(0)?,
        access_mode: row.get(1)?,
        headless: headless_int != 0,
        start_url: row.get(3)?,
        updated_at: row.get(4)?,
    })
}

fn map_browser_workflow_row(row: &rusqlite::Row<'_>) -> Result<BrowserWorkflow, rusqlite::Error> {
    let steps_json: String = row.get(5)?;
    let steps = serde_json::from_str::<Vec<BrowserWorkflowStep>>(&steps_json).unwrap_or_default();
    Ok(BrowserWorkflow {
        id: row.get(0)?,
        minion_id: row.get(1)?,
        name: row.get(2)?,
        description: row.get(3)?,
        start_url: row.get(4)?,
        steps,
        last_run_at: row.get(6)?,
        created_at: row.get(7)?,
        updated_at: row.get(8)?,
    })
}

fn get_browser_workflow_with_conn(conn: &Connection, id: &str) -> Result<BrowserWorkflow, String> {
    conn.query_row(
        "SELECT id, minion_id, name, description, start_url, steps_json,
                last_run_at, created_at, updated_at
         FROM browser_workflows
         WHERE id = ?1",
        params![id],
        map_browser_workflow_row,
    )
    .optional()
    .map_err(|e| format!("Failed to load saved workflow '{id}': {e}"))?
    .ok_or_else(|| "Saved workflow was not found.".to_string())
}

pub fn sanitize_app_slug(raw: &str) -> String {
    let mut out = String::new();
    let mut prev_dash = false;
    for ch in raw.trim().to_ascii_lowercase().chars() {
        if ch.is_ascii_alphanumeric() {
            out.push(ch);
            prev_dash = false;
        } else if !out.is_empty() && !prev_dash && matches!(ch, '-' | '_' | ' ' | '.') {
            out.push('-');
            prev_dash = true;
        }
        if out.len() >= 40 {
            break;
        }
    }
    out.trim_matches('-').to_string()
}

fn map_connected_app_row(row: &rusqlite::Row<'_>) -> Result<ConnectedApp, rusqlite::Error> {
    let tools_json: String = row.get(8)?;
    let tools = serde_json::from_str::<Vec<AppToolSummary>>(&tools_json).unwrap_or_default();
    Ok(ConnectedApp {
        id: row.get(0)?,
        kind: row.get(1)?,
        slug: row.get(2)?,
        name: row.get(3)?,
        category: row.get(4)?,
        icon_key: row.get(5)?,
        status: row.get(6)?,
        config_json: row.get(7)?,
        tools,
        last_tested_at: row.get(9)?,
        last_error: row.get(10)?,
        created_at: row.get(11)?,
        updated_at: row.get(12)?,
    })
}

fn get_connected_app_with_conn(conn: &Connection, id: &str) -> Result<ConnectedApp, String> {
    conn.query_row(
        "SELECT id, kind, slug, name, category, icon_key, status, config_json,
                tools_cache_json, last_tested_at, last_error, created_at, updated_at
         FROM connected_apps
         WHERE id = ?1",
        params![id],
        map_connected_app_row,
    )
    .optional()
    .map_err(|e| format!("Failed to load connected app '{id}': {e}"))?
    .ok_or_else(|| "Connected app was not found.".to_string())
}

fn map_minion_app_permission_row(
    row: &rusqlite::Row<'_>,
) -> Result<MinionAppPermission, rusqlite::Error> {
    Ok(MinionAppPermission {
        minion_id: row.get(0)?,
        app_id: row.get(1)?,
        access_mode: row.get(2)?,
        updated_at: row.get(3)?,
    })
}

fn map_action_approval_row(row: &rusqlite::Row<'_>) -> Result<ActionApproval, rusqlite::Error> {
    let fields_json: String = row.get(15)?;
    let summary_fields =
        serde_json::from_str::<Vec<ApprovalSummaryField>>(&fields_json).unwrap_or_default();
    Ok(ActionApproval {
        id: row.get(0)?,
        thread_id: row.get(1)?,
        channel_id: row.get(2)?,
        message_id: row.get(3)?,
        minion_id: row.get(4)?,
        minion_name: row.get(5)?,
        minion_role_name: row.get(6)?,
        minion_character_id: row.get(7)?,
        minion_palette_id: row.get(8)?,
        app_id: row.get(9)?,
        app_name: row.get(10)?,
        app_icon_key: row.get(11)?,
        tool_name: row.get(12)?,
        action_title: row.get(13)?,
        risk_level: row.get(14)?,
        summary_fields,
        arguments_json: row.get(16)?,
        status: row.get(17)?,
        decision_note: row.get(18)?,
        result_summary: row.get(19)?,
        created_at: row.get(20)?,
        decided_at: row.get(21)?,
        completed_at: row.get(22)?,
    })
}

fn get_action_approval_with_conn(conn: &Connection, id: &str) -> Result<ActionApproval, String> {
    conn.query_row(
        "SELECT id, thread_id, channel_id, message_id, minion_id, minion_name,
                minion_role_name, minion_character_id, minion_palette_id,
                app_id, app_name, app_icon_key, tool_name, action_title,
                risk_level, summary_fields_json, arguments_json, status,
                decision_note, result_summary, created_at, decided_at, completed_at
         FROM action_approvals
         WHERE id = ?1",
        params![id],
        map_action_approval_row,
    )
    .optional()
    .map_err(|e| format!("Failed to load approval card '{id}': {e}"))?
    .ok_or_else(|| "Approval card was not found.".to_string())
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

fn map_provider_account_row(row: &rusqlite::Row<'_>) -> Result<ProviderAccount, rusqlite::Error> {
    let enabled_int: i64 = row.get(8)?;
    let auto_eligible_int: i64 = row.get(11)?;
    Ok(ProviderAccount {
        id: row.get(0)?,
        computer_id: row.get(1)?,
        provider_id: row.get(2)?,
        name: row.get(3)?,
        profile_kind: row.get(4)?,
        profile_slug: row.get(5)?,
        binary_override: row.get(6)?,
        default_model: row.get(7)?,
        enabled: enabled_int != 0,
        auto_eligible: auto_eligible_int != 0,
        created_at: row.get(9)?,
        updated_at: row.get(10)?,
    })
}

fn map_minion_row(row: &rusqlite::Row<'_>) -> Result<Minion, rusqlite::Error> {
    let raw_effort: Option<String> = row.get(19)?;
    let reasoning_effort = match raw_effort {
        None => None,
        Some(ref s) => Some(ReasoningEffort::parse_str(s).ok_or_else(|| {
            rusqlite::Error::FromSqlConversionFailure(
                19,
                rusqlite::types::Type::Text,
                format!("Invalid reasoning_effort '{s}'").into(),
            )
        })?),
    };
    let raw_mode: String = row.get(20)?;
    let model_selection_mode = ModelSelectionMode::parse_str(&raw_mode).ok_or_else(|| {
        rusqlite::Error::FromSqlConversionFailure(
            20,
            rusqlite::types::Type::Text,
            format!("Invalid model_selection_mode '{raw_mode}'").into(),
        )
    })?;
    Ok(Minion {
        id: row.get(0)?,
        name: row.get(1)?,
        role_id: row.get(2)?,
        character_id: row.get(3)?,
        palette_id: row.get(4)?,
        folder: row.get(5)?,
        pinned_at: row.get(6)?,
        manager_id: row.get(7)?,
        model_selection_mode,
        provider_id: row.get(8)?,
        provider_account_id: row.get(9)?,
        model_id: row.get(10)?,
        reasoning_effort,
        backup_provider_id: row.get(11)?,
        backup_provider_account_id: row.get(12)?,
        backup_model_id: row.get(13)?,
        permission_level: row.get(14)?,
        computer_assignment_mode: row
            .get::<_, Option<String>>(23)
            .ok()
            .flatten()
            .filter(|s| s == "auto" || s == "pinned")
            .unwrap_or_else(|| "pinned".to_string()),
        assigned_computer_id: row.get(21)?,
        remote_account_id: row.get(22)?,
        last_message_preview: row.get(15)?,
        last_message_at: row.get(16)?,
        created_at: row.get(17)?,
        updated_at: row.get(18)?,
    })
}

fn map_delegation_row(row: &rusqlite::Row<'_>) -> Result<DelegationRecord, rusqlite::Error> {
    Ok(DelegationRecord {
        id: row.get(0)?,
        parent_thread_id: row.get(1)?,
        parent_message_id: row.get(2)?,
        from_minion_id: row.get(3)?,
        to_minion_id: row.get(4)?,
        to_minion_name: row.get(5)?,
        to_role_name: row.get(6)?,
        to_character_id: row.get(7)?,
        to_palette_id: row.get(8)?,
        task: row.get(9)?,
        result: row.get(10)?,
        thinking: row.get(11)?,
        status: row.get(12)?,
        provider_id: row.get(13)?,
        model_id: row.get(14)?,
        error_text: row.get(15)?,
        depth: row.get(16)?,
        created_at: row.get(17)?,
        completed_at: row.get(18)?,
    })
}

fn map_channel_message_row(row: &rusqlite::Row<'_>) -> Result<ChannelMessage, rusqlite::Error> {
    let raw_events: Option<String> = row.get(12)?;
    let tool_events = raw_events
        .as_deref()
        .and_then(|json| serde_json::from_str::<Vec<ToolEvent>>(json).ok())
        .unwrap_or_default();
    let raw_citations: Option<String> = row.get(23)?;
    Ok(ChannelMessage {
        id: row.get(0)?,
        channel_id: row.get(1)?,
        sender_type: row.get(2)?,
        sender_minion_id: row.get(3)?,
        sender_name: row.get(4)?,
        sender_role_name: row.get(5)?,
        sender_character_id: row.get(6)?,
        sender_palette_id: row.get(7)?,
        handoff_from_minion_id: row.get(8)?,
        handoff_from_name: row.get(9)?,
        content: row.get(10)?,
        thinking: row.get(11)?,
        tool_events,
        status: row.get(13)?,
        provider_id: row.get(14)?,
        model_id: row.get(15)?,
        error_text: row.get(16)?,
        created_at: row.get(17)?,
        completed_at: row.get(18)?,
        selection_mode: row.get(19)?,
        selection_reason: row.get(20)?,
        fallback_state: row.get(21)?,
        fallback_reason: row.get(22)?,
        knowledge_citations: parse_knowledge_citations(raw_citations),
    })
}

fn map_thread_row(row: &rusqlite::Row<'_>) -> Result<Thread, rusqlite::Error> {
    let is_main_int: i64 = row.get(3)?;
    Ok(Thread {
        id: row.get(0)?,
        minion_id: row.get(1)?,
        title: row.get(2)?,
        is_main: is_main_int != 0,
        cli_provider: row.get(4)?,
        cli_account_id: row.get(5)?,
        cli_session_id: row.get(6)?,
        message_count: row.get(7)?,
        created_at: row.get(8)?,
        updated_at: row.get(9)?,
    })
}

fn map_message_row(row: &rusqlite::Row<'_>) -> Result<ChatMessage, rusqlite::Error> {
    let raw_events: Option<String> = row.get(5)?;
    let tool_events = raw_events
        .as_deref()
        .and_then(|json| serde_json::from_str::<Vec<ToolEvent>>(json).ok())
        .unwrap_or_default();
    let raw_citations: Option<String> = row.get(16)?;
    Ok(ChatMessage {
        id: row.get(0)?,
        thread_id: row.get(1)?,
        role: row.get(2)?,
        content: row.get(3)?,
        thinking: row.get(4)?,
        tool_events,
        status: row.get(6)?,
        provider_id: row.get(7)?,
        model_id: row.get(8)?,
        error_text: row.get(9)?,
        created_at: row.get(10)?,
        completed_at: row.get(11)?,
        selection_mode: row.get(12)?,
        selection_reason: row.get(13)?,
        fallback_state: row.get(14)?,
        fallback_reason: row.get(15)?,
        knowledge_citations: parse_knowledge_citations(raw_citations),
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

fn get_provider_account_with_conn(conn: &Connection, id: &str) -> Result<ProviderAccount, String> {
    conn.query_row(
        "SELECT id, computer_id, provider_id, name, profile_kind, profile_slug,
                binary_override, default_model, enabled, created_at, updated_at, auto_eligible
         FROM provider_accounts
         WHERE id = ?1",
        params![id],
        map_provider_account_row,
    )
    .optional()
    .map_err(|e| format!("Failed to load provider account '{id}': {e}"))?
    .ok_or_else(|| format!("AI provider account '{id}' was not found."))
}

fn get_minion_with_conn(conn: &Connection, id: &str) -> Result<Minion, String> {
    conn.query_row(
        "SELECT id, name, role_id, character_id, palette_id, folder, pinned_at,
                manager_id, provider_id, provider_account_id, model_id,
                backup_provider_id, backup_provider_account_id, backup_model_id,
                permission_level, last_message_preview, last_message_at, created_at, updated_at,
                reasoning_effort, model_selection_mode, assigned_computer_id, remote_account_id,
                computer_assignment_mode
         FROM minions
         WHERE id = ?1",
        params![id],
        map_minion_row,
    )
    .optional()
    .map_err(|e| format!("Failed to load minion '{id}': {e}"))?
    .ok_or_else(|| format!("Minion '{id}' was not found."))
}

fn list_channel_member_ids_with_conn(conn: &Connection, channel_id: &str) -> Result<Vec<String>, String> {
    let mut stmt = conn
        .prepare(
            "SELECT minion_id FROM channel_members WHERE channel_id = ?1 ORDER BY added_at ASC, rowid ASC",
        )
        .map_err(|e| format!("Failed to prepare channel members query: {e}"))?;
    let rows = stmt
        .query_map(params![channel_id], |row| row.get::<_, String>(0))
        .map_err(|e| format!("Failed to load channel members: {e}"))?;
    let mut list = Vec::new();
    for row in rows {
        list.push(row.map_err(|e| format!("Failed to read channel member: {e}"))?);
    }
    Ok(list)
}

fn get_channel_with_conn(conn: &Connection, id: &str) -> Result<Channel, String> {
    let row = conn
        .query_row(
            "SELECT id, name, description, last_message_preview, last_message_at, created_at, updated_at
             FROM channels
             WHERE id = ?1",
            params![id],
            |r| {
                Ok((
                    r.get::<_, String>(0)?,
                    r.get::<_, String>(1)?,
                    r.get::<_, String>(2)?,
                    r.get::<_, Option<String>>(3)?,
                    r.get::<_, Option<i64>>(4)?,
                    r.get::<_, i64>(5)?,
                    r.get::<_, i64>(6)?,
                ))
            },
        )
        .optional()
        .map_err(|e| format!("Failed to load channel '{id}': {e}"))?
        .ok_or_else(|| "Channel was not found.".to_string())?;
    let member_ids = list_channel_member_ids_with_conn(conn, &row.0)?;
    Ok(Channel {
        id: row.0,
        name: row.1,
        description: row.2,
        member_ids,
        last_message_preview: row.3,
        last_message_at: row.4,
        created_at: row.5,
        updated_at: row.6,
    })
}

fn get_channel_message_with_conn(conn: &Connection, id: &str) -> Result<ChannelMessage, String> {
    conn.query_row(
        "SELECT id, channel_id, sender_type, sender_minion_id, sender_name,
                sender_role_name, sender_character_id, sender_palette_id,
                handoff_from_minion_id, handoff_from_name, content, thinking,
                tool_events_json, status, provider_id, model_id, error_text,
                created_at, completed_at,
                selection_mode, selection_reason, fallback_state, fallback_reason,
                knowledge_citations_json
         FROM channel_messages
         WHERE id = ?1",
        params![id],
        map_channel_message_row,
    )
    .optional()
    .map_err(|e| format!("Failed to load channel message '{id}': {e}"))?
    .ok_or_else(|| "Channel message was not found.".to_string())
}

fn get_thread_with_conn(conn: &Connection, id: &str) -> Result<Thread, String> {
    conn.query_row(
        "SELECT t.id, t.minion_id, t.title, t.is_main, t.cli_provider, t.cli_account_id,
                t.cli_session_id,
                (SELECT COUNT(*) FROM messages m WHERE m.thread_id = t.id) AS message_count,
                t.created_at, t.updated_at
         FROM threads t
         WHERE t.id = ?1",
        params![id],
        map_thread_row,
    )
    .optional()
    .map_err(|e| format!("Failed to load thread '{id}': {e}"))?
    .ok_or_else(|| format!("Thread '{id}' was not found."))
}

fn get_message_with_conn(conn: &Connection, id: &str) -> Result<ChatMessage, String> {
    conn.query_row(
        "SELECT id, thread_id, role, content, thinking, tool_events_json,
                status, provider_id, model_id, error_text, created_at, completed_at,
                selection_mode, selection_reason, fallback_state, fallback_reason,
                knowledge_citations_json
         FROM messages
         WHERE id = ?1",
        params![id],
        map_message_row,
    )
    .optional()
    .map_err(|e| format!("Failed to load message '{id}': {e}"))?
    .ok_or_else(|| format!("Message '{id}' was not found."))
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

    if version < 3 {
        let tx = conn
            .transaction()
            .map_err(|e| format!("failed to begin migration 3: {e}"))?;
        tx.execute_batch(
            "ALTER TABLE minions ADD COLUMN provider_id TEXT;
             ALTER TABLE minions ADD COLUMN model_id TEXT;
             ALTER TABLE minions ADD COLUMN permission_level TEXT NOT NULL DEFAULT 'full';
             ALTER TABLE minions ADD COLUMN last_message_preview TEXT;
             ALTER TABLE minions ADD COLUMN last_message_at INTEGER;

             CREATE TABLE IF NOT EXISTS threads (
                 id TEXT PRIMARY KEY,
                 minion_id TEXT NOT NULL REFERENCES minions(id) ON DELETE CASCADE,
                 title TEXT NOT NULL,
                 is_main INTEGER NOT NULL DEFAULT 0,
                 cli_provider TEXT,
                 cli_session_id TEXT,
                 created_at INTEGER NOT NULL,
                 updated_at INTEGER NOT NULL
             );
             CREATE INDEX IF NOT EXISTS idx_threads_minion_updated
                 ON threads(minion_id, is_main DESC, updated_at DESC);

             CREATE TABLE IF NOT EXISTS messages (
                 id TEXT PRIMARY KEY,
                 thread_id TEXT NOT NULL REFERENCES threads(id) ON DELETE CASCADE,
                 role TEXT NOT NULL,
                 content TEXT NOT NULL,
                 thinking TEXT,
                 tool_events_json TEXT,
                 status TEXT NOT NULL DEFAULT 'completed',
                 provider_id TEXT,
                 model_id TEXT,
                 error_text TEXT,
                 created_at INTEGER NOT NULL,
                 completed_at INTEGER
             );
             CREATE INDEX IF NOT EXISTS idx_messages_thread ON messages(thread_id);",
        )
        .map_err(|e| format!("failed to apply migration 3 schema: {e}"))?;

        let existing_minions: Vec<(String, i64)> = {
            let mut stmt = tx
                .prepare("SELECT id, created_at FROM minions")
                .map_err(|e| format!("failed to query existing minions in migration 3: {e}"))?;
            let rows = stmt
                .query_map([], |row| {
                    Ok((row.get::<_, String>(0)?, row.get::<_, i64>(1)?))
                })
                .map_err(|e| format!("failed to map existing minions in migration 3: {e}"))?;
            let mut list = Vec::new();
            for row in rows {
                list.push(row.map_err(|e| format!("failed to read minion id: {e}"))?);
            }
            list
        };

        for (minion_id, created_at) in existing_minions {
            let thread_id = generate_id();
            tx.execute(
                "INSERT INTO threads (id, minion_id, title, is_main, cli_provider, cli_session_id, created_at, updated_at)
                 VALUES (?1, ?2, 'Main chat', 1, NULL, NULL, ?3, ?3)",
                params![thread_id, minion_id, created_at],
            )
            .map_err(|e| format!("failed to seed main thread for minion '{minion_id}': {e}"))?;
        }

        tx.execute_batch("PRAGMA user_version = 3;")
            .map_err(|e| format!("failed to bump user_version to 3: {e}"))?;
        tx.commit()
            .map_err(|e| format!("failed to commit migration 3: {e}"))?;
        version = 3;
    }

    if version < 4 {
        let tx = conn
            .transaction_with_behavior(rusqlite::TransactionBehavior::Immediate)
            .map_err(|e| format!("failed to begin migration 4: {e}"))?;
        // A second window may have finished the upgrade while we waited.
        version =
            read_user_version(&tx).map_err(|e| format!("failed to check migration 4: {e}"))?;
        if version < 4 {
            tx.execute_batch(
            "ALTER TABLE minions ADD COLUMN manager_id TEXT REFERENCES minions(id) ON DELETE SET NULL;
             CREATE INDEX IF NOT EXISTS idx_minions_manager_id ON minions(manager_id);

             CREATE TABLE IF NOT EXISTS delegations (
                 id TEXT PRIMARY KEY,
                 parent_thread_id TEXT NOT NULL REFERENCES threads(id) ON DELETE CASCADE,
                 parent_message_id TEXT NOT NULL REFERENCES messages(id) ON DELETE CASCADE,
                 from_minion_id TEXT REFERENCES minions(id) ON DELETE SET NULL,
                 to_minion_id TEXT REFERENCES minions(id) ON DELETE SET NULL,
                 to_minion_name TEXT NOT NULL,
                 to_role_name TEXT NOT NULL,
                 to_character_id TEXT NOT NULL,
                 to_palette_id TEXT NOT NULL,
                 task TEXT NOT NULL,
                 result TEXT NOT NULL DEFAULT '',
                 thinking TEXT,
                 status TEXT NOT NULL DEFAULT 'queued',
                 provider_id TEXT,
                 model_id TEXT,
                 error_text TEXT,
                 depth INTEGER NOT NULL DEFAULT 1,
                 created_at INTEGER NOT NULL,
                 completed_at INTEGER
             );
             CREATE INDEX IF NOT EXISTS idx_delegations_thread ON delegations(parent_thread_id);
             CREATE INDEX IF NOT EXISTS idx_delegations_parent_msg ON delegations(parent_message_id);

             CREATE TABLE IF NOT EXISTS channels (
                 id TEXT PRIMARY KEY,
                 name TEXT NOT NULL,
                 description TEXT NOT NULL DEFAULT '',
                 last_message_preview TEXT,
                 last_message_at INTEGER,
                 created_at INTEGER NOT NULL,
                 updated_at INTEGER NOT NULL
             );

             CREATE TABLE IF NOT EXISTS channel_members (
                 channel_id TEXT NOT NULL REFERENCES channels(id) ON DELETE CASCADE,
                 minion_id TEXT NOT NULL REFERENCES minions(id) ON DELETE CASCADE,
                 added_at INTEGER NOT NULL,
                 PRIMARY KEY (channel_id, minion_id)
             );
             CREATE INDEX IF NOT EXISTS idx_channel_members_minion ON channel_members(minion_id);

             CREATE TABLE IF NOT EXISTS channel_messages (
                 id TEXT PRIMARY KEY,
                 channel_id TEXT NOT NULL REFERENCES channels(id) ON DELETE CASCADE,
                 sender_type TEXT NOT NULL,
                 sender_minion_id TEXT REFERENCES minions(id) ON DELETE SET NULL,
                 sender_name TEXT NOT NULL,
                 sender_role_name TEXT,
                 sender_character_id TEXT,
                 sender_palette_id TEXT,
                 handoff_from_minion_id TEXT REFERENCES minions(id) ON DELETE SET NULL,
                 handoff_from_name TEXT,
                 content TEXT NOT NULL,
                 thinking TEXT,
                 tool_events_json TEXT,
                 status TEXT NOT NULL DEFAULT 'completed',
                 provider_id TEXT,
                 model_id TEXT,
                 error_text TEXT,
                 created_at INTEGER NOT NULL,
                 completed_at INTEGER
             );
             CREATE INDEX IF NOT EXISTS idx_channel_messages_channel ON channel_messages(channel_id);

             PRAGMA user_version = 4;",
        )
            .map_err(|e| format!("failed to apply migration 4 schema: {e}"))?;
            version = 4;
        }
        tx.commit()
            .map_err(|e| format!("failed to commit migration 4: {e}"))?;
    }

    if version < 5 {
        let tx = conn
            .transaction_with_behavior(rusqlite::TransactionBehavior::Immediate)
            .map_err(|e| format!("failed to begin migration 5: {e}"))?;
        version =
            read_user_version(&tx).map_err(|e| format!("failed to check migration 5: {e}"))?;
        if version < 5 {
            tx.execute_batch(
                "CREATE TABLE IF NOT EXISTS connected_apps (
                     id TEXT PRIMARY KEY,
                     kind TEXT NOT NULL,
                     slug TEXT NOT NULL UNIQUE,
                     name TEXT NOT NULL,
                     category TEXT NOT NULL DEFAULT 'custom',
                     icon_key TEXT NOT NULL DEFAULT 'plug',
                     status TEXT NOT NULL DEFAULT 'needs_auth',
                     config_json TEXT NOT NULL DEFAULT '{}',
                     tools_cache_json TEXT NOT NULL DEFAULT '[]',
                     last_tested_at INTEGER,
                     last_error TEXT,
                     created_at INTEGER NOT NULL,
                     updated_at INTEGER NOT NULL
                 );

                 CREATE TABLE IF NOT EXISTS minion_app_permissions (
                     minion_id TEXT NOT NULL REFERENCES minions(id) ON DELETE CASCADE,
                     app_id TEXT NOT NULL REFERENCES connected_apps(id) ON DELETE CASCADE,
                     access_mode TEXT NOT NULL DEFAULT 'read_only',
                     updated_at INTEGER NOT NULL,
                     PRIMARY KEY (minion_id, app_id)
                 );
                 CREATE INDEX IF NOT EXISTS idx_minion_app_permissions_app
                     ON minion_app_permissions(app_id);

                 CREATE TABLE IF NOT EXISTS action_approvals (
                     id TEXT PRIMARY KEY,
                     thread_id TEXT REFERENCES threads(id) ON DELETE CASCADE,
                     channel_id TEXT REFERENCES channels(id) ON DELETE CASCADE,
                     message_id TEXT,
                     minion_id TEXT REFERENCES minions(id) ON DELETE SET NULL,
                     minion_name TEXT NOT NULL,
                     minion_role_name TEXT NOT NULL DEFAULT 'Teammate',
                     minion_character_id TEXT NOT NULL DEFAULT 'cobalt',
                     minion_palette_id TEXT NOT NULL DEFAULT 'indigo',
                     app_id TEXT REFERENCES connected_apps(id) ON DELETE SET NULL,
                     app_name TEXT NOT NULL,
                     app_icon_key TEXT NOT NULL DEFAULT 'plug',
                     tool_name TEXT NOT NULL,
                     action_title TEXT NOT NULL,
                     risk_level TEXT NOT NULL DEFAULT 'write',
                     summary_fields_json TEXT NOT NULL DEFAULT '[]',
                     arguments_json TEXT NOT NULL DEFAULT '{}',
                     status TEXT NOT NULL DEFAULT 'pending',
                     decision_note TEXT,
                     result_summary TEXT,
                     created_at INTEGER NOT NULL,
                     decided_at INTEGER,
                     completed_at INTEGER
                 );
                 CREATE INDEX IF NOT EXISTS idx_action_approvals_thread
                     ON action_approvals(thread_id);
                 CREATE INDEX IF NOT EXISTS idx_action_approvals_channel
                     ON action_approvals(channel_id);
                 CREATE INDEX IF NOT EXISTS idx_action_approvals_status
                     ON action_approvals(status);

                 PRAGMA user_version = 5;",
            )
            .map_err(|e| format!("failed to apply migration 5 schema: {e}"))?;
            version = 5;
        }
        tx.commit()
            .map_err(|e| format!("failed to commit migration 5: {e}"))?;
    }

    if version < 6 {
        let tx = conn
            .transaction_with_behavior(rusqlite::TransactionBehavior::Immediate)
            .map_err(|e| format!("failed to begin migration 6: {e}"))?;
        version =
            read_user_version(&tx).map_err(|e| format!("failed to check migration 6: {e}"))?;
        if version < 6 {
            tx.execute_batch(
                "CREATE TABLE IF NOT EXISTS minion_browser_settings (
                     minion_id TEXT PRIMARY KEY REFERENCES minions(id) ON DELETE CASCADE,
                     access_mode TEXT NOT NULL DEFAULT 'off',
                     headless INTEGER NOT NULL DEFAULT 0,
                     start_url TEXT NOT NULL DEFAULT '',
                     updated_at INTEGER NOT NULL
                 );

                 CREATE TABLE IF NOT EXISTS browser_workflows (
                     id TEXT PRIMARY KEY,
                     minion_id TEXT NOT NULL REFERENCES minions(id) ON DELETE CASCADE,
                     name TEXT NOT NULL,
                     description TEXT NOT NULL DEFAULT '',
                     start_url TEXT NOT NULL DEFAULT '',
                     steps_json TEXT NOT NULL DEFAULT '[]',
                     last_run_at INTEGER,
                     created_at INTEGER NOT NULL,
                     updated_at INTEGER NOT NULL
                 );
                 CREATE INDEX IF NOT EXISTS idx_browser_workflows_minion
                     ON browser_workflows(minion_id, updated_at DESC);

                 PRAGMA user_version = 6;",
            )
            .map_err(|e| format!("failed to apply migration 6 schema: {e}"))?;
            version = 6;
        }
        tx.commit()
            .map_err(|e| format!("failed to commit migration 6: {e}"))?;
    }

    if version < 7 {
        let tx = conn
            .transaction_with_behavior(rusqlite::TransactionBehavior::Immediate)
            .map_err(|_| "Could not protect saved browser steps.")?;
        if read_user_version(&tx).map_err(|_| "Could not check saved browser steps.")? < 7 {
            let mut rows = tx
                .prepare("SELECT id, steps_json FROM browser_workflows")
                .map_err(|_| "Could not read saved browser steps.")?;
            for row in rows
                .query_map([], |row| {
                    Ok((row.get::<_, String>(0)?, row.get::<_, String>(1)?))
                })
                .map_err(|_| "Could not read saved browser steps.")?
            {
                let (id, raw) = row.map_err(|_| "Could not read saved browser steps.")?;
                let Ok(mut steps) = serde_json::from_str::<Vec<BrowserWorkflowStep>>(&raw) else {
                    continue;
                };
                for step in &mut steps {
                    if step.kind == "navigate" {
                        if let Some(url) = &step.url {
                            step.url = Some(crate::browser::display_url(url).to_string());
                            step.label = "Open website".into();
                        }
                    } else if let Ok(clean) = scrub_workflow_step(step) {
                        *step = clean;
                    }
                }
                let encoded = serde_json::to_string(&steps)
                    .map_err(|_| "Could not protect saved browser steps.")?;
                tx.execute(
                    "UPDATE browser_workflows SET steps_json=?1 WHERE id=?2",
                    params![encoded, id],
                )
                .map_err(|_| "Could not protect saved browser steps.")?;
            }
            tx.execute_batch("PRAGMA user_version = 7;")
                .map_err(|_| "Could not protect saved browser steps.")?;
            version = 7;
        }
        tx.commit()
            .map_err(|_| "Could not protect saved browser steps.")?;
    }

    if version < 8 {
        let tx = conn
            .transaction_with_behavior(rusqlite::TransactionBehavior::Immediate)
            .map_err(|e| format!("failed to begin migration 8: {e}"))?;
        version =
            read_user_version(&tx).map_err(|e| format!("failed to check migration 8: {e}"))?;
        if version < 8 {
            let existing_cols: HashSet<String> = {
                let mut stmt = tx
                    .prepare("PRAGMA table_info(minions)")
                    .map_err(|e| format!("failed to inspect minions columns in migration 8: {e}"))?;
                let rows = stmt
                    .query_map([], |row| row.get::<_, String>(1))
                    .map_err(|e| format!("failed to map minions columns in migration 8: {e}"))?;
                let mut cols = HashSet::new();
                for r in rows {
                    cols.insert(r.map_err(|e| format!("failed to read column name: {e}"))?);
                }
                cols
            };
            if !existing_cols.contains("backup_provider_id") {
                tx.execute_batch("ALTER TABLE minions ADD COLUMN backup_provider_id TEXT;")
                    .map_err(|e| format!("failed to add backup_provider_id in migration 8: {e}"))?;
            }
            if !existing_cols.contains("backup_model_id") {
                tx.execute_batch("ALTER TABLE minions ADD COLUMN backup_model_id TEXT;")
                    .map_err(|e| format!("failed to add backup_model_id in migration 8: {e}"))?;
            }
            tx.execute_batch(
                "CREATE TABLE IF NOT EXISTS automations (
                     id TEXT PRIMARY KEY,
                     minion_id TEXT NOT NULL REFERENCES minions(id) ON DELETE CASCADE,
                     name TEXT NOT NULL,
                     prompt TEXT NOT NULL,
                     workflow_id TEXT REFERENCES browser_workflows(id) ON DELETE SET NULL,
                     schedule_kind TEXT NOT NULL DEFAULT 'daily',
                     schedule_time TEXT NOT NULL DEFAULT '08:00',
                     schedule_days_json TEXT NOT NULL DEFAULT '[]',
                     interval_hours INTEGER NOT NULL DEFAULT 4,
                     enabled INTEGER NOT NULL DEFAULT 1,
                     catch_up_missed INTEGER NOT NULL DEFAULT 1,
                     delivery_mode TEXT NOT NULL DEFAULT 'briefing_and_chat',
                     finish_check_json TEXT NOT NULL DEFAULT '{}',
                     next_run_at INTEGER,
                     last_run_at INTEGER,
                     last_status TEXT,
                     created_at INTEGER NOT NULL,
                     updated_at INTEGER NOT NULL
                 );
                 CREATE INDEX IF NOT EXISTS idx_automations_due
                     ON automations(enabled, next_run_at);
                 CREATE INDEX IF NOT EXISTS idx_automations_minion
                     ON automations(minion_id);

                 CREATE TABLE IF NOT EXISTS automation_runs (
                     id TEXT PRIMARY KEY,
                     automation_id TEXT REFERENCES automations(id) ON DELETE CASCADE,
                     minion_id TEXT REFERENCES minions(id) ON DELETE SET NULL,
                     minion_name TEXT NOT NULL,
                     minion_role_name TEXT NOT NULL DEFAULT 'Teammate',
                     minion_character_id TEXT NOT NULL DEFAULT 'cobalt',
                     minion_palette_id TEXT NOT NULL DEFAULT 'indigo',
                     automation_name TEXT NOT NULL,
                     trigger_kind TEXT NOT NULL DEFAULT 'scheduled',
                     status TEXT NOT NULL DEFAULT 'running',
                     provider_id TEXT,
                     model_id TEXT,
                     used_backup_model INTEGER NOT NULL DEFAULT 0,
                     backup_reason TEXT,
                     finish_check_passed INTEGER,
                     finish_check_summary TEXT,
                     retry_count INTEGER NOT NULL DEFAULT 0,
                     summary_markdown TEXT NOT NULL DEFAULT '',
                     thread_id TEXT REFERENCES threads(id) ON DELETE SET NULL,
                     message_id TEXT,
                     error_text TEXT,
                     acknowledged_at INTEGER,
                     started_at INTEGER NOT NULL,
                     completed_at INTEGER
                 );
                 CREATE INDEX IF NOT EXISTS idx_automation_runs_auto
                     ON automation_runs(automation_id, started_at DESC);
                 CREATE INDEX IF NOT EXISTS idx_automation_runs_briefing
                     ON automation_runs(started_at DESC);

                 PRAGMA user_version = 8;",
            )
            .map_err(|e| format!("failed to apply migration 8 schema: {e}"))?;
            version = 8;
        }
        tx.commit()
            .map_err(|e| format!("failed to commit migration 8: {e}"))?;
    }

    if version < 9 {
        let tx = conn
            .transaction_with_behavior(rusqlite::TransactionBehavior::Immediate)
            .map_err(|e| format!("failed to begin migration 9: {e}"))?;
        version =
            read_user_version(&tx).map_err(|e| format!("failed to check migration 9: {e}"))?;
        if version < 9 {
            tx.execute_batch(
                "CREATE TABLE IF NOT EXISTS provider_accounts (
                     id TEXT PRIMARY KEY,
                     computer_id TEXT NOT NULL DEFAULT 'local',
                     provider_id TEXT NOT NULL,
                     name TEXT NOT NULL,
                     profile_kind TEXT NOT NULL DEFAULT 'system',
                     profile_slug TEXT,
                     binary_override TEXT,
                     default_model TEXT,
                     enabled INTEGER NOT NULL DEFAULT 1,
                     created_at INTEGER NOT NULL,
                     updated_at INTEGER NOT NULL
                 );
                 CREATE INDEX IF NOT EXISTS idx_provider_accounts_computer
                     ON provider_accounts(computer_id, provider_id, created_at ASC);
                 CREATE UNIQUE INDEX IF NOT EXISTS idx_provider_accounts_slug
                     ON provider_accounts(computer_id, provider_id, profile_slug)
                     WHERE profile_slug IS NOT NULL;",
            )
            .map_err(|e| format!("failed to create provider_accounts in migration 9: {e}"))?;

            let minion_cols: HashSet<String> = {
                let mut stmt = tx.prepare("PRAGMA table_info(minions)").map_err(|e| {
                    format!("failed to inspect minions columns in migration 9: {e}")
                })?;
                let rows = stmt
                    .query_map([], |row| row.get::<_, String>(1))
                    .map_err(|e| format!("failed to map minions columns in migration 9: {e}"))?;
                let mut cols = HashSet::new();
                for r in rows {
                    cols.insert(r.map_err(|e| format!("failed to read column name: {e}"))?);
                }
                cols
            };
            if !minion_cols.contains("provider_account_id") {
                tx.execute_batch(
                    "ALTER TABLE minions ADD COLUMN provider_account_id TEXT REFERENCES provider_accounts(id) ON DELETE SET NULL;",
                )
                .map_err(|e| format!("failed to add provider_account_id in migration 9: {e}"))?;
            }
            if !minion_cols.contains("backup_provider_account_id") {
                tx.execute_batch(
                    "ALTER TABLE minions ADD COLUMN backup_provider_account_id TEXT REFERENCES provider_accounts(id) ON DELETE SET NULL;",
                )
                .map_err(|e| {
                    format!("failed to add backup_provider_account_id in migration 9: {e}")
                })?;
            }

            let thread_cols: HashSet<String> = {
                let mut stmt = tx.prepare("PRAGMA table_info(threads)").map_err(|e| {
                    format!("failed to inspect threads columns in migration 9: {e}")
                })?;
                let rows = stmt
                    .query_map([], |row| row.get::<_, String>(1))
                    .map_err(|e| format!("failed to map threads columns in migration 9: {e}"))?;
                let mut cols = HashSet::new();
                for r in rows {
                    cols.insert(r.map_err(|e| format!("failed to read column name: {e}"))?);
                }
                cols
            };
            if !thread_cols.contains("cli_account_id") {
                tx.execute_batch(
                    "ALTER TABLE threads ADD COLUMN cli_account_id TEXT REFERENCES provider_accounts(id) ON DELETE SET NULL;",
                )
                .map_err(|e| format!("failed to add cli_account_id in migration 9: {e}"))?;
            }

            let now = now_unix_ms();
            for (idx, provider_id) in ["codex", "claude", "opencode", "antigravity"]
                .iter()
                .enumerate()
            {
                let key = format!("default_model:{provider_id}");
                let existing_model: Option<String> = tx
                    .query_row(
                        "SELECT value FROM settings WHERE key = ?1",
                        params![key],
                        |row| row.get::<_, String>(0),
                    )
                    .optional()
                    .map_err(|e| format!("failed to read default_model in migration 9: {e}"))?
                    .and_then(|raw| validate_optional_model(Some(&raw)).ok().flatten());

                let ts = now + idx as i64;
                tx.execute(
                    "INSERT OR IGNORE INTO provider_accounts
                     (id, computer_id, provider_id, name, profile_kind, profile_slug,
                      binary_override, default_model, enabled, created_at, updated_at)
                     VALUES (?1, ?2, ?3, ?4, 'system', NULL, NULL, ?5, 1, ?6, ?6)",
                    params![
                        system_account_id(provider_id),
                        LOCAL_COMPUTER_ID,
                        provider_id,
                        system_account_default_name(provider_id),
                        existing_model,
                        ts
                    ],
                )
                .map_err(|e| format!("failed to seed system account '{provider_id}': {e}"))?;
            }

            let default_provider: Option<String> = tx
                .query_row(
                    "SELECT value FROM settings WHERE key = 'default_provider'",
                    [],
                    |row| row.get::<_, String>(0),
                )
                .optional()
                .map_err(|e| format!("failed to read default_provider in migration 9: {e}"))?;
            if let Some(ref p) = default_provider {
                if VALID_PROVIDER_IDS.contains(&p.trim()) {
                    tx.execute(
                        "INSERT OR IGNORE INTO settings (key, value)
                         VALUES ('default_provider_account_id', ?1)",
                        params![system_account_id(p)],
                    )
                    .map_err(|e| format!("failed to migrate default_provider_account_id: {e}"))?;
                }
            }

            let backup_provider: Option<String> = tx
                .query_row(
                    "SELECT value FROM settings WHERE key = 'backup_provider'",
                    [],
                    |row| row.get::<_, String>(0),
                )
                .optional()
                .map_err(|e| format!("failed to read backup_provider in migration 9: {e}"))?;
            if let Some(ref p) = backup_provider {
                if VALID_PROVIDER_IDS.contains(&p.trim()) {
                    tx.execute(
                        "INSERT OR IGNORE INTO settings (key, value)
                         VALUES ('backup_provider_account_id', ?1)",
                        params![system_account_id(p)],
                    )
                    .map_err(|e| format!("failed to migrate backup_provider_account_id: {e}"))?;
                }
            }

            tx.execute_batch(
                "UPDATE minions
                 SET provider_account_id = 'sys-' || provider_id
                 WHERE provider_account_id IS NULL
                   AND provider_id IN ('opencode', 'claude', 'codex', 'antigravity');
                 UPDATE minions
                 SET backup_provider_account_id = 'sys-' || backup_provider_id
                 WHERE backup_provider_account_id IS NULL
                   AND backup_provider_id IN ('opencode', 'claude', 'codex', 'antigravity');
                 UPDATE threads
                 SET cli_account_id = 'sys-' || cli_provider
                 WHERE cli_account_id IS NULL
                   AND cli_provider IN ('opencode', 'claude', 'codex', 'antigravity');
                 CREATE INDEX IF NOT EXISTS idx_minions_provider_account
                     ON minions(provider_account_id);
                 CREATE INDEX IF NOT EXISTS idx_minions_backup_provider_account
                     ON minions(backup_provider_account_id);
                 PRAGMA user_version = 9;",
            )
            .map_err(|e| format!("failed to finalize migration 9: {e}"))?;
            version = 9;
        }
        tx.commit()
            .map_err(|e| format!("failed to commit migration 9: {e}"))?;
    }

    if version < 10 {
        let tx = conn
            .transaction_with_behavior(rusqlite::TransactionBehavior::Immediate)
            .map_err(|e| format!("failed to begin migration 10: {e}"))?;
        version =
            read_user_version(&tx).map_err(|e| format!("failed to check migration 10: {e}"))?;
        if version < 10 {
            tx.execute_batch(
                "CREATE TABLE IF NOT EXISTS usage_records (
                     id TEXT PRIMARY KEY,
                     source TEXT NOT NULL DEFAULT 'mbots',
                     dedup_key TEXT,
                     computer_id TEXT NOT NULL DEFAULT 'local',
                     provider_id TEXT NOT NULL,
                     account_id TEXT,
                     account_name_snapshot TEXT NOT NULL,
                     model_id TEXT,
                     attempt_kind TEXT NOT NULL DEFAULT 'chat',
                     attempt_number INTEGER NOT NULL DEFAULT 1,
                     status TEXT NOT NULL DEFAULT 'completed',
                     minion_id TEXT,
                     minion_name_snapshot TEXT,
                     thread_id TEXT,
                     channel_id TEXT,
                     automation_run_id TEXT,
                     external_session_id TEXT,
                     uncached_input_tokens INTEGER,
                     cache_read_tokens INTEGER,
                     cache_write_tokens INTEGER,
                     output_tokens INTEGER,
                     reasoning_tokens INTEGER,
                     usage_coverage TEXT NOT NULL DEFAULT 'unknown',
                     estimated_cost_usd REAL,
                     estimated_cache_savings_usd REAL,
                     reported_cost_usd REAL,
                     pricing_version TEXT,
                     started_at INTEGER NOT NULL,
                     completed_at INTEGER,
                     duration_ms INTEGER,
                     created_at INTEGER NOT NULL
                 );
                 CREATE UNIQUE INDEX IF NOT EXISTS idx_usage_records_source_dedup
                     ON usage_records(source, dedup_key)
                     WHERE dedup_key IS NOT NULL;
                 CREATE INDEX IF NOT EXISTS idx_usage_records_started
                     ON usage_records(started_at DESC);
                 CREATE INDEX IF NOT EXISTS idx_usage_records_source_account
                     ON usage_records(source, account_id, started_at DESC);
                 CREATE INDEX IF NOT EXISTS idx_usage_records_session_overlap
                     ON usage_records(computer_id, account_id, external_session_id)
                     WHERE external_session_id IS NOT NULL;

                 CREATE TABLE IF NOT EXISTS provider_history_access (
                     computer_id TEXT NOT NULL DEFAULT 'local',
                     account_id TEXT NOT NULL REFERENCES provider_accounts(id) ON DELETE CASCADE,
                     provider_id TEXT NOT NULL,
                     enabled INTEGER NOT NULL DEFAULT 0,
                     consent_granted_at INTEGER,
                     last_import_at INTEGER,
                     last_import_status TEXT,
                     last_import_note TEXT,
                     last_added_count INTEGER NOT NULL DEFAULT 0,
                     last_skipped_duplicate_count INTEGER NOT NULL DEFAULT 0,
                     last_skipped_overlap_count INTEGER NOT NULL DEFAULT 0,
                     updated_at INTEGER NOT NULL,
                     PRIMARY KEY (computer_id, account_id)
                 );

                 CREATE TABLE IF NOT EXISTS provider_quota_snapshots (
                     id TEXT PRIMARY KEY,
                     computer_id TEXT NOT NULL DEFAULT 'local',
                     account_id TEXT NOT NULL REFERENCES provider_accounts(id) ON DELETE CASCADE,
                     provider_id TEXT NOT NULL,
                     vendor_account_fingerprint TEXT,
                     plan_label TEXT,
                     window_label TEXT NOT NULL,
                     used_percent REAL,
                     resets_at INTEGER,
                     status TEXT NOT NULL DEFAULT 'unknown',
                     note TEXT,
                     captured_at INTEGER NOT NULL
                 );
                 CREATE INDEX IF NOT EXISTS idx_provider_quota_account
                     ON provider_quota_snapshots(computer_id, account_id, captured_at DESC);

                 PRAGMA user_version = 10;",
            )
            .map_err(|e| format!("failed to apply migration 10 schema: {e}"))?;
            version = 10;
        }
        tx.commit()
            .map_err(|e| format!("failed to commit migration 10: {e}"))?;
    }

    if version < 11 {
        let tx = conn
            .transaction_with_behavior(rusqlite::TransactionBehavior::Immediate)
            .map_err(|e| format!("failed to begin migration 11: {e}"))?;
        version =
            read_user_version(&tx).map_err(|e| format!("failed to check migration 11: {e}"))?;
        if version < 11 {
            tx.execute_batch(
                "CREATE TABLE IF NOT EXISTS usage_budgets (
                     id TEXT PRIMARY KEY NOT NULL,
                     scope_kind TEXT NOT NULL CHECK (scope_kind IN ('workspace','provider','account','bot')),
                     scope_id TEXT NOT NULL,
                     source_mode TEXT NOT NULL DEFAULT 'mbots' CHECK (source_mode IN ('mbots','all')),
                     metric TEXT NOT NULL CHECK (metric IN ('tokens','estimated_usd','reported_usd')),
                     period TEXT NOT NULL CHECK (period IN ('day','month')),
                     limit_units INTEGER NOT NULL CHECK (typeof(limit_units)='integer' AND limit_units BETWEEN 1 AND 9007199254740991),
                     warning_percent INTEGER NOT NULL DEFAULT 80 CHECK (typeof(warning_percent)='integer' AND warning_percent BETWEEN 1 AND 100),
                     enabled INTEGER NOT NULL DEFAULT 1 CHECK (enabled IN (0,1)),
                     created_at INTEGER NOT NULL,
                     updated_at INTEGER NOT NULL,
                     CHECK ((scope_kind='workspace' AND scope_id='') OR
                            (scope_kind<>'workspace' AND length(trim(scope_id)) BETWEEN 1 AND 120))
                 );
                 CREATE INDEX IF NOT EXISTS idx_usage_budgets_enabled_scope
                     ON usage_budgets(enabled, scope_kind, scope_id);
                 CREATE TABLE IF NOT EXISTS usage_budget_alerts (
                     id TEXT PRIMARY KEY NOT NULL,
                     budget_id TEXT NOT NULL REFERENCES usage_budgets(id) ON DELETE CASCADE,
                     period_key TEXT NOT NULL,
                     triggered_at INTEGER NOT NULL,
                     acknowledged_at INTEGER,
                     verified_at INTEGER,
                     UNIQUE (budget_id, period_key)
                 );
                 CREATE INDEX IF NOT EXISTS idx_usage_budget_alerts_open
                     ON usage_budget_alerts(period_key, triggered_at DESC) WHERE acknowledged_at IS NULL;
                 CREATE INDEX IF NOT EXISTS idx_usage_records_account_time
                     ON usage_records(account_id, started_at DESC);
                 CREATE INDEX IF NOT EXISTS idx_usage_records_bot_time
                     ON usage_records(minion_id, started_at DESC);
                 CREATE INDEX IF NOT EXISTS idx_usage_records_provider_time
                     ON usage_records(provider_id, started_at DESC);
                 CREATE INDEX IF NOT EXISTS idx_usage_records_computer_time
                     ON usage_records(computer_id, started_at DESC);
                 CREATE INDEX IF NOT EXISTS idx_usage_records_model_time
                     ON usage_records(model_id, started_at DESC);
                 CREATE INDEX IF NOT EXISTS idx_usage_records_source_started
                     ON usage_records(source, started_at DESC);
                 CREATE INDEX IF NOT EXISTS idx_usage_records_created
                     ON usage_records(created_at DESC);
                 CREATE INDEX IF NOT EXISTS idx_usage_records_mbots_overlap
                     ON usage_records(computer_id, account_id, external_session_id, provider_id)
                     WHERE source = 'mbots' AND external_session_id IS NOT NULL;
                 CREATE TRIGGER IF NOT EXISTS trg_usage_records_ad
                 AFTER DELETE ON usage_records
                 BEGIN
                     INSERT INTO settings (key, value) VALUES ('usage_ledger_rev', '1')
                     ON CONFLICT(key) DO UPDATE SET value = CAST(CAST(value AS INTEGER) + 1 AS TEXT);
                 END;
                 CREATE TRIGGER IF NOT EXISTS trg_usage_records_au
                 AFTER UPDATE ON usage_records
                 BEGIN
                     INSERT INTO settings (key, value) VALUES ('usage_ledger_rev', '1')
                     ON CONFLICT(key) DO UPDATE SET value = CAST(CAST(value AS INTEGER) + 1 AS TEXT);
                 END;
                 CREATE TRIGGER IF NOT EXISTS trg_usage_budgets_ai
                 AFTER INSERT ON usage_budgets
                 BEGIN
                     INSERT INTO settings (key, value) VALUES ('usage_ledger_rev', '1')
                     ON CONFLICT(key) DO UPDATE SET value = CAST(CAST(value AS INTEGER) + 1 AS TEXT);
                 END;
                 CREATE TRIGGER IF NOT EXISTS trg_usage_budgets_au
                 AFTER UPDATE ON usage_budgets
                 BEGIN
                     INSERT INTO settings (key, value) VALUES ('usage_ledger_rev', '1')
                     ON CONFLICT(key) DO UPDATE SET value = CAST(CAST(value AS INTEGER) + 1 AS TEXT);
                 END;
                 CREATE TRIGGER IF NOT EXISTS trg_usage_budgets_ad
                 AFTER DELETE ON usage_budgets
                 BEGIN
                     INSERT INTO settings (key, value) VALUES ('usage_ledger_rev', '1')
                     ON CONFLICT(key) DO UPDATE SET value = CAST(CAST(value AS INTEGER) + 1 AS TEXT);
                 END;
                 CREATE TRIGGER IF NOT EXISTS trg_usage_budget_alerts_ai
                 AFTER INSERT ON usage_budget_alerts
                 BEGIN
                     INSERT INTO settings (key, value) VALUES ('usage_ledger_rev', '1')
                     ON CONFLICT(key) DO UPDATE SET value = CAST(CAST(value AS INTEGER) + 1 AS TEXT);
                 END;
                 CREATE TRIGGER IF NOT EXISTS trg_usage_budget_alerts_au
                 AFTER UPDATE ON usage_budget_alerts
                 WHEN OLD.acknowledged_at IS NOT NEW.acknowledged_at
                   OR OLD.triggered_at IS NOT NEW.triggered_at
                 BEGIN
                     INSERT INTO settings (key, value) VALUES ('usage_ledger_rev', '1')
                     ON CONFLICT(key) DO UPDATE SET value = CAST(CAST(value AS INTEGER) + 1 AS TEXT);
                 END;
                 CREATE TRIGGER IF NOT EXISTS trg_usage_budget_alerts_ad
                 AFTER DELETE ON usage_budget_alerts
                 BEGIN
                     INSERT INTO settings (key, value) VALUES ('usage_ledger_rev', '1')
                     ON CONFLICT(key) DO UPDATE SET value = CAST(CAST(value AS INTEGER) + 1 AS TEXT);
                 END;
                 PRAGMA user_version = 11;",
            )
            .map_err(|e| format!("failed to apply migration 11 schema: {e}"))?;
            version = 11;
        }
        tx.commit()
            .map_err(|e| format!("failed to commit migration 11: {e}"))?;
    }

    if version < 12 {
        let tx = conn
            .transaction_with_behavior(rusqlite::TransactionBehavior::Immediate)
            .map_err(|e| format!("failed to begin migration 12: {e}"))?;
        version =
            read_user_version(&tx).map_err(|e| format!("failed to check migration 12: {e}"))?;
        if version < 12 {
            tx.execute_batch(
                "ALTER TABLE minions ADD COLUMN reasoning_effort TEXT
                   CHECK (reasoning_effort IS NULL OR reasoning_effort IN
                     ('none','low','medium','high','xhigh','max'));
                 PRAGMA user_version = 12;",
            )
            .map_err(|e| format!("failed to apply migration 12 schema: {e}"))?;
            version = 12;
        }
        tx.commit()
            .map_err(|e| format!("failed to commit migration 12: {e}"))?;
    }

    if version < 13 {
        let tx = conn
            .transaction_with_behavior(rusqlite::TransactionBehavior::Immediate)
            .map_err(|e| format!("failed to begin migration 13: {e}"))?;
        version =
            read_user_version(&tx).map_err(|e| format!("failed to check migration 13: {e}"))?;
        if version < 13 {
            tx.execute_batch(
                "ALTER TABLE minions ADD COLUMN model_selection_mode TEXT NOT NULL DEFAULT 'fixed'
                   CHECK (model_selection_mode IN ('fixed', 'auto'));
                 ALTER TABLE provider_accounts ADD COLUMN auto_eligible INTEGER NOT NULL DEFAULT 1
                   CHECK (auto_eligible IN (0, 1));
                 ALTER TABLE messages ADD COLUMN selection_mode TEXT
                   CHECK (selection_mode IS NULL OR selection_mode IN ('fixed', 'auto'));
                 ALTER TABLE messages ADD COLUMN selection_reason TEXT;
                 ALTER TABLE messages ADD COLUMN fallback_state TEXT
                   CHECK (fallback_state IS NULL OR fallback_state IN ('used_backup', 'used_auto_fallback', 'blocked_after_action'));
                 ALTER TABLE messages ADD COLUMN fallback_reason TEXT;
                 ALTER TABLE channel_messages ADD COLUMN selection_mode TEXT
                   CHECK (selection_mode IS NULL OR selection_mode IN ('fixed', 'auto'));
                 ALTER TABLE channel_messages ADD COLUMN selection_reason TEXT;
                 ALTER TABLE channel_messages ADD COLUMN fallback_state TEXT
                   CHECK (fallback_state IS NULL OR fallback_state IN ('used_backup', 'used_auto_fallback', 'blocked_after_action'));
                 ALTER TABLE channel_messages ADD COLUMN fallback_reason TEXT;
                 ALTER TABLE automation_runs ADD COLUMN selection_mode TEXT
                   CHECK (selection_mode IS NULL OR selection_mode IN ('fixed', 'auto'));
                 ALTER TABLE automation_runs ADD COLUMN selection_reason TEXT;
                 ALTER TABLE automation_runs ADD COLUMN fallback_state TEXT
                   CHECK (fallback_state IS NULL OR fallback_state IN ('used_backup', 'used_auto_fallback', 'blocked_after_action'));
                 ALTER TABLE automation_runs ADD COLUMN fallback_reason TEXT;
                 ALTER TABLE usage_records ADD COLUMN selection_mode TEXT
                   CHECK (selection_mode IS NULL OR selection_mode IN ('fixed', 'auto'));
                 ALTER TABLE usage_records ADD COLUMN selection_reason TEXT;
                 ALTER TABLE usage_records ADD COLUMN fallback_state TEXT
                   CHECK (fallback_state IS NULL OR fallback_state IN ('used_backup', 'used_auto_fallback', 'blocked_after_action'));
                 PRAGMA user_version = 13;",
            )
            .map_err(|e| format!("failed to apply migration 13 schema: {e}"))?;
            version = 13;
        }
        tx.commit()
            .map_err(|e| format!("failed to commit migration 13: {e}"))?;
    }

    if version < 14 {
        let tx = conn
            .transaction_with_behavior(rusqlite::TransactionBehavior::Immediate)
            .map_err(|e| format!("failed to begin migration 14: {e}"))?;
        version =
            read_user_version(&tx).map_err(|e| format!("failed to check migration 14: {e}"))?;
        if version < 14 {
            tx.execute_batch(
                "CREATE TABLE IF NOT EXISTS library_folders (
                     id TEXT PRIMARY KEY,
                     name TEXT NOT NULL,
                     parent_id TEXT REFERENCES library_folders(id) ON DELETE SET NULL,
                     created_at INTEGER NOT NULL,
                     updated_at INTEGER NOT NULL
                 );
                 CREATE TABLE IF NOT EXISTS library_items (
                     id TEXT PRIMARY KEY,
                     title TEXT NOT NULL,
                     filename TEXT NOT NULL,
                     ext TEXT NOT NULL DEFAULT '',
                     file_category TEXT NOT NULL
                         CHECK (file_category IN ('document', 'spreadsheet', 'image', 'code', 'media', 'other')),
                     mime_type TEXT NOT NULL DEFAULT 'application/octet-stream',
                     byte_size INTEGER NOT NULL DEFAULT 0,
                     sha256 TEXT,
                     source_kind TEXT NOT NULL
                         CHECK (source_kind IN ('upload', 'bot_output')),
                     storage_kind TEXT NOT NULL
                         CHECK (storage_kind IN ('managed_upload', 'minion_workspace', 'archived_workspace')),
                     rel_path TEXT NOT NULL,
                     folder_id TEXT REFERENCES library_folders(id) ON DELETE SET NULL,
                     minion_id TEXT REFERENCES minions(id) ON DELETE SET NULL,
                     minion_name_snapshot TEXT,
                     minion_role_snapshot TEXT,
                     minion_archived INTEGER NOT NULL DEFAULT 0
                         CHECK (minion_archived IN (0, 1)),
                     thread_id TEXT,
                     message_id TEXT,
                     channel_id TEXT,
                     automation_id TEXT,
                     automation_name_snapshot TEXT,
                     automation_run_id TEXT,
                     workflow_id TEXT,
                     workflow_name_snapshot TEXT,
                     snippet TEXT NOT NULL DEFAULT '',
                     missing_on_disk INTEGER NOT NULL DEFAULT 0
                         CHECK (missing_on_disk IN (0, 1)),
                     created_at INTEGER NOT NULL,
                     updated_at INTEGER NOT NULL,
                     modified_at INTEGER NOT NULL
                 );
                 CREATE UNIQUE INDEX IF NOT EXISTS idx_library_items_storage_rel
                     ON library_items(storage_kind, rel_path);
                 CREATE INDEX IF NOT EXISTS idx_library_items_updated
                     ON library_items(modified_at DESC, updated_at DESC);
                 CREATE INDEX IF NOT EXISTS idx_library_items_category
                     ON library_items(file_category);
                 CREATE INDEX IF NOT EXISTS idx_library_items_folder
                     ON library_items(folder_id);
                 CREATE INDEX IF NOT EXISTS idx_library_items_minion
                     ON library_items(minion_id);
                 CREATE INDEX IF NOT EXISTS idx_library_items_source
                     ON library_items(source_kind);
                 CREATE INDEX IF NOT EXISTS idx_library_items_workflow
                     ON library_items(workflow_id);
                 CREATE INDEX IF NOT EXISTS idx_library_items_automation
                     ON library_items(automation_id);
                 CREATE INDEX IF NOT EXISTS idx_library_items_archived
                     ON library_items(minion_archived);
                 PRAGMA user_version = 14;",
            )
            .map_err(|e| format!("failed to apply migration 14 schema: {e}"))?;
            version = 14;
        }
        tx.commit()
            .map_err(|e| format!("failed to commit migration 14: {e}"))?;
    }

    if version < 15 {
        let tx = conn
            .transaction_with_behavior(rusqlite::TransactionBehavior::Immediate)
            .map_err(|e| format!("failed to begin migration 15: {e}"))?;
        version =
            read_user_version(&tx).map_err(|e| format!("failed to check migration 15: {e}"))?;
        if version < 15 {
            tx.execute_batch(
                "ALTER TABLE library_items ADD COLUMN current_version INTEGER NOT NULL DEFAULT 1;
                 ALTER TABLE library_items ADD COLUMN knowledge_scope TEXT NOT NULL DEFAULT 'private'
                     CHECK (knowledge_scope IN ('private', 'selected', 'team'));
                 ALTER TABLE library_items ADD COLUMN requires_isolation INTEGER NOT NULL DEFAULT 0
                     CHECK (requires_isolation IN (0, 1));
                 ALTER TABLE messages ADD COLUMN knowledge_citations_json TEXT;
                 ALTER TABLE channel_messages ADD COLUMN knowledge_citations_json TEXT;
                 ALTER TABLE automation_runs ADD COLUMN knowledge_citations_json TEXT;
                 CREATE TABLE IF NOT EXISTS library_item_versions (
                     id TEXT PRIMARY KEY,
                     item_id TEXT NOT NULL REFERENCES library_items(id) ON DELETE CASCADE,
                     version_number INTEGER NOT NULL CHECK (version_number >= 1),
                     filename TEXT NOT NULL,
                     ext TEXT NOT NULL DEFAULT '',
                     file_category TEXT NOT NULL
                         CHECK (file_category IN ('document', 'spreadsheet', 'image', 'code', 'media', 'other')),
                     mime_type TEXT NOT NULL DEFAULT 'application/octet-stream',
                     byte_size INTEGER NOT NULL DEFAULT 0,
                     sha256 TEXT,
                     storage_kind TEXT NOT NULL
                         CHECK (storage_kind IN ('managed_upload', 'minion_workspace', 'archived_workspace')),
                     rel_path TEXT NOT NULL,
                     snippet TEXT NOT NULL DEFAULT '',
                     change_note TEXT NOT NULL DEFAULT '',
                     restored_from_version INTEGER,
                     created_by TEXT NOT NULL DEFAULT 'owner',
                     created_at INTEGER NOT NULL,
                     UNIQUE(item_id, version_number)
                 );
                 CREATE TABLE IF NOT EXISTS library_item_grants (
                     id TEXT PRIMARY KEY,
                     item_id TEXT NOT NULL REFERENCES library_items(id) ON DELETE CASCADE,
                     grant_kind TEXT NOT NULL CHECK (grant_kind IN ('role', 'minion')),
                     target_id TEXT NOT NULL,
                     created_at INTEGER NOT NULL,
                     UNIQUE(item_id, grant_kind, target_id)
                 );
                 CREATE TABLE IF NOT EXISTS library_access_events (
                     id TEXT PRIMARY KEY,
                     item_id TEXT,
                     item_title_snapshot TEXT,
                     version_number INTEGER,
                     minion_id TEXT,
                     minion_name_snapshot TEXT,
                     role_name_snapshot TEXT,
                     action TEXT NOT NULL
                         CHECK (action IN ('search', 'preview', 'read', 'answer', 'transfer', 'publish', 'revoke', 'replace', 'restore', 'blocked_provider')),
                     outcome TEXT NOT NULL
                         CHECK (outcome IN ('allowed', 'denied', 'blocked', 'recorded')),
                     provider_id TEXT,
                     reason TEXT NOT NULL DEFAULT '',
                     thread_id TEXT,
                     message_id TEXT,
                     created_at INTEGER NOT NULL
                 );
                 INSERT OR IGNORE INTO library_item_versions (
                     id, item_id, version_number, filename, ext, file_category, mime_type,
                     byte_size, sha256, storage_kind, rel_path, snippet, change_note,
                     restored_from_version, created_by, created_at
                 )
                 SELECT
                     'v1-' || id,
                     id,
                     1,
                     filename,
                     ext,
                     file_category,
                     mime_type,
                     byte_size,
                     sha256,
                     storage_kind,
                     rel_path,
                     snippet,
                     'Initial version',
                     NULL,
                     CASE WHEN source_kind = 'bot_output' THEN COALESCE(minion_name_snapshot, 'bot') ELSE 'owner' END,
                     created_at
                 FROM library_items;
                 CREATE INDEX IF NOT EXISTS idx_library_items_scope
                     ON library_items(knowledge_scope, requires_isolation);
                 CREATE INDEX IF NOT EXISTS idx_library_versions_item
                     ON library_item_versions(item_id, version_number DESC);
                 CREATE INDEX IF NOT EXISTS idx_library_grants_item
                     ON library_item_grants(item_id);
                 CREATE INDEX IF NOT EXISTS idx_library_grants_target
                     ON library_item_grants(grant_kind, target_id);
                 CREATE INDEX IF NOT EXISTS idx_library_access_events_item
                     ON library_access_events(item_id, created_at DESC);
                 CREATE INDEX IF NOT EXISTS idx_library_access_events_minion
                     ON library_access_events(minion_id, created_at DESC);
                 PRAGMA user_version = 15;",
            )
            .map_err(|e| format!("failed to apply migration 15 schema: {e}"))?;
            version = 15;
        }
        tx.commit()
            .map_err(|e| format!("failed to commit migration 15: {e}"))?;
    }

    if version < 16 {
        let tx = conn
            .transaction_with_behavior(rusqlite::TransactionBehavior::Immediate)
            .map_err(|e| format!("failed to begin migration 16: {e}"))?;
        version =
            read_user_version(&tx).map_err(|e| format!("failed to check migration 16: {e}"))?;
        if version < 16 {
            tx.execute_batch(
                "ALTER TABLE automation_runs ADD COLUMN occurrence_key TEXT;
                 ALTER TABLE automation_runs ADD COLUMN scheduled_for_at INTEGER;
                 CREATE INDEX IF NOT EXISTS idx_automation_runs_occurrence
                     ON automation_runs(occurrence_key);
                 CREATE INDEX IF NOT EXISTS idx_automation_runs_scheduled_for
                     ON automation_runs(scheduled_for_at DESC);
                 PRAGMA user_version = 16;",
            )
            .map_err(|e| format!("failed to apply migration 16 schema: {e}"))?;
            version = 16;
        }
        tx.commit()
            .map_err(|e| format!("failed to commit migration 16: {e}"))?;
    }

    if version < 17 {
        let tx = conn
            .transaction_with_behavior(rusqlite::TransactionBehavior::Immediate)
            .map_err(|e| format!("failed to begin migration 17: {e}"))?;
        version =
            read_user_version(&tx).map_err(|e| format!("failed to check migration 17: {e}"))?;
        if version < 17 {
            tx.execute_batch(
                "CREATE TABLE IF NOT EXISTS crm_companies (
                     id TEXT PRIMARY KEY,
                     name TEXT NOT NULL,
                     normalized_name TEXT NOT NULL,
                     domain TEXT,
                     normalized_domain TEXT,
                     industry TEXT,
                     website TEXT,
                     phone TEXT,
                     location TEXT,
                     summary TEXT NOT NULL DEFAULT '',
                     owner_minion_id TEXT REFERENCES minions(id) ON DELETE SET NULL,
                     archived INTEGER NOT NULL DEFAULT 0,
                     created_at INTEGER NOT NULL,
                     updated_at INTEGER NOT NULL
                 );
                 CREATE TABLE IF NOT EXISTS crm_contacts (
                     id TEXT PRIMARY KEY,
                     company_id TEXT REFERENCES crm_companies(id) ON DELETE SET NULL,
                     full_name TEXT NOT NULL,
                     normalized_name TEXT NOT NULL,
                     job_title TEXT,
                     email TEXT,
                     normalized_email TEXT,
                     phone TEXT,
                     normalized_phone TEXT,
                     preferred_channel TEXT,
                     consent_status TEXT NOT NULL DEFAULT 'unknown',
                     notes_summary TEXT NOT NULL DEFAULT '',
                     owner_minion_id TEXT REFERENCES minions(id) ON DELETE SET NULL,
                     archived INTEGER NOT NULL DEFAULT 0,
                     created_at INTEGER NOT NULL,
                     updated_at INTEGER NOT NULL
                 );
                 CREATE TABLE IF NOT EXISTS crm_activities (
                     id TEXT PRIMARY KEY,
                     company_id TEXT REFERENCES crm_companies(id) ON DELETE SET NULL,
                     contact_id TEXT REFERENCES crm_contacts(id) ON DELETE SET NULL,
                     kind TEXT NOT NULL,
                     direction TEXT,
                     title TEXT NOT NULL,
                     body TEXT NOT NULL DEFAULT '',
                     author_kind TEXT NOT NULL DEFAULT 'owner',
                     author_name TEXT NOT NULL DEFAULT 'Owner',
                     minion_id TEXT REFERENCES minions(id) ON DELETE SET NULL,
                     app_id TEXT REFERENCES connected_apps(id) ON DELETE SET NULL,
                     app_slug TEXT,
                     app_name_snapshot TEXT,
                     external_message_id TEXT,
                     external_thread_ref TEXT,
                     sender_ref TEXT,
                     recipient_ref TEXT,
                     library_item_id TEXT REFERENCES library_items(id) ON DELETE SET NULL,
                     library_version_number INTEGER,
                     library_title_snapshot TEXT,
                     thread_id TEXT REFERENCES threads(id) ON DELETE SET NULL,
                     channel_id TEXT REFERENCES channels(id) ON DELETE SET NULL,
                     message_id TEXT,
                     conversation_title_snapshot TEXT,
                     permission_checked_at INTEGER,
                     occurred_at INTEGER NOT NULL,
                     created_at INTEGER NOT NULL,
                     updated_at INTEGER NOT NULL
                 );
                 CREATE INDEX IF NOT EXISTS idx_crm_companies_norm_domain
                     ON crm_companies(normalized_domain)
                     WHERE normalized_domain IS NOT NULL AND archived = 0;
                 CREATE INDEX IF NOT EXISTS idx_crm_companies_norm_name
                     ON crm_companies(normalized_name)
                     WHERE archived = 0;
                 CREATE INDEX IF NOT EXISTS idx_crm_companies_updated
                     ON crm_companies(archived, updated_at DESC);
                 CREATE INDEX IF NOT EXISTS idx_crm_contacts_company
                     ON crm_contacts(company_id, archived, updated_at DESC);
                 CREATE INDEX IF NOT EXISTS idx_crm_contacts_norm_email
                     ON crm_contacts(normalized_email)
                     WHERE normalized_email IS NOT NULL AND archived = 0;
                 CREATE INDEX IF NOT EXISTS idx_crm_contacts_norm_phone
                     ON crm_contacts(normalized_phone)
                     WHERE normalized_phone IS NOT NULL AND archived = 0;
                 CREATE INDEX IF NOT EXISTS idx_crm_contacts_norm_name
                     ON crm_contacts(normalized_name)
                     WHERE archived = 0;
                 CREATE INDEX IF NOT EXISTS idx_crm_contacts_updated
                     ON crm_contacts(archived, updated_at DESC);
                 CREATE INDEX IF NOT EXISTS idx_crm_activities_contact_time
                     ON crm_activities(contact_id, occurred_at DESC);
                 CREATE INDEX IF NOT EXISTS idx_crm_activities_company_time
                     ON crm_activities(company_id, occurred_at DESC);
                 CREATE UNIQUE INDEX IF NOT EXISTS idx_crm_activities_external_dedup
                     ON crm_activities(app_id, external_message_id, contact_id)
                     WHERE external_message_id IS NOT NULL AND contact_id IS NOT NULL;
                 CREATE INDEX IF NOT EXISTS idx_crm_activities_library_item
                     ON crm_activities(library_item_id);
                 CREATE INDEX IF NOT EXISTS idx_crm_activities_thread
                     ON crm_activities(thread_id);
                 PRAGMA user_version = 17;",
            )
            .map_err(|e| format!("failed to apply migration 17 schema: {e}"))?;
            version = 17;
        }
        tx.commit()
            .map_err(|e| format!("failed to commit migration 17: {e}"))?;
    }

    if version < 18 {
        let tx = conn
            .transaction_with_behavior(rusqlite::TransactionBehavior::Immediate)
            .map_err(|e| format!("failed to start migration 18: {e}"))?;
        let current: u32 = tx
            .query_row("PRAGMA user_version", [], |row| row.get(0))
            .map_err(|e| format!("failed to read schema version: {e}"))?;
        if current < 18 {
            let now = now_unix_ms();
            tx.execute_batch(
                "CREATE TABLE IF NOT EXISTS crm_stages (
                     id TEXT PRIMARY KEY,
                     name TEXT NOT NULL,
                     normalized_name TEXT NOT NULL,
                     sort_order INTEGER NOT NULL,
                     default_probability INTEGER NOT NULL CHECK (default_probability >= 0 AND default_probability <= 100),
                     outcome TEXT NOT NULL DEFAULT 'open' CHECK (outcome IN ('open', 'won', 'lost')),
                     is_default INTEGER NOT NULL DEFAULT 0,
                     created_at INTEGER NOT NULL,
                     updated_at INTEGER NOT NULL
                 );
                 CREATE TABLE IF NOT EXISTS crm_deals (
                     id TEXT PRIMARY KEY,
                     title TEXT NOT NULL,
                     normalized_title TEXT NOT NULL,
                     company_id TEXT REFERENCES crm_companies(id) ON DELETE SET NULL,
                     primary_contact_id TEXT REFERENCES crm_contacts(id) ON DELETE SET NULL,
                     stage_id TEXT NOT NULL REFERENCES crm_stages(id),
                     stage_position INTEGER NOT NULL DEFAULT 0,
                     amount_minor INTEGER NOT NULL DEFAULT 0 CHECK (amount_minor >= 0),
                     currency TEXT NOT NULL DEFAULT 'USD',
                     manual_probability INTEGER CHECK (manual_probability IS NULL OR (manual_probability >= 0 AND manual_probability <= 100)),
                     expected_close_date TEXT,
                     closed_at INTEGER,
                     close_reason TEXT NOT NULL DEFAULT '',
                     owner_minion_id TEXT REFERENCES minions(id) ON DELETE SET NULL,
                     owner_minion_name_snapshot TEXT,
                     owner_minion_role_snapshot TEXT,
                     next_step TEXT NOT NULL DEFAULT '',
                     summary TEXT NOT NULL DEFAULT '',
                     archived INTEGER NOT NULL DEFAULT 0,
                     created_at INTEGER NOT NULL,
                     updated_at INTEGER NOT NULL
                 );
                 CREATE INDEX IF NOT EXISTS idx_crm_stages_order
                     ON crm_stages(sort_order, created_at);
                 CREATE INDEX IF NOT EXISTS idx_crm_deals_stage_pos
                     ON crm_deals(stage_id, stage_position, updated_at DESC)
                     WHERE archived = 0;
                 CREATE INDEX IF NOT EXISTS idx_crm_deals_owner
                     ON crm_deals(owner_minion_id, archived, updated_at DESC);
                 CREATE INDEX IF NOT EXISTS idx_crm_deals_company
                     ON crm_deals(company_id, archived, updated_at DESC);
                 CREATE INDEX IF NOT EXISTS idx_crm_deals_contact
                     ON crm_deals(primary_contact_id, archived, updated_at DESC);
                 CREATE INDEX IF NOT EXISTS idx_crm_deals_close_date
                     ON crm_deals(expected_close_date, archived)
                     WHERE expected_close_date IS NOT NULL;",
            )
            .map_err(|e| format!("failed to create CRM pipeline tables in migration 18: {e}"))?;

            let has_deal_id: bool = tx
                .prepare("PRAGMA table_info(crm_activities)")
                .and_then(|mut stmt| {
                    let cols = stmt
                        .query_map([], |r| r.get::<_, String>(1))?
                        .collect::<Result<Vec<_>, _>>()?;
                    Ok(cols.iter().any(|c| c == "deal_id"))
                })
                .map_err(|e| format!("failed to inspect crm_activities columns: {e}"))?;
            if !has_deal_id {
                tx.execute(
                    "ALTER TABLE crm_activities ADD COLUMN deal_id TEXT REFERENCES crm_deals(id) ON DELETE SET NULL",
                    [],
                )
                .map_err(|e| format!("failed to add deal_id to crm_activities: {e}"))?;
            }
            tx.execute(
                "CREATE INDEX IF NOT EXISTS idx_crm_activities_deal_time
                 ON crm_activities(deal_id, occurred_at DESC, created_at DESC)
                 WHERE deal_id IS NOT NULL",
                [],
            )
            .map_err(|e| format!("failed to index crm_activities.deal_id: {e}"))?;

            let default_stages: [(&str, &str, &str, i64, i64, &str); 6] = [
                ("stage-lead", "Lead", "lead", 10, 10, "open"),
                ("stage-qualified", "Qualified", "qualified", 20, 25, "open"),
                ("stage-proposal", "Proposal", "proposal", 30, 50, "open"),
                ("stage-negotiation", "Negotiation", "negotiation", 40, 75, "open"),
                ("stage-won", "Won", "won", 50, 100, "won"),
                ("stage-lost", "Lost", "lost", 60, 0, "lost"),
            ];
            for (id, name, norm, sort_order, prob, outcome) in default_stages {
                tx.execute(
                    "INSERT OR IGNORE INTO crm_stages (
                         id, name, normalized_name, sort_order, default_probability,
                         outcome, is_default, created_at, updated_at
                     ) VALUES (?1, ?2, ?3, ?4, ?5, ?6, 1, ?7, ?7)",
                    params![id, name, norm, sort_order, prob, outcome, now],
                )
                .map_err(|e| format!("failed to seed default CRM stage {name}: {e}"))?;
            }

            tx.execute_batch("PRAGMA user_version = 18;")
                .map_err(|e| format!("failed to bump schema version to 18: {e}"))?;
            version = 18;
        }
        tx.commit()
            .map_err(|e| format!("failed to commit migration 18: {e}"))?;
    }

    if version < 19 {
        let tx = conn
            .transaction_with_behavior(rusqlite::TransactionBehavior::Immediate)
            .map_err(|e| format!("failed to start migration 19: {e}"))?;
        let current: u32 = tx
            .query_row("PRAGMA user_version", [], |row| row.get(0))
            .map_err(|e| format!("failed to read schema version: {e}"))?;
        if current < 19 {
            tx.execute_batch(
                "CREATE TABLE IF NOT EXISTS crm_followups (
                     id TEXT PRIMARY KEY,
                     occurrence_key TEXT NOT NULL UNIQUE,
                     deal_id TEXT REFERENCES crm_deals(id) ON DELETE SET NULL,
                     company_id TEXT REFERENCES crm_companies(id) ON DELETE SET NULL,
                     contact_id TEXT REFERENCES crm_contacts(id) ON DELETE SET NULL,
                     minion_id TEXT REFERENCES minions(id) ON DELETE SET NULL,
                     minion_name_snapshot TEXT,
                     minion_role_snapshot TEXT,
                     due_at INTEGER NOT NULL,
                     status TEXT NOT NULL DEFAULT 'scheduled' CHECK (status IN ('scheduled', 'pending_approval', 'rejected', 'approved', 'delivered', 'stopped', 'failed')),
                     channel_kind TEXT NOT NULL DEFAULT 'test_inbox' CHECK (channel_kind IN ('test_inbox', 'connected_app')),
                     app_id TEXT REFERENCES connected_apps(id) ON DELETE SET NULL,
                     recipient_name TEXT NOT NULL DEFAULT '',
                     recipient_email TEXT NOT NULL DEFAULT '',
                     subject TEXT NOT NULL DEFAULT '',
                     body TEXT NOT NULL DEFAULT '',
                     attachments_json TEXT NOT NULL DEFAULT '[]',
                     draft_revision INTEGER NOT NULL DEFAULT 1,
                     draft_hash TEXT NOT NULL DEFAULT '',
                     approved_revision INTEGER,
                     approved_hash TEXT,
                     approved_at INTEGER,
                     stopped_reason TEXT NOT NULL DEFAULT '',
                     stopped_at INTEGER,
                     delivered_at INTEGER,
                     last_error TEXT,
                     created_at INTEGER NOT NULL,
                     updated_at INTEGER NOT NULL
                 );
                 CREATE TABLE IF NOT EXISTS crm_followup_decisions (
                     id TEXT PRIMARY KEY,
                     followup_id TEXT NOT NULL REFERENCES crm_followups(id) ON DELETE CASCADE,
                     draft_revision INTEGER NOT NULL,
                     draft_hash TEXT NOT NULL DEFAULT '',
                     decision TEXT NOT NULL CHECK (decision IN ('approved', 'rejected', 'invalidated', 'stopped')),
                     note TEXT NOT NULL DEFAULT '',
                     decided_by TEXT NOT NULL DEFAULT 'Owner',
                     decided_at INTEGER NOT NULL
                 );
                 CREATE TABLE IF NOT EXISTS crm_followup_deliveries (
                     id TEXT PRIMARY KEY,
                     followup_id TEXT NOT NULL REFERENCES crm_followups(id) ON DELETE CASCADE,
                     draft_revision INTEGER NOT NULL,
                     draft_hash TEXT NOT NULL DEFAULT '',
                     channel_kind TEXT NOT NULL DEFAULT 'test_inbox' CHECK (channel_kind IN ('test_inbox', 'connected_app')),
                     app_id TEXT REFERENCES connected_apps(id) ON DELETE SET NULL,
                     app_name_snapshot TEXT NOT NULL DEFAULT 'Local Test Inbox',
                     recipient_name TEXT NOT NULL DEFAULT '',
                     recipient_email TEXT NOT NULL DEFAULT '',
                     subject TEXT NOT NULL DEFAULT '',
                     body TEXT NOT NULL DEFAULT '',
                     attachments_json TEXT NOT NULL DEFAULT '[]',
                     consent_snapshot TEXT NOT NULL DEFAULT 'unknown',
                     status TEXT NOT NULL DEFAULT 'delivered' CHECK (status IN ('delivered', 'failed')),
                     delivery_ref TEXT NOT NULL DEFAULT '',
                     error_message TEXT,
                     delivered_at INTEGER NOT NULL
                 );
                 CREATE INDEX IF NOT EXISTS idx_crm_followups_due
                     ON crm_followups(due_at, status);
                 CREATE INDEX IF NOT EXISTS idx_crm_followups_deal
                     ON crm_followups(deal_id, status, due_at);
                 CREATE INDEX IF NOT EXISTS idx_crm_followups_contact
                     ON crm_followups(contact_id, status, due_at);
                 CREATE INDEX IF NOT EXISTS idx_crm_followups_company
                     ON crm_followups(company_id, status, due_at);
                 CREATE INDEX IF NOT EXISTS idx_crm_followup_decisions_fid
                     ON crm_followup_decisions(followup_id, decided_at DESC);
                 CREATE INDEX IF NOT EXISTS idx_crm_followup_deliveries_fid
                     ON crm_followup_deliveries(followup_id, delivered_at DESC);
                 CREATE UNIQUE INDEX IF NOT EXISTS idx_crm_followup_one_delivery
                     ON crm_followup_deliveries(followup_id)
                     WHERE status = 'delivered';
                 PRAGMA user_version = 19;",
            )
            .map_err(|e| format!("failed to apply migration 19 schema: {e}"))?;
            version = 19;
        }
        tx.commit()
            .map_err(|e| format!("failed to commit migration 19: {e}"))?;
    }

    if version < 20 {
        let tx = conn
            .transaction_with_behavior(rusqlite::TransactionBehavior::Immediate)
            .map_err(|e| format!("failed to start migration 20: {e}"))?;
        let current: u32 = tx
            .query_row("PRAGMA user_version", [], |row| row.get(0))
            .map_err(|e| format!("failed to read schema version: {e}"))?;
        if current < 20 {
            tx.execute_batch(
                "CREATE TABLE IF NOT EXISTS crm_research_notes (
                     id TEXT PRIMARY KEY,
                     deal_id TEXT REFERENCES crm_deals(id) ON DELETE CASCADE,
                     company_id TEXT REFERENCES crm_companies(id) ON DELETE SET NULL,
                     contact_id TEXT REFERENCES crm_contacts(id) ON DELETE SET NULL,
                     category TEXT NOT NULL DEFAULT 'company_profile'
                         CHECK (category IN ('company_profile', 'budget_signal', 'stakeholder', 'timeline', 'risk', 'competitor', 'custom')),
                     fact_title TEXT NOT NULL,
                     fact_summary TEXT NOT NULL DEFAULT '',
                     confidence TEXT NOT NULL DEFAULT 'medium' CHECK (confidence IN ('high', 'medium', 'low')),
                     source_kind TEXT NOT NULL DEFAULT 'owner_input'
                         CHECK (source_kind IN ('crm_activity', 'library_file', 'conversation', 'connected_app', 'web_url', 'owner_input')),
                     source_label TEXT NOT NULL DEFAULT '',
                     source_ref TEXT,
                     source_version_number INTEGER,
                     author_kind TEXT NOT NULL DEFAULT 'owner' CHECK (author_kind IN ('bot', 'owner')),
                     author_name TEXT NOT NULL DEFAULT 'Owner',
                     minion_id TEXT REFERENCES minions(id) ON DELETE SET NULL,
                     verified_by_owner INTEGER NOT NULL DEFAULT 0,
                     created_at INTEGER NOT NULL,
                     updated_at INTEGER NOT NULL
                 );
                 CREATE TABLE IF NOT EXISTS crm_lead_scores (
                     deal_id TEXT PRIMARY KEY REFERENCES crm_deals(id) ON DELETE CASCADE,
                     suggested_score INTEGER NOT NULL CHECK (suggested_score >= 0 AND suggested_score <= 100),
                     score_band TEXT NOT NULL CHECK (score_band IN ('high', 'medium', 'low')),
                     factors_json TEXT NOT NULL DEFAULT '[]',
                     owner_override_score INTEGER CHECK (owner_override_score IS NULL OR (owner_override_score >= 0 AND owner_override_score <= 100)),
                     owner_override_reason TEXT NOT NULL DEFAULT '',
                     owner_override_at INTEGER,
                     computed_at INTEGER NOT NULL,
                     updated_at INTEGER NOT NULL
                 );
                 CREATE TABLE IF NOT EXISTS crm_score_audit_events (
                     id TEXT PRIMARY KEY,
                     deal_id TEXT NOT NULL REFERENCES crm_deals(id) ON DELETE CASCADE,
                     event_kind TEXT NOT NULL CHECK (event_kind IN ('research_added', 'research_corrected', 'score_computed', 'score_overridden', 'override_cleared')),
                     previous_score INTEGER,
                     new_score INTEGER,
                     suggested_score INTEGER,
                     note TEXT NOT NULL DEFAULT '',
                     actor_name TEXT NOT NULL DEFAULT 'Owner',
                     created_at INTEGER NOT NULL
                 );
                 CREATE INDEX IF NOT EXISTS idx_crm_research_deal
                     ON crm_research_notes(deal_id, updated_at DESC);
                 CREATE INDEX IF NOT EXISTS idx_crm_research_company
                     ON crm_research_notes(company_id, updated_at DESC);
                 CREATE INDEX IF NOT EXISTS idx_crm_research_contact
                     ON crm_research_notes(contact_id, updated_at DESC);
                 CREATE INDEX IF NOT EXISTS idx_crm_research_source_ref
                     ON crm_research_notes(deal_id, source_kind, source_ref)
                     WHERE source_ref IS NOT NULL;
                 CREATE INDEX IF NOT EXISTS idx_crm_lead_scores_updated
                     ON crm_lead_scores(updated_at DESC);
                 CREATE INDEX IF NOT EXISTS idx_crm_score_audit_deal
                     ON crm_score_audit_events(deal_id, created_at DESC);
                 PRAGMA user_version = 20;",
            )
            .map_err(|e| format!("failed to apply migration 20 schema: {e}"))?;
            version = 20;
        }
        tx.commit()
            .map_err(|e| format!("failed to commit migration 20: {e}"))?;
    }

    if version < 21 {
        let tx = conn
            .transaction_with_behavior(rusqlite::TransactionBehavior::Immediate)
            .map_err(|e| format!("failed to start migration 21: {e}"))?;
        let current: u32 = tx
            .query_row("PRAGMA user_version", [], |row| row.get(0))
            .map_err(|e| format!("failed to read schema version: {e}"))?;
        if current < 21 {
            tx.execute_batch(
                "CREATE TABLE IF NOT EXISTS local_device_identity (
                     id INTEGER PRIMARY KEY CHECK (id = 1),
                     device_id TEXT NOT NULL UNIQUE,
                     display_name TEXT NOT NULL,
                     platform TEXT NOT NULL CHECK (platform IN ('windows', 'linux', 'macos')),
                     fingerprint TEXT NOT NULL,
                     role TEXT NOT NULL DEFAULT 'standalone' CHECK (role IN ('standalone', 'home', 'peer')),
                     lan_enabled INTEGER NOT NULL DEFAULT 0,
                     lan_port INTEGER NOT NULL DEFAULT 48160 CHECK (lan_port >= 0 AND lan_port <= 65535),
                     discovery_enabled INTEGER NOT NULL DEFAULT 0,
                     created_at INTEGER NOT NULL,
                     updated_at INTEGER NOT NULL
                 );
                 CREATE TABLE IF NOT EXISTS pairing_invites (
                     id TEXT PRIMARY KEY,
                     invite_code_hash TEXT NOT NULL UNIQUE,
                     scope TEXT NOT NULL DEFAULT 'workspace_read_write'
                         CHECK (scope IN ('workspace_read', 'workspace_read_write')),
                     label TEXT NOT NULL DEFAULT '',
                     created_at INTEGER NOT NULL,
                     expires_at INTEGER NOT NULL,
                     consumed_at INTEGER,
                     consumed_by_device_id TEXT,
                     revoked_at INTEGER,
                     failed_attempts INTEGER NOT NULL DEFAULT 0
                 );
                 CREATE TABLE IF NOT EXISTS paired_computers (
                     device_id TEXT PRIMARY KEY,
                     relation TEXT NOT NULL CHECK (relation IN ('peer_client', 'home_host')),
                     display_name TEXT NOT NULL,
                     platform TEXT NOT NULL CHECK (platform IN ('windows', 'linux', 'macos')),
                     fingerprint TEXT NOT NULL,
                     scope TEXT NOT NULL DEFAULT 'workspace_read_write'
                         CHECK (scope IN ('workspace_read', 'workspace_read_write')),
                     route_kind TEXT NOT NULL DEFAULT 'lan'
                         CHECK (route_kind IN ('lan', 'tailscale', 'cloudflare')),
                     last_endpoint TEXT NOT NULL DEFAULT '',
                     auth_token_hash TEXT NOT NULL DEFAULT '',
                     status TEXT NOT NULL DEFAULT 'paired' CHECK (status IN ('paired', 'revoked')),
                     paired_at INTEGER NOT NULL,
                     last_seen_at INTEGER,
                     revoked_at INTEGER,
                     revoked_reason TEXT NOT NULL DEFAULT ''
                 );
                 CREATE TABLE IF NOT EXISTS network_activity_log (
                     id TEXT PRIMARY KEY,
                     event_kind TEXT NOT NULL,
                     device_id TEXT,
                     device_name TEXT NOT NULL DEFAULT '',
                     route_kind TEXT NOT NULL DEFAULT 'lan',
                     remote_addr TEXT NOT NULL DEFAULT '',
                     outcome TEXT NOT NULL CHECK (outcome IN ('allowed', 'denied', 'revoked', 'disconnected', 'reconnected', 'recorded')),
                     detail TEXT NOT NULL DEFAULT '',
                     created_at INTEGER NOT NULL
                 );
                 CREATE INDEX IF NOT EXISTS idx_pairing_invites_expires
                     ON pairing_invites(expires_at DESC);
                 CREATE INDEX IF NOT EXISTS idx_pairing_invites_hash
                     ON pairing_invites(invite_code_hash);
                 CREATE INDEX IF NOT EXISTS idx_paired_computers_relation
                     ON paired_computers(relation, status, paired_at DESC);
                 CREATE INDEX IF NOT EXISTS idx_paired_computers_status
                     ON paired_computers(status, last_seen_at DESC);
                 CREATE INDEX IF NOT EXISTS idx_network_activity_created
                     ON network_activity_log(created_at DESC);
                 CREATE INDEX IF NOT EXISTS idx_network_activity_device
                     ON network_activity_log(device_id, created_at DESC)
                     WHERE device_id IS NOT NULL;
                 PRAGMA user_version = 21;",
            )
            .map_err(|e| format!("failed to apply migration 21 schema: {e}"))?;
            version = 21;
        }
        tx.commit()
            .map_err(|e| format!("failed to commit migration 21: {e}"))?;
    }

    if version < 22 {
        let tx = conn
            .transaction_with_behavior(rusqlite::TransactionBehavior::Immediate)
            .map_err(|e| format!("failed to start migration 22: {e}"))?;
        let current: u32 = tx
            .query_row("PRAGMA user_version", [], |row| row.get(0))
            .map_err(|e| format!("failed to read schema version: {e}"))?;
        if current < 22 {
            let ensure_col = |table: &str, col: &str, def: &str| -> Result<(), String> {
                let mut stmt = tx
                    .prepare(&format!("PRAGMA table_info({table})"))
                    .map_err(|e| format!("failed to inspect {table} columns: {e}"))?;
                let cols: HashSet<String> = stmt
                    .query_map([], |r| r.get::<_, String>(1))
                    .map_err(|e| format!("failed to read {table} columns: {e}"))?
                    .filter_map(Result::ok)
                    .collect();
                if !cols.contains(col) {
                    tx.execute_batch(&format!("ALTER TABLE {table} ADD COLUMN {col} {def};"))
                        .map_err(|e| format!("failed to add {table}.{col} in migration 22: {e}"))?;
                }
                Ok(())
            };
            ensure_col("minions", "assigned_computer_id", "TEXT")?;
            ensure_col("minions", "remote_account_id", "TEXT")?;
            ensure_col(
                "local_device_identity",
                "allow_remote_runs",
                "INTEGER NOT NULL DEFAULT 0",
            )?;
            ensure_col("usage_records", "remote_job_id", "TEXT")?;

            tx.execute_batch(
                "CREATE TABLE IF NOT EXISTS remote_computer_accounts (
                     computer_id TEXT NOT NULL,
                     account_id TEXT NOT NULL,
                     provider_id TEXT NOT NULL,
                     name TEXT NOT NULL,
                     state TEXT NOT NULL DEFAULT 'ready'
                         CHECK (state IN ('ready', 'needs_sign_in', 'not_installed', 'disabled', 'needs_attention')),
                     default_model TEXT,
                     models_json TEXT NOT NULL DEFAULT '[]',
                     account_fingerprint TEXT,
                     supports_isolation INTEGER NOT NULL DEFAULT 0,
                     auto_eligible INTEGER NOT NULL DEFAULT 1,
                     synced_at INTEGER NOT NULL,
                     PRIMARY KEY (computer_id, account_id)
                 );
                 CREATE TABLE IF NOT EXISTS remote_jobs (
                     id TEXT PRIMARY KEY,
                     minion_id TEXT NOT NULL REFERENCES minions(id) ON DELETE CASCADE,
                     minion_name_snapshot TEXT NOT NULL DEFAULT '',
                     thread_id TEXT NOT NULL REFERENCES threads(id) ON DELETE CASCADE,
                     user_message_id TEXT,
                     assistant_message_id TEXT,
                     assigned_computer_id TEXT NOT NULL,
                     assigned_computer_name TEXT NOT NULL DEFAULT '',
                     executor_device_id TEXT,
                     requested_account_id TEXT,
                     resolved_account_id TEXT,
                     resolved_account_name TEXT,
                     resolved_provider_id TEXT,
                     resolved_model_id TEXT,
                     prompt_text TEXT NOT NULL DEFAULT '',
                     status TEXT NOT NULL DEFAULT 'queued'
                         CHECK (status IN ('queued', 'running', 'awaiting_approval', 'disconnected', 'needs_review', 'completed', 'stopped', 'error')),
                     connection_state TEXT NOT NULL DEFAULT 'online'
                         CHECK (connection_state IN ('online', 'disconnected', 'reconciled')),
                     stop_requested INTEGER NOT NULL DEFAULT 0,
                     approval_id TEXT,
                     approval_summary TEXT NOT NULL DEFAULT '',
                     approval_decision TEXT CHECK (approval_decision IS NULL OR approval_decision IN ('approve', 'decline')),
                     approval_outcome TEXT NOT NULL DEFAULT 'none'
                         CHECK (approval_outcome IN ('none', 'pending', 'approved_executed', 'declined_blocked', 'uncertain')),
                     progress_stage TEXT NOT NULL DEFAULT 'queued',
                     progress_text TEXT NOT NULL DEFAULT '',
                     partial_content TEXT NOT NULL DEFAULT '',
                     tool_events_json TEXT NOT NULL DEFAULT '[]',
                     error_text TEXT,
                     usage_record_id TEXT,
                     protected_knowledge_required INTEGER NOT NULL DEFAULT 0,
                     idempotency_key TEXT,
                     created_at INTEGER NOT NULL,
                     started_at INTEGER,
                     updated_at INTEGER NOT NULL,
                     completed_at INTEGER
                 );
                 CREATE TABLE IF NOT EXISTS remote_job_events (
                     id TEXT PRIMARY KEY,
                     job_id TEXT NOT NULL REFERENCES remote_jobs(id) ON DELETE CASCADE,
                     seq INTEGER NOT NULL,
                     event_kind TEXT NOT NULL,
                     detail TEXT NOT NULL DEFAULT '',
                     created_at INTEGER NOT NULL
                 );
                 CREATE UNIQUE INDEX IF NOT EXISTS idx_usage_records_remote_job
                     ON usage_records(remote_job_id)
                     WHERE remote_job_id IS NOT NULL;
                 CREATE INDEX IF NOT EXISTS idx_remote_accounts_computer
                     ON remote_computer_accounts(computer_id, provider_id, name);
                 CREATE INDEX IF NOT EXISTS idx_remote_jobs_computer_status
                     ON remote_jobs(assigned_computer_id, status, created_at ASC);
                 CREATE INDEX IF NOT EXISTS idx_remote_jobs_thread
                     ON remote_jobs(thread_id, created_at DESC);
                 CREATE INDEX IF NOT EXISTS idx_remote_jobs_minion
                     ON remote_jobs(minion_id, created_at DESC);
                 CREATE UNIQUE INDEX IF NOT EXISTS idx_remote_jobs_idempotency
                     ON remote_jobs(idempotency_key)
                     WHERE idempotency_key IS NOT NULL;
                 CREATE INDEX IF NOT EXISTS idx_remote_job_events_job
                     ON remote_job_events(job_id, seq ASC);
                 PRAGMA user_version = 22;",
            )
            .map_err(|e| format!("failed to apply migration 22 schema: {e}"))?;
            version = 22;
        }
        tx.commit()
            .map_err(|e| format!("failed to commit migration 22: {e}"))?;
    }

    if version < 23 {
        let tx = conn
            .transaction_with_behavior(rusqlite::TransactionBehavior::Immediate)
            .map_err(|e| format!("failed to begin migration 23: {e}"))?;
        let current: u32 = tx
            .query_row("PRAGMA user_version", [], |row| row.get(0))
            .map_err(|e| format!("failed to check schema version before migration 23: {e}"))?;
        if current < 23 {
            let mut stmt = tx
                .prepare("PRAGMA table_info(\"pairing_invites\")")
                .map_err(|e| format!("failed to inspect pairing_invites: {e}"))?;
            let cols: std::collections::HashSet<String> = stmt
                .query_map([], |r| r.get::<_, String>(1))
                .map_err(|e| format!("failed to read pairing_invites columns: {e}"))?
                .filter_map(Result::ok)
                .collect();
            drop(stmt);
            if !cols.contains("route_kind") {
                tx.execute_batch(
                    "ALTER TABLE pairing_invites ADD COLUMN route_kind TEXT NOT NULL DEFAULT 'lan';",
                )
                .map_err(|e| format!("failed to add pairing_invites.route_kind in migration 23: {e}"))?;
            }

            tx.execute_batch(
                "CREATE TABLE IF NOT EXISTS remote_route_configs (
                     route_kind TEXT PRIMARY KEY CHECK (route_kind IN ('lan', 'tailscale', 'cloudflare')),
                     enabled INTEGER NOT NULL DEFAULT 0,
                     endpoint_host TEXT NOT NULL DEFAULT '',
                     endpoint_port INTEGER NOT NULL DEFAULT 48160,
                     access_policy_confirmed INTEGER NOT NULL DEFAULT 0,
                     tailnet_name TEXT NOT NULL DEFAULT '',
                     last_check_status TEXT NOT NULL DEFAULT 'off',
                     last_check_detail TEXT NOT NULL DEFAULT '',
                     last_checked_at INTEGER,
                     updated_at INTEGER NOT NULL
                 );
                 CREATE INDEX IF NOT EXISTS idx_pairing_invites_route
                     ON pairing_invites(route_kind, expires_at);
                 CREATE INDEX IF NOT EXISTS idx_network_activity_route
                     ON network_activity_log(route_kind, created_at DESC);
                 PRAGMA user_version = 23;",
            )
            .map_err(|e| format!("failed to apply migration 23 schema: {e}"))?;
            version = 23;
        }
        tx.commit()
            .map_err(|e| format!("failed to commit migration 23: {e}"))?;
    }

    if version < 24 {
        let tx = conn
            .transaction_with_behavior(rusqlite::TransactionBehavior::Immediate)
            .map_err(|e| format!("failed to begin migration 24: {e}"))?;
        let current: u32 = tx
            .query_row("PRAGMA user_version", [], |row| row.get(0))
            .map_err(|e| format!("failed to check schema version before migration 24: {e}"))?;
        if current < 24 {
            let ensure_col = |table: &str, col: &str, def: &str| -> Result<(), String> {
                let mut stmt = tx
                    .prepare(&format!("PRAGMA table_info(\"{table}\")"))
                    .map_err(|e| format!("failed to inspect {table} columns: {e}"))?;
                let cols: HashSet<String> = stmt
                    .query_map([], |r| r.get::<_, String>(1))
                    .map_err(|e| format!("failed to read {table} columns: {e}"))?
                    .filter_map(Result::ok)
                    .collect();
                if !cols.contains(col) {
                    tx.execute_batch(&format!("ALTER TABLE \"{table}\" ADD COLUMN {col} {def};"))
                        .map_err(|e| format!("failed to add {table}.{col} in migration 24: {e}"))?;
                }
                Ok(())
            };
            ensure_col(
                "minions",
                "computer_assignment_mode",
                "TEXT NOT NULL DEFAULT 'pinned' CHECK (computer_assignment_mode IN ('pinned', 'auto'))",
            )?;
            ensure_col(
                "local_device_identity",
                "auto_distribute_enabled",
                "INTEGER NOT NULL DEFAULT 0",
            )?;
            ensure_col(
                "local_device_identity",
                "max_concurrent_jobs",
                "INTEGER NOT NULL DEFAULT 2",
            )?;
            ensure_col(
                "paired_computers",
                "auto_eligible",
                "INTEGER NOT NULL DEFAULT 1",
            )?;
            ensure_col(
                "paired_computers",
                "max_concurrent_jobs",
                "INTEGER NOT NULL DEFAULT 2",
            )?;

            tx.execute_batch(
                "CREATE TABLE IF NOT EXISTS workload_queue_items (
                     id TEXT PRIMARY KEY,
                     idempotency_key TEXT,
                     minion_id TEXT NOT NULL REFERENCES minions(id) ON DELETE CASCADE,
                     minion_name_snapshot TEXT NOT NULL DEFAULT '',
                     thread_id TEXT REFERENCES threads(id) ON DELETE SET NULL,
                     prompt_text TEXT NOT NULL DEFAULT '',
                     has_side_effect_risk INTEGER NOT NULL DEFAULT 0,
                     requires_browser INTEGER NOT NULL DEFAULT 0,
                     requires_connected_app_id TEXT,
                     requires_protected_knowledge INTEGER NOT NULL DEFAULT 0,
                     placement_mode TEXT NOT NULL DEFAULT 'pinned'
                         CHECK (placement_mode IN ('pinned', 'auto')),
                     pinned_computer_id TEXT,
                     selected_computer_id TEXT,
                     selected_computer_name TEXT NOT NULL DEFAULT '',
                     selected_account_id TEXT,
                     selected_provider_id TEXT,
                     selected_model_id TEXT,
                     remote_job_id TEXT,
                     status TEXT NOT NULL DEFAULT 'queued'
                         CHECK (status IN ('queued', 'assigned', 'running', 'completed', 'paused_offline', 'blocked', 'needs_review', 'stopped')),
                     decision_reason TEXT NOT NULL DEFAULT '',
                     excluded_candidates_json TEXT NOT NULL DEFAULT '[]',
                     single_executor_lease_id TEXT,
                     attempt_count INTEGER NOT NULL DEFAULT 1,
                     reassigned_from_computer_id TEXT,
                     created_at INTEGER NOT NULL,
                     updated_at INTEGER NOT NULL,
                     completed_at INTEGER
                 );
                 CREATE INDEX IF NOT EXISTS idx_workload_queue_status
                     ON workload_queue_items(status, created_at DESC);
                 CREATE INDEX IF NOT EXISTS idx_workload_queue_computer
                     ON workload_queue_items(selected_computer_id, status);
                 CREATE UNIQUE INDEX IF NOT EXISTS idx_workload_queue_idempotency
                     ON workload_queue_items(idempotency_key)
                     WHERE idempotency_key IS NOT NULL;
                 PRAGMA user_version = 24;",
            )
            .map_err(|e| format!("failed to apply migration 24 schema: {e}"))?;
            version = 24;
        }
        tx.commit()
            .map_err(|e| format!("failed to commit migration 24: {e}"))?;
    }

    if version < 25 {
        let tx = conn
            .transaction_with_behavior(rusqlite::TransactionBehavior::Immediate)
            .map_err(|e| format!("failed to begin migration 25: {e}"))?;
        let current: u32 = tx
            .query_row("PRAGMA user_version", [], |row| row.get(0))
            .map_err(|e| format!("failed to check schema version before migration 25: {e}"))?;
        if current < 25 {
            tx.execute_batch(
                "CREATE TABLE IF NOT EXISTS mobile_gateway_config (
                     id INTEGER PRIMARY KEY CHECK (id = 1),
                     enabled INTEGER NOT NULL DEFAULT 0,
                     port INTEGER NOT NULL DEFAULT 48164 CHECK (port >= 0 AND port <= 65535),
                     active_route_kind TEXT NOT NULL DEFAULT 'lan'
                         CHECK (active_route_kind IN ('lan', 'tailscale', 'cloudflare', 'relay')),
                     relay_url TEXT NOT NULL DEFAULT '',
                     updated_at INTEGER NOT NULL
                 );
                 CREATE TABLE IF NOT EXISTS mobile_pairing_invites (
                     id TEXT PRIMARY KEY,
                     code_hash TEXT NOT NULL UNIQUE,
                     code_hint TEXT NOT NULL DEFAULT '',
                     route_kind TEXT NOT NULL DEFAULT 'lan'
                         CHECK (route_kind IN ('lan', 'tailscale', 'cloudflare', 'relay')),
                     scope TEXT NOT NULL DEFAULT 'full_control'
                         CHECK (scope IN ('read_only', 'full_control')),
                     label TEXT NOT NULL DEFAULT '',
                     created_at INTEGER NOT NULL,
                     expires_at INTEGER NOT NULL,
                     consumed_at INTEGER,
                     consumed_by_phone_id TEXT,
                     revoked_at INTEGER,
                     failed_attempts INTEGER NOT NULL DEFAULT 0
                 );
                 CREATE TABLE IF NOT EXISTS paired_phones (
                     phone_id TEXT PRIMARY KEY,
                     display_name TEXT NOT NULL,
                     platform TEXT NOT NULL CHECK (platform IN ('android', 'ios')),
                     os_version TEXT NOT NULL DEFAULT '',
                     app_version TEXT NOT NULL DEFAULT '',
                     device_fingerprint TEXT NOT NULL,
                     scope TEXT NOT NULL DEFAULT 'full_control'
                         CHECK (scope IN ('read_only', 'full_control')),
                     last_route_kind TEXT NOT NULL DEFAULT 'lan'
                         CHECK (last_route_kind IN ('lan', 'tailscale', 'cloudflare', 'relay')),
                     last_endpoint TEXT NOT NULL DEFAULT '',
                     auth_token_hash TEXT NOT NULL,
                     status TEXT NOT NULL DEFAULT 'paired'
                         CHECK (status IN ('paired', 'revoked')),
                     paired_at INTEGER NOT NULL,
                     last_seen_at INTEGER,
                     revoked_at INTEGER,
                     revoked_reason TEXT NOT NULL DEFAULT ''
                 );
                 CREATE TABLE IF NOT EXISTS mobile_activity_log (
                     id TEXT PRIMARY KEY,
                     event_kind TEXT NOT NULL,
                     phone_id TEXT,
                     phone_name TEXT NOT NULL DEFAULT '',
                     route_kind TEXT NOT NULL DEFAULT 'lan',
                     remote_addr TEXT NOT NULL DEFAULT '',
                     outcome TEXT NOT NULL
                         CHECK (outcome IN ('allowed', 'denied', 'revoked', 'disconnected', 'reconnected', 'recorded')),
                     detail TEXT NOT NULL DEFAULT '',
                     created_at INTEGER NOT NULL
                 );
                 CREATE INDEX IF NOT EXISTS idx_mobile_invites_expires
                     ON mobile_pairing_invites(expires_at DESC);
                 CREATE INDEX IF NOT EXISTS idx_mobile_paired_status
                     ON paired_phones(status, last_seen_at DESC);
                 CREATE INDEX IF NOT EXISTS idx_mobile_activity_created
                     ON mobile_activity_log(created_at DESC);
                 CREATE INDEX IF NOT EXISTS idx_mobile_activity_phone
                     ON mobile_activity_log(phone_id, created_at DESC)
                     WHERE phone_id IS NOT NULL;
                 PRAGMA user_version = 25;",
            )
            .map_err(|e| format!("failed to apply migration 25 schema: {e}"))?;
            version = 25;
        }
        tx.commit()
            .map_err(|e| format!("failed to commit migration 25: {e}"))?;
    }

    if version < 26 {
        let tx = conn
            .transaction_with_behavior(rusqlite::TransactionBehavior::Immediate)
            .map_err(|e| format!("failed to begin migration 26: {e}"))?;
        let current: u32 = tx
            .query_row("PRAGMA user_version", [], |row| row.get(0))
            .map_err(|e| format!("failed to check schema version before migration 26: {e}"))?;
        if current < 26 {
            tx.execute_batch(
                "CREATE TABLE IF NOT EXISTS muse_threads (
                     id TEXT PRIMARY KEY,
                     title TEXT NOT NULL,
                     pinned INTEGER NOT NULL DEFAULT 0,
                     archived INTEGER NOT NULL DEFAULT 0,
                     last_message_preview TEXT NOT NULL DEFAULT '',
                     last_message_at INTEGER,
                     created_at INTEGER NOT NULL,
                     updated_at INTEGER NOT NULL
                 );
                 CREATE TABLE IF NOT EXISTS muse_messages (
                     id TEXT PRIMARY KEY,
                     thread_id TEXT NOT NULL REFERENCES muse_threads(id) ON DELETE CASCADE,
                     role TEXT NOT NULL CHECK (role IN ('user', 'assistant', 'system')),
                     content TEXT NOT NULL DEFAULT '',
                     task_id TEXT,
                     mode TEXT NOT NULL DEFAULT 'direct'
                         CHECK (mode IN ('direct', 'orchestrated', 'proposal')),
                     status TEXT NOT NULL DEFAULT 'completed'
                         CHECK (status IN ('streaming', 'completed', 'needs_approval', 'stopped', 'error')),
                     provider_id TEXT,
                     model_id TEXT,
                     citations_json TEXT NOT NULL DEFAULT '[]',
                     created_at INTEGER NOT NULL,
                     completed_at INTEGER
                 );
                 CREATE TABLE IF NOT EXISTS muse_tasks (
                     id TEXT PRIMARY KEY,
                     thread_id TEXT NOT NULL REFERENCES muse_threads(id) ON DELETE CASCADE,
                     message_id TEXT,
                     title TEXT NOT NULL,
                     goal_text TEXT NOT NULL,
                     execution_mode TEXT NOT NULL DEFAULT 'direct'
                         CHECK (execution_mode IN ('direct', 'orchestrated', 'proposal')),
                     status TEXT NOT NULL DEFAULT 'planning'
                         CHECK (status IN ('planning', 'running', 'awaiting_approval', 'completed', 'stopped', 'needs_review', 'error')),
                     has_side_effect_risk INTEGER NOT NULL DEFAULT 0,
                     summary_text TEXT NOT NULL DEFAULT '',
                     proposal_kind TEXT
                         CHECK (proposal_kind IS NULL OR proposal_kind IN ('hire_bot', 'create_schedule', 'action_approval')),
                     proposal_payload_json TEXT NOT NULL DEFAULT '{}',
                     proposal_status TEXT
                         CHECK (proposal_status IS NULL OR proposal_status IN ('pending', 'approved', 'declined')),
                     created_at INTEGER NOT NULL,
                     updated_at INTEGER NOT NULL,
                     completed_at INTEGER
                 );
                 CREATE TABLE IF NOT EXISTS muse_task_steps (
                     id TEXT PRIMARY KEY,
                     task_id TEXT NOT NULL REFERENCES muse_tasks(id) ON DELETE CASCADE,
                     step_order INTEGER NOT NULL,
                     kind TEXT NOT NULL
                         CHECK (kind IN ('plan', 'context', 'delegate', 'tool', 'approval', 'proposal', 'synthesize')),
                     title TEXT NOT NULL,
                     detail TEXT NOT NULL DEFAULT '',
                     minion_id TEXT,
                     minion_name TEXT NOT NULL DEFAULT '',
                     computer_name TEXT NOT NULL DEFAULT '',
                     status TEXT NOT NULL DEFAULT 'pending'
                         CHECK (status IN ('pending', 'running', 'awaiting_approval', 'completed', 'declined', 'stopped', 'error')),
                     started_at INTEGER,
                     completed_at INTEGER
                 );
                 CREATE INDEX IF NOT EXISTS idx_muse_threads_updated
                     ON muse_threads(archived, pinned DESC, updated_at DESC);
                 CREATE INDEX IF NOT EXISTS idx_muse_messages_thread
                     ON muse_messages(thread_id, created_at ASC);
                 CREATE INDEX IF NOT EXISTS idx_muse_tasks_thread
                     ON muse_tasks(thread_id, created_at DESC);
                 CREATE INDEX IF NOT EXISTS idx_muse_tasks_status
                     ON muse_tasks(status, updated_at DESC);
                 CREATE INDEX IF NOT EXISTS idx_muse_task_steps_task
                     ON muse_task_steps(task_id, step_order ASC);
                 PRAGMA user_version = 26;",
            )
            .map_err(|e| format!("failed to apply migration 26 schema: {e}"))?;
            version = 26;
        }
        tx.commit()
            .map_err(|e| format!("failed to commit migration 26: {e}"))?;
    }

    if version < 27 {
        let tx = conn
            .transaction_with_behavior(rusqlite::TransactionBehavior::Immediate)
            .map_err(|e| format!("failed to begin migration 27: {e}"))?;
        let current: u32 = tx
            .query_row("PRAGMA user_version", [], |row| row.get(0))
            .map_err(|e| format!("failed to check schema version before migration 27: {e}"))?;
        if current < 27 {
            tx.execute_batch(
                "CREATE TABLE IF NOT EXISTS muse_spaces (
                     id TEXT PRIMARY KEY,
                     title TEXT NOT NULL,
                     description TEXT NOT NULL DEFAULT '',
                     icon_key TEXT NOT NULL DEFAULT 'sparkles',
                     template_kind TEXT NOT NULL DEFAULT 'custom',
                     pinned INTEGER NOT NULL DEFAULT 1,
                     sort_order INTEGER NOT NULL DEFAULT 0,
                     created_at INTEGER NOT NULL,
                     updated_at INTEGER NOT NULL
                 );
                 CREATE TABLE IF NOT EXISTS muse_space_widgets (
                     id TEXT PRIMARY KEY,
                     space_id TEXT NOT NULL REFERENCES muse_spaces(id) ON DELETE CASCADE,
                     widget_order INTEGER NOT NULL DEFAULT 0,
                     widget_kind TEXT NOT NULL
                         CHECK (widget_kind IN ('kpi_strip', 'crm_deals', 'pending_approvals', 'upcoming_schedules', 'library_recent', 'team_roster', 'checklist')),
                     title TEXT NOT NULL,
                     config_json TEXT NOT NULL DEFAULT '{}',
                     created_at INTEGER NOT NULL,
                     updated_at INTEGER NOT NULL
                 );
                 CREATE TABLE IF NOT EXISTS muse_heartbeats (
                     id TEXT PRIMARY KEY,
                     name TEXT NOT NULL,
                     kind TEXT NOT NULL
                         CHECK (kind IN ('morning_pulse', 'stale_deals', 'approval_nudge', 'budget_watch', 'schedule_digest', 'custom')),
                     description TEXT NOT NULL DEFAULT '',
                     interval_minutes INTEGER NOT NULL DEFAULT 60,
                     quiet_when_calm INTEGER NOT NULL DEFAULT 1,
                     enabled INTEGER NOT NULL DEFAULT 0,
                     last_run_at INTEGER,
                     last_status TEXT NOT NULL DEFAULT 'idle'
                         CHECK (last_status IN ('idle', 'calm', 'attention', 'error')),
                     last_summary TEXT NOT NULL DEFAULT '',
                     next_run_at INTEGER,
                     created_at INTEGER NOT NULL,
                     updated_at INTEGER NOT NULL
                 );
                 CREATE TABLE IF NOT EXISTS muse_heartbeat_runs (
                     id TEXT PRIMARY KEY,
                     heartbeat_id TEXT NOT NULL REFERENCES muse_heartbeats(id) ON DELETE CASCADE,
                     heartbeat_name_snapshot TEXT NOT NULL,
                     status TEXT NOT NULL
                         CHECK (status IN ('calm', 'attention', 'dismissed', 'error')),
                     headline TEXT NOT NULL,
                     detail TEXT NOT NULL DEFAULT '',
                     action_prompt TEXT NOT NULL DEFAULT '',
                     target_kind TEXT,
                     unread INTEGER NOT NULL DEFAULT 1,
                     created_at INTEGER NOT NULL,
                     acknowledged_at INTEGER
                 );
                 CREATE INDEX IF NOT EXISTS idx_muse_spaces_pinned_order
                     ON muse_spaces(pinned DESC, sort_order ASC, updated_at DESC);
                 CREATE INDEX IF NOT EXISTS idx_muse_space_widgets_space
                     ON muse_space_widgets(space_id, widget_order ASC);
                 CREATE INDEX IF NOT EXISTS idx_muse_heartbeats_enabled_next
                     ON muse_heartbeats(enabled, next_run_at);
                 CREATE INDEX IF NOT EXISTS idx_muse_heartbeat_runs_unread
                     ON muse_heartbeat_runs(unread, created_at DESC);
                 CREATE INDEX IF NOT EXISTS idx_muse_heartbeat_runs_hb
                     ON muse_heartbeat_runs(heartbeat_id, created_at DESC);
                 PRAGMA user_version = 27;",
            )
            .map_err(|e| format!("failed to apply migration 27 schema: {e}"))?;
            version = 27;
        }
        tx.commit()
            .map_err(|e| format!("failed to commit migration 27: {e}"))?;
    }

    if version < 28 {
        let tx = conn
            .transaction_with_behavior(rusqlite::TransactionBehavior::Immediate)
            .map_err(|e| format!("failed to begin migration 28: {e}"))?;
        let current: u32 = tx
            .query_row("PRAGMA user_version", [], |row| row.get(0))
            .map_err(|e| format!("failed to check schema version before migration 28: {e}"))?;
        if current < 28 {
            tx.execute_batch(
                "CREATE TABLE IF NOT EXISTS muse_messengers (
                     platform TEXT PRIMARY KEY CHECK (platform IN ('telegram', 'whatsapp')),
                     enabled INTEGER NOT NULL DEFAULT 0,
                     transport_mode TEXT NOT NULL DEFAULT 'long_polling'
                         CHECK (transport_mode IN ('long_polling', 'cloud_api', 'qr_bridge')),
                     bot_label TEXT NOT NULL DEFAULT '',
                     phone_number_id TEXT NOT NULL DEFAULT '',
                     qr_bridge_url TEXT NOT NULL DEFAULT '',
                     allowlisted_sender_id TEXT NOT NULL DEFAULT '',
                     allowlisted_display_name TEXT NOT NULL DEFAULT '',
                     pairing_code_hash TEXT,
                     pairing_code_hint TEXT NOT NULL DEFAULT '',
                     pairing_expires_at INTEGER,
                     last_update_offset INTEGER NOT NULL DEFAULT 0,
                     last_status TEXT NOT NULL DEFAULT 'off'
                         CHECK (last_status IN ('off', 'ready', 'connected', 'pairing', 'error')),
                     last_error TEXT,
                     last_seen_at INTEGER,
                     updated_at INTEGER NOT NULL
                 );
                 CREATE TABLE IF NOT EXISTS muse_messenger_sessions (
                     id TEXT PRIMARY KEY,
                     platform TEXT NOT NULL CHECK (platform IN ('telegram', 'whatsapp')),
                     sender_id TEXT NOT NULL,
                     sender_name TEXT NOT NULL DEFAULT '',
                     muse_thread_id TEXT NOT NULL,
                     paired_at INTEGER NOT NULL,
                     last_message_at INTEGER,
                     revoked_at INTEGER
                 );
                 CREATE TABLE IF NOT EXISTS muse_messenger_approvals (
                     id TEXT PRIMARY KEY,
                     platform TEXT NOT NULL CHECK (platform IN ('telegram', 'whatsapp')),
                     target_kind TEXT NOT NULL CHECK (target_kind IN ('muse_proposal', 'action_approval')),
                     target_id TEXT NOT NULL,
                     risk_tier TEXT NOT NULL CHECK (risk_tier IN ('routine', 'high_risk')),
                     code_hash TEXT,
                     code_hint TEXT NOT NULL DEFAULT '',
                     summary TEXT NOT NULL,
                     status TEXT NOT NULL DEFAULT 'pending'
                         CHECK (status IN ('pending', 'approved', 'declined', 'blocked_desktop_only', 'expired')),
                     expires_at INTEGER NOT NULL,
                     created_at INTEGER NOT NULL,
                     resolved_at INTEGER
                 );
                 CREATE TABLE IF NOT EXISTS muse_messenger_log (
                     id TEXT PRIMARY KEY,
                     platform TEXT NOT NULL CHECK (platform IN ('telegram', 'whatsapp')),
                     direction TEXT NOT NULL CHECK (direction IN ('inbound', 'outbound', 'system')),
                     sender_id TEXT NOT NULL DEFAULT '',
                     outcome TEXT NOT NULL
                         CHECK (outcome IN ('allowed', 'denied_unpaired', 'denied_high_risk', 'paired', 'approved', 'declined', 'revoked', 'error', 'sent')),
                     detail TEXT NOT NULL DEFAULT '',
                     created_at INTEGER NOT NULL
                 );
                 INSERT OR IGNORE INTO muse_messengers
                     (platform, enabled, transport_mode, last_status, updated_at)
                 VALUES
                     ('telegram', 0, 'long_polling', 'off', 0),
                     ('whatsapp', 0, 'cloud_api', 'off', 0);
                 CREATE INDEX IF NOT EXISTS idx_muse_messenger_sessions_plat
                     ON muse_messenger_sessions(platform, sender_id);
                 CREATE INDEX IF NOT EXISTS idx_muse_messenger_approvals_status
                     ON muse_messenger_approvals(status, expires_at DESC);
                 CREATE INDEX IF NOT EXISTS idx_muse_messenger_approvals_target
                     ON muse_messenger_approvals(target_kind, target_id);
                 CREATE INDEX IF NOT EXISTS idx_muse_messenger_log_created
                     ON muse_messenger_log(created_at DESC);
                 CREATE INDEX IF NOT EXISTS idx_muse_messenger_log_plat
                     ON muse_messenger_log(platform, created_at DESC);
                 PRAGMA user_version = 28;",
            )
            .map_err(|e| format!("failed to apply migration 28 schema: {e}"))?;
            version = 28;
        }
        tx.commit()
            .map_err(|e| format!("failed to commit migration 28: {e}"))?;
    }

    if version > LATEST_SCHEMA_VERSION {
        return Err("This data needs a newer version of M Bots.".into());
    }
    // SQLite appends rowid to this index, matching both pagination queries.
    conn.execute_batch(
        "CREATE INDEX IF NOT EXISTS idx_messages_thread ON messages(thread_id);
        CREATE UNIQUE INDEX IF NOT EXISTS idx_main_thread ON threads(minion_id) WHERE is_main = 1;",
    )
    .map_err(|e| format!("Failed to index conversations: {e}"))?;
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    fn drop_v28_tables(conn: &Connection) {
        let _ = conn.execute_batch(
            "DROP INDEX IF EXISTS idx_muse_messenger_sessions_plat;
             DROP INDEX IF EXISTS idx_muse_messenger_approvals_status;
             DROP INDEX IF EXISTS idx_muse_messenger_approvals_target;
             DROP INDEX IF EXISTS idx_muse_messenger_log_created;
             DROP INDEX IF EXISTS idx_muse_messenger_log_plat;
             DROP TABLE IF EXISTS muse_messenger_log;
             DROP TABLE IF EXISTS muse_messenger_approvals;
             DROP TABLE IF EXISTS muse_messenger_sessions;
             DROP TABLE IF EXISTS muse_messengers;",
        );
    }

    fn drop_v27_tables(conn: &Connection) {
        drop_v28_tables(conn);
        let _ = conn.execute_batch(
            "DROP INDEX IF EXISTS idx_muse_spaces_pinned_order;
             DROP INDEX IF EXISTS idx_muse_space_widgets_space;
             DROP INDEX IF EXISTS idx_muse_heartbeats_enabled_next;
             DROP INDEX IF EXISTS idx_muse_heartbeat_runs_unread;
             DROP INDEX IF EXISTS idx_muse_heartbeat_runs_hb;
             DROP TABLE IF EXISTS muse_heartbeat_runs;
             DROP TABLE IF EXISTS muse_heartbeats;
             DROP TABLE IF EXISTS muse_space_widgets;
             DROP TABLE IF EXISTS muse_spaces;",
        );
    }

    fn drop_v26_tables(conn: &Connection) {
        drop_v27_tables(conn);
        let _ = conn.execute_batch(
            "DROP INDEX IF EXISTS idx_muse_threads_updated;
             DROP INDEX IF EXISTS idx_muse_messages_thread;
             DROP INDEX IF EXISTS idx_muse_tasks_thread;
             DROP INDEX IF EXISTS idx_muse_tasks_status;
             DROP INDEX IF EXISTS idx_muse_task_steps_task;
             DROP TABLE IF EXISTS muse_task_steps;
             DROP TABLE IF EXISTS muse_tasks;
             DROP TABLE IF EXISTS muse_messages;
             DROP TABLE IF EXISTS muse_threads;",
        );
    }

    fn drop_v25_tables(conn: &Connection) {
        drop_v26_tables(conn);
        let _ = conn.execute_batch(
            "DROP INDEX IF EXISTS idx_mobile_invites_expires;
             DROP INDEX IF EXISTS idx_mobile_paired_status;
             DROP INDEX IF EXISTS idx_mobile_activity_created;
             DROP INDEX IF EXISTS idx_mobile_activity_phone;
             DROP TABLE IF EXISTS mobile_activity_log;
             DROP TABLE IF EXISTS paired_phones;
             DROP TABLE IF EXISTS mobile_pairing_invites;
             DROP TABLE IF EXISTS mobile_gateway_config;",
        );
    }

    fn drop_v24_tables_and_columns(conn: &Connection) {
        drop_v25_tables(conn);
        let _ = conn.execute_batch(
            "DROP INDEX IF EXISTS idx_workload_queue_status;
             DROP INDEX IF EXISTS idx_workload_queue_computer;
             DROP INDEX IF EXISTS idx_workload_queue_idempotency;
             DROP TABLE IF EXISTS workload_queue_items;",
        );
        let _ = conn.execute("ALTER TABLE minions DROP COLUMN computer_assignment_mode", []);
        let _ = conn.execute("ALTER TABLE local_device_identity DROP COLUMN auto_distribute_enabled", []);
        let _ = conn.execute("ALTER TABLE local_device_identity DROP COLUMN max_concurrent_jobs", []);
        let _ = conn.execute("ALTER TABLE paired_computers DROP COLUMN auto_eligible", []);
        let _ = conn.execute("ALTER TABLE paired_computers DROP COLUMN max_concurrent_jobs", []);
    }

    fn drop_v23_tables_and_columns(conn: &Connection) {
        drop_v24_tables_and_columns(conn);
        let _ = conn.execute_batch(
            "DROP INDEX IF EXISTS idx_pairing_invites_route;
             DROP INDEX IF EXISTS idx_network_activity_route;
             DROP TABLE IF EXISTS remote_route_configs;",
        );
        let _ = conn.execute("ALTER TABLE pairing_invites DROP COLUMN route_kind", []);
    }

    fn drop_v22_tables_and_columns(conn: &Connection) {
        drop_v23_tables_and_columns(conn);
        let _ = conn.execute_batch(
            "DROP INDEX IF EXISTS idx_usage_records_remote_job;
             DROP TABLE IF EXISTS remote_job_events;
             DROP TABLE IF EXISTS remote_jobs;
             DROP TABLE IF EXISTS remote_computer_accounts;",
        );
        let _ = conn.execute("ALTER TABLE minions DROP COLUMN assigned_computer_id", []);
        let _ = conn.execute("ALTER TABLE minions DROP COLUMN remote_account_id", []);
        let _ = conn.execute(
            "ALTER TABLE local_device_identity DROP COLUMN allow_remote_runs",
            [],
        );
        let _ = conn.execute("ALTER TABLE usage_records DROP COLUMN remote_job_id", []);
    }

    fn drop_v21_tables(conn: &Connection) {
        drop_v22_tables_and_columns(conn);
        let _ = conn.execute_batch(
            "DROP TABLE IF EXISTS network_activity_log;
             DROP TABLE IF EXISTS paired_computers;
             DROP TABLE IF EXISTS pairing_invites;
             DROP TABLE IF EXISTS local_device_identity;",
        );
    }

    fn drop_v20_tables(conn: &Connection) {
        drop_v21_tables(conn);
        let _ = conn.execute_batch(
            "DROP TABLE IF EXISTS crm_score_audit_events;
             DROP TABLE IF EXISTS crm_lead_scores;
             DROP TABLE IF EXISTS crm_research_notes;",
        );
    }

    fn drop_v19_tables(conn: &Connection) {
        drop_v20_tables(conn);
        let _ = conn.execute_batch(
            "DROP TABLE IF EXISTS crm_followup_deliveries;
             DROP TABLE IF EXISTS crm_followup_decisions;
             DROP TABLE IF EXISTS crm_followups;",
        );
    }

    fn drop_v18_tables_and_columns(conn: &Connection) {
        drop_v19_tables(conn);
        let _ = conn.execute_batch(
            "DROP INDEX IF EXISTS idx_crm_activities_deal_time;
             DROP TABLE IF EXISTS crm_deals;
             DROP TABLE IF EXISTS crm_stages;",
        );
        let _ = conn.execute("ALTER TABLE crm_activities DROP COLUMN deal_id", []);
    }

    fn drop_v17_tables(conn: &Connection) {
        drop_v18_tables_and_columns(conn);
        let _ = conn.execute_batch(
            "DROP TABLE IF EXISTS crm_activities;
             DROP TABLE IF EXISTS crm_contacts;
             DROP TABLE IF EXISTS crm_companies;",
        );
    }

    fn drop_v16_columns(conn: &Connection) {
        drop_v17_tables(conn);
        let _ = conn.execute_batch(
            "DROP INDEX IF EXISTS idx_automation_runs_occurrence;
             DROP INDEX IF EXISTS idx_automation_runs_scheduled_for;",
        );
        for col in ["occurrence_key", "scheduled_for_at"] {
            let _ = conn.execute(&format!("ALTER TABLE automation_runs DROP COLUMN {col}"), []);
        }
    }

    fn drop_v15_tables_and_columns(conn: &Connection) {
        drop_v16_columns(conn);
        let _ = conn.execute_batch(
            "DROP TABLE IF EXISTS library_access_events;
             DROP TABLE IF EXISTS library_item_grants;
             DROP TABLE IF EXISTS library_item_versions;
             DROP INDEX IF EXISTS idx_library_items_scope;",
        );
        for (table, cols) in [
            (
                "library_items",
                &["current_version", "knowledge_scope", "requires_isolation"][..],
            ),
            ("messages", &["knowledge_citations_json"][..]),
            ("channel_messages", &["knowledge_citations_json"][..]),
            ("automation_runs", &["knowledge_citations_json"][..]),
        ] {
            for col in cols {
                let _ = conn.execute(&format!("ALTER TABLE {table} DROP COLUMN {col}"), []);
            }
        }
    }

    fn drop_v14_tables(conn: &Connection) {
        drop_v15_tables_and_columns(conn);
        let _ = conn.execute_batch(
            "DROP TABLE IF EXISTS library_items;
             DROP TABLE IF EXISTS library_folders;",
        );
    }

    fn drop_v13_columns(conn: &Connection) {
        drop_v14_tables(conn);
        for (table, cols) in [
            ("minions", &["model_selection_mode"][..]),
            ("provider_accounts", &["auto_eligible"][..]),
            (
                "messages",
                &[
                    "selection_mode",
                    "selection_reason",
                    "fallback_state",
                    "fallback_reason",
                ][..],
            ),
            (
                "channel_messages",
                &[
                    "selection_mode",
                    "selection_reason",
                    "fallback_state",
                    "fallback_reason",
                ][..],
            ),
            (
                "automation_runs",
                &[
                    "selection_mode",
                    "selection_reason",
                    "fallback_state",
                    "fallback_reason",
                ][..],
            ),
            (
                "usage_records",
                &["selection_mode", "selection_reason", "fallback_state"][..],
            ),
        ] {
            for col in cols {
                let _ = conn.execute(&format!("ALTER TABLE {table} DROP COLUMN {col}"), []);
            }
        }
    }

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

        // Opening via Database::open upgrades 1 -> 2 -> 3 cleanly
        {
            let db = Database::open(&db_path).expect("upgrade db");
            assert_eq!(db.schema_version().expect("version"), LATEST_SCHEMA_VERSION);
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
    fn migration_2_to_3_preserves_minions_and_creates_main_threads() {
        let unique = SystemTime::now()
            .duration_since(UNIX_EPOCH)
            .expect("time")
            .as_nanos();
        let dir = std::env::temp_dir().join(format!("mbots-mig23-test-{unique}"));
        std::fs::create_dir_all(&dir).expect("create temp dir");
        let db_path = dir.join("mbots.db");

        // Build a genuine B1 v2 database with one minion
        {
            let conn = Connection::open(&db_path).expect("open v2 db");
            conn.execute_batch(
                "CREATE TABLE settings (key TEXT PRIMARY KEY, value TEXT NOT NULL);
                 CREATE TABLE roles (
                     id TEXT PRIMARY KEY, name TEXT NOT NULL, purpose TEXT NOT NULL,
                     instructions TEXT NOT NULL, tone TEXT NOT NULL, builtin INTEGER NOT NULL,
                     sort INTEGER NOT NULL, created_at INTEGER NOT NULL, updated_at INTEGER NOT NULL
                 );
                 CREATE TABLE minions (
                     id TEXT PRIMARY KEY, name TEXT NOT NULL, role_id TEXT NOT NULL REFERENCES roles(id),
                     character_id TEXT NOT NULL, palette_id TEXT NOT NULL, folder TEXT NOT NULL UNIQUE,
                     pinned_at INTEGER, created_at INTEGER NOT NULL, updated_at INTEGER NOT NULL
                 );
                 INSERT INTO roles VALUES ('ceo', 'CEO', 'Focus', 'Lead', 'accent', 1, 1, 1000, 1000);
                 INSERT INTO minions VALUES ('m1', 'Cobalt', 'ceo', 'cobalt', 'indigo', 'cobalt', NULL, 2000, 2000);
                 PRAGMA user_version = 2;",
            )
            .expect("seed v2 schema");
        }

        {
            let db = Database::open(&db_path).expect("upgrade v2 -> latest");
            assert_eq!(db.schema_version().expect("version"), LATEST_SCHEMA_VERSION);
            let minions = db.list_minions().expect("list minions");
            assert_eq!(minions.len(), 1);
            assert_eq!(minions[0].permission_level, "full");
            assert_eq!(minions[0].provider_id, None);

            let threads = db.list_threads("m1").expect("list threads");
            assert_eq!(threads.len(), 1);
            assert!(threads[0].is_main);
            assert_eq!(threads[0].title, "Main chat");
        }

        let _ = std::fs::remove_dir_all(&dir);
    }

    #[test]
    fn thread_crud_and_paginated_messages() {
        let db = Database::open_in_memory().expect("open db");
        let minion = db
            .hire_transaction(|tx| tx.insert_minion("Bramble", "ceo", "bramble", "amber", "bramble", 1000, None, None, None))
            .expect("insert minion");
        let threads = db.list_threads(&minion.id).expect("list threads");
        assert_eq!(threads.len(), 1);
        let main_id = threads[0].id.clone();

        // Main chat cannot be deleted or renamed
        assert!(db.delete_thread(&main_id).is_err());
        assert!(db.rename_thread(&main_id, "Other").is_err());

        // Side thread lifecycle
        let side = db.create_thread(&minion.id, "Q4 Planning").expect("create side");
        assert!(!side.is_main);
        let renamed = db.rename_thread(&side.id, "Q4 Budget").expect("rename side");
        assert_eq!(renamed.title, "Q4 Budget");

        // Insert 5 messages and paginate by 2
        for i in 1..=5 {
            Database::insert_message(
                &db.lock_conn().unwrap(),
                &main_id,
                "user",
                &format!("Message {i}"),
                "completed",
                None,
                None,
            )
            .expect("insert message");
        }
        let page1 = db.list_messages(&main_id, 2, None).expect("page 1");
        assert_eq!(page1.messages.len(), 2);
        assert_eq!(page1.messages[0].content, "Message 4");
        assert_eq!(page1.messages[1].content, "Message 5");
        assert!(page1.has_more);

        let page2 = db
            .list_messages(&main_id, 2, page1.next_before_id.as_deref())
            .expect("page 2");
        assert_eq!(page2.messages.len(), 2);
        assert_eq!(page2.messages[0].content, "Message 2");
        assert_eq!(page2.messages[1].content, "Message 3");
        assert!(page2.has_more);

        let page3 = db
            .list_messages(&main_id, 2, page2.next_before_id.as_deref())
            .expect("page 3");
        assert_eq!(page3.messages.len(), 1);
        assert_eq!(page3.messages[0].content, "Message 1");
        assert!(!page3.has_more);

        // Minion preview updated from latest message
        let refreshed = db.get_minion(&minion.id).expect("refreshed minion");
        assert_eq!(refreshed.last_message_preview.as_deref(), Some("Message 5"));

        let (_, reply) = db
            .begin_turn(&side.id, "Confidential", "codex", None)
            .unwrap();
        assert_eq!(reply.status, "streaming");
        let after_delete = db.delete_thread(&side.id).expect("delete side");
        assert_eq!(
            after_delete.last_message_preview.as_deref(),
            Some("Message 5")
        );
        assert_eq!(
            db.list_threads(&minion.id)
                .expect("list after delete")
                .len(),
            1
        );
    }

    #[test]
    fn failed_reply_insert_rolls_back_the_whole_turn() {
        let db = Database::open_in_memory().unwrap();
        let minion = db
            .hire_transaction(|tx| tx.insert_minion("Kip", "ceo", "kip", "sky", "kip", 1000, None, None, None))
            .unwrap();
        let main = db.list_threads(&minion.id).unwrap().remove(0);
        db.lock_conn()
            .unwrap()
            .execute_batch(
                "CREATE TRIGGER reject_reply BEFORE INSERT ON messages WHEN NEW.role = 'assistant'
             BEGIN SELECT RAISE(ABORT, 'test failure'); END;",
            )
            .unwrap();
        assert!(db.begin_turn(&main.id, "Hello", "codex", None).is_err());
        assert!(db
            .list_messages(&main.id, 10, None)
            .unwrap()
            .messages
            .is_empty());
        assert!(db
            .get_minion(&minion.id)
            .unwrap()
            .last_message_preview
            .is_none());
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

    #[test]
    fn populated_v3_upgrade_preserves_history_and_serializes_competing_managers() {
        let dir = tempfile::tempdir().unwrap();
        let path = dir.path().join("upgrade.db");
        let db = Database::open(&path).unwrap();
        let a = db
            .hire_transaction(|tx| {
                tx.insert_minion("Ada", "ceo", "cobalt", "indigo", "ada", 1, None, None, None)
            })
            .unwrap();
        let b = db
            .hire_transaction(|tx| {
                tx.insert_minion("Bo", "cfo", "mochi", "mint", "bo", 2, None, None, None)
            })
            .unwrap();
        let thread = db.list_threads(&a.id).unwrap().remove(0);
        db.begin_turn(&thread.id, "Preserve me", "codex", None)
            .unwrap();
        let before = db.get_minion(&a.id).unwrap();
        {
            let conn = db.lock_conn().unwrap();
            drop_v13_columns(&conn);
            conn.execute_batch(
                "DROP TABLE delegations; DROP TABLE channel_members; DROP TABLE channel_messages;
             DROP TABLE channels; DROP INDEX idx_minions_manager_id;
             ALTER TABLE minions DROP COLUMN reasoning_effort;
             ALTER TABLE minions DROP COLUMN manager_id; PRAGMA user_version = 3;",
            )
            .unwrap();
        }
        drop(db);
        let (one, two) = std::thread::scope(|scope| {
            let other = scope.spawn(|| Database::open(&path).unwrap());
            (Database::open(&path).unwrap(), other.join().unwrap())
        });
        assert_eq!(one.schema_version().unwrap(), LATEST_SCHEMA_VERSION);
        assert_eq!(one.get_minion(&a.id).unwrap(), before);
        assert_eq!(
            one.list_messages(&thread.id, 10, None).unwrap().messages[0].content,
            "Preserve me"
        );
        let barrier = std::sync::Barrier::new(2);
        std::thread::scope(|scope| {
            let left = scope.spawn(|| {
                barrier.wait();
                one.set_minion_manager(&a.id, Some(&b.id))
            });
            barrier.wait();
            let right = two.set_minion_manager(&b.id, Some(&a.id));
            let left = left.join().unwrap();
            assert_ne!(left.is_ok(), right.is_ok());
            assert!(left.err().or(right.err()).unwrap().contains("circular"));
        });
        one.set_minion_manager(&b.id, None).unwrap();
        one.set_minion_manager(&a.id, Some(&b.id)).unwrap();
        one.auto_organize_team().unwrap();
        assert_eq!(one.get_minion(&a.id).unwrap().manager_id, Some(b.id));
    }

    #[test]
    fn org_chart_cycles_delegations_and_channels() {
        let db = Database::open_in_memory().expect("open db");
        assert_eq!(db.schema_version().expect("version"), LATEST_SCHEMA_VERSION);

        let ceo = db
            .hire_transaction(|tx| {
                tx.insert_minion("Cobalt", "ceo", "cobalt", "indigo", "cobalt", 1000, None, None, None)
            })
            .expect("ceo");
        let cfo = db
            .hire_transaction(|tx| {
                tx.insert_minion("Mochi", "cfo", "mochi", "mint", "mochi", 1001, None, None, None)
            })
            .expect("cfo");
        let sales = db
            .hire_transaction(|tx| {
                tx.insert_minion("Bramble", "sales", "bramble", "amber", "bramble", 1002, None, None, None)
            })
            .expect("sales");

        // Self-reporting and cycles are rejected cleanly
        assert!(db.set_minion_manager(&ceo.id, Some(&ceo.id)).is_err());
        let cfo = db
            .set_minion_manager(&cfo.id, Some(&ceo.id))
            .expect("cfo reports to ceo");
        assert_eq!(cfo.manager_id.as_deref(), Some(ceo.id.as_str()));
        let sales = db
            .set_minion_manager(&sales.id, Some(&cfo.id))
            .expect("sales reports to cfo");
        assert_eq!(sales.manager_id.as_deref(), Some(cfo.id.as_str()));
        // Transitive cycle ceo -> sales -> cfo -> ceo must fail
        assert!(db.set_minion_manager(&ceo.id, Some(&sales.id)).is_err());

        // Deleting a manager clears direct reports' manager_id via ON DELETE SET NULL
        db.delete_minion(&cfo.id).expect("delete cfo");
        let sales_after = db.get_minion(&sales.id).expect("reload sales");
        assert!(sales_after.manager_id.is_none());

        // Auto-organize connects unassigned minions under CEO
        let organized = db.auto_organize_team().expect("auto organize");
        let sales_org = organized.iter().find(|m| m.id == sales.id).unwrap();
        assert_eq!(sales_org.manager_id.as_deref(), Some(ceo.id.as_str()));
        assert_eq!(db.list_direct_reports(&ceo.id).expect("reports").len(), 1);

        // Delegations persist linked to parent message
        let ceo_thread = db.list_threads(&ceo.id).unwrap().remove(0);
        let (_, parent_msg) = db
            .begin_turn(&ceo_thread.id, "Plan launch", "codex", None)
            .expect("begin turn");
        let del = db
            .create_delegation(
                &ceo_thread.id,
                &parent_msg.id,
                &ceo.id,
                &sales_after,
                "Sales Executive",
                "Draft outreach plan",
                1,
                Some("codex"),
                None,
            )
            .expect("create delegation");
        let done_del = db
            .update_delegation(&del.id, "completed", "3 outreach touches", None, Some("codex"), None, None)
            .expect("complete delegation");
        assert_eq!(done_del.status, "completed");
        assert_eq!(
            db.list_thread_delegations(&ceo_thread.id, std::slice::from_ref(&parent_msg.id))
                .expect("list dels")
                .len(),
            1
        );

        // Channels CRUD, pagination, and minion deletion snapshot preservation
        let ch = db
            .create_channel("Team HQ", "Weekly leadership sync", &[ceo.id.clone(), sales.id.clone()])
            .expect("create channel");
        assert_eq!(ch.member_ids.len(), 2);
        let _u1 = db.insert_channel_user_message(&ch.id, "@Cobalt check in").expect("user msg");
        let m1 = db
            .begin_channel_minion_message(&ch.id, &ceo, "CEO", None, Some("codex"), None)
            .expect("minion msg");
        let m1 = db
            .finalize_channel_message(&m1.id, "Looks good, @Bramble over to you.", None, &[], "completed", Some("codex"), None, None)
            .expect("finalize");
        let m2 = db
            .begin_channel_minion_message(
                &ch.id,
                &sales_after,
                "Sales Executive",
                Some((&ceo.id, &ceo.name)),
                Some("codex"),
                None,
            )
            .expect("handoff msg");
        db.finalize_channel_message(&m2.id, "On it!", None, &[], "completed", Some("codex"), None, None)
            .expect("finalize handoff");

        let page1 = db.list_channel_messages(&ch.id, 2, None).expect("page 1");
        assert_eq!(page1.messages.len(), 2);
        assert!(page1.has_more);
        assert_eq!(page1.messages[1].handoff_from_name.as_deref(), Some("Cobalt"));
        let page2 = db
            .list_channel_messages(&ch.id, 2, page1.next_before_id.as_deref())
            .expect("page 2");
        assert_eq!(page2.messages.len(), 1);
        assert!(!page2.has_more);
        assert_eq!(m1.sender_name, "Cobalt");
        db.begin_channel_minion_message(&ch.id, &ceo, "CEO", None, None, None)
            .unwrap();
        db.create_delegation(
            &ceo_thread.id,
            &parent_msg.id,
            &ceo.id,
            &sales_after,
            "Sales",
            "Review",
            1,
            None,
            None,
        )
        .unwrap();
        db.mark_interrupted_streams_stopped().unwrap();
        let records = db
            .list_thread_delegations(&ceo_thread.id, &[parent_msg.id])
            .unwrap();
        assert_eq!(records[0].status, "completed");
        assert_eq!(records[1].status, "stopped");
        db.delete_minion(&ceo.id).unwrap();
        let history = db.list_channel_messages(&ch.id, 10, None).unwrap().messages;
        assert_eq!(history[3].status, "stopped");
        assert_eq!(history[2].handoff_from_name.as_deref(), Some("Cobalt"));
        assert_eq!(history[1].sender_minion_id, None);
        assert_eq!(db.get_channel(&ch.id).unwrap().member_ids, vec![sales.id]);
        db.delete_channel(&ch.id).unwrap();
        assert!(db.list_channels().unwrap().is_empty());
        assert_eq!(
            db.lock_conn()
                .unwrap()
                .query_row("SELECT count(*) FROM channel_messages", [], |r| r
                    .get::<_, i64>(0))
                .unwrap(),
            0
        );
    }

    #[test]
    fn connected_apps_permissions_approvals_and_v4_to_v5_migration() {
        let dir = tempfile::tempdir().unwrap();
        let path = dir.path().join("v4-upgrade.db");
        let db = Database::open(&path).unwrap();
        let minion = db
            .hire_transaction(|tx| {
                tx.insert_minion("Bramble", "sales", "bramble", "mint", "bramble", 100, None, None, None)
            })
            .unwrap();
        // Roll back to v4 schema and reopen to verify v4 -> v5 migration preserves data
        {
            let conn = db.lock_conn().unwrap();
            drop_v13_columns(&conn);
            conn.execute_batch(
                "DROP TABLE action_approvals;
                 DROP TABLE minion_app_permissions;
                 DROP TABLE connected_apps;
                 ALTER TABLE minions DROP COLUMN reasoning_effort;
                 PRAGMA user_version = 4;",
            )
            .unwrap();
        }
        drop(db);

        let db = Database::open(&path).unwrap();
        assert_eq!(db.schema_version().unwrap(), LATEST_SCHEMA_VERSION);
        assert_eq!(db.get_minion(&minion.id).unwrap().name, "Bramble");

        let app = db
            .create_connected_app(
                "mcp_http",
                "gmail",
                "Gmail",
                "email",
                "mail",
                "connected",
                r#"{"url":"https://example.com/mcp"}"#,
                &[],
                Some(1234),
                None,
            )
            .unwrap();
        let perm = db
            .set_minion_app_permission(&minion.id, &app.id, "read_only")
            .unwrap()
            .unwrap();
        assert_eq!(perm.access_mode, "read_only");
        let perm2 = db
            .set_minion_app_permission(&minion.id, &app.id, "ask_to_act")
            .unwrap()
            .unwrap();
        assert_eq!(perm2.access_mode, "ask_to_act");

        let thread = db.list_threads(&minion.id).unwrap().remove(0);
        let card = db
            .create_action_approval(&NewActionApproval {
                thread_id: Some(thread.id.clone()),
                channel_id: None,
                message_id: None,
                minion_id: Some(minion.id.clone()),
                minion_name: "Bramble".into(),
                minion_role_name: "Sales Executive".into(),
                minion_character_id: "bramble".into(),
                minion_palette_id: "mint".into(),
                app_id: Some(app.id.clone()),
                app_name: "Gmail".into(),
                app_icon_key: "mail".into(),
                tool_name: "gmail_send_email".into(),
                action_title: "Send Email".into(),
                risk_level: "send".into(),
                summary_fields: vec![ApprovalSummaryField {
                    label: "To".into(),
                    value: "sarah@acme.co".into(),
                }],
                arguments_json: r#"{"to":"sarah@acme.co"}"#.into(),
            })
            .unwrap();
        assert_eq!(card.status, "pending");
        assert_eq!(db.list_pending_approvals().unwrap().len(), 1);

        // App restart recovery marks pending approvals cancelled
        db.mark_interrupted_streams_stopped().unwrap();
        assert!(db.list_pending_approvals().unwrap().is_empty());
        assert_eq!(db.get_action_approval(&card.id).unwrap().status, "cancelled");

        // Deleting app cascades permissions but preserves approval audit history
        db.delete_connected_app(&app.id).unwrap();
        assert!(db.list_minion_app_permissions(&minion.id).unwrap().is_empty());
        assert_eq!(db.list_thread_approvals(&thread.id).unwrap().len(), 1);
    }

    #[test]
    fn scrubs_all_private_step_metadata() {
        for selector in [
            "#cardNumber",
            "input[name=cc-csc]",
            "#oneTimeCode",
            "#security_code",
            "#pin",
            "#password",
        ] {
            let raw = BrowserWorkflowStep {
                id: "step".into(),
                kind: "select".into(),
                label: "Choose private-example".into(),
                value: Some("private-example".into()),
                target_name: Some("private-example".into()),
                selector: Some(selector.into()),
                role: None,
                key: None,
                url: None,
                sensitive: false,
            };
            let clean = scrub_workflow_step(&raw).unwrap();
            assert!(clean.sensitive);
            assert!(!serde_json::to_string(&clean)
                .unwrap()
                .contains("private-example"));
        }
    }

    #[test]
    fn migration_6_browser_settings_workflows_and_password_scrubbing() {
        let dir = tempfile::tempdir().unwrap();
        let path = dir.path().join("mbots-v6.db");
        let db = Database::open(&path).unwrap();
        let minion = db
            .hire_transaction(|tx| {
                tx.insert_minion("Bramble", "sales", "bramble", "mint", "bramble", 100, None, None, None)
            })
            .unwrap();
        // Simulate upgrading an existing v5 database
        {
            let conn = db.lock_conn().unwrap();
            drop_v13_columns(&conn);
            conn.execute_batch(
                "DROP TABLE browser_workflows;
                 DROP TABLE minion_browser_settings;
                 ALTER TABLE minions DROP COLUMN reasoning_effort;
                 PRAGMA user_version = 5;",
            )
            .unwrap();
        }
        drop(db);

        let db = Database::open(&path).unwrap();
        assert_eq!(db.schema_version().unwrap(), LATEST_SCHEMA_VERSION);
        assert_eq!(db.get_minion(&minion.id).unwrap().name, "Bramble");

        // Defaults to Off & visible window
        let def = db.get_minion_browser_settings(&minion.id).unwrap();
        assert_eq!(def.access_mode, "off");
        assert!(!def.headless);
        assert!(!db.browser_access_active(&minion.id, false).unwrap());

        let ro = db
            .set_minion_browser_settings(&minion.id, "read_only", true, "portal.example.com")
            .unwrap();
        assert_eq!(ro.access_mode, "read_only");
        assert!(ro.headless);
        assert_eq!(ro.start_url, "https://portal.example.com");
        assert!(db.browser_access_active(&minion.id, false).unwrap());
        assert!(!db.browser_access_active(&minion.id, true).unwrap());

        let inter = db
            .set_minion_browser_settings(&minion.id, "interactive", false, "https://portal.example.com")
            .unwrap();
        assert_eq!(inter.access_mode, "interactive");
        assert!(db.browser_access_active(&minion.id, true).unwrap());

        // Saving a Show Me workflow strips any password or CVV values automatically
        let wf = db
            .create_browser_workflow(
                &minion.id,
                "Check weekly supplier orders",
                "Opens the supplier portal and filters pending orders",
                "https://portal.example.com/orders",
                &[
                    BrowserWorkflowStep {
                        id: "s1".into(),
                        kind: "navigate".into(),
                        label: "Go to portal.example.com/orders".into(),
                        url: Some("https://portal.example.com/orders".into()),
                        selector: None,
                        role: None,
                        target_name: None,
                        value: None,
                        key: None,
                        sensitive: false,
                    },
                    BrowserWorkflowStep {
                        id: "s2".into(),
                        kind: "fill".into(),
                        label: "Type password".into(),
                        url: None,
                        selector: Some("#portal-password".into()),
                        role: Some("textbox".into()),
                        target_name: Some("Portal Password".into()),
                        value: Some("SuperSecretPassword123!".into()),
                        key: None,
                        sensitive: false,
                    },
                    BrowserWorkflowStep {
                        id: "s3".into(),
                        kind: "fill".into(),
                        label: "Filter orders".into(),
                        url: None,
                        selector: Some("#filter".into()),
                        role: Some("textbox".into()),
                        target_name: Some("Status Filter".into()),
                        value: Some("Pending".into()),
                        key: None,
                        sensitive: false,
                    },
                ],
            )
            .unwrap();
        assert_eq!(wf.steps.len(), 3);
        assert!(wf.steps[1].sensitive);
        assert_eq!(wf.steps[1].value, None);
        assert!(!wf.steps[1].label.contains("SuperSecretPassword123!"));
        assert_eq!(wf.steps[2].value.as_deref(), Some("Pending"));

        // Simulate a v6 recording that copied a card value into its metadata.
        let mut legacy = wf.steps.clone();
        legacy[1].sensitive = false;
        legacy[1].selector = Some("#cardNumber".into());
        legacy[1].label = "Type private-example".into();
        legacy[1].target_name = Some("private-example".into());
        legacy[1].value = Some("private-example".into());
        {
            let conn = db.lock_conn().unwrap();
            conn.execute(
                "UPDATE browser_workflows SET steps_json=?1 WHERE id=?2",
                params![serde_json::to_string(&legacy).unwrap(), wf.id],
            )
            .unwrap();
            drop_v13_columns(&conn);
            conn.execute_batch(
                "ALTER TABLE minions DROP COLUMN reasoning_effort; PRAGMA user_version=6;",
            )
            .unwrap();
        }
        drop(db);
        let db = Database::open(&path).unwrap();
        let raw: String = db
            .lock_conn()
            .unwrap()
            .query_row(
                "SELECT steps_json FROM browser_workflows WHERE id=?1",
                [&wf.id],
                |row| row.get(0),
            )
            .unwrap();
        assert!(!raw.contains("private-example"));
        assert!(raw.contains("Pending"));

        // Atomic browser approval claiming works only while interactive
        let thread = db.list_threads(&minion.id).unwrap().remove(0);
        let card = db
            .create_action_approval(&NewActionApproval {
                thread_id: Some(thread.id.clone()),
                channel_id: None,
                message_id: None,
                minion_id: Some(minion.id.clone()),
                minion_name: "Bramble".into(),
                minion_role_name: "Sales Executive".into(),
                minion_character_id: "bramble".into(),
                minion_palette_id: "mint".into(),
                app_id: None,
                app_name: "Minion Browser".into(),
                app_icon_key: "globe".into(),
                tool_name: "browser_click".into(),
                action_title: "Click \"Pay Invoice\"".into(),
                risk_level: "money".into(),
                summary_fields: vec![],
                arguments_json: r#"{"ref":"@e4"}"#.into(),
            })
            .unwrap();
        db.update_action_approval_status(&card.id, "approved", None, None, true, false)
            .unwrap();
        db.set_minion_browser_settings(&minion.id, "read_only", false, "")
            .unwrap();
        assert!(db.claim_approved_browser_action(&card.id).is_err());
        db.set_minion_browser_settings(&minion.id, "interactive", false, "")
            .unwrap();
        let claimed = db.claim_approved_browser_action(&card.id).unwrap();
        assert_eq!(claimed.status, "running");
        // Single-use: claiming twice fails
        assert!(db.claim_approved_browser_action(&card.id).is_err());
    }

    #[test]
    fn migration_8_automations_runs_and_backup_models() {
        let dir = tempfile::tempdir().unwrap();
        let path = dir.path().join("mbots-v8.db");
        let db = Database::open(&path).unwrap();
        let minion = db
            .hire_transaction(|tx| {
                tx.insert_minion("Mochi", "cfo", "mochi", "mint", "mochi", 100, None, None, None)
            })
            .unwrap();
        let main = db.list_threads(&minion.id).unwrap().remove(0);
        db.set_minion_browser_settings(&minion.id, "read_only", true, "").unwrap();
        {
            let conn = db.lock_conn().unwrap();
            drop_v13_columns(&conn);
            conn.execute_batch(
                "DROP TABLE automation_runs; DROP TABLE automations;
                 ALTER TABLE minions DROP COLUMN reasoning_effort;
                 ALTER TABLE minions DROP COLUMN backup_model_id;
                 ALTER TABLE minions DROP COLUMN backup_provider_id;
                 PRAGMA user_version = 7;",
            )
            .unwrap();
        }
        drop(db);
        let db = Database::open(&path).unwrap();
        assert_eq!(db.schema_version().unwrap(), LATEST_SCHEMA_VERSION);
        assert_eq!(db.list_threads(&minion.id).unwrap()[0].id, main.id);
        assert!(db.browser_access_active(&minion.id, false).unwrap());
        let updated = db
            .set_minion_backup_provider(&minion.id, Some("opencode"), Some("opencode/big-pickle"))
            .unwrap();
        assert_eq!(updated.backup_provider_id.as_deref(), Some("opencode"));
        assert_eq!(updated.backup_model_id.as_deref(), Some("opencode/big-pickle"));

        let auto = db
            .save_automation(
                &SaveAutomationInput {
                    id: None,
                    minion_id: minion.id.clone(),
                    name: "Morning cash check".into(),
                    prompt: "Summarize cash balance and overdue invoices.".into(),
                    workflow_id: None,
                    schedule_kind: "weekdays".into(),
                    schedule_time: Some("07:30".into()),
                    schedule_days: None,
                    interval_hours: None,
                    enabled: Some(true),
                    catch_up_missed: Some(true),
                    delivery_mode: Some("briefing_and_chat".into()),
                    finish_check: Some(FinishCheckConfig {
                        require_non_empty: true,
                        required_terms: vec!["cash".into(), "invoice".into()],
                        check_instructions: "Include totals and top 3 actions.".into(),
                        max_retries: 1,
                    }),
                },
                Some(now_unix_ms() - 10_000),
            )
            .unwrap();
        assert_eq!(auto.schedule_kind, "weekdays");
        assert_eq!(auto.finish_check.required_terms.len(), 2);

        // Claim due automation atomically -> advances next_run_at so second claim is empty!
        let now = now_unix_ms();
        let first_claim = db
            .claim_due_automations(now, 12 * 3600 * 1000, |_, t| Some(t + 86_400_000))
            .unwrap();
        assert_eq!(first_claim.len(), 1);
        assert_eq!(first_claim[0].1.trigger_kind, "scheduled");
        let second_claim = db
            .claim_due_automations(now, 12 * 3600 * 1000, |_, t| Some(t + 86_400_000))
            .unwrap();
        assert!(second_claim.is_empty());

        let run = &first_claim[0].1;
        assert_eq!(run.status, "running");
        db.set_run_waiting(&run.id, true).unwrap();
        let waiting = db.get_automation(&auto.id).unwrap();
        assert!(db.begin_automation_run(&waiting, "manual").is_err());
        assert!(db.delete_automation(&auto.id).is_err());
        assert!(db.claim_due_automations(now + 86_400_000, 100, |_, _| None).unwrap().is_empty());
        assert_eq!(db.acknowledge_briefing_runs(None).unwrap(), 0);
        db.mark_interrupted_streams_stopped().unwrap();
        assert_eq!(db.get_automation(&auto.id).unwrap().last_status.as_deref(), Some("stopped"));
        assert_eq!(db.set_run_waiting(&run.id, true).unwrap().status, "stopped");
        assert_eq!(db.acknowledge_briefing_runs(Some(&[])).unwrap(), 0);
        let runs = db.list_automation_runs(Some(&auto.id), 10).unwrap();
        assert_eq!(runs[0].status, "stopped");
        let acked = db.acknowledge_briefing_runs(None).unwrap();
        assert_eq!(acked, 1);
        for (lag, catch_up, expected) in [
            (43_200_001, true, false), (43_200_000, true, true), (360_000, false, false),
        ] {
            db.lock_conn().unwrap().execute(
                "UPDATE automations SET next_run_at = ?1, catch_up_missed = ?2",
                params![now - lag, catch_up]).unwrap();
            let claimed = db.claim_due_automations(now, 43_200_000, |_, t| Some(t + 100)).unwrap();
            assert_eq!(claimed.len(), usize::from(expected));
            if expected {
                assert_eq!(claimed[0].1.trigger_kind, "catch_up");
                db.mark_interrupted_streams_stopped().unwrap();
            }
            assert!(db.claim_due_automations(now, 43_200_000, |_, _| None).unwrap().is_empty());
        }
        db.lock_conn().unwrap().execute("UPDATE automations SET next_run_at = 1", []).unwrap();
        let due = db.get_automation(&auto.id).unwrap();
        let manual = db.begin_automation_run(&due, "manual").unwrap();
        assert!(db.begin_automation_run(&due, "manual").is_err());
        assert!(db.get_automation(&auto.id).unwrap().next_run_at.unwrap() > now);
        db.set_run_waiting(&manual.id, true).unwrap();
        assert_eq!(db.set_run_waiting(&manual.id, false).unwrap().status, "running");
        db.mark_interrupted_streams_stopped().unwrap();
        db.set_automation_enabled(&auto.id, false).unwrap();
        assert!(db.begin_automation_run(&due, "manual").is_err());
        db.delete_automation(&auto.id).unwrap();
        assert!(db.list_automation_runs(Some(&auto.id), 10).unwrap().is_empty());
    }

    #[test]
    fn migration_8_to_9_preserves_data_and_supports_multi_account_crud() {
        let dir = tempfile::tempdir().unwrap();
        let path = dir.path().join("mbots-v8-upgrade.db");
        let backup_path = dir.path().join("mbots-v8-backup.db");

        // Build a populated schema-8 database, take a recoverable backup copy, then upgrade to schema 9.
        let db = Database::open(&path).unwrap();
        db.set_setting("default_provider", "codex").unwrap();
        db.set_setting("default_model:codex", "gpt-5.4").unwrap();
        db.set_setting("backup_provider", "opencode").unwrap();
        db.set_setting("backup_model:opencode", "opencode/big-pickle")
            .unwrap();
        let minion = db
            .hire_transaction(|tx| {
                tx.insert_minion(
                    "Vesper",
                    "cfo",
                    "vesper",
                    "slate",
                    "vesper",
                    500,
                    Some("claude"),
                    Some("sonnet"),
                    Some("ask"),
                )
            })
            .unwrap();
        db.set_minion_backup_provider(&minion.id, Some("opencode"), Some("opencode/big-pickle"))
            .unwrap();
        let thread = db.list_threads(&minion.id).unwrap().remove(0);
        db.begin_turn(&thread.id, "Check cash runway", "claude", Some("sonnet"))
            .unwrap();
        db.update_thread_session(&thread.id, Some("claude"), Some("sess-legacy-1"))
            .unwrap();

        // Downgrade DB explicitly to clean schema 8 state (simulating real B7 production DB).
        {
            let conn = db.lock_conn().unwrap();
            drop_v13_columns(&conn);
            conn.execute_batch(
                "PRAGMA foreign_keys = OFF;
                 DROP TABLE IF EXISTS usage_budget_alerts;
                 DROP TABLE IF EXISTS usage_budgets;
                 DROP TABLE IF EXISTS provider_quota_snapshots;
                 DROP TABLE IF EXISTS provider_history_access;
                 DROP TABLE IF EXISTS usage_records;
                 DROP INDEX IF EXISTS idx_minions_provider_account;
                 DROP INDEX IF EXISTS idx_minions_backup_provider_account;
                 ALTER TABLE threads DROP COLUMN cli_account_id;
                 ALTER TABLE minions DROP COLUMN reasoning_effort;
                 ALTER TABLE minions DROP COLUMN backup_provider_account_id;
                 ALTER TABLE minions DROP COLUMN provider_account_id;
                 DROP TABLE provider_accounts;
                 DELETE FROM settings WHERE key IN ('default_provider_account_id', 'backup_provider_account_id');
                 PRAGMA user_version = 8;
                 PRAGMA foreign_keys = ON;",
            )
            .unwrap();
        }
        drop(db);

        // Create recoverable backup before running Migration 9.
        std::fs::copy(&path, &backup_path).unwrap();
        assert!(backup_path.exists());

        // Reopen -> runs Migration 9 (and any subsequent migrations) automatically.
        let db = Database::open(&path).unwrap();
        assert_eq!(db.schema_version().unwrap(), LATEST_SCHEMA_VERSION);

        let accounts = db.list_provider_accounts(Some(LOCAL_COMPUTER_ID)).unwrap();
        assert_eq!(accounts.len(), 4);
        assert!(accounts
            .iter()
            .all(|a| a.profile_kind == "system" && a.enabled));
        let sys_codex = db.get_provider_account("sys-codex").unwrap();
        assert_eq!(sys_codex.default_model.as_deref(), Some("gpt-5.4"));

        // Existing settings, minion provider/backup, threads, and messages migrated losslessly.
        assert_eq!(
            db.get_setting("default_provider_account_id")
                .unwrap()
                .as_deref(),
            Some("sys-codex")
        );
        assert_eq!(
            db.get_setting("backup_provider_account_id")
                .unwrap()
                .as_deref(),
            Some("sys-opencode")
        );
        let migrated_minion = db.get_minion(&minion.id).unwrap();
        assert_eq!(migrated_minion.provider_id.as_deref(), Some("claude"));
        assert_eq!(
            migrated_minion.provider_account_id.as_deref(),
            Some("sys-claude")
        );
        assert_eq!(migrated_minion.model_id.as_deref(), Some("sonnet"));
        assert_eq!(
            migrated_minion.backup_provider_account_id.as_deref(),
            Some("sys-opencode")
        );
        let migrated_thread = db.get_thread(&thread.id).unwrap();
        assert_eq!(
            migrated_thread.cli_account_id.as_deref(),
            Some("sys-claude")
        );
        assert_eq!(
            migrated_thread.cli_session_id.as_deref(),
            Some("sess-legacy-1")
        );
        let page = db.list_messages(&thread.id, 10, None).unwrap();
        assert_eq!(page.messages.len(), 2);

        // Multi-account CRUD: create isolated account, rename, configure, disable, delete.
        let work = db
            .create_provider_account(
                LOCAL_COMPUTER_ID,
                "codex",
                "Codex · Work",
                Some("gpt-5.4-mini"),
                None,
            )
            .unwrap();
        assert_eq!(work.profile_kind, "isolated");
        assert!(work
            .profile_slug
            .as_deref()
            .unwrap()
            .starts_with("codex-work-"));

        // Duplicate name rejected (case-insensitive).
        assert!(db
            .create_provider_account(LOCAL_COMPUTER_ID, "codex", "codex · work", None, None)
            .is_err());

        // Unsafe binary overrides rejected.
        assert!(validate_optional_binary_override(Some("relative/codex")).is_err());
        assert!(validate_optional_binary_override(Some("/usr/bin/../bin/codex")).is_err());
        assert!(validate_optional_binary_override(Some("/usr/bin/codex;rm -rf /")).is_err());

        // Assign isolated account to minion and bind thread session to it.
        let assigned = db
            .set_minion_provider_account(&minion.id, Some(&work.id), Some("gpt-5.4-mini"), None)
            .unwrap();
        let switched = db.get_thread(&thread.id).unwrap();
        assert!(switched.cli_session_id.is_none());
        assert!(switched.cli_account_id.is_none());
        assert_eq!(
            db.list_messages(&thread.id, 10, None)
                .unwrap()
                .messages
                .len(),
            2
        );
        assert_eq!(assigned.provider_id.as_deref(), Some("codex"));
        assert_eq!(
            assigned.provider_account_id.as_deref(),
            Some(work.id.as_str())
        );
        db.update_thread_account_session(
            &thread.id,
            Some("codex"),
            Some(&work.id),
            Some("sess-work-99"),
        )
        .unwrap();
        assert_eq!(
            db.list_minions_using_account(&work.id).unwrap(),
            vec![(minion.id.clone(), "Vesper".to_string())]
        );

        // Set as global default & backup.
        db.set_default_provider_account(&work.id).unwrap();
        assert_eq!(
            db.get_setting("default_provider_account_id")
                .unwrap()
                .as_deref(),
            Some(work.id.as_str())
        );

        // Built-in system account cannot be deleted.
        assert!(db.delete_provider_account("sys-codex").is_err());

        // Disable prevents assigning to a bot.
        let disabled = db.set_provider_account_enabled(&work.id, false).unwrap();
        assert!(!disabled.enabled);
        assert!(db
            .set_minion_provider_account(&minion.id, Some(&work.id), None, None)
            .is_err());

        // A failed filesystem cleanup must not unlink the account or its bots.
        let before_cleanup = db.get_minion(&minion.id).unwrap().provider_account_id;
        let blocked = db.delete_provider_account_with_cleanup(&work.id, |_| {
            Err("Profile is locked".to_string())
        });
        assert_eq!(blocked.unwrap_err(), "Profile is locked");
        assert_eq!(
            db.get_minion(&minion.id).unwrap().provider_account_id,
            before_cleanup
        );
        assert_eq!(db.get_provider_account(&work.id).unwrap().id, work.id);

        // Deleting isolated account unlinks minions, clears its thread sessions, and falls back default.
        let deleted = db.delete_provider_account(&work.id).unwrap();
        assert_eq!(deleted.id, work.id);
        let after_del = db.get_minion(&minion.id).unwrap();
        assert_eq!(after_del.provider_account_id, None);
        assert_eq!(after_del.provider_id, None);
        assert_eq!(after_del.model_id, None);
        let thread_after = db.get_thread(&thread.id).unwrap();
        assert_eq!(thread_after.cli_account_id, None);
        assert_eq!(thread_after.cli_session_id, None);
        assert_eq!(
            db.get_setting("default_provider_account_id")
                .unwrap()
                .as_deref(),
            Some("sys-codex")
        );

        // Verify backup copy opens & upgrades cleanly as well (recoverable backup check).
        let backup_db = Database::open(&backup_path).unwrap();
        assert_eq!(backup_db.schema_version().unwrap(), LATEST_SCHEMA_VERSION);
        assert_eq!(backup_db.get_minion(&minion.id).unwrap().name, "Vesper");
    }

    #[test]
    fn migration_9_to_10_usage_records_overlap_dedup_and_clean_delete() {
        let dir = tempfile::tempdir().unwrap();
        let path = dir.path().join("mbots-v9-upgrade.db");
        let backup_path = dir.path().join("mbots-v9-backup.db");

        // Build a populated schema-9 DB, downgrade explicitly to 9, back it up, then upgrade to 10.
        let db = Database::open(&path).unwrap();
        let work = db
            .create_provider_account(LOCAL_COMPUTER_ID, "codex", "Codex · Work", Some("gpt-5"), None)
            .unwrap();
        let minion = db
            .hire_transaction(|tx| {
                tx.insert_minion(
                    "Bramble",
                    "sales",
                    "bramble",
                    "sky",
                    "bramble",
                    100,
                    Some("codex"),
                    Some("gpt-5"),
                    Some("full"),
                )
            })
            .unwrap();
        db.set_minion_provider_account(&minion.id, Some(&work.id), Some("gpt-5"), None)
            .unwrap();

        {
            let conn = db.lock_conn().unwrap();
            drop_v13_columns(&conn);
            conn.execute_batch(
                "PRAGMA foreign_keys = OFF;
                 DROP TABLE IF EXISTS usage_budget_alerts;
                 DROP TABLE IF EXISTS usage_budgets;
                 DROP TABLE IF EXISTS provider_quota_snapshots;
                 DROP TABLE IF EXISTS provider_history_access;
                 DROP TABLE IF EXISTS usage_records;
                 ALTER TABLE minions DROP COLUMN reasoning_effort;
                 PRAGMA user_version = 9;
                 PRAGMA foreign_keys = ON;",
            )
            .unwrap();
        }
        drop(db);
        std::fs::copy(&path, &backup_path).unwrap();

        let db = Database::open(&path).unwrap();
        assert_eq!(db.schema_version().unwrap(), LATEST_SCHEMA_VERSION);
        assert_eq!(db.get_minion(&minion.id).unwrap().provider_account_id.as_deref(), Some(work.id.as_str()));

        // All accounts start with outside history access OFF by default.
        let access_list = db.list_provider_history_access(Some(LOCAL_COMPUTER_ID)).unwrap();
        assert_eq!(access_list.len(), 5);
        assert!(access_list.iter().all(|a| !a.enabled && a.imported_record_count == 0));

        // Record M Bots attempts: chat, failed schedule attempt, and backup failover retry.
        let mbots_chat = db
            .insert_usage_record(&NewUsageRecord {
                source: "mbots".into(),
                dedup_key: None,
                computer_id: LOCAL_COMPUTER_ID.into(),
                provider_id: "codex".into(),
                account_id: Some(work.id.clone()),
                account_name_snapshot: work.name.clone(),
                model_id: Some("gpt-5".into()),
                attempt_kind: "chat".into(),
                attempt_number: 1,
                status: "completed".into(),
                minion_id: Some(minion.id.clone()),
                minion_name_snapshot: Some(minion.name.clone()),
                thread_id: Some("thr-1".into()),
                channel_id: None,
                automation_run_id: None,
                external_session_id: Some("codex-sess-mbots-1".into()),
                uncached_input_tokens: Some(400),
                cache_read_tokens: Some(1200),
                cache_write_tokens: Some(0),
                output_tokens: Some(180),
                reasoning_tokens: Some(40),
                usage_coverage: "measured".into(),
                estimated_cost_usd: Some(0.0024),
                estimated_cache_savings_usd: Some(0.0011),
                reported_cost_usd: None,
                pricing_version: Some("2026-12-v1".into()),
                started_at: 1_000,
                completed_at: Some(2_500),
                duration_ms: Some(1_500),
                selection_mode: None,
                selection_reason: None,
                fallback_state: None,
            })
            .unwrap();
        assert_eq!(mbots_chat.source, "mbots");

        db.insert_usage_record(&NewUsageRecord {
            source: "mbots".into(),
            dedup_key: None,
            computer_id: LOCAL_COMPUTER_ID.into(),
            provider_id: "codex".into(),
            account_id: Some(work.id.clone()),
            account_name_snapshot: work.name.clone(),
            model_id: Some("gpt-5".into()),
            attempt_kind: "schedule".into(),
            attempt_number: 1,
            status: "error".into(),
            minion_id: Some(minion.id.clone()),
            minion_name_snapshot: Some(minion.name.clone()),
            thread_id: None,
            channel_id: None,
            automation_run_id: Some("run-1".into()),
            external_session_id: None,
            uncached_input_tokens: None,
            cache_read_tokens: None,
            cache_write_tokens: None,
            output_tokens: None,
            reasoning_tokens: None,
            usage_coverage: "unknown".into(),
            estimated_cost_usd: None,
            estimated_cache_savings_usd: None,
            reported_cost_usd: None,
            pricing_version: None,
            started_at: 3_000,
            completed_at: Some(3_400),
            duration_ms: Some(400),
            selection_mode: None,
            selection_reason: None,
            fallback_state: None,
        })
        .unwrap();

        db.insert_usage_record(&NewUsageRecord {
            source: "mbots".into(),
            dedup_key: None,
            computer_id: LOCAL_COMPUTER_ID.into(),
            provider_id: "opencode".into(),
            account_id: Some("sys-opencode".into()),
            account_name_snapshot: "OpenCode (System)".into(),
            model_id: Some("opencode/big-pickle".into()),
            attempt_kind: "schedule_failover".into(),
            attempt_number: 2,
            status: "completed".into(),
            minion_id: Some(minion.id.clone()),
            minion_name_snapshot: Some(minion.name.clone()),
            thread_id: None,
            channel_id: None,
            automation_run_id: Some("run-1".into()),
            external_session_id: Some("oc-sess-2".into()),
            uncached_input_tokens: Some(300),
            cache_read_tokens: Some(900),
            cache_write_tokens: Some(0),
            output_tokens: Some(110),
            reasoning_tokens: Some(25),
            usage_coverage: "measured".into(),
            estimated_cost_usd: None,
            estimated_cache_savings_usd: None,
            reported_cost_usd: Some(0.0),
            pricing_version: None,
            started_at: 3_500,
            completed_at: Some(5_000),
            duration_ms: Some(1_500),
            selection_mode: None,
            selection_reason: None,
            fallback_state: None,
        })
        .unwrap();

        // Overlap index returns M Bots external session IDs accurately.
        let sessions = db
            .list_mbots_external_sessions(LOCAL_COMPUTER_ID, &work.id)
            .unwrap();
        assert!(sessions.contains("codex-sess-mbots-1"));

        // Enable history consent and insert an imported record twice -> second is Duplicate.
        let enabled = db.set_provider_history_access(&work.id, true).unwrap();
        assert!(enabled.enabled && enabled.consent_granted_at.is_some());
        let imported_input = NewUsageRecord {
            source: "imported".into(),
            dedup_key: Some(format!("codex:{}:ext-sess-9:1", work.id)),
            computer_id: LOCAL_COMPUTER_ID.into(),
            provider_id: "codex".into(),
            account_id: Some(work.id.clone()),
            account_name_snapshot: work.name.clone(),
            model_id: Some("gpt-5".into()),
            attempt_kind: "outside_cli".into(),
            attempt_number: 1,
            status: "completed".into(),
            minion_id: None,
            minion_name_snapshot: None,
            thread_id: None,
            channel_id: None,
            automation_run_id: None,
            external_session_id: Some("ext-sess-9".into()),
            uncached_input_tokens: Some(500),
            cache_read_tokens: Some(2000),
            cache_write_tokens: Some(0),
            output_tokens: Some(210),
            reasoning_tokens: Some(0),
            usage_coverage: "measured".into(),
            estimated_cost_usd: Some(0.003),
            estimated_cache_savings_usd: Some(0.002),
            reported_cost_usd: None,
            pricing_version: Some("2026-12-v1".into()),
            started_at: 6_000,
            completed_at: Some(6_900),
            duration_ms: Some(900),
            selection_mode: None,
            selection_reason: None,
            fallback_state: None,
        };
        assert!(matches!(
            db.insert_imported_usage_record(&imported_input).unwrap(),
            ImportedInsertOutcome::Inserted(_)
        ));
        assert_eq!(
            db.insert_imported_usage_record(&imported_input).unwrap(),
            ImportedInsertOutcome::Duplicate
        );

        let mbots_totals = db.get_usage_bucket_totals(Some("mbots"), None).unwrap();
        assert_eq!(mbots_totals.record_count, 3);
        assert_eq!(mbots_totals.retry_count, 1);
        assert_eq!(mbots_totals.failover_count, 1);
        assert_eq!(mbots_totals.unknown_count, 1);
        assert_eq!(mbots_totals.measured_count, 2);
        assert_eq!(mbots_totals.uncached_input_tokens, 700);
        assert_eq!(mbots_totals.reported_cost_usd, Some(0.0));

        let imported_totals = db.get_usage_bucket_totals(Some("imported"), None).unwrap();
        assert_eq!(imported_totals.record_count, 1);
        assert_eq!(imported_totals.uncached_input_tokens, 500);

        // Disable access and remove imported data -> M Bots records survive 100% untouched.
        let disabled = db.set_provider_history_access(&work.id, false).unwrap();
        assert!(!disabled.enabled);
        let removed = db.delete_imported_usage_for_account(&work.id).unwrap();
        assert_eq!(removed, 1);
        assert_eq!(
            db.get_usage_bucket_totals(Some("imported"), None)
                .unwrap()
                .record_count,
            0
        );
        assert_eq!(
            db.get_usage_bucket_totals(Some("mbots"), None)
                .unwrap()
                .record_count,
            3
        );

        // Quota snapshots store and replace cleanly.
        let snaps = db
            .replace_provider_quota_snapshots(
                &work.id,
                &[NewQuotaSnapshot {
                    vendor_account_fingerprint: Some("sha256:abc".into()),
                    plan_label: Some("Plus".into()),
                    window_label: "5-hour window".into(),
                    used_percent: Some(42.5),
                    resets_at: Some(1_800_000_000_000),
                    status: "available".into(),
                    note: None,
                    captured_at: 7_000,
                }],
            )
            .unwrap();
        assert_eq!(snaps.len(), 1);
        assert_eq!(
            db.list_provider_quota_snapshots(Some(LOCAL_COMPUTER_ID))
                .unwrap()
                .len(),
            1
        );

        // Deleting the isolated account removes access/quota rows (CASCADE) while keeping M Bots usage history.
        db.delete_provider_account(&work.id).unwrap();
        assert_eq!(
            db.get_usage_bucket_totals(Some("mbots"), None)
                .unwrap()
                .record_count,
            3
        );
        assert!(db
            .list_provider_quota_snapshots(Some(LOCAL_COMPUTER_ID))
            .unwrap()
            .is_empty());

        // Backup copy opens & upgrades cleanly as well.
        let backup_db = Database::open(&backup_path).unwrap();
        assert_eq!(backup_db.schema_version().unwrap(), LATEST_SCHEMA_VERSION);
        assert_eq!(backup_db.get_minion(&minion.id).unwrap().name, "Bramble");
    }

    #[test]
    fn migration_10_to_11_constraints_cascade_concurrent_and_future_version() {
        let dir = tempfile::tempdir().unwrap();
        let path = dir.path().join("mbots-v10-upgrade.db");
        let backup_path = dir.path().join("mbots-v10-backup.db");

        // Build populated DB, downgrade cleanly to schema 10, back it up, then upgrade concurrently.
        let db = Database::open(&path).unwrap();
        let minion = db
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
        db.insert_usage_record(&NewUsageRecord {
            source: "mbots".into(),
            dedup_key: None,
            computer_id: LOCAL_COMPUTER_ID.into(),
            provider_id: "codex".into(),
            account_id: Some("sys-codex".into()),
            account_name_snapshot: "Codex (System)".into(),
            model_id: Some("gpt-5".into()),
            attempt_kind: "chat".into(),
            attempt_number: 1,
            status: "completed".into(),
            minion_id: Some(minion.id.clone()),
            minion_name_snapshot: Some(minion.name.clone()),
            thread_id: Some("thr-10".into()),
            channel_id: None,
            automation_run_id: None,
            external_session_id: Some("sess-10".into()),
            uncached_input_tokens: Some(100),
            cache_read_tokens: Some(0),
            cache_write_tokens: Some(0),
            output_tokens: Some(50),
            reasoning_tokens: Some(0),
            usage_coverage: "measured".into(),
            estimated_cost_usd: Some(1.0),
            estimated_cache_savings_usd: None,
            reported_cost_usd: None,
            pricing_version: Some("2026-12-v1".into()),
            started_at: 10_000,
            completed_at: Some(11_000),
            duration_ms: Some(1_000),
            selection_mode: None,
            selection_reason: None,
            fallback_state: None,
        })
        .unwrap();

        {
            let conn = db.lock_conn().unwrap();
            drop_v13_columns(&conn);
            conn.execute_batch(
                "PRAGMA foreign_keys = OFF;
                 DROP TABLE IF EXISTS usage_budget_alerts;
                 DROP TABLE IF EXISTS usage_budgets;
                 DROP INDEX IF EXISTS idx_usage_records_account_time;
                 DROP INDEX IF EXISTS idx_usage_records_bot_time;
                 DROP INDEX IF EXISTS idx_usage_records_provider_time;
                 DROP INDEX IF EXISTS idx_usage_records_computer_time;
                 DROP INDEX IF EXISTS idx_usage_records_model_time;
                 ALTER TABLE minions DROP COLUMN reasoning_effort;
                 PRAGMA user_version = 10;
                 PRAGMA foreign_keys = ON;",
            )
            .unwrap();
        }
        drop(db);
        std::fs::copy(&path, &backup_path).unwrap();

        // Concurrent opens racing Migration 10 -> LATEST both succeed cleanly.
        let p1 = path.clone();
        let p2 = path.clone();
        let h1 = std::thread::spawn(move || Database::open(&p1).unwrap().schema_version().unwrap());
        let h2 = std::thread::spawn(move || Database::open(&p2).unwrap().schema_version().unwrap());
        assert_eq!(h1.join().unwrap(), LATEST_SCHEMA_VERSION);
        assert_eq!(h2.join().unwrap(), LATEST_SCHEMA_VERSION);

        let db = Database::open(&path).unwrap();
        assert_eq!(db.schema_version().unwrap(), LATEST_SCHEMA_VERSION);
        assert_eq!(db.list_usage_records(None, None, 10).unwrap().len(), 1);

        // Enforce SQLite CHECK & FK constraints directly.
        {
            let conn = db.lock_conn().unwrap();
            // Invalid workspace with non-empty scope_id must fail.
            assert!(conn
                .execute(
                    "INSERT INTO usage_budgets (id, scope_kind, scope_id, source_mode, metric, period, limit_units, warning_percent, enabled, created_at, updated_at)
                     VALUES ('bud-bad-1', 'workspace', 'extra', 'mbots', 'tokens', 'day', 100, 80, 1, 1, 1)",
                    [],
                )
                .is_err());
            // Invalid limit_units = 0 and warning_percent = 101 must fail.
            assert!(conn
                .execute(
                    "INSERT INTO usage_budgets (id, scope_kind, scope_id, source_mode, metric, period, limit_units, warning_percent, enabled, created_at, updated_at)
                     VALUES ('bud-bad-2', 'workspace', '', 'mbots', 'tokens', 'day', 0, 80, 1, 1, 1)",
                    [],
                )
                .is_err());
            assert!(conn
                .execute(
                    "INSERT INTO usage_budgets (id, scope_kind, scope_id, source_mode, metric, period, limit_units, warning_percent, enabled, created_at, updated_at)
                     VALUES ('bud-bad-3', 'workspace', '', 'mbots', 'tokens', 'day', 100, 101, 1, 1, 1)",
                    [],
                )
                .is_err());
            // Orphan alert referencing nonexistent budget must fail FK check.
            assert!(conn
                .execute(
                    "INSERT INTO usage_budget_alerts (id, budget_id, period_key, triggered_at)
                     VALUES ('uba-orphan', 'bud-missing', 'day:2026-12-15', 100)",
                    [],
                )
                .is_err());
            // Valid budget + unique period_key + cascade deletion leaves usage_records intact.
            conn.execute(
                "INSERT INTO usage_budgets (id, scope_kind, scope_id, source_mode, metric, period, limit_units, warning_percent, enabled, created_at, updated_at)
                 VALUES ('bud-ok', 'bot', ?1, 'mbots', 'tokens', 'day', 100, 80, 1, 1, 1)",
                params![minion.id],
            )
            .unwrap();
            conn.execute(
                "INSERT INTO usage_budget_alerts (id, budget_id, period_key, triggered_at)
                 VALUES ('uba-1', 'bud-ok', 'day:2026-12-15', 100)",
                [],
            )
            .unwrap();
            assert!(conn
                .execute(
                    "INSERT INTO usage_budget_alerts (id, budget_id, period_key, triggered_at)
                     VALUES ('uba-2', 'bud-ok', 'day:2026-12-15', 200)",
                    [],
                )
                .is_err());
            conn.execute("DELETE FROM usage_budgets WHERE id = 'bud-ok'", [])
                .unwrap();
            let remaining_alerts: i64 = conn
                .query_row("SELECT COUNT(*) FROM usage_budget_alerts", [], |r| r.get(0))
                .unwrap();
            assert_eq!(remaining_alerts, 0);
            let remaining_usage: i64 = conn
                .query_row("SELECT COUNT(*) FROM usage_records", [], |r| r.get(0))
                .unwrap();
            assert_eq!(remaining_usage, 1);
        }

        // Future schema version is rejected cleanly.
        let future_path = dir.path().join("mbots-v99.db");
        {
            let c = Connection::open(&future_path).unwrap();
            c.execute_batch("PRAGMA user_version = 99;").unwrap();
        }
        assert!(Database::open(&future_path).is_err());

        // Backup copy opens & upgrades cleanly as well.
        let restored = Database::open(&backup_path).unwrap();
        assert_eq!(restored.schema_version().unwrap(), LATEST_SCHEMA_VERSION);
        assert_eq!(restored.list_usage_records(None, None, 10).unwrap().len(), 1);
    }

    #[test]
    fn migration_11_to_12_preserves_primary_choices() {
        let dir = tempfile::tempdir().unwrap();
        let path = dir.path().join("mbots-v11-upgrade.db");
        let backup_path = dir.path().join("mbots-v11-backup.db");

        // Fresh DB migrates cleanly to latest schema version.
        let db = Database::open(&path).unwrap();
        assert_eq!(db.schema_version().unwrap(), LATEST_SCHEMA_VERSION);
        let work = db
            .create_provider_account(
                LOCAL_COMPUTER_ID,
                "codex",
                "Codex Work",
                Some("gpt-5"),
                None,
            )
            .unwrap();
        let personal = db
            .create_provider_account(
                LOCAL_COMPUTER_ID,
                "codex",
                "Codex Personal",
                Some("gpt-5.4-mini"),
                None,
            )
            .unwrap();
        let legacy_bot = db
            .hire_transaction(|tx| {
                tx.insert_minion_with_choice(
                    "Legacy",
                    "sales",
                    "bramble",
                    "sky",
                    "legacy",
                    100,
                    Some(&BotChoice {
                        selection_mode: None,
                        account_id: Some(work.id.clone()),
                        model_id: Some("gpt-5".into()),
                        reasoning_effort: None,
                    }),
                    Some("full"),
                )
            })
            .unwrap();
        assert_eq!(legacy_bot.provider_account_id.as_deref(), Some(work.id.as_str()));
        assert_eq!(legacy_bot.reasoning_effort, None);

        // Seed B.07 usage budget & alert rows before downgrading to schema 11 to prove
        // schema 11 -> 12 migration and post-upgrade saves leave B.07 budget/alert state intact.
        let seeded_budget = db
            .create_usage_budget(
                &crate::usage_dashboard::BudgetInput {
                    scope_kind: "workspace".to_string(),
                    scope_id: String::new(),
                    source_mode: "all".to_string(),
                    metric: "tokens".to_string(),
                    period: "month".to_string(),
                    limit_units: 1000,
                    warning_percent: 80,
                    enabled: true,
                },
                1_765_756_800_000,
            )
            .unwrap();
        {
            let conn = db.lock_conn().unwrap();
            conn.execute(
                "INSERT INTO usage_budget_alerts (id, budget_id, period_key, triggered_at, verified_at, acknowledged_at)
                 VALUES ('alert-v11-1', ?1, '2026-12', 1765756800000, 1765756800000, NULL)",
                params![seeded_budget.id],
            )
            .unwrap();
        }

        // Downgrade cleanly to schema 11 by dropping v12+v13 columns, back up, then upgrade concurrently.
        {
            let conn = db.lock_conn().unwrap();
            drop_v13_columns(&conn);
            conn.execute_batch(
                "ALTER TABLE minions DROP COLUMN reasoning_effort;
                 PRAGMA user_version = 11;",
            )
            .unwrap();
        }
        drop(db);
        std::fs::copy(&path, &backup_path).unwrap();

        let p1 = path.clone();
        let p2 = path.clone();
        let h1 = std::thread::spawn(move || Database::open(&p1).unwrap().schema_version().unwrap());
        let h2 = std::thread::spawn(move || Database::open(&p2).unwrap().schema_version().unwrap());
        assert_eq!(h1.join().unwrap(), LATEST_SCHEMA_VERSION);
        assert_eq!(h2.join().unwrap(), LATEST_SCHEMA_VERSION);

        // Repeated open is idempotent and preserves existing rows with NULL reasoning_effort and 'fixed' selection_mode.
        let db = Database::open(&path).unwrap();
        assert_eq!(db.schema_version().unwrap(), LATEST_SCHEMA_VERSION);
        let loaded = db.get_minion(&legacy_bot.id).unwrap();
        assert_eq!(loaded.provider_account_id.as_deref(), Some(work.id.as_str()));
        assert_eq!(loaded.model_id.as_deref(), Some("gpt-5"));
        assert_eq!(loaded.reasoning_effort, None);
        assert_eq!(loaded.model_selection_mode, ModelSelectionMode::Fixed);

        // CHECK constraint rejects invalid reasoning_effort directly in SQLite.
        {
            let conn = db.lock_conn().unwrap();
            assert!(conn
                .execute(
                    "UPDATE minions SET reasoning_effort = 'turbo' WHERE id = ?1",
                    params![legacy_bot.id],
                )
                .is_err());
        }

        // Future schema (> LATEST_SCHEMA_VERSION) is rejected cleanly.
        let future_path = dir.path().join("mbots-future.db");
        {
            let c = Connection::open(&future_path).unwrap();
            c.execute_batch(&format!(
                "PRAGMA user_version = {};",
                LATEST_SCHEMA_VERSION + 1
            ))
            .unwrap();
        }
        assert!(Database::open(&future_path).is_err());

        // Snapshot complete usage_budgets and usage_budget_alerts rows before saving effort + reopening.
        type BudgetSnapshotRow = (
            String,
            String,
            String,
            String,
            String,
            String,
            i64,
            i64,
            i64,
            i64,
            i64,
        );
        type AlertSnapshotRow = (String, String, String, i64, Option<i64>, Option<i64>);
        let snapshot_budgets_and_alerts = |d: &Database| -> (Vec<BudgetSnapshotRow>, Vec<AlertSnapshotRow>) {
            let conn = d.lock_conn().unwrap();
            let mut b_stmt = conn
                .prepare(
                    "SELECT id, scope_kind, scope_id, source_mode, metric, period,
                            limit_units, warning_percent, enabled, created_at, updated_at
                     FROM usage_budgets ORDER BY id",
                )
                .unwrap();
            let budgets = b_stmt
                .query_map([], |r| {
                    Ok((
                        r.get(0)?,
                        r.get(1)?,
                        r.get(2)?,
                        r.get(3)?,
                        r.get(4)?,
                        r.get(5)?,
                        r.get(6)?,
                        r.get(7)?,
                        r.get(8)?,
                        r.get(9)?,
                        r.get(10)?,
                    ))
                })
                .unwrap()
                .map(|r| r.unwrap())
                .collect();
            let mut a_stmt = conn
                .prepare(
                    "SELECT id, budget_id, period_key, triggered_at, acknowledged_at, verified_at
                     FROM usage_budget_alerts ORDER BY id",
                )
                .unwrap();
            let alerts = a_stmt
                .query_map([], |r| {
                    Ok((
                        r.get(0)?,
                        r.get(1)?,
                        r.get(2)?,
                        r.get(3)?,
                        r.get(4)?,
                        r.get(5)?,
                    ))
                })
                .unwrap()
                .map(|r| r.unwrap())
                .collect();
            (budgets, alerts)
        };
        let (budgets_before, alerts_before) = snapshot_budgets_and_alerts(&db);
        assert_eq!(budgets_before.len(), 1);
        assert_eq!(alerts_before.len(), 1);

        // Assign two same-provider accounts with effort, preserve across unrelated edits, and keep backup independent.
        let with_effort = db
            .set_minion_provider_account(
                &legacy_bot.id,
                Some(&work.id),
                Some("gpt-5"),
                Some(ReasoningEffort::High),
            )
            .unwrap();
        assert_eq!(with_effort.provider_account_id.as_deref(), Some(work.id.as_str()));
        assert_eq!(with_effort.reasoning_effort, Some(ReasoningEffort::High));

        // Backup remains independent.
        let with_backup = db
            .set_minion_backup_provider_account(&legacy_bot.id, Some(&personal.id), Some("gpt-5.4-mini"))
            .unwrap();
        assert_eq!(with_backup.reasoning_effort, Some(ReasoningEffort::High));
        assert_eq!(
            with_backup.backup_provider_account_id.as_deref(),
            Some(personal.id.as_str())
        );

        // Unrelated edit preserves reasoning_effort.
        let renamed = db
            .update_minion(&legacy_bot.id, "Legacy Renamed", "sales", "bramble", "sky")
            .unwrap();
        assert_eq!(renamed.reasoning_effort, Some(ReasoningEffort::High));

        // Close and reopen the file-backed DB to prove application-validated reasoning_effort
        // persists across restart while leaving ALL columns of B.07 budgets & budget alerts untouched.
        drop(db);
        let db = Database::open(&path).unwrap();
        assert_eq!(db.schema_version().unwrap(), LATEST_SCHEMA_VERSION);
        let reopened = db.get_minion(&legacy_bot.id).unwrap();
        assert_eq!(reopened.provider_account_id.as_deref(), Some(work.id.as_str()));
        assert_eq!(reopened.model_id.as_deref(), Some("gpt-5"));
        assert_eq!(reopened.reasoning_effort, Some(ReasoningEffort::High));
        assert_eq!(
            reopened.backup_provider_account_id.as_deref(),
            Some(personal.id.as_str())
        );
        assert_eq!(reopened.backup_model_id.as_deref(), Some("gpt-5.4-mini"));
        let (budgets_after, alerts_after) = snapshot_budgets_and_alerts(&db);
        assert_eq!(budgets_after, budgets_before);
        assert_eq!(alerts_after, alerts_before);

        // App default with non-default effort is rejected.
        assert!(db
            .set_minion_provider_account(&legacy_bot.id, None, None, Some(ReasoningEffort::Low))
            .is_err());

        // Unsupported effort for Codex ('max' / 'none') is rejected.
        assert!(db
            .set_minion_provider_account(&legacy_bot.id, Some(&work.id), Some("gpt-5"), Some(ReasoningEffort::Max))
            .is_err());
        assert!(db
            .set_minion_provider_account(&legacy_bot.id, Some(&work.id), Some("gpt-5"), Some(ReasoningEffort::None))
            .is_err());

        // Switching to second same-provider account clears previous thread session and applies new effort.
        let thread = db.list_threads(&legacy_bot.id).unwrap().remove(0);
        db.update_thread_account_session(&thread.id, Some("codex"), Some(&work.id), Some("sess-w1"))
            .unwrap();
        let switched = db
            .set_minion_provider_account(
                &legacy_bot.id,
                Some(&personal.id),
                Some("gpt-5.4-mini"),
                Some(ReasoningEffort::Medium),
            )
            .unwrap();
        assert_eq!(switched.provider_account_id.as_deref(), Some(personal.id.as_str()));
        assert_eq!(switched.reasoning_effort, Some(ReasoningEffort::Medium));
        let refreshed_thread = db.list_threads(&legacy_bot.id).unwrap().remove(0);
        assert_eq!(refreshed_thread.cli_session_id, None);
        assert_eq!(refreshed_thread.cli_account_id, None);

        // Account removal clears provider, model, AND reasoning_effort while leaving other accounts intact.
        db.delete_provider_account(&personal.id).unwrap();
        let after_del = db.get_minion(&legacy_bot.id).unwrap();
        assert_eq!(after_del.provider_account_id, None);
        assert_eq!(after_del.model_id, None);
        assert_eq!(after_del.reasoning_effort, None);

        // Legacy set_minion_provider clears stale effort on reassignment.
        db.set_minion_provider_account(
            &legacy_bot.id,
            Some(&work.id),
            Some("gpt-5"),
            Some(ReasoningEffort::Xhigh),
        )
        .unwrap();
        let after_legacy = db
            .set_minion_provider(&legacy_bot.id, Some("codex"), None)
            .unwrap();
        assert_eq!(after_legacy.reasoning_effort, None);

        // Disabled account is rejected cleanly.
        db.set_provider_account_enabled(&work.id, false).unwrap();
        assert!(db
            .set_minion_provider_account(&legacy_bot.id, Some(&work.id), None, Some(ReasoningEffort::Low))
            .is_err());

        // Reopen backup copy cleanly to verify v11 -> LATEST upgrade from untouched snapshot.
        let restored = Database::open(&backup_path).unwrap();
        assert_eq!(restored.schema_version().unwrap(), LATEST_SCHEMA_VERSION);
        assert_eq!(restored.get_minion(&legacy_bot.id).unwrap().reasoning_effort, None);
    }

    #[test]
    fn migration_12_to_13_preserves_data_and_validates_auto_routing_fields() {
        let dir = tempfile::tempdir().unwrap();
        let path = dir.path().join("mbots-v12-upgrade.db");
        let backup_path = dir.path().join("mbots-v12-backup.db");

        let db = Database::open(&path).unwrap();
        let work = db
            .create_provider_account(LOCAL_COMPUTER_ID, "codex", "Codex · Work", Some("gpt-5"), None)
            .unwrap();
        let bot = db
            .hire_transaction(|tx| {
                tx.insert_minion_with_choice(
                    "Bramble",
                    "sales",
                    "bramble",
                    "sky",
                    "bramble",
                    100,
                    Some(&BotChoice {
                        selection_mode: Some(ModelSelectionMode::Fixed),
                        account_id: Some(work.id.clone()),
                        model_id: Some("gpt-5".into()),
                        reasoning_effort: Some(ReasoningEffort::High),
                    }),
                    Some("full"),
                )
            })
            .unwrap();
        // Downgrade cleanly to schema 12, back up, then upgrade concurrently.
        {
            let conn = db.lock_conn().unwrap();
            drop_v14_tables(&conn);
            drop_v13_columns(&conn);
            conn.execute_batch("PRAGMA user_version = 12;").unwrap();
        }
        drop(db);
        std::fs::copy(&path, &backup_path).unwrap();

        let p1 = path.clone();
        let p2 = path.clone();
        let h1 = std::thread::spawn(move || Database::open(&p1).unwrap().schema_version().unwrap());
        let h2 = std::thread::spawn(move || Database::open(&p2).unwrap().schema_version().unwrap());
        assert_eq!(h1.join().unwrap(), LATEST_SCHEMA_VERSION);
        assert_eq!(h2.join().unwrap(), LATEST_SCHEMA_VERSION);

        let db = Database::open(&path).unwrap();
        let upgraded = db.get_minion(&bot.id).unwrap();
        assert_eq!(upgraded.model_selection_mode, ModelSelectionMode::Fixed);
        assert_eq!(upgraded.provider_account_id.as_deref(), Some(work.id.as_str()));
        assert_eq!(upgraded.model_id.as_deref(), Some("gpt-5"));
        assert_eq!(upgraded.reasoning_effort, Some(ReasoningEffort::High));
        assert!(db.get_provider_account(&work.id).unwrap().auto_eligible);
        assert_eq!(db.get_auto_cost_preference().unwrap(), AutoCostPreference::Balanced);

        // Toggle auto_eligible off and cost preference to save_cost -> persists across reopen.
        let opted_out = db.set_provider_account_auto_eligible(&work.id, false).unwrap();
        assert!(!opted_out.auto_eligible);
        assert_eq!(
            db.set_auto_cost_preference(AutoCostPreference::SaveCost).unwrap(),
            AutoCostPreference::SaveCost
        );

        // Switching to Auto rejects effort override, clears pinned account/model/effort, and clears thread sessions.
        assert!(db
            .set_minion_primary_choice(&bot.id, ModelSelectionMode::Auto, None, None, Some(ReasoningEffort::High))
            .is_err());
        let thread = db.list_threads(&bot.id).unwrap().remove(0);
        db.update_thread_account_session(&thread.id, Some("codex"), Some(&work.id), Some("sess-1"))
            .unwrap();
        let auto_bot = db
            .set_minion_primary_choice(&bot.id, ModelSelectionMode::Auto, None, None, None)
            .unwrap();
        assert_eq!(auto_bot.model_selection_mode, ModelSelectionMode::Auto);
        assert_eq!(auto_bot.provider_account_id, None);
        assert_eq!(auto_bot.model_id, None);
        assert_eq!(auto_bot.reasoning_effort, None);
        assert_eq!(db.list_threads(&bot.id).unwrap()[0].cli_session_id, None);

        // Finalize chat message with routing audit metadata and verify persistence across restart.
        let (_, assistant) = db.begin_turn(&thread.id, "Check Q4 pipeline", "claude", Some("sonnet")).unwrap();
        let meta = RoutingAuditMeta {
            selection_mode: Some("auto".into()),
            selection_reason: Some("Auto chose Claude (System) · sonnet — standard task, Save cost, limit unknown.".into()),
            fallback_state: Some("blocked_after_action".into()),
            fallback_reason: Some("The AI provider stopped after starting an external action (Send email via Gmail). M Bots did not retry automatically.".into()),
        };
        let done = db
            .finalize_message_with_routing(&assistant.id, "", None, &[], "error", Some("claude"), Some("sonnet"), Some("Action needs review."), Some(&meta))
            .unwrap();
        assert_eq!(done.selection_mode.as_deref(), Some("auto"));
        assert_eq!(done.fallback_state.as_deref(), Some("blocked_after_action"));

        drop(db);
        let reopened = Database::open(&path).unwrap();
        assert!(!reopened.get_provider_account(&work.id).unwrap().auto_eligible);
        assert_eq!(reopened.get_auto_cost_preference().unwrap(), AutoCostPreference::SaveCost);
        assert_eq!(reopened.get_minion(&bot.id).unwrap().model_selection_mode, ModelSelectionMode::Auto);
        let msgs = reopened.list_messages(&thread.id, 10, None).unwrap().messages;
        let saved_msg = msgs.iter().find(|m| m.id == assistant.id).unwrap();
        assert_eq!(saved_msg.selection_mode.as_deref(), Some("auto"));
        assert_eq!(saved_msg.selection_reason.as_deref(), meta.selection_reason.as_deref());
        assert_eq!(saved_msg.fallback_state.as_deref(), Some("blocked_after_action"));
        assert_eq!(saved_msg.fallback_reason.as_deref(), meta.fallback_reason.as_deref());

        // Backup snapshot upgrades cleanly as well.
        let restored = Database::open(&backup_path).unwrap();
        assert_eq!(restored.schema_version().unwrap(), LATEST_SCHEMA_VERSION);
        assert_eq!(restored.get_minion(&bot.id).unwrap().model_selection_mode, ModelSelectionMode::Fixed);
    }

    #[test]
    fn migration_13_to_14_preserves_data_and_creates_library_tables() {
        let dir = tempfile::tempdir().unwrap();
        let path = dir.path().join("mbots-v13-upgrade.db");
        let backup_path = dir.path().join("mbots-v13-backup.db");

        let db = Database::open(&path).unwrap();
        let bot = db
            .hire_transaction(|tx| {
                tx.insert_minion_with_choice(
                    "Mochi",
                    "analyst",
                    "mochi",
                    "lilac",
                    "mochi",
                    200,
                    Some(&BotChoice {
                        selection_mode: Some(ModelSelectionMode::Auto),
                        account_id: None,
                        model_id: None,
                        reasoning_effort: None,
                    }),
                    Some("full"),
                )
            })
            .unwrap();
        let thread = db.list_threads(&bot.id).unwrap().remove(0);

        // Downgrade cleanly to schema 13, back up, then upgrade concurrently.
        {
            let conn = db.lock_conn().unwrap();
            drop_v14_tables(&conn);
            conn.execute_batch("PRAGMA user_version = 13;").unwrap();
        }
        drop(db);
        std::fs::copy(&path, &backup_path).unwrap();

        let p1 = path.clone();
        let p2 = path.clone();
        let h1 = std::thread::spawn(move || Database::open(&p1).unwrap().schema_version().unwrap());
        let h2 = std::thread::spawn(move || Database::open(&p2).unwrap().schema_version().unwrap());
        assert_eq!(h1.join().unwrap(), LATEST_SCHEMA_VERSION);
        assert_eq!(h2.join().unwrap(), LATEST_SCHEMA_VERSION);

        let db = Database::open(&path).unwrap();
        assert_eq!(db.get_minion(&bot.id).unwrap().model_selection_mode, ModelSelectionMode::Auto);

        // Library folder & item persistence across restart
        let folder = db.create_library_folder("Proposals", None).unwrap();
        let item = db
            .upsert_library_item(&UpsertLibraryItemInput {
                id: None,
                title: "Q4 Board Deck".into(),
                filename: "q4-board-deck.md".into(),
                ext: "md".into(),
                file_category: "document".into(),
                mime_type: "text/markdown".into(),
                byte_size: 420,
                sha256: Some("abc123".into()),
                source_kind: "bot_output".into(),
                storage_kind: "minion_workspace".into(),
                rel_path: "mochi/deliverables/q4-board-deck.md".into(),
                folder_id: Some(folder.id.clone()),
                minion_id: Some(bot.id.clone()),
                minion_name_snapshot: Some("Mochi".into()),
                minion_role_snapshot: Some("Analyst".into()),
                minion_archived: false,
                thread_id: Some(thread.id.clone()),
                message_id: None,
                channel_id: None,
                automation_id: None,
                automation_name_snapshot: None,
                automation_run_id: None,
                workflow_id: None,
                workflow_name_snapshot: None,
                snippet: "Q4 revenue summary".into(),
                modified_at: 1_700_000_000_000,
            })
            .unwrap();
        assert_eq!(item.folder_id.as_deref(), Some(folder.id.as_str()));

        // Archival preserves item with archived snapshot and removes minion atomically
        db.delete_minion_and_archive_library(
            &bot.id,
            &bot.folder,
            Some(".let-go/mochi-20261220-120000"),
        )
        .unwrap();
        drop(db);

        let reopened = Database::open(&path).unwrap();
        assert!(reopened.get_minion(&bot.id).is_err());
        let saved = reopened.get_library_item(&item.id).unwrap();
        assert!(saved.minion_archived);
        assert_eq!(saved.minion_id, None);
        assert_eq!(saved.minion_name_snapshot.as_deref(), Some("Mochi"));
        assert_eq!(saved.storage_kind, "archived_workspace");
        assert_eq!(
            saved.rel_path,
            ".let-go/mochi-20261220-120000/deliverables/q4-board-deck.md"
        );

        let restored = Database::open(&backup_path).unwrap();
        assert_eq!(restored.schema_version().unwrap(), LATEST_SCHEMA_VERSION);
        assert_eq!(restored.list_library_items(&LibraryQuery::default()).unwrap().total_count, 0);
    }

    #[test]
    fn migration_14_to_15_backfills_v1_creates_knowledge_tables_and_persists_citations() {
        let dir = tempfile::tempdir().unwrap();
        let path = dir.path().join("v14-upgrade.db");
        let db = Database::open(&path).unwrap();
        let bot = db
            .hire_transaction(|tx| {
                tx.insert_minion(
                    "Bramble",
                    "sales",
                    "bramble",
                    "sky",
                    "bramble",
                    1_700_000_000_000,
                    None,
                    None,
                    None,
                )
            })
            .unwrap();
        let thread = db.list_threads(&bot.id).unwrap().remove(0);
        let item = db
            .upsert_library_item(&UpsertLibraryItemInput {
                id: None,
                title: "Northstar Price Sheet".into(),
                filename: "northstar-prices.csv".into(),
                ext: "csv".into(),
                file_category: "spreadsheet".into(),
                mime_type: "text/csv".into(),
                byte_size: 128,
                sha256: Some("abc123def456".into()),
                source_kind: "upload".into(),
                storage_kind: "managed_upload".into(),
                rel_path: ".library/uploads/legacy1/northstar-prices.csv".into(),
                folder_id: None,
                minion_id: None,
                minion_name_snapshot: None,
                minion_role_snapshot: None,
                minion_archived: false,
                thread_id: None,
                message_id: None,
                channel_id: None,
                automation_id: None,
                automation_name_snapshot: None,
                automation_run_id: None,
                workflow_id: None,
                workflow_name_snapshot: None,
                snippet: "Enterprise,12000".into(),
                modified_at: 1_700_000_000_000,
            })
            .unwrap();
        drop(db);

        // Downgrade to schema 14 (pre-B.10) while retaining the existing library_items row
        {
            let conn = Connection::open(&path).unwrap();
            drop_v15_tables_and_columns(&conn);
            conn.execute_batch("PRAGMA user_version = 14;").unwrap();
        }

        // Reopen and verify Migration 14 -> 15 backfills v1 and creates all 6 new indexes
        let upgraded = Database::open(&path).unwrap();
        assert_eq!(upgraded.schema_version().unwrap(), LATEST_SCHEMA_VERSION);
        let reloaded = upgraded.get_library_item(&item.id).unwrap();
        assert_eq!(reloaded.current_version, 1);
        assert_eq!(reloaded.knowledge_scope, "private");
        assert!(!reloaded.requires_isolation);

        let versions = upgraded.list_library_item_versions(&item.id).unwrap();
        assert_eq!(versions.len(), 1);
        assert_eq!(versions[0].version_number, 1);
        assert_eq!(
            versions[0].rel_path,
            ".library/uploads/legacy1/northstar-prices.csv"
        );

        // Verify knowledge_citations persist on messages and channel_messages across reopen
        let (_u, asst) = upgraded
            .begin_turn(&thread.id, "What is the price?", "claude", Some("sonnet"))
            .unwrap();
        let cite = KnowledgeCitation {
            item_id: item.id.clone(),
            title: item.title.clone(),
            filename: item.filename.clone(),
            version_number: 1,
            restored_from_version: None,
            sha256_prefix: Some("abc123def456".into()),
            knowledge_scope: "selected".into(),
        };
        upgraded
            .set_message_knowledge_citations(&asst.id, std::slice::from_ref(&cite))
            .unwrap();
        let page = upgraded.list_messages(&thread.id, 20, None).unwrap();
        let saved_msg = page.messages.iter().find(|m| m.id == asst.id).unwrap();
        assert_eq!(saved_msg.knowledge_citations, vec![cite]);
    }

    #[test]
    fn migration_15_to_16_adds_occurrence_identity_and_records_missed_runs() {
        let dir = tempfile::tempdir().unwrap();
        let path = dir.path().join("mbots.db");
        let db = Database::open(&path).unwrap();
        let minion = db
            .hire_transaction(|tx| {
                tx.insert_minion("Bramble", "sales", "bramble", "sky", "bramble", 1, None, None, None)
            })
            .unwrap();
        let due_at = 1_800_000_000_000i64;
        let auto = db
            .save_automation(
                &SaveAutomationInput {
                    id: None,
                    minion_id: minion.id.clone(),
                    name: "Month-end recap".into(),
                    prompt: "Summarize monthly pipeline.".into(),
                    workflow_id: None,
                    schedule_kind: "monthly".into(),
                    schedule_time: Some("09:00".into()),
                    schedule_days: Some(vec![31]),
                    interval_hours: None,
                    enabled: Some(true),
                    catch_up_missed: Some(false),
                    delivery_mode: Some("briefing_and_chat".into()),
                    finish_check: None,
                },
                Some(due_at),
            )
            .unwrap();
        assert_eq!(auto.schedule_days, vec![31]);
        drop(db);

        // Downgrade to schema 15 (pre-B.11)
        {
            let conn = Connection::open(&path).unwrap();
            drop_v16_columns(&conn);
            conn.execute_batch("PRAGMA user_version = 15;").unwrap();
        }

        // Reopen -> Migration 15 -> 16 applies cleanly
        let upgraded = Database::open(&path).unwrap();
        assert_eq!(upgraded.schema_version().unwrap(), LATEST_SCHEMA_VERSION);

        // Claim overdue run with catch_up_missed=false -> returns empty claimed vec AND records durable missed row
        let now_after = due_at + 20 * 60 * 1000;
        let claimed = upgraded
            .claim_due_automations(now_after, 12 * 3_600 * 1000, |_, t| Some(t + 86_400_000))
            .unwrap();
        assert!(claimed.is_empty());

        let range_runs = upgraded
            .list_automation_runs_in_range(due_at - 60_000, now_after + 60_000, 50)
            .unwrap();
        assert_eq!(range_runs.len(), 1);
        assert_eq!(range_runs[0].status, "missed");
        assert_eq!(range_runs[0].trigger_kind, "missed");
        assert_eq!(
            range_runs[0].occurrence_key.as_deref(),
            Some(format_occurrence_key(&auto.id, due_at).as_str())
        );
        assert_eq!(range_runs[0].scheduled_for_at, Some(due_at));

        // Missed rows do not pollute B7 briefing unread metrics
        let briefing_runs = upgraded
            .list_recent_briefing_runs(due_at - 60_000, 50)
            .unwrap();
        assert!(briefing_runs.is_empty());
    }

    #[test]
    fn migration_16_to_17_creates_crm_tables_and_preserves_existing_data() {
        let dir = tempfile::tempdir().unwrap();
        let path = dir.path().join("mbots.db");
        let db = Database::open(&path).unwrap();
        let minion = db
            .hire_transaction(|tx| {
                tx.insert_minion("Bramble", "sales", "bramble", "sky", "bramble", 1, None, None, None)
            })
            .unwrap();
        drop(db);

        // Downgrade to schema 16 (pre-B.12)
        {
            let conn = Connection::open(&path).unwrap();
            drop_v17_tables(&conn);
            conn.execute_batch("PRAGMA user_version = 16;").unwrap();
        }

        // Reopen -> Migration 16 -> 17 applies cleanly and preserves prior minions
        let upgraded = Database::open(&path).unwrap();
        assert_eq!(upgraded.schema_version().unwrap(), LATEST_SCHEMA_VERSION);
        assert_eq!(upgraded.list_minions().unwrap().len(), 1);
        assert_eq!(upgraded.list_minions().unwrap()[0].id, minion.id);

        // Verify all 8 CRM tables (v17 + v18 + v19) and 27 CRM indexes exist cleanly
        let conn = upgraded.lock_conn().unwrap();
        let tables: Vec<String> = conn
            .prepare("SELECT name FROM sqlite_master WHERE type='table' AND name LIKE 'crm_%' ORDER BY name")
            .unwrap()
            .query_map([], |r| r.get(0))
            .unwrap()
            .collect::<Result<_, _>>()
            .unwrap();
        assert_eq!(
            tables,
            vec![
                "crm_activities",
                "crm_companies",
                "crm_contacts",
                "crm_deals",
                "crm_followup_decisions",
                "crm_followup_deliveries",
                "crm_followups",
                "crm_lead_scores",
                "crm_research_notes",
                "crm_score_audit_events",
                "crm_stages",
            ]
        );
        let idx_count: i64 = conn
            .query_row(
                "SELECT COUNT(*) FROM sqlite_master WHERE type='index' AND name LIKE 'idx_crm_%'",
                [],
                |r| r.get(0),
            )
            .unwrap();
        assert_eq!(idx_count, 33);
    }

    #[test]
    fn migration_17_to_18_creates_deals_stages_and_preserves_crm_data() {
        let dir = tempfile::tempdir().unwrap();
        let path = dir.path().join("mbots.db");
        let db = Database::open(&path).unwrap();
        let co = db
            .save_crm_company(&crate::crm::SaveCrmCompanyInput {
                id: None,
                name: "Northstar Robotics".into(),
                domain: Some("northstar.io".into()),
                industry: Some("Robotics".into()),
                website: None,
                phone: None,
                location: None,
                summary: None,
                owner_minion_id: None,
                allow_duplicate: None,
            })
            .unwrap();
        let ct = db
            .save_crm_contact(&crate::crm::SaveCrmContactInput {
                id: None,
                company_id: Some(co.id.clone()),
                full_name: "Sarah Chen".into(),
                job_title: Some("VP Operations".into()),
                email: Some("sarah@northstar.io".into()),
                phone: None,
                preferred_channel: Some("email".into()),
                consent_status: Some("opted_in".into()),
                notes_summary: None,
                owner_minion_id: None,
            })
            .unwrap();
        drop(db);

        // Downgrade to schema 17 (pre-B.13)
        {
            let conn = Connection::open(&path).unwrap();
            drop_v18_tables_and_columns(&conn);
            conn.execute_batch("PRAGMA user_version = 17;").unwrap();
        }

        // Reopen -> Migration 17 -> 18 applies cleanly and preserves v17 CRM records + seeds 6 default stages
        let upgraded = Database::open(&path).unwrap();
        assert_eq!(upgraded.schema_version().unwrap(), LATEST_SCHEMA_VERSION);
        let co_after = upgraded.get_crm_company_detail(&co.id).unwrap();
        assert_eq!(co_after.company.name, "Northstar Robotics");
        assert_eq!(co_after.contacts.len(), 1);
        assert_eq!(co_after.contacts[0].id, ct.id);

        let stages = upgraded.list_crm_stages().unwrap();
        assert_eq!(stages.len(), 6);
        assert_eq!(stages[0].name, "Lead");
        assert_eq!(stages[0].default_probability, 10);
        assert_eq!(stages[4].name, "Won");
        assert_eq!(stages[4].outcome, "won");
        assert_eq!(stages[5].name, "Lost");
        assert_eq!(stages[5].outcome, "lost");
    }

    #[test]
    fn migration_18_to_19_creates_followup_tables_and_preserves_deals() {
        let dir = tempfile::tempdir().unwrap();
        let path = dir.path().join("mbots.db");
        let db = Database::open(&path).unwrap();
        let co = db
            .save_crm_company(&crate::crm::SaveCrmCompanyInput {
                id: None,
                name: "Northstar Studio".into(),
                domain: Some("northstar.studio".into()),
                industry: None,
                website: None,
                phone: None,
                location: None,
                summary: None,
                owner_minion_id: None,
                allow_duplicate: None,
            })
            .unwrap();
        let deal = db
            .save_crm_deal(&crate::crm::SaveCrmDealInput {
                id: None,
                title: "Northstar Studio Starter".into(),
                company_id: Some(co.id.clone()),
                primary_contact_id: None,
                stage_id: Some("stage-proposal".into()),
                amount_minor: Some(2_400_000),
                currency: Some("USD".into()),
                manual_probability: None,
                clear_manual_probability: false,
                expected_close_date: Some("2027-03-15".into()),
                close_reason: None,
                owner_minion_id: None,
                next_step: None,
                summary: None,
            })
            .unwrap();
        drop(db);

        // Downgrade to schema 18 (pre-B.14)
        {
            let conn = Connection::open(&path).unwrap();
            drop_v19_tables(&conn);
            conn.execute_batch("PRAGMA user_version = 18;").unwrap();
        }

        // Reopen -> Migration 18 -> 19 applies cleanly and preserves deals
        let upgraded = Database::open(&path).unwrap();
        assert_eq!(upgraded.schema_version().unwrap(), LATEST_SCHEMA_VERSION);
        let reloaded = upgraded.get_crm_deal_detail(&deal.id).unwrap();
        assert_eq!(reloaded.deal.title, "Northstar Studio Starter");
        assert_eq!(reloaded.deal.amount_minor, 2_400_000);
        assert_eq!(
            upgraded
                .list_crm_followups(&crate::crm_followups::CrmFollowupQuery::default())
                .unwrap()
                .total,
            0
        );
    }

    #[test]
    fn migration_19_to_20_creates_research_score_tables_and_preserves_followups() {
        let dir = tempfile::tempdir().unwrap();
        let path = dir.path().join("mbots.db");
        let db = Database::open(&path).unwrap();
        let co = db
            .save_crm_company(&crate::crm::SaveCrmCompanyInput {
                id: None,
                name: "Northstar Studio".into(),
                domain: Some("northstar.studio".into()),
                industry: None,
                website: None,
                phone: None,
                location: None,
                summary: None,
                owner_minion_id: None,
                allow_duplicate: None,
            })
            .unwrap();
        let ct = db
            .save_crm_contact(&crate::crm::SaveCrmContactInput {
                id: None,
                company_id: Some(co.id.clone()),
                full_name: "Sarah Chen".into(),
                job_title: None,
                email: Some("sarah@northstar.studio".into()),
                phone: None,
                preferred_channel: Some("email".into()),
                consent_status: Some("opted_in".into()),
                notes_summary: None,
                owner_minion_id: None,
            })
            .unwrap();
        let deal = db
            .save_crm_deal(&crate::crm::SaveCrmDealInput {
                id: None,
                title: "Northstar 50-Seat".into(),
                company_id: Some(co.id.clone()),
                primary_contact_id: Some(ct.id.clone()),
                stage_id: Some("stage-proposal".into()),
                amount_minor: Some(3_650_000),
                currency: Some("USD".into()),
                manual_probability: Some(65),
                clear_manual_probability: false,
                expected_close_date: Some("2027-03-31".into()),
                close_reason: None,
                owner_minion_id: None,
                next_step: Some("Finalize pricing".into()),
                summary: None,
            })
            .unwrap();
        drop(db);

        // Downgrade to schema 19 (pre-B.15)
        {
            let conn = Connection::open(&path).unwrap();
            drop_v20_tables(&conn);
            conn.execute_batch("PRAGMA user_version = 19;").unwrap();
        }

        // Reopen -> Migration 19 -> 20 applies cleanly and preserves deals
        let upgraded = Database::open(&path).unwrap();
        assert_eq!(upgraded.schema_version().unwrap(), LATEST_SCHEMA_VERSION);
        let intel = upgraded.get_crm_deal_intelligence(&deal.id).unwrap();
        assert!(intel.lead_score.suggested_score > 0);
        let report = upgraded
            .get_crm_sales_report(&crate::crm_reports::CrmSalesReportQuery::default())
            .unwrap();
        assert_eq!(report.currencies.len(), 1);
        assert_eq!(report.currencies[0].open_weighted_minor, 2_372_500);
    }

    #[test]
    fn migration_20_to_21_creates_lan_pairing_tables_and_preserves_b15_reports() {
        let dir = tempfile::tempdir().unwrap();
        let path = dir.path().join("mbots.db");
        let db = Database::open(&path).unwrap();
        let co = db
            .save_crm_company(&crate::crm::SaveCrmCompanyInput {
                id: None,
                name: "Northstar Studio".into(),
                domain: Some("northstar.studio".into()),
                industry: None,
                website: None,
                phone: None,
                location: None,
                summary: None,
                owner_minion_id: None,
                allow_duplicate: None,
            })
            .unwrap();
        let deal = db
            .save_crm_deal(&crate::crm::SaveCrmDealInput {
                id: None,
                title: "Northstar LAN Deal".into(),
                company_id: Some(co.id),
                primary_contact_id: None,
                stage_id: Some("stage-proposal".into()),
                amount_minor: Some(2_000_000),
                currency: Some("USD".into()),
                manual_probability: Some(50),
                clear_manual_probability: false,
                expected_close_date: Some("2027-06-01".into()),
                close_reason: None,
                owner_minion_id: None,
                next_step: None,
                summary: None,
            })
            .unwrap();
        let _ = db
            .set_crm_deal_score_override(&crate::crm_reports::SetCrmLeadScoreOverrideInput {
                deal_id: deal.id.clone(),
                override_score: Some(88),
                reason: Some("Prior B.15 override".into()),
            })
            .unwrap();
        drop(db);

        // Downgrade cleanly to schema 20 (pre-B.16)
        {
            let conn = Connection::open(&path).unwrap();
            drop_v21_tables(&conn);
            conn.execute_batch("PRAGMA user_version = 20;").unwrap();
        }

        // Reopen -> Migration 20 -> 21 applies cleanly and preserves B.15 data
        let upgraded = Database::open(&path).unwrap();
        assert_eq!(upgraded.schema_version().unwrap(), LATEST_SCHEMA_VERSION);
        let intel = upgraded.get_crm_deal_intelligence(&deal.id).unwrap();
        assert_eq!(intel.lead_score.owner_override_score, Some(88));
        let conn = upgraded.lock_conn().unwrap();
        let lan_tables: i64 = conn
            .query_row(
                "SELECT COUNT(*) FROM sqlite_master WHERE type='table'
                 AND name IN ('local_device_identity','pairing_invites','paired_computers','network_activity_log')",
                [],
                |r| r.get(0),
            )
            .unwrap();
        assert_eq!(lan_tables, 4);
        let lan_indexes: i64 = conn
            .query_row(
                "SELECT COUNT(*) FROM sqlite_master WHERE type='index'
                 AND name IN (
                     'idx_pairing_invites_expires',
                     'idx_pairing_invites_hash',
                     'idx_paired_computers_relation',
                     'idx_paired_computers_status',
                     'idx_network_activity_created',
                     'idx_network_activity_device'
                 )",
                [],
                |r| r.get(0),
            )
            .unwrap();
        assert_eq!(lan_indexes, 6);
    }

    #[test]
    fn migration_21_to_22_creates_remote_job_tables_and_preserves_b16_pairing() {
        let dir = tempfile::tempdir().unwrap();
        let path = dir.path().join("mbots.db");
        let db = Database::open(&path).unwrap();
        let secrets = crate::secrets::SecretStore::new(dir.path().to_path_buf());
        let id = db.ensure_local_device_identity(&secrets).unwrap();
        let now = now_unix_ms();
        {
            let conn = db.lock_conn().unwrap();
            conn.execute(
                "INSERT INTO paired_computers
                 (device_id, relation, display_name, platform, fingerprint, scope, route_kind,
                  last_endpoint, auth_token_hash, status, paired_at, last_seen_at, revoked_at, revoked_reason)
                 VALUES ('dev-linux-1', 'peer_client', 'Studio Linux', 'linux', 'E7C4-88A1-3F20-9B55',
                         'workspace_read_write', 'lan', '192.168.1.50:48160', 'hash-1', 'paired', ?1, ?1, NULL, '')",
                params![now],
            )
            .unwrap();
        }
        drop(db);

        // Downgrade cleanly to schema 21 (pre-B.17)
        {
            let conn = Connection::open(&path).unwrap();
            drop_v22_tables_and_columns(&conn);
            conn.execute_batch("PRAGMA user_version = 21;").unwrap();
        }

        // Reopen -> Migration 21 -> 22 applies cleanly and preserves B.16 identity & paired computer
        let upgraded = Database::open(&path).unwrap();
        assert_eq!(upgraded.schema_version().unwrap(), LATEST_SCHEMA_VERSION);
        let id_after = upgraded.ensure_local_device_identity(&secrets).unwrap();
        assert_eq!(id_after.device_id, id.device_id);
        assert!(!id_after.allow_remote_runs);

        let conn = upgraded.lock_conn().unwrap();
        let paired_name: String = conn
            .query_row(
                "SELECT display_name FROM paired_computers WHERE device_id = 'dev-linux-1'",
                [],
                |r| r.get(0),
            )
            .unwrap();
        assert_eq!(paired_name, "Studio Linux");
        let new_tables: i64 = conn
            .query_row(
                "SELECT COUNT(*) FROM sqlite_master WHERE type='table'
                 AND name IN ('remote_computer_accounts','remote_jobs','remote_job_events')",
                [],
                |r| r.get(0),
            )
            .unwrap();
        assert_eq!(new_tables, 3);
        let new_indexes: i64 = conn
            .query_row(
                "SELECT COUNT(*) FROM sqlite_master WHERE type='index'
                 AND name IN (
                     'idx_usage_records_remote_job',
                     'idx_remote_accounts_computer',
                     'idx_remote_jobs_computer_status',
                     'idx_remote_jobs_thread',
                     'idx_remote_jobs_minion',
                     'idx_remote_jobs_idempotency',
                     'idx_remote_job_events_job'
                 )",
                [],
                |r| r.get(0),
            )
            .unwrap();
        assert_eq!(new_indexes, 7);
    }

    #[test]
    fn migration_22_to_23_creates_remote_route_configs_and_preserves_b17_remote_jobs() {
        let dir = tempfile::tempdir().unwrap();
        let path = dir.path().join("mbots.db");
        let db = Database::open(&path).unwrap();
        let secrets = crate::secrets::SecretStore::new(dir.path().to_path_buf());
        let _id = db.ensure_local_device_identity(&secrets).unwrap();
        let now = now_unix_ms();
        let bot_id = "bot-b18";
        let thr_id = "thr-b18";
        {
            let conn = db.lock_conn().unwrap();
            conn.execute(
                "INSERT INTO minions
                 (id, name, role_id, character_id, palette_id, folder, permission_level, created_at, updated_at)
                 VALUES (?1, 'Bramble', 'sales', 'bramble', 'sky', 'bramble', 'ask', ?2, ?2)",
                params![bot_id, now],
            )
            .unwrap();
            conn.execute(
                "INSERT INTO threads
                 (id, minion_id, title, is_main, created_at, updated_at)
                 VALUES (?1, ?2, 'Main chat', 1, ?3, ?3)",
                params![thr_id, bot_id, now],
            )
            .unwrap();
            conn.execute(
                "INSERT INTO paired_computers
                 (device_id, relation, display_name, platform, fingerprint, scope, route_kind,
                  last_endpoint, auth_token_hash, status, paired_at, last_seen_at, revoked_at, revoked_reason)
                 VALUES ('dev-linux-b18', 'peer_client', 'Studio Linux', 'linux', 'E7C4-88A1-3F20-9B55',
                         'workspace_read_write', 'lan', '192.168.1.50:48160', 'hash-b18', 'paired', ?1, ?1, NULL, '')",
                params![now],
            )
            .unwrap();
            conn.execute(
                "INSERT INTO remote_jobs
                 (id, minion_id, minion_name_snapshot, thread_id, assigned_computer_id,
                  assigned_computer_name, prompt_text, status, created_at, updated_at)
                 VALUES ('rjob-b18', ?1, 'Bramble', ?2, 'dev-linux-b18', 'Studio Linux',
                         'Audit pipeline', 'completed', ?3, ?3)",
                params![bot_id, thr_id, now],
            )
            .unwrap();
            conn.execute(
                "INSERT INTO pairing_invites
                 (id, invite_code_hash, scope, label, created_at, expires_at, failed_attempts)
                 VALUES ('inv-b17', 'hash-inv', 'workspace_read_write', 'LAN peer', ?1, ?2, 0)",
                params![now, now + 600_000],
            )
            .unwrap();
        }
        drop(db);

        // Downgrade cleanly to schema 22 (pre-B.18)
        {
            let conn = Connection::open(&path).unwrap();
            drop_v23_tables_and_columns(&conn);
            conn.execute_batch("PRAGMA user_version = 22;").unwrap();
        }

        // Reopen -> Migration 22 -> 23 applies cleanly and preserves B.17 data
        let upgraded = Database::open(&path).unwrap();
        assert_eq!(upgraded.schema_version().unwrap(), LATEST_SCHEMA_VERSION);
        let conn = upgraded.lock_conn().unwrap();
        let job_status: String = conn
            .query_row(
                "SELECT status FROM remote_jobs WHERE id = 'rjob-b18'",
                [],
                |r| r.get(0),
            )
            .unwrap();
        assert_eq!(job_status, "completed");
        let invite_route: String = conn
            .query_row(
                "SELECT route_kind FROM pairing_invites WHERE id = 'inv-b17'",
                [],
                |r| r.get(0),
            )
            .unwrap();
        assert_eq!(invite_route, "lan");
        let route_table_count: i64 = conn
            .query_row(
                "SELECT COUNT(*) FROM sqlite_master WHERE type='table' AND name='remote_route_configs'",
                [],
                |r| r.get(0),
            )
            .unwrap();
        assert_eq!(route_table_count, 1);
        let route_indexes: i64 = conn
            .query_row(
                "SELECT COUNT(*) FROM sqlite_master WHERE type='index'
                 AND name IN ('idx_pairing_invites_route', 'idx_network_activity_route')",
                [],
                |r| r.get(0),
            )
            .unwrap();
        assert_eq!(route_indexes, 2);
    }

    #[test]
    fn migration_23_to_24_adds_workload_distribution_and_preserves_b18_routes() {
        let dir = tempfile::tempdir().unwrap();
        let path = dir.path().join("mbots.db");
        let db = Database::open(&path).unwrap();
        let secrets = crate::secrets::SecretStore::new(dir.path().to_path_buf());
        let _id = db.ensure_local_device_identity(&secrets).unwrap();
        let _routes = db.ensure_remote_route_configs().unwrap();
        let now = now_unix_ms();
        {
            let conn = db.lock_conn().unwrap();
            conn.execute(
                "INSERT INTO minions
                 (id, name, role_id, character_id, palette_id, folder, permission_level, created_at, updated_at)
                 VALUES ('bot-b19', 'Bramble', 'sales', 'bramble', 'sky', 'bramble', 'ask', ?1, ?1)",
                params![now],
            )
            .unwrap();
            conn.execute(
                "INSERT INTO paired_computers
                 (device_id, relation, display_name, platform, fingerprint, scope, route_kind,
                  last_endpoint, auth_token_hash, status, paired_at, last_seen_at, revoked_at, revoked_reason)
                 VALUES ('dev-ts-b19', 'peer_client', 'Studio Linux', 'linux', 'E7C4-88A1-3F20-9B55',
                         'workspace_read_write', 'tailscale', '100.64.0.10:48162', 'hash-b19', 'paired', ?1, ?1, NULL, '')",
                params![now],
            )
            .unwrap();
        }
        drop(db);

        // Downgrade cleanly to schema 23 (pre-B.19)
        {
            let conn = Connection::open(&path).unwrap();
            drop_v24_tables_and_columns(&conn);
            conn.execute_batch("PRAGMA user_version = 23;").unwrap();
        }

        // Reopen -> Migration 23 -> 24 applies cleanly and keeps existing bots pinned + auto-distribute OFF
        let upgraded = Database::open(&path).unwrap();
        assert_eq!(upgraded.schema_version().unwrap(), LATEST_SCHEMA_VERSION);
        let bots = upgraded.list_minions().unwrap();
        assert_eq!(bots[0].computer_assignment_mode, "pinned");
        let id_after = upgraded.ensure_local_device_identity(&secrets).unwrap();
        assert!(!id_after.auto_distribute_enabled);
        assert_eq!(id_after.max_concurrent_jobs, 2);
        let peers = upgraded.list_paired_computers_raw().unwrap();
        assert_eq!(peers.len(), 1);
        assert!(peers[0].auto_eligible);
        assert_eq!(peers[0].max_concurrent_jobs, 2);
        let conn = upgraded.lock_conn().unwrap();
        let idx_count: i64 = conn
            .query_row(
                "SELECT COUNT(*) FROM sqlite_master WHERE type='index'
                 AND name IN ('idx_workload_queue_status', 'idx_workload_queue_computer', 'idx_workload_queue_idempotency')",
                [],
                |r| r.get(0),
            )
            .unwrap();
        assert_eq!(idx_count, 3);
    }

    #[test]
    fn migration_24_to_25_adds_mobile_gateway_and_preserves_b19_data() {
        let dir = tempfile::tempdir().unwrap();
        let path = dir.path().join("mbots.db");
        let db = Database::open(&path).unwrap();
        let secrets = crate::secrets::SecretStore::new(dir.path().to_path_buf());
        let _id = db.ensure_local_device_identity(&secrets).unwrap();
        let now = now_unix_ms();
        {
            let conn = db.lock_conn().unwrap();
            conn.execute(
                "INSERT INTO minions
                 (id, name, role_id, character_id, palette_id, folder, permission_level, created_at, updated_at)
                 VALUES ('bot-m01', 'Bramble', 'sales', 'bramble', 'sky', 'bramble', 'ask', ?1, ?1)",
                params![now],
            )
            .unwrap();
        }
        drop(db);

        // Downgrade cleanly to schema 24 (pre-B9 M.01)
        {
            let conn = Connection::open(&path).unwrap();
            drop_v25_tables(&conn);
            conn.execute_batch("PRAGMA user_version = 24;").unwrap();
        }

        // Reopen -> Migration 24 -> 25 applies cleanly, preserves bots, and adds all 4 mobile tables & 4 indexes.
        let upgraded = Database::open(&path).unwrap();
        assert_eq!(upgraded.schema_version().unwrap(), LATEST_SCHEMA_VERSION);
        let bots = upgraded.list_minions().unwrap();
        assert_eq!(bots.len(), 1);
        assert_eq!(bots[0].id, "bot-m01");

        let conn = upgraded.lock_conn().unwrap();
        let table_count: i64 = conn
            .query_row(
                "SELECT COUNT(*) FROM sqlite_master WHERE type='table'
                 AND name IN ('mobile_gateway_config', 'mobile_pairing_invites', 'paired_phones', 'mobile_activity_log')",
                [],
                |r| r.get(0),
            )
            .unwrap();
        assert_eq!(table_count, 4);
        let idx_count: i64 = conn
            .query_row(
                "SELECT COUNT(*) FROM sqlite_master WHERE type='index'
                 AND name IN ('idx_mobile_invites_expires', 'idx_mobile_paired_status', 'idx_mobile_activity_created', 'idx_mobile_activity_phone')",
                [],
                |r| r.get(0),
            )
            .unwrap();
        assert_eq!(idx_count, 4);
    }

    #[test]
    fn migration_25_to_26_adds_muse_tables_and_preserves_b9_mobile() {
        let dir = tempfile::tempdir().unwrap();
        let path = dir.path().join("mbots.db");
        let db = Database::open(&path).unwrap();
        let now = now_unix_ms();
        {
            let conn = db.lock_conn().unwrap();
            conn.execute(
                "INSERT INTO minions
                 (id, name, role_id, character_id, palette_id, folder, permission_level, created_at, updated_at)
                 VALUES ('bot-mu01', 'Bramble', 'sales', 'bramble', 'sky', 'bramble', 'ask', ?1, ?1)",
                params![now],
            )
            .unwrap();
            conn.execute(
                "INSERT OR REPLACE INTO mobile_gateway_config
                 (id, enabled, port, active_route_kind, relay_url, updated_at)
                 VALUES (1, 0, 48164, 'lan', '', ?1)",
                params![now],
            )
            .unwrap();
        }
        drop(db);

        // Downgrade cleanly to schema 25 (pre-MU.01)
        {
            let conn = Connection::open(&path).unwrap();
            drop_v26_tables(&conn);
            conn.execute_batch("PRAGMA user_version = 25;").unwrap();
        }

        // Reopen -> Migration 25 -> 26 applies cleanly, preserves bots & mobile config, keeps ui_mode unset (defaults to full)
        let upgraded = Database::open(&path).unwrap();
        assert_eq!(upgraded.schema_version().unwrap(), LATEST_SCHEMA_VERSION);
        assert_eq!(upgraded.get_setting("ui_mode").unwrap(), None);
        let bots = upgraded.list_minions().unwrap();
        assert_eq!(bots.len(), 1);
        assert_eq!(bots[0].id, "bot-mu01");

        let conn = upgraded.lock_conn().unwrap();
        let table_count: i64 = conn
            .query_row(
                "SELECT COUNT(*) FROM sqlite_master WHERE type='table'
                 AND name IN ('muse_threads', 'muse_messages', 'muse_tasks', 'muse_task_steps')",
                [],
                |r| r.get(0),
            )
            .unwrap();
        assert_eq!(table_count, 4);
        let idx_count: i64 = conn
            .query_row(
                "SELECT COUNT(*) FROM sqlite_master WHERE type='index'
                 AND name IN ('idx_muse_threads_updated', 'idx_muse_messages_thread', 'idx_muse_tasks_thread', 'idx_muse_tasks_status', 'idx_muse_task_steps_task')",
                [],
                |r| r.get(0),
            )
            .unwrap();
        assert_eq!(idx_count, 5);
    }

    #[test]
    fn migration_26_to_27_adds_muse_spaces_and_heartbeats_preserving_mu01() {
        let dir = tempfile::tempdir().unwrap();
        let path = dir.path().join("mbots.db");
        let db = Database::open(&path).unwrap();
        let now = now_unix_ms();
        {
            let conn = db.lock_conn().unwrap();
            conn.execute(
                "INSERT INTO muse_threads
                 (id, title, pinned, archived, last_message_preview, last_message_at, created_at, updated_at)
                 VALUES ('mth-mu01-keep', 'Morning Review', 1, 0, 'All clear', ?1, ?1, ?1)",
                params![now],
            )
            .unwrap();
        }
        drop(db);

        // Downgrade cleanly to schema 26 (MU.01)
        {
            let conn = Connection::open(&path).unwrap();
            drop_v27_tables(&conn);
            conn.execute_batch("PRAGMA user_version = 26;").unwrap();
        }

        // Reopen -> Migration 26 -> 27 applies cleanly, preserves MU.01 thread, creates 4 tables + 5 indexes
        let upgraded = Database::open(&path).unwrap();
        assert_eq!(upgraded.schema_version().unwrap(), LATEST_SCHEMA_VERSION);
        let conn = upgraded.lock_conn().unwrap();
        let kept: i64 = conn
            .query_row("SELECT COUNT(*) FROM muse_threads WHERE id = 'mth-mu01-keep'", [], |r| r.get(0))
            .unwrap();
        assert_eq!(kept, 1);

        let table_count: i64 = conn
            .query_row(
                "SELECT COUNT(*) FROM sqlite_master WHERE type='table'
                 AND name IN ('muse_spaces', 'muse_space_widgets', 'muse_heartbeats', 'muse_heartbeat_runs')",
                [],
                |r| r.get(0),
            )
            .unwrap();
        assert_eq!(table_count, 4);
        let idx_count: i64 = conn
            .query_row(
                "SELECT COUNT(*) FROM sqlite_master WHERE type='index'
                 AND name IN ('idx_muse_spaces_pinned_order', 'idx_muse_space_widgets_space', 'idx_muse_heartbeats_enabled_next', 'idx_muse_heartbeat_runs_unread', 'idx_muse_heartbeat_runs_hb')",
                [],
                |r| r.get(0),
            )
            .unwrap();
        assert_eq!(idx_count, 5);
    }

    #[test]
    fn migration_27_to_28_adds_messenger_tables_defaults_off_and_preserves_mu02() {
        let dir = tempfile::tempdir().unwrap();
        let path = dir.path().join("mbots.db");
        let db = Database::open(&path).unwrap();
        let now = now_unix_ms();
        {
            let conn = db.lock_conn().unwrap();
            conn.execute(
                "INSERT INTO muse_spaces
                 (id, title, description, icon_key, template_kind, pinned, sort_order, created_at, updated_at)
                 VALUES ('mspace-keep', 'Pipeline', 'Open deals', 'briefcase', 'pipeline', 1, 1, ?1, ?1)",
                params![now],
            )
            .unwrap();
        }
        drop(db);

        // Downgrade cleanly to schema 27 (MU.02/MU.03)
        {
            let conn = Connection::open(&path).unwrap();
            drop_v28_tables(&conn);
            conn.execute_batch("PRAGMA user_version = 27;").unwrap();
        }

        let upgraded = Database::open(&path).unwrap();
        assert_eq!(upgraded.schema_version().unwrap(), LATEST_SCHEMA_VERSION);
        let conn = upgraded.lock_conn().unwrap();
        let kept: i64 = conn
            .query_row("SELECT COUNT(*) FROM muse_spaces WHERE id = 'mspace-keep'", [], |r| r.get(0))
            .unwrap();
        assert_eq!(kept, 1);

        // Both connectors seeded strictly OFF by default
        let enabled_cnt: i64 = conn
            .query_row("SELECT COUNT(*) FROM muse_messengers WHERE enabled != 0", [], |r| r.get(0))
            .unwrap();
        assert_eq!(enabled_cnt, 0);
        let seeded_cnt: i64 = conn
            .query_row("SELECT COUNT(*) FROM muse_messengers", [], |r| r.get(0))
            .unwrap();
        assert_eq!(seeded_cnt, 2);

        let table_count: i64 = conn
            .query_row(
                "SELECT COUNT(*) FROM sqlite_master WHERE type='table'
                 AND name IN ('muse_messengers', 'muse_messenger_sessions', 'muse_messenger_approvals', 'muse_messenger_log')",
                [],
                |r| r.get(0),
            )
            .unwrap();
        assert_eq!(table_count, 4);
        let idx_count: i64 = conn
            .query_row(
                "SELECT COUNT(*) FROM sqlite_master WHERE type='index'
                 AND name IN ('idx_muse_messenger_sessions_plat', 'idx_muse_messenger_approvals_status', 'idx_muse_messenger_approvals_target', 'idx_muse_messenger_log_created', 'idx_muse_messenger_log_plat')",
                [],
                |r| r.get(0),
            )
            .unwrap();
        assert_eq!(idx_count, 5);
    }
}
