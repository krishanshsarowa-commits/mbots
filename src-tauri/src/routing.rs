use crate::cli::{
    find_cli_binary, resolve_account_exec_env, CliProviderId, CliTurnOutcome, ProviderAccountStatus,
    ProviderAccountsRoot,
};
use crate::db::{
    AutoCostPreference, Database, Minion, ModelSelectionMode, ProviderAccount, RoutingAuditMeta,
    LOCAL_COMPUTER_ID,
};
use crate::scheduler::resolve_backup_account;
use crate::team::{resolve_minion_account, ResolvedAccount};
use crate::usage::{model_blended_cost_per_million, now_ms};
use crate::usage_dashboard::CollapsedQuotaLimit;
use serde::{Deserialize, Serialize};
use std::collections::{HashMap, HashSet};
use std::sync::{Arc, Mutex, OnceLock};
use std::time::{Duration, Instant};

const COOLDOWN_TTL: Duration = Duration::from_secs(120);
const MAX_COOLDOWN_ENTRIES: usize = 128;
const EXHAUSTED_USED_PERCENT: f64 = 98.0;
const NEAR_LIMIT_USED_PERCENT: f64 = 90.0;
const LOW_HEADROOM_USED_PERCENT: f64 = 75.0;

// -----------------------------------------------------------------------------
// Unified Side-Effect Fence (No Duplicate External Actions, Payments, Delegations)
// -----------------------------------------------------------------------------

#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum SideEffectKind {
    PaymentAttempted,
    ExternalActionDispatched,
    ExternalActionRequested,
    BrowserMutationAttempted,
    DelegationDispatched,
    ChannelHandoffDispatched,
    CliToolActivityObserved,
    PartialOutputEmitted,
    OwnerInterrupted,
}

impl SideEffectKind {
    /// Higher severity wins when multiple events occur so owner messaging names the most
    /// consequential action (e.g., a payment or external send rather than partial text).
    fn severity(self) -> u8 {
        match self {
            Self::PaymentAttempted => 90,
            Self::ExternalActionDispatched => 80,
            Self::ExternalActionRequested => 70,
            Self::BrowserMutationAttempted => 65,
            Self::DelegationDispatched => 60,
            Self::ChannelHandoffDispatched => 55,
            Self::CliToolActivityObserved => 45,
            Self::PartialOutputEmitted => 30,
            Self::OwnerInterrupted => 10,
        }
    }

    pub fn is_external_or_team_action(self) -> bool {
        matches!(
            self,
            Self::PaymentAttempted
                | Self::ExternalActionDispatched
                | Self::ExternalActionRequested
                | Self::BrowserMutationAttempted
                | Self::DelegationDispatched
                | Self::ChannelHandoffDispatched
                | Self::CliToolActivityObserved
        )
    }
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct RecordedSideEffect {
    pub kind: SideEffectKind,
    pub detail: String,
}

#[derive(Debug, Default)]
struct FallbackFenceState {
    effects: Vec<RecordedSideEffect>,
}

/// Shared, thread-safe side-effect fence for one logical turn (Chat, Delegation,
/// Channel reply, Schedule run, or Briefing digest). Any non-read external action,
/// payment, browser mutation, delegation, handoff, tool call, partial output, or
/// owner cancellation permanently blocks automatic fallback/retry for that turn.
#[derive(Debug, Clone, Default)]
pub struct FallbackFence {
    inner: Arc<Mutex<FallbackFenceState>>,
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub enum FallbackDecision {
    SafeToFallback,
    Cancelled,
    Blocked {
        kind: SideEffectKind,
        detail: String,
        owner_message: String,
    },
}

impl FallbackFence {
    pub fn new() -> Self {
        Self::default()
    }

    pub fn record(&self, kind: SideEffectKind, detail: impl Into<String>) {
        let clean: String = detail
            .into()
            .trim()
            .chars()
            .filter(|c| !c.is_control())
            .take(140)
            .collect();
        if let Ok(mut guard) = self.inner.lock() {
            guard.effects.push(RecordedSideEffect {
                kind,
                detail: clean,
            });
        }
    }

    pub fn has_any_effect(&self) -> bool {
        self.inner
            .lock()
            .map(|g| !g.effects.is_empty())
            .unwrap_or(true)
    }

    pub fn has_external_or_team_action(&self) -> bool {
        self.inner
            .lock()
            .map(|g| g.effects.iter().any(|e| e.kind.is_external_or_team_action()))
            .unwrap_or(true)
    }

    /// Evaluates whether a failed primary attempt is safe to fall back automatically.
    /// Fail-closed: if the mutex is poisoned, any side effect was recorded, the run was
    /// cancelled, or the primary emitted tool events or partial output, automatic fallback
    /// is strictly prohibited.
    pub fn evaluate_after_failure(
        &self,
        cancelled: bool,
        outcome: Option<&CliTurnOutcome>,
    ) -> FallbackDecision {
        if cancelled || outcome.is_some_and(|o| o.status == "stopped") {
            return FallbackDecision::Cancelled;
        }
        let guard = match self.inner.lock() {
            Ok(g) => g,
            Err(_) => {
                return FallbackDecision::Blocked {
                    kind: SideEffectKind::CliToolActivityObserved,
                    detail: "Uncertain turn state".into(),
                    owner_message: "The AI provider stopped in an uncertain state. M Bots did not retry automatically so nothing is repeated. Review recent activity before trying again.".into(),
                };
            }
        };

        let mut most_severe = guard
            .effects
            .iter()
            .max_by_key(|e| e.kind.severity())
            .cloned();
        drop(guard);

        // Belt-and-suspenders defensive check on the returned CLI outcome itself.
        if let Some(out) = outcome {
            if !out.tool_events.is_empty() {
                let candidate = RecordedSideEffect {
                    kind: SideEffectKind::CliToolActivityObserved,
                    detail: out
                        .tool_events
                        .first()
                        .map(|t| t.name.clone())
                        .unwrap_or_default(),
                };
                if most_severe
                    .as_ref()
                    .is_none_or(|cur| candidate.kind.severity() > cur.kind.severity())
                {
                    most_severe = Some(candidate);
                }
            } else if !out.content.trim().is_empty() {
                let candidate = RecordedSideEffect {
                    kind: SideEffectKind::PartialOutputEmitted,
                    detail: String::new(),
                };
                if most_severe
                    .as_ref()
                    .is_none_or(|cur| candidate.kind.severity() > cur.kind.severity())
                {
                    most_severe = Some(candidate);
                }
            }
        }

        let Some(effect) = most_severe else {
            return FallbackDecision::SafeToFallback;
        };

        if effect.kind == SideEffectKind::OwnerInterrupted {
            return FallbackDecision::Cancelled;
        }

        let owner_message = format_blocked_message(effect.kind, &effect.detail);
        FallbackDecision::Blocked {
            kind: effect.kind,
            detail: effect.detail,
            owner_message,
        }
    }
}

pub fn format_blocked_message(kind: SideEffectKind, detail: &str) -> String {
    let clean_detail = detail.trim();
    let suffix = if clean_detail.is_empty() {
        String::new()
    } else {
        format!(" ({clean_detail})")
    };
    match kind {
        SideEffectKind::PaymentAttempted => format!(
            "The AI provider stopped after a payment action{suffix}. M Bots did not retry automatically so nothing is paid twice. Check your app before trying again."
        ),
        SideEffectKind::ExternalActionDispatched => format!(
            "The AI provider stopped after running an external action{suffix}. M Bots did not retry automatically so nothing is sent or changed twice. Check your app before trying again."
        ),
        SideEffectKind::ExternalActionRequested => format!(
            "The AI provider stopped after requesting approval for an external action{suffix}. M Bots did not retry automatically so nothing is repeated. Review the action before trying again."
        ),
        SideEffectKind::BrowserMutationAttempted => format!(
            "The AI provider stopped after an interactive browser action{suffix}. M Bots did not retry automatically so actions are not repeated. Check the browser before trying again."
        ),
        SideEffectKind::DelegationDispatched => format!(
            "The AI provider stopped after delegating work to your team{suffix}. M Bots did not retry automatically so teammates are not run twice."
        ),
        SideEffectKind::ChannelHandoffDispatched => format!(
            "The AI provider stopped after handing off work in this channel{suffix}. M Bots did not retry automatically so teammates are not run twice."
        ),
        SideEffectKind::CliToolActivityObserved => format!(
            "The AI provider stopped after running tool steps{suffix}. M Bots did not retry automatically because prior actions may already have taken effect. Check the result before trying again."
        ),
        SideEffectKind::PartialOutputEmitted => {
            "The AI provider stopped mid-reply. M Bots did not retry automatically to avoid repeating partial work. Review the reply and try again if needed.".into()
        }
        SideEffectKind::OwnerInterrupted => "Stopped before finishing.".into(),
    }
}

// -----------------------------------------------------------------------------
// In-Memory Readiness Cache & Transient Clean-Failure Cooldowns
// -----------------------------------------------------------------------------

#[derive(Default)]
struct RoutingRuntimeCache {
    statuses: HashMap<String, ProviderAccountStatus>,
    cooldowns: HashMap<(String, Option<String>), Instant>,
}

fn routing_cache() -> &'static Mutex<RoutingRuntimeCache> {
    static CACHE: OnceLock<Mutex<RoutingRuntimeCache>> = OnceLock::new();
    CACHE.get_or_init(|| Mutex::new(RoutingRuntimeCache::default()))
}

pub fn update_cached_account_statuses(statuses: &[ProviderAccountStatus]) {
    if let Ok(mut cache) = routing_cache().lock() {
        for status in statuses {
            cache.statuses.insert(status.id.clone(), status.clone());
            if status.ready {
                cache.cooldowns.retain(|(aid, _), _| aid != &status.id);
            }
        }
    }
}

pub fn update_cached_single_account_status(status: &ProviderAccountStatus) {
    if let Ok(mut cache) = routing_cache().lock() {
        cache.statuses.insert(status.id.clone(), status.clone());
        if status.ready {
            cache.cooldowns.retain(|(aid, _), _| aid != &status.id);
        }
    }
}

pub fn invalidate_cached_account_status(account_id: &str) {
    if let Ok(mut cache) = routing_cache().lock() {
        cache.statuses.remove(account_id);
        cache.cooldowns.retain(|(aid, _), _| aid != account_id);
    }
}

pub fn record_clean_provider_failure(account_id: Option<&str>, model_id: Option<&str>) {
    let Some(aid) = account_id.map(str::trim).filter(|s| !s.is_empty()) else {
        return;
    };
    if let Ok(mut cache) = routing_cache().lock() {
        let now = Instant::now();
        cache
            .cooldowns
            .retain(|_, ts| now.saturating_duration_since(*ts) < COOLDOWN_TTL);
        if cache.cooldowns.len() >= MAX_COOLDOWN_ENTRIES {
            cache.cooldowns.clear();
        }
        cache.cooldowns.insert(
            (
                aid.to_string(),
                model_id.map(str::trim).filter(|s| !s.is_empty()).map(str::to_string),
            ),
            now,
        );
    }
}

pub fn record_provider_success(account_id: Option<&str>, model_id: Option<&str>) {
    let Some(aid) = account_id.map(str::trim).filter(|s| !s.is_empty()) else {
        return;
    };
    if let Ok(mut cache) = routing_cache().lock() {
        let model_key = model_id
            .map(str::trim)
            .filter(|s| !s.is_empty())
            .map(str::to_string);
        cache.cooldowns.remove(&(aid.to_string(), model_key));
    }
}

fn is_in_cooldown(account_id: &str, model_id: Option<&str>) -> bool {
    let Ok(cache) = routing_cache().lock() else {
        return false;
    };
    let now = Instant::now();
    let specific_key = (
        account_id.to_string(),
        model_id
            .map(str::trim)
            .filter(|s| !s.is_empty())
            .map(str::to_string),
    );
    let generic_key = (account_id.to_string(), None);
    cache
        .cooldowns
        .get(&specific_key)
        .or_else(|| cache.cooldowns.get(&generic_key))
        .is_some_and(|ts| now.saturating_duration_since(*ts) < COOLDOWN_TTL)
}

#[cfg(test)]
pub fn clear_routing_runtime_cache_for_tests() {
    if let Ok(mut cache) = routing_cache().lock() {
        cache.statuses.clear();
        cache.cooldowns.clear();
    }
}

// -----------------------------------------------------------------------------
// Deterministic Local Auto Router
// -----------------------------------------------------------------------------

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum TurnKind {
    Chat,
    Delegation,
    Channel,
    Schedule,
    BriefingDigest,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum TaskTier {
    Quick,
    Standard,
    Deep,
    ToolAction,
}

impl TaskTier {
    pub fn label(self) -> &'static str {
        match self {
            Self::Quick => "quick task",
            Self::Standard => "standard task",
            Self::Deep => "deep analysis task",
            Self::ToolAction => "action task",
        }
    }
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
enum ModelTier {
    Economy,
    Standard,
    Frontier,
}

#[derive(Debug, Clone)]
enum QuotaHealth {
    Healthy { remaining_pct: f64 },
    Low { remaining_pct: f64 },
    NearLimit { remaining_pct: f64 },
    Exhausted { window_label: String },
    Unknown,
}

#[derive(Debug, Clone)]
pub struct PlannedCandidate {
    pub resolved: ResolvedAccount,
    pub selection_mode: ModelSelectionMode,
    pub selection_reason: Option<String>,
    pub fallback_tag: Option<&'static str>, // None for primary, Some("used_backup") or Some("used_auto_fallback")
}

#[derive(Debug, Clone)]
pub struct RoutingPlan {
    pub mode: ModelSelectionMode,
    pub knowledge_isolated: bool,
    pub primary: PlannedCandidate,
    pub fallback: Option<PlannedCandidate>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct AutoSelectionPreview {
    pub available: bool,
    pub cost_preference: AutoCostPreference,
    pub task_tier: TaskTier,
    pub account_id: Option<String>,
    pub account_name: Option<String>,
    pub provider_id: Option<String>,
    pub model_id: Option<String>,
    pub selection_reason: String,
    pub eligible_count: usize,
    pub skipped_exhausted_count: usize,
    pub skipped_excluded_count: usize,
    #[serde(default)]
    pub knowledge_isolation_required: bool,
    #[serde(default)]
    pub skipped_unisolated_count: usize,
}

pub fn classify_task_tier(
    role_id: &str,
    turn_kind: TurnKind,
    prompt: &str,
    has_workflow: bool,
    has_connected_apps: bool,
) -> TaskTier {
    if has_workflow {
        return TaskTier::ToolAction;
    }
    if turn_kind == TurnKind::BriefingDigest {
        return TaskTier::Deep;
    }
    let trimmed = prompt.trim();
    let lower = trimmed.to_ascii_lowercase();
    let char_len = trimmed.chars().count();

    let action_cues = [
        "send email",
        "send an email",
        "create invoice",
        "pay ",
        "refund",
        "charge ",
        "book ",
        "schedule ",
        "post to",
        "open browser",
        "fill out",
        "submit ",
        "update crm",
    ];
    if has_connected_apps && action_cues.iter().any(|k| lower.contains(k)) {
        return TaskTier::ToolAction;
    }

    let deep_cues = [
        "analyz",
        "analys",
        "forecast",
        "strategy",
        "strategic",
        "architect",
        "audit",
        "reconcil",
        "debug",
        "refactor",
        "compare",
        "synthesize",
        "synthesise",
        "budget",
        "cash flow",
        "quarterly",
        "proposal",
        "contract",
        "deep dive",
        "multi-step",
    ];
    if char_len >= 600
        || deep_cues.iter().any(|k| lower.contains(k))
        || (matches!(role_id, "ceo" | "cfo" | "analyst")
            && matches!(turn_kind, TurnKind::Delegation | TurnKind::Schedule)
            && char_len >= 120)
    {
        return TaskTier::Deep;
    }

    if char_len > 0 && char_len <= 140 && matches!(turn_kind, TurnKind::Chat | TurnKind::Channel) {
        return TaskTier::Quick;
    }

    TaskTier::Standard
}

fn classify_model_tier(model_id: Option<&str>) -> ModelTier {
    let Some(raw) = model_id.map(str::trim).filter(|s| !s.is_empty()) else {
        return ModelTier::Standard;
    };
    let lower = raw.to_ascii_lowercase();
    let bare = lower.rsplit('/').next().unwrap_or(&lower);
    let base = bare.split('#').next().unwrap_or(bare);

    if base.contains("mini")
        || base.contains("haiku")
        || base.contains("flash")
        || base.contains("nano")
        || base.contains("lite")
        || base.contains("big-pickle")
    {
        ModelTier::Economy
    } else if base.contains("opus")
        || base.starts_with("o3")
        || base.contains("pro")
        || base.contains("5.4") && !base.contains("mini")
    {
        ModelTier::Frontier
    } else {
        ModelTier::Standard
    }
}

fn provider_tie_rank(provider: CliProviderId) -> i32 {
    match provider {
        CliProviderId::Codex => 4,
        CliProviderId::Claude => 3,
        CliProviderId::Opencode => 2,
        CliProviderId::Antigravity => 1,
    }
}

fn evaluate_account_quota(
    account_id: &str,
    collapsed: &[CollapsedQuotaLimit],
) -> QuotaHealth {
    let mut worst_used: Option<(f64, String)> = None;
    for win in collapsed {
        let applies = win
            .members
            .iter()
            .any(|m| m.computer_id == LOCAL_COMPUTER_ID && m.account_id == account_id);
        if !applies || win.status != "available" {
            continue;
        }
        let Some(used) = win.used_percent.filter(|v| v.is_finite()) else {
            continue;
        };
        let clamped = used.clamp(0.0, 100.0);
        if worst_used.as_ref().is_none_or(|(prev, _)| clamped > *prev) {
            worst_used = Some((clamped, win.window_label.clone()));
        }
    }
    let Some((used, window_label)) = worst_used else {
        return QuotaHealth::Unknown;
    };
    let remaining = (100.0 - used).clamp(0.0, 100.0);
    if used >= EXHAUSTED_USED_PERCENT {
        QuotaHealth::Exhausted { window_label }
    } else if used >= NEAR_LIMIT_USED_PERCENT {
        QuotaHealth::NearLimit {
            remaining_pct: remaining,
        }
    } else if used >= LOW_HEADROOM_USED_PERCENT {
        QuotaHealth::Low {
            remaining_pct: remaining,
        }
    } else {
        QuotaHealth::Healthy {
            remaining_pct: remaining,
        }
    }
}

fn has_open_budget_warning(
    open_alerts: &[(String, String)],
    account: &ProviderAccount,
    minion_id: Option<&str>,
) -> bool {
    open_alerts.iter().any(|(kind, scope_id)| match kind.as_str() {
        "account" => scope_id == &account.id,
        "provider" => scope_id == &account.provider_id,
        "bot" => minion_id.is_some_and(|mid| mid == scope_id),
        "workspace" => true,
        _ => false,
    })
}

fn has_account_or_provider_budget_warning(
    open_alerts: &[(String, String)],
    account: &ProviderAccount,
) -> bool {
    open_alerts.iter().any(|(kind, scope_id)| match kind.as_str() {
        "account" => scope_id == &account.id,
        "provider" => scope_id == &account.provider_id,
        _ => false,
    })
}

#[derive(Debug, Clone)]
struct ScoredCandidate {
    account: ProviderAccount,
    provider: CliProviderId,
    model: Option<String>,
    quota: QuotaHealth,
    has_budget_warning: bool,
    score: i64,
}

struct RankedAutoPool {
    scored: Vec<ScoredCandidate>,
    skipped_exhausted: Vec<(String, String)>,
    skipped_excluded_count: usize,
    skipped_unisolated_count: usize,
}

struct ScoreInput<'a> {
    account: &'a ProviderAccount,
    model: Option<&'a str>,
    task_tier: TaskTier,
    cost_pref: AutoCostPreference,
    quota: &'a QuotaHealth,
    has_scoped_warning: bool,
    has_any_warning: bool,
    in_cooldown: bool,
    is_default_account: bool,
}

fn candidate_models_for_account(
    account: &ProviderAccount,
    provider: CliProviderId,
    cached_status: Option<&ProviderAccountStatus>,
    system_default_model: Option<&str>,
) -> Vec<Option<String>> {
    let mut seen: HashSet<String> = HashSet::new();
    let mut models: Vec<Option<String>> = Vec::new();
    let mut push_model = |m: &str| {
        let trimmed = m.trim();
        if !trimmed.is_empty() && seen.insert(trimmed.to_string()) {
            models.push(Some(trimmed.to_string()));
        }
    };

    if let Some(ref dm) = account.default_model {
        push_model(dm);
    }
    if account.profile_kind == "system" {
        if let Some(sdm) = system_default_model {
            push_model(sdm);
        }
    }
    if let Some(st) = cached_status {
        for m in &st.models {
            push_model(m);
        }
    }
    for m in provider.fallback_models() {
        push_model(&m);
    }
    if models.is_empty() {
        models.push(None);
    }
    models
}

fn score_candidate(input: &ScoreInput<'_>) -> i64 {
    let mut score: i64 = 0;

    // 1. Quota headroom (non-expired collapsed shared-subscription limits).
    score += match input.quota {
        QuotaHealth::Healthy { .. } => 30,
        QuotaHealth::Low { .. } => 6,
        QuotaHealth::NearLimit { .. } => -45,
        QuotaHealth::Unknown => 0,
        QuotaHealth::Exhausted { .. } => -10_000,
    };

    // 2. Cost preference x Task tier x Model tier.
    let model_tier = classify_model_tier(input.model);
    let blended_cost = input.model.and_then(model_blended_cost_per_million);
    match input.cost_pref {
        AutoCostPreference::SaveCost => {
            score += match model_tier {
                ModelTier::Economy => 32,
                ModelTier::Standard => 10,
                ModelTier::Frontier => -22,
            };
            if let Some(c) = blended_cost {
                if c <= 1.2 {
                    score += 12;
                } else if c <= 5.0 {
                    score += 4;
                } else if c >= 15.0 {
                    score -= 14;
                }
            }
            if input.has_scoped_warning {
                score -= 28;
            } else if input.has_any_warning && model_tier == ModelTier::Frontier {
                score -= 10;
            }
        }
        AutoCostPreference::Balanced => {
            score += match (input.task_tier, model_tier) {
                (TaskTier::Quick, ModelTier::Economy) => 26,
                (TaskTier::Quick, ModelTier::Standard) => 14,
                (TaskTier::Quick, ModelTier::Frontier) => -8,
                (TaskTier::Standard | TaskTier::ToolAction, ModelTier::Standard) => 26,
                (TaskTier::Standard | TaskTier::ToolAction, ModelTier::Frontier) => 14,
                (TaskTier::Standard | TaskTier::ToolAction, ModelTier::Economy) => 12,
                (TaskTier::Deep, ModelTier::Frontier) => 28,
                (TaskTier::Deep, ModelTier::Standard) => 20,
                (TaskTier::Deep, ModelTier::Economy) => -6,
            };
            if input.has_scoped_warning {
                score -= 16;
            }
        }
        AutoCostPreference::BestQuality => {
            score += match (input.task_tier, model_tier) {
                (TaskTier::Deep | TaskTier::ToolAction, ModelTier::Frontier) => 34,
                (TaskTier::Deep | TaskTier::ToolAction, ModelTier::Standard) => 20,
                (TaskTier::Deep | TaskTier::ToolAction, ModelTier::Economy) => -16,
                (TaskTier::Quick | TaskTier::Standard, ModelTier::Frontier) => 26,
                (TaskTier::Quick | TaskTier::Standard, ModelTier::Standard) => 22,
                (TaskTier::Quick | TaskTier::Standard, ModelTier::Economy) => 2,
            };
            if input.has_scoped_warning {
                score -= 6;
            }
        }
    }

    // 3. Recent transient failure cooldown.
    if input.in_cooldown {
        score -= 60;
    }

    // 4. Deterministic slight preference for default account & preferred model match.
    if input.is_default_account {
        score += 2;
    }
    if input
        .account
        .default_model
        .as_deref()
        .is_some_and(|dm| Some(dm) == input.model)
    {
        score += 1;
    }
    score
}

fn format_quota_note(quota: &QuotaHealth) -> String {
    match quota {
        QuotaHealth::Healthy { remaining_pct } | QuotaHealth::Low { remaining_pct } => {
            format!("{}% limit left", remaining_pct.round() as i64)
        }
        QuotaHealth::NearLimit { remaining_pct } => {
            format!("{}% limit left (low)", remaining_pct.round() as i64)
        }
        QuotaHealth::Exhausted { window_label } => format!("{window_label} limit reached"),
        QuotaHealth::Unknown => "limit unknown".into(),
    }
}

fn format_auto_reason(
    chosen: &ScoredCandidate,
    task_tier: TaskTier,
    cost_pref: AutoCostPreference,
    skipped_exhausted: &[(String, String)],
    avoided_warning: Option<&str>,
    knowledge_isolated: bool,
) -> String {
    let model_part = chosen
        .model
        .as_deref()
        .map(|m| format!(" · {m}"))
        .unwrap_or_default();
    let quota_note = format_quota_note(&chosen.quota);
    let iso_note = if knowledge_isolated {
        ", isolated knowledge mode"
    } else {
        ""
    };
    let mut reason = format!(
        "Auto chose {}{} — {}, {} cost, {}{}",
        chosen.account.name,
        model_part,
        task_tier.label(),
        cost_pref.label(),
        quota_note,
        iso_note,
    );
    if let Some((acct_name, win_label)) = skipped_exhausted.first() {
        reason.push_str(&format!(" (skipped {acct_name}: {win_label} limit reached)"));
    } else if let Some(warn_name) = avoided_warning {
        reason.push_str(&format!(" (avoided {warn_name}: active spend warning)"));
    }
    reason.push('.');
    reason.chars().take(240).collect()
}

fn rank_auto_candidates(
    db: &Database,
    accounts_root: Option<&ProviderAccountsRoot>,
    minion_id: Option<&str>,
    task_tier: TaskTier,
    cost_pref: AutoCostPreference,
    require_knowledge_isolation: bool,
    status_overrides: Option<&HashMap<String, ProviderAccountStatus>>,
) -> Result<RankedAutoPool, String> {
    let accounts = db.list_provider_accounts(Some(LOCAL_COMPUTER_ID))?;
    let now = now_ms();
    let collapsed_quotas = db.list_collapsed_quota_windows(now).unwrap_or_default();
    let open_alerts = db.list_open_budget_alert_scopes().unwrap_or_default();
    let default_acct_id = db
        .get_setting("default_provider_account_id")
        .ok()
        .flatten()
        .map(|s| s.trim().to_string())
        .filter(|s| !s.is_empty());

    let cached_map: HashMap<String, ProviderAccountStatus> = match status_overrides {
        Some(map) => map.clone(),
        None => routing_cache()
            .lock()
            .map(|c| c.statuses.clone())
            .unwrap_or_default(),
    };

    let mut scored: Vec<ScoredCandidate> = Vec::new();
    let mut skipped_exhausted: Vec<(String, String)> = Vec::new();
    let mut skipped_excluded_count = 0usize;
    let mut skipped_unisolated_count = 0usize;

    for acct in accounts {
        if !acct.enabled {
            continue;
        }
        if !acct.auto_eligible {
            skipped_excluded_count += 1;
            continue;
        }
        let Ok(provider) = CliProviderId::from_str_id(&acct.provider_id) else {
            continue;
        };
        if require_knowledge_isolation && !provider.supports_knowledge_isolation() {
            skipped_unisolated_count += 1;
            continue;
        }

        let cached_status = cached_map.get(&acct.id);
        if let Some(st) = cached_status {
            if !st.ready {
                continue;
            }
        } else if let Some(root) = accounts_root {
            // Before the first background probe completes (or in headless tests), verify
            // the account's executable environment resolves and its binary exists.
            let Ok(exec_env) = resolve_account_exec_env(root, &acct) else {
                continue;
            };
            let has_bin = exec_env
                .binary_override
                .as_ref()
                .is_some_and(|p| p.is_file())
                || find_cli_binary(provider).is_some();
            if !has_bin {
                continue;
            }
        }

        let quota = evaluate_account_quota(&acct.id, &collapsed_quotas);
        if let QuotaHealth::Exhausted { ref window_label } = quota {
            skipped_exhausted.push((acct.name.clone(), window_label.clone()));
            continue;
        }

        let sys_default_model = if acct.profile_kind == "system" {
            db.get_setting(&format!("default_model:{}", provider.as_str()))
                .ok()
                .flatten()
                .filter(|s| !s.trim().is_empty())
        } else {
            None
        };
        let models =
            candidate_models_for_account(&acct, provider, cached_status, sys_default_model.as_deref());
        let scoped_warn = has_account_or_provider_budget_warning(&open_alerts, &acct);
        let any_warn = has_open_budget_warning(&open_alerts, &acct, minion_id);
        let is_default = default_acct_id.as_deref() == Some(acct.id.as_str());

        for model_opt in models {
            let cooldown = is_in_cooldown(&acct.id, model_opt.as_deref());
            let score = score_candidate(&ScoreInput {
                account: &acct,
                model: model_opt.as_deref(),
                task_tier,
                cost_pref,
                quota: &quota,
                has_scoped_warning: scoped_warn,
                has_any_warning: any_warn,
                in_cooldown: cooldown,
                is_default_account: is_default,
            });
            scored.push(ScoredCandidate {
                account: acct.clone(),
                provider,
                model: model_opt,
                quota: quota.clone(),
                has_budget_warning: scoped_warn,
                score,
            });
        }
    }

    scored.sort_by(|a, b| {
        b.score
            .cmp(&a.score)
            .then_with(|| provider_tie_rank(b.provider).cmp(&provider_tie_rank(a.provider)))
            .then_with(|| a.account.id.cmp(&b.account.id))
            .then_with(|| a.model.cmp(&b.model))
    });

    Ok(RankedAutoPool {
        scored,
        skipped_exhausted,
        skipped_excluded_count,
        skipped_unisolated_count,
    })
}

#[allow(clippy::too_many_arguments)]
pub fn plan_minion_turn(
    db: &Database,
    accounts_root: Option<&ProviderAccountsRoot>,
    minion: &Minion,
    role_id: &str,
    turn_kind: TurnKind,
    prompt: &str,
    has_workflow: bool,
    has_connected_apps: bool,
    detected_default: Option<&str>,
) -> Result<RoutingPlan, String> {
    plan_minion_turn_with_overrides(
        db,
        accounts_root,
        minion,
        role_id,
        turn_kind,
        prompt,
        has_workflow,
        has_connected_apps,
        detected_default,
        None,
    )
}

#[allow(clippy::too_many_arguments)]
pub fn plan_minion_turn_with_overrides(
    db: &Database,
    accounts_root: Option<&ProviderAccountsRoot>,
    minion: &Minion,
    role_id: &str,
    turn_kind: TurnKind,
    prompt: &str,
    has_workflow: bool,
    has_connected_apps: bool,
    detected_default: Option<&str>,
    status_overrides: Option<&HashMap<String, ProviderAccountStatus>>,
) -> Result<RoutingPlan, String> {
    let task_tier = classify_task_tier(role_id, turn_kind, prompt, has_workflow, has_connected_apps);
    let cost_preference = db.get_auto_cost_preference().unwrap_or_default();
    let require_knowledge_isolation = db
        .workspace_requires_knowledge_isolation()
        .unwrap_or(false);

    // Fixed selection strictly stays fixed and falls back ONLY to an explicitly configured backup.
    if minion.model_selection_mode == ModelSelectionMode::Fixed {
        let primary_resolved =
            resolve_minion_account(db, accounts_root, minion, detected_default)?;
        if require_knowledge_isolation && !primary_resolved.provider.supports_knowledge_isolation() {
            let role_name = db
                .get_role(&minion.role_id)
                .map(|r| r.name)
                .unwrap_or_else(|_| minion.role_id.clone());
            let err_msg = format!(
                "Protected knowledge blocked on {} — {} CLI can read local files outside Library permissions. Switch {} to Claude Code or OpenCode (verified isolated mode) in the model picker or AI Providers.",
                primary_resolved.provider.display_name(),
                primary_resolved.provider.display_name(),
                minion.name,
            );
            let _ = db.record_library_access_event(
                None,
                None,
                None,
                Some(&minion.id),
                Some(&minion.name),
                Some(&role_name),
                "blocked_provider",
                "blocked",
                Some(primary_resolved.provider.as_str()),
                &err_msg,
                None,
                None,
            );
            return Err(err_msg);
        }
        let backup_opt = resolve_backup_account(db, accounts_root, minion, &primary_resolved)
            .filter(|b| !require_knowledge_isolation || b.provider.supports_knowledge_isolation());
        return Ok(RoutingPlan {
            mode: ModelSelectionMode::Fixed,
            knowledge_isolated: require_knowledge_isolation,
            primary: PlannedCandidate {
                resolved: primary_resolved,
                selection_mode: ModelSelectionMode::Fixed,
                selection_reason: None,
                fallback_tag: None,
            },
            fallback: backup_opt.map(|b| PlannedCandidate {
                resolved: b,
                selection_mode: ModelSelectionMode::Fixed,
                selection_reason: None,
                fallback_tag: Some("used_backup"),
            }),
        });
    }

    // Auto selection ranks eligible accounts & models transparently.
    let RankedAutoPool {
        scored,
        skipped_exhausted,
        skipped_excluded_count: skipped_excluded,
        skipped_unisolated_count: skipped_unisolated,
    } = rank_auto_candidates(
        db,
        accounts_root,
        Some(&minion.id),
        task_tier,
        cost_preference,
        require_knowledge_isolation,
        status_overrides,
    )?;

    let Some(winner) = scored.first().cloned() else {
        if require_knowledge_isolation && skipped_unisolated > 0 {
            let role_name = db
                .get_role(&minion.role_id)
                .map(|r| r.name)
                .unwrap_or_else(|_| minion.role_id.clone());
            let err_msg = "Protected knowledge requires a verified isolated provider (Claude Code or OpenCode). Codex and Antigravity are blocked while restricted Library files are active. Connect or enable Claude Code or OpenCode in AI Providers.".to_string();
            let _ = db.record_library_access_event(
                None,
                None,
                None,
                Some(&minion.id),
                Some(&minion.name),
                Some(&role_name),
                "blocked_provider",
                "blocked",
                None,
                &err_msg,
                None,
                None,
            );
            return Err(err_msg);
        }
        if !skipped_exhausted.is_empty() {
            let names: Vec<String> = skipped_exhausted
                .iter()
                .map(|(n, w)| format!("{n} ({w})"))
                .collect();
            return Err(format!(
                "All Auto-eligible AI accounts have reached their known usage limits ({}). Wait for reset or pick a fixed account.",
                names.join(", ")
            ));
        }
        if skipped_excluded > 0 {
            return Err(
                "No Auto-eligible AI account is ready. Allow at least one ready account for Auto in AI Providers, or pick a fixed account."
                    .to_string(),
            );
        }
        return Err("Open AI Providers to connect an AI tool before using Auto.".to_string());
    };

    let avoided_warning = (!winner.has_budget_warning)
        .then(|| {
            scored
                .iter()
                .skip(1)
                .find(|c| c.has_budget_warning && c.account.id != winner.account.id)
                .map(|c| c.account.name.as_str())
        })
        .flatten();

    let primary_reason = format_auto_reason(
        &winner,
        task_tier,
        cost_preference,
        &skipped_exhausted,
        avoided_warning,
        require_knowledge_isolation,
    );
    let primary_exec_env = match accounts_root {
        Some(root) => Some(resolve_account_exec_env(root, &winner.account)?),
        None => None,
    };
    let primary_resolved = ResolvedAccount {
        account_id: Some(winner.account.id.clone()),
        account_name: winner.account.name.clone(),
        provider: winner.provider,
        model: winner.model.clone(),
        // Auto always runs on Default effort.
        reasoning_effort: None,
        exec_env: primary_exec_env,
    };

    // Safe fallback for Auto: explicit configured backup first (if distinct, isolated when required, and not exhausted),
    // otherwise next highest-ranked eligible Auto candidate (preferring a distinct account).
    let collapsed_quotas = db.list_collapsed_quota_windows(now_ms()).unwrap_or_default();
    let explicit_backup = resolve_backup_account(db, accounts_root, minion, &primary_resolved)
        .filter(|b| !require_knowledge_isolation || b.provider.supports_knowledge_isolation())
        .filter(|b| {
            b.account_id
                .as_deref()
                .is_none_or(|aid| !matches!(evaluate_account_quota(aid, &collapsed_quotas), QuotaHealth::Exhausted { .. }))
        });

    let fallback = if let Some(backup_resolved) = explicit_backup {
        Some(PlannedCandidate {
            resolved: backup_resolved,
            selection_mode: ModelSelectionMode::Auto,
            selection_reason: Some(primary_reason.clone()),
            fallback_tag: Some("used_backup"),
        })
    } else {
        let next_candidate = scored
            .iter()
            .skip(1)
            .find(|c| c.account.id != winner.account.id)
            .or_else(|| {
                scored
                    .iter()
                    .skip(1)
                    .find(|c| c.account.id == winner.account.id && c.model != winner.model)
            })
            .cloned();
        next_candidate.and_then(|cand| {
            let exec_env = match accounts_root {
                Some(root) => Some(resolve_account_exec_env(root, &cand.account).ok()?),
                None => None,
            };
            let fb_reason = format_auto_reason(
                &cand,
                task_tier,
                cost_preference,
                &skipped_exhausted,
                None,
                require_knowledge_isolation,
            );
            Some(PlannedCandidate {
                resolved: ResolvedAccount {
                    account_id: Some(cand.account.id),
                    account_name: cand.account.name,
                    provider: cand.provider,
                    model: cand.model,
                    reasoning_effort: None,
                    exec_env,
                },
                selection_mode: ModelSelectionMode::Auto,
                selection_reason: Some(fb_reason),
                fallback_tag: Some("used_auto_fallback"),
            })
        })
    };

    Ok(RoutingPlan {
        mode: ModelSelectionMode::Auto,
        knowledge_isolated: require_knowledge_isolation,
        primary: PlannedCandidate {
            resolved: primary_resolved,
            selection_mode: ModelSelectionMode::Auto,
            selection_reason: Some(primary_reason),
            fallback_tag: None,
        },
        fallback,
    })
}

pub fn preview_auto_model_selection(
    db: &Database,
    accounts_root: Option<&ProviderAccountsRoot>,
    minion_id: Option<&str>,
    role_id: Option<&str>,
    turn_kind: TurnKind,
) -> Result<AutoSelectionPreview, String> {
    preview_auto_model_selection_with_overrides(
        db,
        accounts_root,
        minion_id,
        role_id,
        turn_kind,
        None,
    )
}

pub fn preview_auto_model_selection_with_overrides(
    db: &Database,
    accounts_root: Option<&ProviderAccountsRoot>,
    minion_id: Option<&str>,
    role_id: Option<&str>,
    turn_kind: TurnKind,
    status_overrides: Option<&HashMap<String, ProviderAccountStatus>>,
) -> Result<AutoSelectionPreview, String> {
    let resolved_role = role_id
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .map(str::to_string)
        .or_else(|| {
            minion_id
                .and_then(|id| db.get_minion(id).ok())
                .map(|m| m.role_id)
        })
        .unwrap_or_else(|| "general".to_string());
    let task_tier = classify_task_tier(&resolved_role, turn_kind, "", false, false);
    let cost_preference = db.get_auto_cost_preference().unwrap_or_default();
    let require_knowledge_isolation = db
        .workspace_requires_knowledge_isolation()
        .unwrap_or(false);
    let RankedAutoPool {
        scored,
        skipped_exhausted,
        skipped_excluded_count,
        skipped_unisolated_count,
    } = rank_auto_candidates(
        db,
        accounts_root,
        minion_id,
        task_tier,
        cost_preference,
        require_knowledge_isolation,
        status_overrides,
    )?;

    let unique_accounts: HashSet<&str> = scored.iter().map(|c| c.account.id.as_str()).collect();
    if let Some(winner) = scored.first() {
        let avoided_warning = (!winner.has_budget_warning)
            .then(|| {
                scored
                    .iter()
                    .skip(1)
                    .find(|c| c.has_budget_warning && c.account.id != winner.account.id)
                    .map(|c| c.account.name.as_str())
            })
            .flatten();
        let reason = format_auto_reason(
            winner,
            task_tier,
            cost_preference,
            &skipped_exhausted,
            avoided_warning,
            require_knowledge_isolation,
        );
        Ok(AutoSelectionPreview {
            available: true,
            cost_preference,
            task_tier,
            account_id: Some(winner.account.id.clone()),
            account_name: Some(winner.account.name.clone()),
            provider_id: Some(winner.provider.as_str().to_string()),
            model_id: winner.model.clone(),
            selection_reason: reason,
            eligible_count: unique_accounts.len(),
            skipped_exhausted_count: skipped_exhausted.len(),
            skipped_excluded_count,
            knowledge_isolation_required: require_knowledge_isolation,
            skipped_unisolated_count,
        })
    } else {
        let reason = if require_knowledge_isolation && skipped_unisolated_count > 0 {
            "Protected Library knowledge is active. Only Claude Code and OpenCode support verified isolated mode — connect or enable one in AI Providers."
                .to_string()
        } else if !skipped_exhausted.is_empty() {
            format!(
                "All Auto-eligible accounts reached their known usage limits ({}).",
                skipped_exhausted
                    .iter()
                    .map(|(n, w)| format!("{n}: {w}"))
                    .collect::<Vec<_>>()
                    .join(", ")
            )
        } else if skipped_excluded_count > 0 {
            "No ready account is allowed for Auto. Enable Allow in Auto on an account in AI Providers."
                .to_string()
        } else {
            "Connect and sign in to at least one AI account in AI Providers to use Auto."
                .to_string()
        };
        Ok(AutoSelectionPreview {
            available: false,
            cost_preference,
            task_tier,
            account_id: None,
            account_name: None,
            provider_id: None,
            model_id: None,
            selection_reason: reason,
            eligible_count: 0,
            skipped_exhausted_count: skipped_exhausted.len(),
            skipped_excluded_count,
            knowledge_isolation_required: require_knowledge_isolation,
            skipped_unisolated_count,
        })
    }
}

pub fn build_routing_audit(
    mode: ModelSelectionMode,
    selection_reason: Option<String>,
    fallback_state: Option<&str>,
    fallback_reason: Option<String>,
) -> RoutingAuditMeta {
    RoutingAuditMeta {
        selection_mode: Some(mode.as_str().to_string()),
        selection_reason,
        fallback_state: fallback_state.map(str::to_string),
        fallback_reason,
    }
}

pub fn format_clean_fallback_reason(
    primary: &ResolvedAccount,
    fallback: &PlannedCandidate,
) -> String {
    let fallback_label = match fallback.fallback_tag {
        Some("used_auto_fallback") => "Auto fallback",
        _ => "backup",
    };
    let model_part = fallback
        .resolved
        .model
        .as_deref()
        .map(|m| format!(" ({m})"))
        .unwrap_or_default();
    format!(
        "Primary {} was unavailable before any action — switched to {fallback_label} {}{}.",
        primary.account_name, fallback.resolved.account_name, model_part
    )
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::db::{BotChoice, NewQuotaSnapshot};
    use crate::usage_dashboard::BudgetInput;
    use std::collections::BTreeMap;

    fn ready_status(
        acct: &ProviderAccount,
        models: &[&str],
    ) -> ProviderAccountStatus {
        let prov = CliProviderId::from_str_id(&acct.provider_id).unwrap();
        ProviderAccountStatus {
            id: acct.id.clone(),
            computer_id: acct.computer_id.clone(),
            provider_id: acct.provider_id.clone(),
            provider_name: prov.display_name().into(),
            name: acct.name.clone(),
            profile_kind: acct.profile_kind.clone(),
            profile_dir: None,
            binary_override: acct.binary_override.clone(),
            default_model: acct.default_model.clone(),
            enabled: acct.enabled,
            auto_eligible: acct.auto_eligible,
            binary_path: Some("/mock/cli".into()),
            installed: true,
            signed_in: true,
            ready: acct.enabled,
            state: if acct.enabled { "ready" } else { "disabled" }.into(),
            version: Some("1.0.0".into()),
            status_note: "Ready".into(),
            models: models.iter().map(|s| (*s).to_string()).collect(),
            model_variants: BTreeMap::new(),
            install_hint: String::new(),
            login_command: String::new(),
            manual_login_command: String::new(),
            supports_isolated_accounts: true,
            supports_knowledge_isolation: prov.supports_knowledge_isolation(),
            affected_minion_count: 0,
        }
    }

    #[test]
    fn fixed_selection_stays_fixed_and_uses_only_explicit_backup() {
        let dir = tempfile::tempdir().unwrap();
        let db = Database::open(&dir.path().join("mbots.db")).unwrap();
        let codex_work = db
            .create_provider_account(LOCAL_COMPUTER_ID, "codex", "Codex · Work", Some("gpt-5"), None)
            .unwrap();
        let claude_backup = db
            .create_provider_account(LOCAL_COMPUTER_ID, "claude", "Claude · Backup", Some("sonnet"), None)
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
                        account_id: Some(codex_work.id.clone()),
                        model_id: Some("gpt-5".into()),
                        reasoning_effort: Some(crate::db::ReasoningEffort::High),
                    }),
                    Some("full"),
                )
            })
            .unwrap();

        // Even when Codex Work is 99% exhausted and SaveCost is active, Fixed stays strictly fixed
        // and has NO implicit fallback until an explicit backup is configured!
        db.set_auto_cost_preference(AutoCostPreference::SaveCost).unwrap();
        let future_reset = now_ms() + 3_600_000;
        db.replace_provider_quota_snapshots(
            &codex_work.id,
            &[NewQuotaSnapshot {
                vendor_account_fingerprint: Some("fp-codex-shared".into()),
                plan_label: Some("Plus".into()),
                window_label: "5-hour window".into(),
                used_percent: Some(99.0),
                resets_at: Some(future_reset),
                status: "available".into(),
                note: None,
                captured_at: now_ms(),
            }],
        )
        .unwrap();

        let plan_no_backup = plan_minion_turn(
            &db,
            None,
            &bot,
            "sales",
            TurnKind::Chat,
            "Hi",
            false,
            false,
            None,
        )
        .unwrap();
        assert_eq!(plan_no_backup.mode, ModelSelectionMode::Fixed);
        assert_eq!(plan_no_backup.primary.resolved.account_id.as_deref(), Some(codex_work.id.as_str()));
        assert_eq!(plan_no_backup.primary.resolved.model.as_deref(), Some("gpt-5"));
        assert_eq!(plan_no_backup.primary.resolved.reasoning_effort, Some(crate::db::ReasoningEffort::High));
        assert!(plan_no_backup.fallback.is_none());

        // Adding explicit backup attaches ONLY that explicit backup.
        let bot_with_backup = db
            .set_minion_backup_provider_account(&bot.id, Some(&claude_backup.id), Some("sonnet"))
            .unwrap();
        let plan_with_backup = plan_minion_turn(
            &db,
            None,
            &bot_with_backup,
            "sales",
            TurnKind::Chat,
            "Hi",
            false,
            false,
            None,
        )
        .unwrap();
        assert_eq!(plan_with_backup.primary.resolved.account_id.as_deref(), Some(codex_work.id.as_str()));
        let fb = plan_with_backup.fallback.expect("explicit backup attached");
        assert_eq!(fb.resolved.account_id.as_deref(), Some(claude_backup.id.as_str()));
        assert_eq!(fb.resolved.model.as_deref(), Some("sonnet"));
        assert_eq!(fb.fallback_tag, Some("used_backup"));
    }

    #[test]
    fn auto_respects_shared_limits_cost_preference_exclusions_and_budget_warnings() {
        let dir = tempfile::tempdir().unwrap();
        let db = Database::open(&dir.path().join("mbots.db")).unwrap();
        // Disable built-in system accounts so the test controls the exact eligible pool.
        for sys in ["sys-codex", "sys-claude", "sys-opencode", "sys-antigravity"] {
            db.set_provider_account_enabled(sys, false).unwrap();
        }
        let codex_a = db
            .create_provider_account(LOCAL_COMPUTER_ID, "codex", "Codex · Shared A", Some("gpt-5"), None)
            .unwrap();
        let codex_b = db
            .create_provider_account(LOCAL_COMPUTER_ID, "codex", "Codex · Shared B", Some("gpt-5.4-mini"), None)
            .unwrap();
        let claude_work = db
            .create_provider_account(LOCAL_COMPUTER_ID, "claude", "Claude · Work", Some("sonnet"), None)
            .unwrap();

        let auto_bot = db
            .hire_transaction(|tx| {
                tx.insert_minion_with_choice(
                    "Nova",
                    "analyst",
                    "cobalt",
                    "sky",
                    "nova",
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

        let mut statuses = HashMap::new();
        statuses.insert(codex_a.id.clone(), ready_status(&codex_a, &["gpt-5", "gpt-5.4-mini"]));
        statuses.insert(codex_b.id.clone(), ready_status(&codex_b, &["gpt-5.4-mini"]));
        statuses.insert(claude_work.id.clone(), ready_status(&claude_work, &["opus", "sonnet", "haiku"]));

        // 1. Codex A & B share the SAME subscription fingerprint, and A is 99% exhausted ->
        //    BOTH Codex A and Codex B must be skipped! Auto selects Claude Work and explains why.
        let shared_fp = format!("sha256:{}", "a".repeat(64));
        let claude_fp = format!("sha256:{}", "b".repeat(64));
        let now = now_ms();
        let future_reset = now + 3_600_000;
        db.replace_provider_quota_snapshots(
            &codex_a.id,
            &[NewQuotaSnapshot {
                vendor_account_fingerprint: Some(shared_fp.clone()),
                plan_label: Some("Plus".into()),
                window_label: "5-hour window".into(),
                used_percent: Some(99.0),
                resets_at: Some(future_reset),
                status: "available".into(),
                note: None,
                captured_at: now,
            }],
        )
        .unwrap();
        db.replace_provider_quota_snapshots(
            &codex_b.id,
            &[NewQuotaSnapshot {
                vendor_account_fingerprint: Some(shared_fp.clone()),
                plan_label: Some("Plus".into()),
                window_label: "5-hour window".into(),
                used_percent: Some(20.0), // Stale lower reading on sibling account -> collapsed latest wins!
                resets_at: Some(future_reset),
                status: "available".into(),
                note: None,
                captured_at: now - 5_000,
            }],
        )
        .unwrap();
        db.replace_provider_quota_snapshots(
            &claude_work.id,
            &[NewQuotaSnapshot {
                vendor_account_fingerprint: Some(claude_fp),
                plan_label: Some("Pro".into()),
                window_label: "Weekly window".into(),
                used_percent: Some(25.0),
                resets_at: Some(future_reset),
                status: "available".into(),
                note: None,
                captured_at: now,
            }],
        )
        .unwrap();

        let plan1 = plan_minion_turn_with_overrides(
            &db,
            None,
            &auto_bot,
            "analyst",
            TurnKind::Chat,
            "Please analyze our Q4 cash flow and compare pricing scenarios.",
            false,
            false,
            None,
            Some(&statuses),
        )
        .unwrap();
        assert_eq!(plan1.mode, ModelSelectionMode::Auto);
        assert_eq!(plan1.primary.resolved.account_id.as_deref(), Some(claude_work.id.as_str()));
        assert_eq!(plan1.primary.resolved.model.as_deref(), Some("opus"));
        let r1 = plan1.primary.selection_reason.as_deref().unwrap();
        assert!(r1.contains("Claude · Work"), "reason={r1}");
        assert!(r1.contains("deep analysis task"), "reason={r1}");
        assert!(r1.contains("75% limit left"), "reason={r1}");
        assert!(r1.contains("limit reached"), "reason={r1}");
        // Must NEVER leak raw prompt text or vendor fingerprint!
        assert!(!r1.contains("Q4 cash flow"));
        assert!(!r1.contains("sha256:"));

        // 2. Switching Auto cost preference to SaveCost switches Claude Work choice from opus -> haiku!
        db.set_auto_cost_preference(AutoCostPreference::SaveCost).unwrap();
        let plan_save = plan_minion_turn_with_overrides(
            &db,
            None,
            &auto_bot,
            "analyst",
            TurnKind::Chat,
            "Quick status?",
            false,
            false,
            None,
            Some(&statuses),
        )
        .unwrap();
        assert_eq!(plan_save.primary.resolved.model.as_deref(), Some("haiku"));
        assert!(plan_save.primary.selection_reason.as_deref().unwrap().contains("Save cost"));

        // 3. Opting Claude Work OUT of Auto leaves only exhausted accounts -> explicit actionable error!
        db.set_provider_account_auto_eligible(&claude_work.id, false).unwrap();
        let err = plan_minion_turn_with_overrides(
            &db,
            None,
            &auto_bot,
            "analyst",
            TurnKind::Chat,
            "Hello",
            false,
            false,
            None,
            Some(&statuses),
        )
        .unwrap_err();
        assert!(err.contains("reached their known usage limits"), "err={err}");

        // 4. Re-enable Auto on Claude Work, expire Codex's quota (resets_at in the past -> Unknown),
        //    and trigger an active spend warning on Claude -> SaveCost prefers Codex with "limit unknown" disclosure!
        db.set_provider_account_auto_eligible(&claude_work.id, true).unwrap();
        let past_reset = now - 60_000;
        db.replace_provider_quota_snapshots(
            &codex_a.id,
            &[NewQuotaSnapshot {
                vendor_account_fingerprint: Some(shared_fp.clone()),
                plan_label: Some("Plus".into()),
                window_label: "5-hour window".into(),
                used_percent: Some(99.0),
                resets_at: Some(past_reset),
                status: "available".into(),
                note: None,
                captured_at: now - 120_000,
            }],
        )
        .unwrap();
        db.replace_provider_quota_snapshots(
            &codex_b.id,
            &[NewQuotaSnapshot {
                vendor_account_fingerprint: Some(shared_fp),
                plan_label: Some("Plus".into()),
                window_label: "5-hour window".into(),
                used_percent: Some(99.0),
                resets_at: Some(past_reset),
                status: "available".into(),
                note: None,
                captured_at: now - 120_000,
            }],
        )
        .unwrap();
        // Give Claude Work an active open spend warning & unknown quota via real B.07 evaluation.
        db.replace_provider_quota_snapshots(&claude_work.id, &[]).unwrap();
        let _bud = db
            .create_usage_budget(
                &BudgetInput {
                    scope_kind: "account".into(),
                    scope_id: claude_work.id.clone(),
                    source_mode: "mbots".into(),
                    metric: "estimated_usd".into(),
                    period: "month".into(),
                    limit_units: 10_000_000, // $10.00
                    warning_percent: 80,     // warns at $8.00
                    enabled: true,
                },
                now,
            )
            .unwrap();
        db.insert_usage_record(&crate::db::NewUsageRecord {
            source: "mbots".into(),
            dedup_key: None,
            computer_id: LOCAL_COMPUTER_ID.into(),
            provider_id: "claude".into(),
            account_id: Some(claude_work.id.clone()),
            account_name_snapshot: claude_work.name.clone(),
            model_id: Some("sonnet".into()),
            attempt_kind: "chat".into(),
            attempt_number: 1,
            status: "completed".into(),
            minion_id: Some(auto_bot.id.clone()),
            minion_name_snapshot: Some(auto_bot.name.clone()),
            thread_id: None,
            channel_id: None,
            automation_run_id: None,
            external_session_id: None,
            uncached_input_tokens: Some(1_000_000),
            cache_read_tokens: Some(0),
            cache_write_tokens: Some(0),
            output_tokens: Some(400_000),
            reasoning_tokens: Some(0),
            usage_coverage: "measured".into(),
            estimated_cost_usd: Some(9.0),
            estimated_cache_savings_usd: None,
            reported_cost_usd: None,
            pricing_version: Some("2026-12-v1".into()),
            started_at: now - 1_000,
            completed_at: Some(now - 500),
            duration_ms: Some(500),
            selection_mode: None,
            selection_reason: None,
            fallback_state: None,
        })
        .unwrap();
        db.evaluate_usage_budgets(now).unwrap();
        let plan_warn = plan_minion_turn_with_overrides(
            &db,
            None,
            &auto_bot,
            "analyst",
            TurnKind::Chat,
            "Quick ping",
            false,
            false,
            None,
            Some(&statuses),
        )
        .unwrap();
        assert_eq!(plan_warn.primary.resolved.provider, CliProviderId::Codex);
        let r_warn = plan_warn.primary.selection_reason.as_deref().unwrap();
        assert!(r_warn.contains("limit unknown"), "reason={r_warn}");
        assert!(r_warn.contains("active spend warning"), "reason={r_warn}");
        // Fallback candidate must be a distinct account (not primary).
        let fb = plan_warn.fallback.expect("auto fallback candidate");
        assert_ne!(fb.resolved.account_id, plan_warn.primary.resolved.account_id);
        assert_eq!(fb.fallback_tag, Some("used_auto_fallback"));
    }

    #[test]
    fn fallback_fence_allows_clean_pre_action_failure_and_blocks_after_external_action() {
        // 1. Clean pre-action failure -> SafeToFallback.
        let clean_fence = FallbackFence::new();
        assert_eq!(
            clean_fence.evaluate_after_failure(false, None),
            FallbackDecision::SafeToFallback
        );
        let empty_err = CliTurnOutcome {
            content: String::new(),
            thinking: None,
            tool_events: vec![],
            session_id: None,
            status: "error".into(),
            error_text: Some("503 service unavailable".into()),
            usage: Default::default(),
        };
        assert_eq!(
            clean_fence.evaluate_after_failure(false, Some(&empty_err)),
            FallbackDecision::SafeToFallback
        );

        // 2. Owner cancel -> Cancelled (no fallback).
        assert_eq!(
            clean_fence.evaluate_after_failure(true, None),
            FallbackDecision::Cancelled
        );

        // 3. Failure after external action -> Blocked with clear owner message.
        let send_fence = FallbackFence::new();
        send_fence.record(SideEffectKind::ExternalActionDispatched, "Send email via Gmail");
        send_fence.record(SideEffectKind::PartialOutputEmitted, "");
        match send_fence.evaluate_after_failure(false, Some(&empty_err)) {
            FallbackDecision::Blocked { kind, owner_message, .. } => {
                assert_eq!(kind, SideEffectKind::ExternalActionDispatched);
                assert!(owner_message.contains("Send email via Gmail"));
                assert!(owner_message.contains("did not retry automatically"));
            }
            other => panic!("expected Blocked, got {other:?}"),
        }

        // 4. Failure after payment -> PaymentAttempted outranks everything else.
        let pay_fence = FallbackFence::new();
        pay_fence.record(SideEffectKind::DelegationDispatched, "Mochi");
        pay_fence.record(SideEffectKind::PaymentAttempted, "Pay invoice via Stripe");
        match pay_fence.evaluate_after_failure(false, None) {
            FallbackDecision::Blocked { kind, owner_message, .. } => {
                assert_eq!(kind, SideEffectKind::PaymentAttempted);
                assert!(owner_message.contains("paid twice"));
            }
            other => panic!("expected Blocked, got {other:?}"),
        }

        // 5. Failure after delegation -> Blocked.
        let del_fence = FallbackFence::new();
        del_fence.record(SideEffectKind::DelegationDispatched, "Bramble");
        assert!(matches!(
            del_fence.evaluate_after_failure(false, None),
            FallbackDecision::Blocked {
                kind: SideEffectKind::DelegationDispatched,
                ..
            }
        ));
    }

    #[test]
    fn cooldown_deprioritizes_recent_clean_failure_and_recovers_on_success() {
        clear_routing_runtime_cache_for_tests();
        let dir = tempfile::tempdir().unwrap();
        let db = Database::open(&dir.path().join("mbots.db")).unwrap();
        for sys in ["sys-codex", "sys-claude", "sys-opencode", "sys-antigravity"] {
            db.set_provider_account_enabled(sys, false).unwrap();
        }
        let codex = db
            .create_provider_account(LOCAL_COMPUTER_ID, "codex", "Codex · Primary", Some("gpt-5"), None)
            .unwrap();
        let claude = db
            .create_provider_account(LOCAL_COMPUTER_ID, "claude", "Claude · Secondary", Some("sonnet"), None)
            .unwrap();
        let mut statuses = HashMap::new();
        statuses.insert(codex.id.clone(), ready_status(&codex, &["gpt-5"]));
        statuses.insert(claude.id.clone(), ready_status(&claude, &["sonnet"]));

        // Baseline: Codex wins tie-break (provider_tie_rank Codex 4 > Claude 3).
        let preview_before = preview_auto_model_selection_with_overrides(
            &db,
            None,
            None,
            Some("sales"),
            TurnKind::Chat,
            Some(&statuses),
        )
        .unwrap();
        assert!(preview_before.available);
        assert_eq!(preview_before.account_id.as_deref(), Some(codex.id.as_str()));
        assert_eq!(preview_before.eligible_count, 2);

        // Record clean failure on Codex -> enters cooldown -> preview shifts cleanly to Claude.
        record_clean_provider_failure(Some(&codex.id), Some("gpt-5"));
        let preview_cooled = preview_auto_model_selection_with_overrides(
            &db,
            None,
            None,
            Some("sales"),
            TurnKind::Chat,
            Some(&statuses),
        )
        .unwrap();
        assert_eq!(preview_cooled.account_id.as_deref(), Some(claude.id.as_str()));

        // Record success on Codex -> clears cooldown -> Codex returns to top rank.
        record_provider_success(Some(&codex.id), Some("gpt-5"));
        let preview_recovered = preview_auto_model_selection_with_overrides(
            &db,
            None,
            None,
            Some("sales"),
            TurnKind::Chat,
            Some(&statuses),
        )
        .unwrap();
        assert_eq!(preview_recovered.account_id.as_deref(), Some(codex.id.as_str()));
        clear_routing_runtime_cache_for_tests();
    }

    #[test]
    fn b10_protected_knowledge_blocks_unisolated_fixed_backup_and_filters_auto() {
        clear_routing_runtime_cache_for_tests();
        let dir = tempfile::tempdir().unwrap();
        let db = Database::open(&dir.path().join("mbots.db")).unwrap();

        let codex = db
            .create_provider_account(LOCAL_COMPUTER_ID, "codex", "Codex · Work", Some("gpt-5"), None)
            .unwrap();
        let claude = db
            .create_provider_account(LOCAL_COMPUTER_ID, "claude", "Claude · Work", Some("sonnet"), None)
            .unwrap();
        let sales = db
            .hire_transaction(|tx| {
                tx.insert_minion(
                    "Bramble",
                    "sales",
                    "bramble",
                    "sky",
                    "bramble",
                    now_ms(),
                    None,
                    None,
                    None,
                )
            })
            .unwrap();

        // Create and publish a Sales-only restricted document -> activates knowledge isolation
        let item = db
            .upsert_library_item(&crate::library::UpsertLibraryItemInput {
                id: None,
                title: "Northstar Price Sheet".into(),
                filename: "prices.csv".into(),
                ext: "csv".into(),
                file_category: "spreadsheet".into(),
                mime_type: "text/csv".into(),
                byte_size: 64,
                sha256: None,
                source_kind: "upload".into(),
                storage_kind: "managed_upload".into(),
                rel_path: ".library/versions/p1/v1/prices.csv".into(),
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
                snippet: "Enterprise,18000".into(),
                modified_at: now_ms(),
            })
            .unwrap();
        db.set_library_item_access(&crate::library::SetLibraryAccessInput {
            item_id: item.id.clone(),
            knowledge_scope: "selected".into(),
            role_ids: vec!["sales".into()],
            minion_ids: vec![],
            requires_isolation: None,
        })
        .unwrap();

        let mut statuses = HashMap::new();
        statuses.insert(codex.id.clone(), ready_status(&codex, &["gpt-5"]));
        statuses.insert(claude.id.clone(), ready_status(&claude, &["sonnet"]));

        // 1. Fixed bot pinned to Codex is blocked pre-execution and logged in audit trail
        let bot_codex = db
            .set_minion_provider_account(&sales.id, Some(&codex.id), Some("gpt-5"), None)
            .unwrap();
        let err = plan_minion_turn_with_overrides(
            &db,
            None,
            &bot_codex,
            "sales",
            TurnKind::Chat,
            "Quote Northstar",
            false,
            false,
            None,
            Some(&statuses),
        )
        .unwrap_err();
        assert!(err.contains("Protected knowledge blocked on Codex"));
        let events = db.list_library_access_events(None, 20).unwrap();
        assert!(events
            .iter()
            .any(|e| e.action == "blocked_provider" && e.outcome == "blocked"));

        // 2. Fixed bot pinned to Claude with Codex backup succeeds on Claude and drops unisolated backup
        let bot_claude = db
            .set_minion_provider_account(&sales.id, Some(&claude.id), Some("sonnet"), None)
            .unwrap();
        let bot_claude_with_codex_backup = db
            .set_minion_backup_provider_account(&bot_claude.id, Some(&codex.id), Some("gpt-5"))
            .unwrap();
        let fixed_plan = plan_minion_turn_with_overrides(
            &db,
            None,
            &bot_claude_with_codex_backup,
            "sales",
            TurnKind::Chat,
            "Quote Northstar",
            false,
            false,
            None,
            Some(&statuses),
        )
        .unwrap();
        assert!(fixed_plan.knowledge_isolated);
        assert_eq!(fixed_plan.primary.resolved.provider, CliProviderId::Claude);
        assert!(
            fixed_plan.fallback.is_none(),
            "unisolated Codex backup must never be eligible for protected failover"
        );

        // 3. Auto bot skips Codex and picks verified isolated Claude with explicit disclosure
        let bot_auto = db
            .set_minion_primary_choice(&sales.id, ModelSelectionMode::Auto, None, None, None)
            .unwrap();
        let auto_plan = plan_minion_turn_with_overrides(
            &db,
            None,
            &bot_auto,
            "sales",
            TurnKind::Chat,
            "Quote Northstar",
            false,
            false,
            None,
            Some(&statuses),
        )
        .unwrap();
        assert!(auto_plan.knowledge_isolated);
        assert_eq!(auto_plan.primary.resolved.provider, CliProviderId::Claude);
        assert!(auto_plan
            .primary
            .selection_reason
            .as_deref()
            .unwrap_or("")
            .contains("isolated knowledge mode"));

        // 4. Auto with ONLY unisolated Codex ready is blocked cleanly
        let mut codex_only = HashMap::new();
        codex_only.insert(codex.id.clone(), ready_status(&codex, &["gpt-5"]));
        for acct in db.list_provider_accounts(Some(LOCAL_COMPUTER_ID)).unwrap() {
            if acct.provider_id == "claude" || acct.provider_id == "opencode" {
                db.set_provider_account_enabled(&acct.id, false).unwrap();
            }
        }
        let blocked_auto = plan_minion_turn_with_overrides(
            &db,
            None,
            &bot_auto,
            "sales",
            TurnKind::Chat,
            "Quote Northstar",
            false,
            false,
            None,
            Some(&codex_only),
        )
        .unwrap_err();
        assert!(blocked_auto.contains("Protected knowledge requires a verified isolated provider"));

        let preview = preview_auto_model_selection_with_overrides(
            &db,
            None,
            Some(&bot_auto.id),
            Some("sales"),
            TurnKind::Chat,
            Some(&codex_only),
        )
        .unwrap();
        assert!(!preview.available);
        assert!(preview.knowledge_isolation_required);
        assert!(preview.skipped_unisolated_count >= 1);
    }
}
