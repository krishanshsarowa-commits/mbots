use crate::cli::{
    apply_codex_usage_object, find_cli_binary, parse_codex_rate_limits_value,
    resolve_account_exec_env, run_bounded_cli_probe, validate_live_binary_override, CliProviderId,
    CliRateLimitWindow, CliRateLimits, CliTurnOutcome, CliTurnUsage, ProviderAccountsRoot,
};
use crate::db::{
    Database, ImportedInsertOutcome, NewQuotaSnapshot, NewUsageRecord, ProviderAccount,
    ProviderHistoryAccess, ProviderQuotaSnapshot, UsageBucketTotals, UsageRecord,
    LOCAL_COMPUTER_ID,
};
use rusqlite::{Connection, OpenFlags};
use serde::{Deserialize, Serialize};
use serde_json::Value;
use std::collections::{HashMap, HashSet};
use std::fs::{self, File};
use std::io::{BufRead, BufReader, Read};
use std::path::{Path, PathBuf};
use std::time::{Duration, SystemTime, UNIX_EPOCH};

pub const PRICING_VERSION: &str = "2026-12-v1";
const MAX_HISTORY_FILES: usize = 400;
const MAX_HISTORY_FILE_BYTES: u64 = 16 * 1024 * 1024;
const MAX_HISTORY_LINE_BYTES: usize = 2 * 1024 * 1024;

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct UsageOverview {
    pub computer_id: String,
    pub pricing_version: String,
    pub mbots_totals: UsageBucketTotals,
    pub imported_totals: UsageBucketTotals,
    pub combined_totals: UsageBucketTotals,
    pub history_access: Vec<ProviderHistoryAccess>,
    pub quota_snapshots: Vec<ProviderQuotaSnapshot>,
    pub records: Vec<UsageRecord>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct HistoryImportResult {
    pub account_id: String,
    pub provider_id: String,
    pub supported: bool,
    pub status: String, // "ok" | "unsupported" | "error"
    pub note: String,
    pub added_count: i64,
    pub skipped_duplicate_count: i64,
    pub skipped_overlap_count: i64,
    #[serde(default)]
    pub skipped_undated_count: i64,
    pub scanned_files: i64,
    pub access: ProviderHistoryAccess,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct RemoveImportedResult {
    pub account_id: String,
    pub removed_count: usize,
    pub access: ProviderHistoryAccess,
}

#[derive(Debug, Clone)]
pub struct AttemptUsageContext {
    pub computer_id: String,
    pub provider: CliProviderId,
    pub account_id: Option<String>,
    pub account_name: String,
    pub requested_model: Option<String>,
    pub attempt_kind: &'static str,
    pub attempt_number: i64,
    pub minion_id: Option<String>,
    pub minion_name: Option<String>,
    pub thread_id: Option<String>,
    pub channel_id: Option<String>,
    pub automation_run_id: Option<String>,
    pub started_at: i64,
    pub selection_mode: Option<String>,
    pub selection_reason: Option<String>,
    pub fallback_state: Option<String>,
}

#[derive(Debug, Clone, Copy)]
struct ModelRatesPerMillion {
    input: f64,
    cache_read: f64,
    cache_write: f64,
    output: f64,
}

/// Transparent published per-million-token API rates for cost & cache-savings estimation.
/// Returns `None` for unknown, local, or free-tier models so M Bots never fabricates prices.
pub(crate) fn model_blended_cost_per_million(model_id: &str) -> Option<f64> {
    lookup_model_rates(model_id).map(|r| r.input * 0.65 + r.output * 0.35)
}

fn lookup_model_rates(model_id: &str) -> Option<ModelRatesPerMillion> {
    let lower = model_id.trim().to_ascii_lowercase();
    if lower.is_empty() || lower.contains("free") || lower.contains("big-pickle") {
        return None;
    }
    let bare = lower.rsplit('/').next().unwrap_or(&lower);
    if bare.starts_with("gpt-5.4-mini") || bare.starts_with("gpt-5-mini") {
        return Some(ModelRatesPerMillion {
            input: 0.25,
            cache_read: 0.025,
            cache_write: 0.25,
            output: 2.0,
        });
    }
    if bare.starts_with("gpt-5") {
        return Some(ModelRatesPerMillion {
            input: 1.25,
            cache_read: 0.125,
            cache_write: 1.25,
            output: 10.0,
        });
    }
    if bare.starts_with("gpt-4.1-mini") || bare.starts_with("gpt-4o-mini") {
        return Some(ModelRatesPerMillion {
            input: 0.40,
            cache_read: 0.10,
            cache_write: 0.40,
            output: 1.60,
        });
    }
    if bare.starts_with("gpt-4.1") || bare.starts_with("gpt-4o") {
        return Some(ModelRatesPerMillion {
            input: 2.0,
            cache_read: 0.50,
            cache_write: 2.0,
            output: 8.0,
        });
    }
    if bare.starts_with("o4-mini") || bare.starts_with("o3-mini") {
        return Some(ModelRatesPerMillion {
            input: 1.10,
            cache_read: 0.275,
            cache_write: 1.10,
            output: 4.40,
        });
    }
    if bare.starts_with("o3") {
        return Some(ModelRatesPerMillion {
            input: 2.0,
            cache_read: 0.50,
            cache_write: 2.0,
            output: 8.0,
        });
    }
    if bare == "opus" || bare.contains("claude-opus") || bare.contains("claude-4-opus") {
        return Some(ModelRatesPerMillion {
            input: 15.0,
            cache_read: 1.50,
            cache_write: 18.75,
            output: 75.0,
        });
    }
    if bare == "sonnet" || bare.contains("claude-sonnet") || bare.contains("sonnet") {
        return Some(ModelRatesPerMillion {
            input: 3.0,
            cache_read: 0.30,
            cache_write: 3.75,
            output: 15.0,
        });
    }
    if bare == "haiku" || bare.contains("claude-haiku") || bare.contains("haiku") {
        return Some(ModelRatesPerMillion {
            input: 0.80,
            cache_read: 0.08,
            cache_write: 1.0,
            output: 4.0,
        });
    }
    if bare.contains("gemini-2.5-flash") || bare.contains("gemini-3-flash") {
        return Some(ModelRatesPerMillion {
            input: 0.30,
            cache_read: 0.075,
            cache_write: 0.30,
            output: 2.50,
        });
    }
    if bare.contains("gemini-2.5-pro") || bare.contains("gemini-3-pro") {
        return Some(ModelRatesPerMillion {
            input: 1.25,
            cache_read: 0.3125,
            cache_write: 1.25,
            output: 10.0,
        });
    }
    None
}

pub fn estimate_cost_and_savings(
    provider_id: &str,
    model_id: Option<&str>,
    uncached_input: Option<i64>,
    cache_read: Option<i64>,
    cache_write: Option<i64>,
    output: Option<i64>,
    reasoning: Option<i64>,
) -> (Option<f64>, Option<f64>, Option<String>) {
    let Some(model) = model_id else {
        return (None, None, None);
    };
    let Some(rates) = lookup_model_rates(model) else {
        return (None, None, None);
    };
    if uncached_input.is_none() && cache_read.is_none() && output.is_none() {
        return (None, None, None);
    }
    let u_in = uncached_input.unwrap_or(0).max(0) as f64;
    let c_read = cache_read.unwrap_or(0).max(0) as f64;
    let c_write = cache_write.unwrap_or(0).max(0) as f64;
    // Codex and Claude report reasoning tokens inside output_tokens; OpenCode reports them separately.
    let extra_reasoning = if provider_id == "opencode" {
        reasoning.unwrap_or(0).max(0) as f64
    } else {
        0.0
    };
    let out = output.unwrap_or(0).max(0) as f64 + extra_reasoning;
    let cost = (u_in * rates.input
        + c_read * rates.cache_read
        + c_write * rates.cache_write
        + out * rates.output)
        / 1_000_000.0;
    let savings = if c_read > 0.0 && rates.input > rates.cache_read {
        Some((c_read * (rates.input - rates.cache_read)) / 1_000_000.0)
    } else {
        None
    };
    (Some(cost), savings, Some(PRICING_VERSION.to_string()))
}

pub fn now_ms() -> i64 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|d| d.as_millis() as i64)
        .unwrap_or(0)
}

pub fn record_mbots_attempt(
    db: &Database,
    ctx: &AttemptUsageContext,
    outcome: &CliTurnOutcome,
) -> Result<UsageRecord, String> {
    let completed_at = now_ms();
    let duration_ms = completed_at.saturating_sub(ctx.started_at);
    let effective_model = outcome
        .usage
        .model_id
        .clone()
        .or_else(|| ctx.requested_model.clone());
    let coverage = outcome.usage.coverage().to_string();
    let (est_cost, est_savings, pricing_version) = estimate_cost_and_savings(
        ctx.provider.as_str(),
        effective_model.as_deref(),
        outcome.usage.uncached_input_tokens,
        outcome.usage.cache_read_tokens,
        outcome.usage.cache_write_tokens,
        outcome.usage.output_tokens,
        outcome.usage.reasoning_tokens,
    );

    let rec = db.insert_usage_record(&NewUsageRecord {
        source: "mbots".to_string(),
        dedup_key: None,
        computer_id: ctx.computer_id.clone(),
        provider_id: ctx.provider.as_str().to_string(),
        account_id: ctx.account_id.clone(),
        account_name_snapshot: ctx.account_name.clone(),
        model_id: effective_model,
        attempt_kind: ctx.attempt_kind.to_string(),
        attempt_number: ctx.attempt_number.max(1),
        status: outcome.status.clone(),
        minion_id: ctx.minion_id.clone(),
        minion_name_snapshot: ctx.minion_name.clone(),
        thread_id: ctx.thread_id.clone(),
        channel_id: ctx.channel_id.clone(),
        automation_run_id: ctx.automation_run_id.clone(),
        external_session_id: outcome.session_id.clone(),
        uncached_input_tokens: outcome.usage.uncached_input_tokens,
        cache_read_tokens: outcome.usage.cache_read_tokens,
        cache_write_tokens: outcome.usage.cache_write_tokens,
        output_tokens: outcome.usage.output_tokens,
        reasoning_tokens: outcome.usage.reasoning_tokens,
        usage_coverage: coverage,
        estimated_cost_usd: est_cost,
        estimated_cache_savings_usd: est_savings,
        reported_cost_usd: outcome.usage.reported_cost_usd,
        pricing_version,
        started_at: ctx.started_at,
        completed_at: Some(completed_at),
        duration_ms: Some(duration_ms),
        selection_mode: ctx.selection_mode.clone(),
        selection_reason: ctx.selection_reason.clone(),
        fallback_state: ctx.fallback_state.clone(),
    })?;

    if let (Some(account_id), Some(ref rl)) = (ctx.account_id.as_deref(), &outcome.usage.rate_limits)
    {
        let _ = persist_rate_limits_if_newer(db, account_id, rl, Some(completed_at));
    }
    db.request_budget_evaluation();
    db.emit_usage_changed();
    Ok(rec)
}

pub fn build_usage_overview(
    db: &Database,
    computer_id: Option<&str>,
    source_filter: Option<&str>,
    account_id: Option<&str>,
    limit: usize,
) -> Result<UsageOverview, String> {
    let comp = computer_id.unwrap_or(LOCAL_COMPUTER_ID);
    let mbots_totals = db.get_usage_bucket_totals_for_computer(Some(comp), Some("mbots"), account_id)?;
    let imported_totals =
        db.get_usage_bucket_totals_for_computer(Some(comp), Some("imported"), account_id)?;
    let combined_totals = db.get_usage_bucket_totals_for_computer(Some(comp), None, account_id)?;
    let history_access = db.list_provider_history_access(Some(comp))?;
    let quota_snapshots = db.list_provider_quota_snapshots(Some(comp))?;
    let records = db.list_usage_records_for_computer(Some(comp), source_filter, account_id, limit)?;
    Ok(UsageOverview {
        computer_id: comp.to_string(),
        pricing_version: PRICING_VERSION.to_string(),
        mbots_totals,
        imported_totals,
        combined_totals,
        history_access,
        quota_snapshots,
        records,
    })
}

pub fn import_provider_history_for_account(
    db: &Database,
    accounts_root: &ProviderAccountsRoot,
    account_id: &str,
) -> Result<HistoryImportResult, String> {
    let account = db.get_provider_account(account_id)?;
    let access = db.get_provider_history_access(account_id)?;
    if !access.enabled {
        return Err(
            "Turn on outside history access for this account before importing.".to_string(),
        );
    }

    let provider = CliProviderId::from_str_id(&account.provider_id)?;
    if provider == CliProviderId::Antigravity {
        let note = "Antigravity does not expose a local per-turn token history store. M Bots still records its own Antigravity turns locally and can refresh quota when signed in.";
        let updated = db.record_provider_history_import_result(
            account_id,
            "unsupported",
            Some(note),
            0,
            0,
            0,
        )?;
        return Ok(HistoryImportResult {
            account_id: account.id,
            provider_id: account.provider_id,
            supported: false,
            status: "unsupported".to_string(),
            note: note.to_string(),
            added_count: 0,
            skipped_duplicate_count: 0,
            skipped_overlap_count: 0,
            skipped_undated_count: 0,
            scanned_files: 0,
            access: updated,
        });
    }

    let mbots_sessions = db.list_mbots_external_sessions(&account.computer_id, &account.id)?;
    let storage_root = resolve_history_storage_root(accounts_root, &account, provider)?;
    if !storage_root.exists() {
        let note = format!(
            "No outside {} history found on this computer yet.",
            provider.display_name()
        );
        let updated =
            db.record_provider_history_import_result(account_id, "ok", Some(&note), 0, 0, 0)?;
        return Ok(HistoryImportResult {
            account_id: account.id,
            provider_id: account.provider_id,
            supported: true,
            status: "ok".to_string(),
            note,
            added_count: 0,
            skipped_duplicate_count: 0,
            skipped_overlap_count: 0,
            skipped_undated_count: 0,
            scanned_files: 0,
            access: updated,
        });
    }
    reject_if_symlink(&storage_root, "provider history directory")?;
    let canonical_root = fs::canonicalize(&storage_root)
        .map_err(|e| format!("Cannot verify provider history folder: {e}"))?;

    let stats_res = match provider {
        CliProviderId::Codex => {
            import_codex_sessions(db, &account, &canonical_root, &mbots_sessions)
        }
        CliProviderId::Opencode => {
            import_opencode_db(db, &account, &canonical_root, &mbots_sessions)
        }
        CliProviderId::Claude => {
            import_claude_sessions(db, &account, &canonical_root, &mbots_sessions)
        }
        CliProviderId::Antigravity => unreachable!(),
    };
    let stats = match stats_res {
        Ok(s) => s,
        Err(err) => {
            // Partial inserts committed before an error must still trigger budget evaluation.
            db.request_budget_evaluation();
            db.emit_usage_changed();
            return Err(err);
        }
    };

    let note = if stats.added == 0
        && stats.skipped_duplicate == 0
        && stats.skipped_overlap == 0
        && stats.skipped_undated == 0
    {
        format!(
            "Checked {} — no outside {} usage entries found.",
            plural_files(stats.scanned_files),
            provider.display_name()
        )
    } else if stats.skipped_undated > 0 {
        format!(
            "Imported {} · skipped {} already in M Bots · skipped {} duplicate{} · skipped {} undated.",
            stats.added,
            stats.skipped_overlap,
            stats.skipped_duplicate,
            if stats.skipped_duplicate == 1 { "" } else { "s" },
            stats.skipped_undated
        )
    } else {
        format!(
            "Imported {} · skipped {} already in M Bots · skipped {} duplicate{}.",
            stats.added,
            stats.skipped_overlap,
            stats.skipped_duplicate,
            if stats.skipped_duplicate == 1 { "" } else { "s" }
        )
    };
    let updated = db.record_provider_history_import_result(
        account_id,
        "ok",
        Some(&note),
        stats.added,
        stats.skipped_duplicate,
        stats.skipped_overlap,
    )?;
    if let Some(rl) = stats.latest_rate_limits {
        let _ = persist_rate_limits_if_newer(db, &account.id, &rl, stats.latest_rate_limits_ts);
    }
    if stats.added > 0 {
        db.request_budget_evaluation();
        db.emit_usage_changed();
    }

    Ok(HistoryImportResult {
        account_id: account.id,
        provider_id: account.provider_id,
        supported: true,
        status: "ok".to_string(),
        note,
        added_count: stats.added,
        skipped_duplicate_count: stats.skipped_duplicate,
        skipped_overlap_count: stats.skipped_overlap,
        skipped_undated_count: stats.skipped_undated,
        scanned_files: stats.scanned_files,
        access: updated,
    })
}

pub fn remove_imported_history_for_account(
    db: &Database,
    account_id: &str,
) -> Result<RemoveImportedResult, String> {
    let removed_count = db.delete_imported_usage_for_account(account_id)?;
    let access = db.get_provider_history_access(account_id)?;
    if removed_count > 0 {
        db.request_budget_evaluation();
        db.emit_usage_changed();
    }
    Ok(RemoveImportedResult {
        account_id: account_id.to_string(),
        removed_count,
        access,
    })
}

pub fn refresh_provider_quota_for_account(
    db: &Database,
    accounts_root: &ProviderAccountsRoot,
    account_id: &str,
) -> Result<Vec<ProviderQuotaSnapshot>, String> {
    let account = db.get_provider_account(account_id)?;
    let provider = CliProviderId::from_str_id(&account.provider_id)?;
    let captured_at = now_ms();

    match provider {
        CliProviderId::Antigravity => {
            let exec_env = resolve_account_exec_env(accounts_root, &account)?;
            let bin = if let Some(custom) = exec_env.binary_override.as_ref() {
                let valid = validate_live_binary_override(Some(&custom.to_string_lossy()))?;
                PathBuf::from(valid.expect("non-empty custom path"))
            } else {
                match find_cli_binary(provider) {
                    Some(b) => b,
                    None => {
                        return db.replace_provider_quota_snapshots(
                            account_id,
                            &[NewQuotaSnapshot {
                                vendor_account_fingerprint: None,
                                plan_label: None,
                                window_label: "Account quota".into(),
                                used_percent: None,
                                resets_at: None,
                                status: "unknown".into(),
                                note: Some("Antigravity CLI is not installed on this computer.".into()),
                                captured_at,
                            }],
                        );
                    }
                }
            };
            let res = run_bounded_cli_probe(
                &bin,
                &["usage", "--json"],
                &exec_env.env_vars,
                Duration::from_secs(8),
            );
            let snapshots = match res {
                Ok((true, stdout, _)) => parse_agy_usage_json(&stdout, captured_at),
                Ok((false, _, stderr)) => {
                    let lower = stderr.to_ascii_lowercase();
                    let note = if lower.contains("sign in") || lower.contains("login") {
                        "Sign in to Antigravity to check remaining account quota."
                    } else {
                        "Antigravity quota is currently unavailable."
                    };
                    vec![NewQuotaSnapshot {
                        vendor_account_fingerprint: None,
                        plan_label: None,
                        window_label: "Account quota".into(),
                        used_percent: None,
                        resets_at: None,
                        status: "unknown".into(),
                        note: Some(note.into()),
                        captured_at,
                    }]
                }
                Err(_) => vec![NewQuotaSnapshot {
                    vendor_account_fingerprint: None,
                    plan_label: None,
                    window_label: "Account quota".into(),
                    used_percent: None,
                    resets_at: None,
                    status: "error".into(),
                    note: Some("Could not refresh Antigravity quota right now.".into()),
                    captured_at,
                }],
            };
            let saved = db.replace_provider_quota_snapshots(account_id, &snapshots)?;
            db.emit_usage_changed();
            Ok(saved)
        }
        CliProviderId::Codex => {
            let access = db.get_provider_history_access(account_id)?;
            if access.enabled {
                let root = resolve_history_storage_root(accounts_root, &account, provider)?;
                if root.exists() {
                    reject_if_symlink(&root, "Codex history directory")?;
                    let canonical = fs::canonicalize(&root)
                        .map_err(|e| format!("Cannot verify Codex folder: {e}"))?;
                    if let Some((rl, obs_ts)) = scan_latest_codex_rate_limits(&canonical)? {
                        let saved = persist_rate_limits_if_newer(db, account_id, &rl, obs_ts)?;
                        db.emit_usage_changed();
                        return Ok(saved);
                    }
                }
            }
            let existing: Vec<ProviderQuotaSnapshot> = db
                .list_provider_quota_snapshots(Some(&account.computer_id))?
                .into_iter()
                .filter(|s| s.account_id == account.id)
                .collect();
            if !existing.is_empty() {
                return Ok(existing);
            }
            let saved = db.replace_provider_quota_snapshots(
                account_id,
                &[NewQuotaSnapshot {
                    vendor_account_fingerprint: None,
                    plan_label: None,
                    window_label: "Subscription limits".into(),
                    used_percent: None,
                    resets_at: None,
                    status: "unknown".into(),
                    note: Some(if access.enabled {
                        "No recent Codex limit snapshot found yet.".into()
                    } else {
                        "Enable outside history or run a Codex turn to capture window limits.".into()
                    }),
                    captured_at,
                }],
            )?;
            db.emit_usage_changed();
            Ok(saved)
        }
        CliProviderId::Claude | CliProviderId::Opencode => {
            let saved = db.replace_provider_quota_snapshots(
                account_id,
                &[NewQuotaSnapshot {
                    vendor_account_fingerprint: None,
                    plan_label: None,
                    window_label: "Subscription limits".into(),
                    used_percent: None,
                    resets_at: None,
                    status: "unknown".into(),
                    note: Some(format!(
                        "{} does not report remaining quota limits locally.",
                        provider.display_name()
                    )),
                    captured_at,
                }],
            )?;
            db.emit_usage_changed();
            Ok(saved)
        }
    }
}

fn persist_rate_limits_if_newer(
    db: &Database,
    account_id: &str,
    rl: &CliRateLimits,
    observed_at: Option<i64>,
) -> Result<Vec<ProviderQuotaSnapshot>, String> {
    if rl.windows.is_empty() {
        return Ok(Vec::new());
    }
    let has_timestamp = matches!(observed_at, Some(ts) if ts > 0);
    let captured_at = if has_timestamp {
        observed_at.unwrap_or(0)
    } else {
        0
    };
    let uncertain_note = if has_timestamp {
        None
    } else {
        Some("Limit observation time unavailable — refresh quota to verify.".to_string())
    };
    let snaps: Vec<NewQuotaSnapshot> = rl
        .windows
        .iter()
        .map(|w| NewQuotaSnapshot {
            vendor_account_fingerprint: rl.vendor_account_fingerprint.clone(),
            plan_label: rl.plan_label.clone(),
            window_label: w.window_label.clone(),
            used_percent: w.used_percent,
            resets_at: w.resets_at,
            status: "available".to_string(),
            note: uncertain_note.clone(),
            captured_at,
        })
        .collect();
    db.replace_provider_quota_snapshots_if_newer(account_id, &snaps, has_timestamp)
}

#[derive(Default)]
struct ImportStats {
    added: i64,
    skipped_duplicate: i64,
    skipped_overlap: i64,
    skipped_undated: i64,
    scanned_files: i64,
    latest_rate_limits: Option<CliRateLimits>,
    latest_rate_limits_ts: Option<i64>,
}

fn resolve_history_storage_root(
    accounts_root: &ProviderAccountsRoot,
    account: &ProviderAccount,
    provider: CliProviderId,
) -> Result<PathBuf, String> {
    if account.profile_kind == "isolated" {
        let exec_env = resolve_account_exec_env(accounts_root, account)?;
        let env_map: HashMap<&str, &str> = exec_env
            .env_vars
            .iter()
            .map(|(k, v)| (k.as_str(), v.as_str()))
            .collect();
        return match provider {
            CliProviderId::Codex => env_map
                .get("CODEX_HOME")
                .map(PathBuf::from)
                .ok_or_else(|| "Isolated Codex profile directory is missing.".to_string()),
            CliProviderId::Claude => env_map
                .get("CLAUDE_CONFIG_DIR")
                .map(PathBuf::from)
                .ok_or_else(|| "Isolated Claude profile directory is missing.".to_string()),
            CliProviderId::Opencode => env_map
                .get("XDG_DATA_HOME")
                .map(|p| PathBuf::from(p).join("opencode"))
                .ok_or_else(|| "Isolated OpenCode data directory is missing.".to_string()),
            CliProviderId::Antigravity => {
                Err("Antigravity does not support isolated profiles.".to_string())
            }
        };
    }

    // System account: resolve standard local CLI home directory (with test-only env overrides).
    #[cfg(test)]
    {
        let override_key = match provider {
            CliProviderId::Codex => "MBOTS_TEST_CODEX_HOME",
            CliProviderId::Claude => "MBOTS_TEST_CLAUDE_CONFIG_DIR",
            CliProviderId::Opencode => "MBOTS_TEST_OPENCODE_DATA_DIR",
            CliProviderId::Antigravity => "",
        };
        if !override_key.is_empty() {
            if let Ok(val) = std::env::var(override_key) {
                if !val.trim().is_empty() {
                    return Ok(PathBuf::from(val));
                }
            }
        }
    }

    let home = std::env::var_os("HOME")
        .or_else(|| std::env::var_os("USERPROFILE"))
        .map(PathBuf::from)
        .ok_or_else(|| "Could not determine your home directory on this computer.".to_string())?;

    match provider {
        CliProviderId::Codex => Ok(std::env::var_os("CODEX_HOME")
            .filter(|v| !v.is_empty())
            .map(PathBuf::from)
            .unwrap_or_else(|| home.join(".codex"))),
        CliProviderId::Claude => Ok(std::env::var_os("CLAUDE_CONFIG_DIR")
            .filter(|v| !v.is_empty())
            .map(PathBuf::from)
            .unwrap_or_else(|| home.join(".claude"))),
        CliProviderId::Opencode => {
            if let Some(xdg) = std::env::var_os("XDG_DATA_HOME").filter(|v| !v.is_empty()) {
                return Ok(PathBuf::from(xdg).join("opencode"));
            }
            #[cfg(windows)]
            {
                if let Some(local) = std::env::var_os("LOCALAPPDATA").filter(|v| !v.is_empty()) {
                    return Ok(PathBuf::from(local).join("opencode"));
                }
            }
            Ok(home.join(".local").join("share").join("opencode"))
        }
        CliProviderId::Antigravity => {
            Err("Antigravity does not expose a local history directory.".to_string())
        }
    }
}

fn reject_if_symlink(path: &Path, label: &str) -> Result<(), String> {
    let meta = fs::symlink_metadata(path)
        .map_err(|e| format!("Cannot inspect {label}: {e}"))?;
    if meta.file_type().is_symlink() {
        return Err(format!(
            "Refused to read {label} because symbolic links are not allowed."
        ));
    }
    Ok(())
}

fn collect_jsonl_files(root: &Path, subdir: &str) -> Result<Vec<PathBuf>, String> {
    let start = root.join(subdir);
    if !start.exists() {
        return Ok(Vec::new());
    }
    reject_if_symlink(&start, "history subfolder")?;
    let mut files = Vec::new();
    let mut stack = vec![start];
    while let Some(dir) = stack.pop() {
        let entries = match fs::read_dir(&dir) {
            Ok(rd) => rd,
            Err(_) => continue,
        };
        for entry in entries.flatten() {
            let p = entry.path();
            let Ok(meta) = fs::symlink_metadata(&p) else {
                continue;
            };
            if meta.file_type().is_symlink() {
                continue;
            }
            if meta.is_dir() {
                stack.push(p);
            } else if meta.is_file()
                && p.extension().and_then(|e| e.to_str()) == Some("jsonl")
                && meta.len() <= MAX_HISTORY_FILE_BYTES
            {
                let modified = meta
                    .modified()
                    .ok()
                    .and_then(|t| t.duration_since(UNIX_EPOCH).ok())
                    .map(|d| d.as_millis())
                    .unwrap_or(0);
                files.push((modified, p));
            }
        }
    }
    files.sort_by_key(|a| std::cmp::Reverse(a.0));
    files.truncate(MAX_HISTORY_FILES);
    Ok(files.into_iter().map(|(_, p)| p).collect())
}

fn import_codex_sessions(
    db: &Database,
    account: &ProviderAccount,
    root: &Path,
    mbots_sessions: &HashSet<String>,
) -> Result<ImportStats, String> {
    let files = collect_jsonl_files(root, "sessions")?;
    let mut stats = ImportStats::default();
    let mut newest_rl_ts: i64 = -1;

    for file_path in files {
        let Ok(canon) = fs::canonicalize(&file_path) else {
            continue;
        };
        if !canon.starts_with(root) {
            continue;
        }
        let Ok(file) = File::open(&canon) else {
            continue;
        };
        stats.scanned_files += 1;

        let mut reader = BufReader::new(file);
        let mut line_buf = Vec::new();
        let mut session_id: Option<String> = None;
        let mut vendor_fp: Option<String> = None;
        let mut current_model: Option<String> = None;
        let mut prev_total_tokens: Option<i64> = None;
        let mut event_seq: i64 = 0;

        loop {
            line_buf.clear();
            match reader
                .by_ref()
                .take(MAX_HISTORY_LINE_BYTES as u64 + 1)
                .read_until(b'\n', &mut line_buf)
            {
                Ok(0) => break,
                Ok(n) if n <= MAX_HISTORY_LINE_BYTES => {}
                _ => continue,
            }
            let Ok(val) = serde_json::from_slice::<Value>(&line_buf) else {
                continue;
            };
            let kind = val.get("type").and_then(Value::as_str).unwrap_or("");
            let line_ts_opt = parse_iso_or_ms_timestamp(val.get("timestamp"));
            let payload = val.get("payload");

            match kind {
                "session_meta" => {
                    if let Some(p) = payload {
                        if let Some(sid) = p
                            .get("id")
                            .or_else(|| p.get("session_id"))
                            .and_then(Value::as_str)
                            .map(str::trim)
                            .filter(|s| !s.is_empty())
                        {
                            session_id = Some(sid.to_string());
                        }
                        if let Some(acct) = p
                            .get("creator_account_id")
                            .and_then(Value::as_str)
                            .map(str::trim)
                            .filter(|s| !s.is_empty())
                        {
                            vendor_fp = Some(format!("sha256:{}", sha256_hex(acct.as_bytes())));
                        }
                    }
                }
                "turn_context" => {
                    if let Some(m) = payload
                        .and_then(|p| p.get("model"))
                        .and_then(Value::as_str)
                        .map(str::trim)
                        .filter(|s| !s.is_empty())
                    {
                        current_model = Some(m.to_string());
                    }
                }
                "event_msg" => {
                    let Some(p) = payload else {
                        continue;
                    };
                    if p.get("type").and_then(Value::as_str) != Some("token_count") {
                        continue;
                    }
                    if let Some(rl) = p
                        .get("rate_limits")
                        .and_then(|v| parse_codex_rate_limits_value(v, vendor_fp.clone()))
                    {
                        if let Some(ts) = line_ts_opt {
                            if ts >= newest_rl_ts {
                                newest_rl_ts = ts;
                                stats.latest_rate_limits = Some(rl);
                                stats.latest_rate_limits_ts = Some(ts);
                            }
                        } else if stats.latest_rate_limits.is_none() {
                            stats.latest_rate_limits = Some(rl);
                            stats.latest_rate_limits_ts = None;
                        }
                    }
                    let Some(info) = p.get("info") else {
                        continue;
                    };
                    // Codex can emit repeated token_count snapshots with identical total_tokens;
                    // skip duplicates where cumulative total did not advance.
                    let cur_total = info
                        .pointer("/total_token_usage/total_tokens")
                        .and_then(Value::as_i64);
                    if let (Some(prev), Some(cur)) = (prev_total_tokens, cur_total) {
                        if cur <= prev {
                            continue;
                        }
                    }
                    if let Some(cur) = cur_total {
                        prev_total_tokens = Some(cur);
                    }
                    let Some(ltu) = info.get("last_token_usage") else {
                        continue;
                    };
                    let mut parsed = CliTurnUsage::default();
                    apply_codex_usage_object(&mut parsed, ltu);
                    if parsed.coverage() == "unknown" {
                        continue;
                    }
                    // Keep event_seq stable for subsequent rows even when an undated entry is skipped.
                    event_seq += 1;
                    let Some(line_ts) = line_ts_opt else {
                        stats.skipped_undated += 1;
                        continue;
                    };
                    let sid = session_id.clone().unwrap_or_else(|| {
                        file_path
                            .file_stem()
                            .and_then(|s| s.to_str())
                            .unwrap_or("codex-file")
                            .to_string()
                    });
                    if mbots_sessions.contains(&sid) {
                        stats.skipped_overlap += 1;
                        continue;
                    }
                    let (est_cost, est_savings, pricing_version) = estimate_cost_and_savings(
                        "codex",
                        current_model.as_deref(),
                        parsed.uncached_input_tokens,
                        parsed.cache_read_tokens,
                        parsed.cache_write_tokens,
                        parsed.output_tokens,
                        parsed.reasoning_tokens,
                    );
                    let dedup_key = format!(
                        "codex:{}:{}:{}:{}",
                        account.id,
                        sid,
                        event_seq,
                        cur_total.unwrap_or(line_ts)
                    );
                    match db.insert_imported_usage_record(&NewUsageRecord {
                        source: "imported".into(),
                        dedup_key: Some(dedup_key),
                        computer_id: account.computer_id.clone(),
                        provider_id: "codex".into(),
                        account_id: Some(account.id.clone()),
                        account_name_snapshot: account.name.clone(),
                        model_id: current_model.clone(),
                        attempt_kind: "outside_cli".into(),
                        attempt_number: 1,
                        status: "completed".into(),
                        minion_id: None,
                        minion_name_snapshot: None,
                        thread_id: None,
                        channel_id: None,
                        automation_run_id: None,
                        external_session_id: Some(sid),
                        uncached_input_tokens: parsed.uncached_input_tokens,
                        cache_read_tokens: parsed.cache_read_tokens,
                        cache_write_tokens: parsed.cache_write_tokens,
                        output_tokens: parsed.output_tokens,
                        reasoning_tokens: parsed.reasoning_tokens,
                        usage_coverage: parsed.coverage().to_string(),
                        estimated_cost_usd: est_cost,
                        estimated_cache_savings_usd: est_savings,
                        reported_cost_usd: None,
                        pricing_version,
                        started_at: line_ts,
                        completed_at: Some(line_ts),
                        duration_ms: None,
                        selection_mode: None,
                        selection_reason: None,
                        fallback_state: None,
                    })? {
                        ImportedInsertOutcome::Inserted(_) => stats.added += 1,
                        ImportedInsertOutcome::Duplicate => stats.skipped_duplicate += 1,
                    }
                }
                _ => {}
            }
        }
    }
    Ok(stats)
}

fn scan_latest_codex_rate_limits(
    root: &Path,
) -> Result<Option<(CliRateLimits, Option<i64>)>, String> {
    let files = collect_jsonl_files(root, "sessions")?;
    let mut best: Option<(CliRateLimits, Option<i64>)> = None;
    let mut best_ts: i64 = -1;
    for file_path in files.into_iter().take(12) {
        let Ok(canon) = fs::canonicalize(&file_path) else {
            continue;
        };
        if !canon.starts_with(root) {
            continue;
        }
        let Ok(file) = File::open(&canon) else {
            continue;
        };
        let mut reader = BufReader::new(file);
        let mut line_buf = Vec::new();
        let mut vendor_fp: Option<String> = None;
        loop {
            line_buf.clear();
            match reader
                .by_ref()
                .take(MAX_HISTORY_LINE_BYTES as u64 + 1)
                .read_until(b'\n', &mut line_buf)
            {
                Ok(0) => break,
                Ok(n) if n <= MAX_HISTORY_LINE_BYTES => {}
                _ => continue,
            }
            let Ok(val) = serde_json::from_slice::<Value>(&line_buf) else {
                continue;
            };
            let kind = val.get("type").and_then(Value::as_str).unwrap_or("");
            if kind == "session_meta" {
                if let Some(acct) = val
                    .pointer("/payload/creator_account_id")
                    .and_then(Value::as_str)
                    .map(str::trim)
                    .filter(|s| !s.is_empty())
                {
                    vendor_fp = Some(format!("sha256:{}", sha256_hex(acct.as_bytes())));
                }
            } else if kind == "event_msg"
                && val.pointer("/payload/type").and_then(Value::as_str) == Some("token_count")
            {
                let line_ts = parse_iso_or_ms_timestamp(val.get("timestamp"));
                if let Some(rl) = val
                    .pointer("/payload/rate_limits")
                    .and_then(|v| parse_codex_rate_limits_value(v, vendor_fp.clone()))
                {
                    if let Some(ts) = line_ts {
                        if ts >= best_ts {
                            best_ts = ts;
                            best = Some((rl, Some(ts)));
                        }
                    } else if best.is_none() {
                        best = Some((rl, None));
                    }
                }
            }
        }
    }
    Ok(best)
}

fn import_opencode_db(
    db: &Database,
    account: &ProviderAccount,
    root: &Path,
    mbots_sessions: &HashSet<String>,
) -> Result<ImportStats, String> {
    let db_path = root.join("opencode.db");
    let mut stats = ImportStats::default();
    if !db_path.exists() {
        return Ok(stats);
    }
    reject_if_symlink(&db_path, "OpenCode database")?;
    let canon = fs::canonicalize(&db_path)
        .map_err(|e| format!("Cannot verify OpenCode database path: {e}"))?;
    if !canon.starts_with(root) {
        return Err("OpenCode database path escapes the account folder.".to_string());
    }
    let meta = fs::metadata(&canon).map_err(|e| format!("Cannot read OpenCode database: {e}"))?;
    if meta.len() > 256 * 1024 * 1024 {
        return Err("OpenCode history database exceeds the safe 256 MB scan limit.".to_string());
    }
    stats.scanned_files = 1;

    // Open strictly read-only so M Bots never mutates or creates WAL files in OpenCode's DB.
    let conn = Connection::open_with_flags(
        &canon,
        OpenFlags::SQLITE_OPEN_READ_ONLY | OpenFlags::SQLITE_OPEN_NO_MUTEX,
    )
    .map_err(|e| format!("Cannot open OpenCode history read-only: {e}"))?;
    let _ = conn.busy_timeout(Duration::from_secs(2));

    let has_session_v2: bool = conn
        .query_row(
            "SELECT EXISTS(SELECT 1 FROM sqlite_master WHERE type='table' AND name='session_v2')",
            [],
            |r| r.get::<_, i64>(0),
        )
        .map(|v| v != 0)
        .unwrap_or(false);
    let has_session_message: bool = conn
        .query_row(
            "SELECT EXISTS(SELECT 1 FROM sqlite_master WHERE type='table' AND name='session_message')",
            [],
            |r| r.get::<_, i64>(0),
        )
        .map(|v| v != 0)
        .unwrap_or(false);
    if !has_session_v2 || !has_session_message {
        return Ok(stats);
    }

    let mut session_models: HashMap<String, String> = HashMap::new();
    if let Ok(mut stmt) = conn.prepare("SELECT id, model FROM session_v2") {
        if let Ok(rows) = stmt.query_map([], |r| {
            Ok((r.get::<_, String>(0)?, r.get::<_, Option<String>>(1)?))
        }) {
            for row in rows.flatten() {
                if let Some(raw) = row.1 {
                    if let Some(model_id) = parse_opencode_model_field(&raw) {
                        session_models.insert(row.0, model_id);
                    }
                }
            }
        }
    }

    let mut stmt = conn
        .prepare(
            "SELECT id, session_id, time_created, data
             FROM session_message
             WHERE type = 'assistant'
             ORDER BY time_created DESC
             LIMIT 5000",
        )
        .map_err(|e| format!("Cannot query OpenCode assistant usage: {e}"))?;
    let rows = stmt
        .query_map([], |r| {
            Ok((
                r.get::<_, String>(0)?,
                r.get::<_, String>(1)?,
                r.get::<_, Option<i64>>(2)?,
                r.get::<_, Option<String>>(3)?,
            ))
        })
        .map_err(|e| format!("Cannot read OpenCode usage rows: {e}"))?;

    for row_res in rows {
        let Ok((msg_id, session_id, time_created, raw_data)) = row_res else {
            continue;
        };
        let Some(data_str) = raw_data else {
            continue;
        };
        let Ok(val) = serde_json::from_str::<Value>(&data_str) else {
            continue;
        };
        let Some(tokens) = val.get("tokens") else {
            continue;
        };
        let uncached = tokens.get("input").and_then(Value::as_i64).map(|n| n.max(0));
        let output = tokens
            .get("output")
            .and_then(Value::as_i64)
            .map(|n| n.max(0));
        let reasoning = tokens
            .get("reasoning")
            .and_then(Value::as_i64)
            .map(|n| n.max(0));
        let cache_read = tokens
            .pointer("/cache/read")
            .and_then(Value::as_i64)
            .map(|n| n.max(0));
        let cache_write = tokens
            .pointer("/cache/write")
            .and_then(Value::as_i64)
            .map(|n| n.max(0));
        let reported_cost = val
            .get("cost")
            .and_then(Value::as_f64)
            .filter(|v| v.is_finite() && *v >= 0.0);

        if uncached.is_none() && output.is_none() && cache_read.is_none() && reported_cost.is_none()
        {
            continue;
        }
        if mbots_sessions.contains(&session_id) {
            stats.skipped_overlap += 1;
            continue;
        }

        let model_id = val
            .get("modelID")
            .or_else(|| val.get("model"))
            .and_then(Value::as_str)
            .map(str::trim)
            .filter(|s| !s.is_empty())
            .map(str::to_string)
            .or_else(|| session_models.get(&session_id).cloned());
        let started = val
            .pointer("/time/created")
            .and_then(Value::as_i64)
            .filter(|v| *v > 0)
            .or_else(|| time_created.filter(|v| *v > 0));
        let Some(started) = started else {
            stats.skipped_undated += 1;
            continue;
        };
        let completed = val
            .pointer("/time/completed")
            .and_then(Value::as_i64)
            .unwrap_or(started);
        let duration = (completed >= started).then(|| completed.saturating_sub(started));
        let coverage = if uncached.is_some() && output.is_some() {
            "measured"
        } else {
            "partial"
        };
        let (est_cost, est_savings, pricing_version) = estimate_cost_and_savings(
            "opencode",
            model_id.as_deref(),
            uncached,
            cache_read,
            cache_write,
            output,
            reasoning,
        );
        let dedup_key = format!("opencode:{}:{}:{}", account.id, session_id, msg_id);
        match db.insert_imported_usage_record(&NewUsageRecord {
            source: "imported".into(),
            dedup_key: Some(dedup_key),
            computer_id: account.computer_id.clone(),
            provider_id: "opencode".into(),
            account_id: Some(account.id.clone()),
            account_name_snapshot: account.name.clone(),
            model_id,
            attempt_kind: "outside_cli".into(),
            attempt_number: 1,
            status: "completed".into(),
            minion_id: None,
            minion_name_snapshot: None,
            thread_id: None,
            channel_id: None,
            automation_run_id: None,
            external_session_id: Some(session_id),
            uncached_input_tokens: uncached,
            cache_read_tokens: cache_read,
            cache_write_tokens: cache_write,
            output_tokens: output,
            reasoning_tokens: reasoning,
            usage_coverage: coverage.to_string(),
            estimated_cost_usd: est_cost,
            estimated_cache_savings_usd: est_savings,
            reported_cost_usd: reported_cost,
            pricing_version,
            started_at: started,
            completed_at: Some(completed),
            duration_ms: duration,
            selection_mode: None,
            selection_reason: None,
            fallback_state: None,
        })? {
            ImportedInsertOutcome::Inserted(_) => stats.added += 1,
            ImportedInsertOutcome::Duplicate => stats.skipped_duplicate += 1,
        }
    }
    Ok(stats)
}

fn parse_opencode_model_field(raw: &str) -> Option<String> {
    let trimmed = raw.trim();
    if trimmed.is_empty() {
        return None;
    }
    if let Ok(val) = serde_json::from_str::<Value>(trimmed) {
        let id = val.get("id").and_then(Value::as_str).map(str::trim);
        let prov = val.get("providerID").and_then(Value::as_str).map(str::trim);
        return match (prov, id) {
            (Some(p), Some(i)) if !p.is_empty() && !i.is_empty() => Some(format!("{p}/{i}")),
            (_, Some(i)) if !i.is_empty() => Some(i.to_string()),
            _ => None,
        };
    }
    Some(trimmed.to_string())
}

struct ClaudeEntryAccumulator {
    session_id: String,
    model_id: Option<String>,
    uncached_input: Option<i64>,
    cache_read: Option<i64>,
    cache_write: Option<i64>,
    output: Option<i64>,
    reported_cost: Option<f64>,
    timestamp_ms: i64,
}

fn import_claude_sessions(
    db: &Database,
    account: &ProviderAccount,
    root: &Path,
    mbots_sessions: &HashSet<String>,
) -> Result<ImportStats, String> {
    let files = collect_jsonl_files(root, "projects")?;
    let mut stats = ImportStats::default();

    for file_path in files {
        let Ok(canon) = fs::canonicalize(&file_path) else {
            continue;
        };
        if !canon.starts_with(root) {
            continue;
        }
        let Ok(file) = File::open(&canon) else {
            continue;
        };
        stats.scanned_files += 1;

        let mut reader = BufReader::new(file);
        let mut line_buf = Vec::new();
        // Claude JSONL can write multiple streaming assistant snapshots for one message.id.
        // Collapse by (session_id, message_or_request_id), keeping the latest/largest output.
        let mut collapsed: HashMap<String, ClaudeEntryAccumulator> = HashMap::new();
        let mut order: Vec<String> = Vec::new();
        let mut fallback_idx = 0usize;

        loop {
            line_buf.clear();
            match reader
                .by_ref()
                .take(MAX_HISTORY_LINE_BYTES as u64 + 1)
                .read_until(b'\n', &mut line_buf)
            {
                Ok(0) => break,
                Ok(n) if n <= MAX_HISTORY_LINE_BYTES => {}
                _ => continue,
            }
            let Ok(val) = serde_json::from_slice::<Value>(&line_buf) else {
                continue;
            };
            let Some(msg) = val.get("message") else {
                continue;
            };
            let Some(usage) = msg.get("usage") else {
                continue;
            };
            let uncached = usage
                .get("input_tokens")
                .and_then(Value::as_i64)
                .map(|n| n.max(0));
            let cache_read = usage
                .get("cache_read_input_tokens")
                .and_then(Value::as_i64)
                .map(|n| n.max(0));
            let cache_write = usage
                .get("cache_creation_input_tokens")
                .and_then(Value::as_i64)
                .map(|n| n.max(0));
            let output = usage
                .get("output_tokens")
                .and_then(Value::as_i64)
                .map(|n| n.max(0));
            if uncached.is_none() && cache_read.is_none() && output.is_none() {
                continue;
            }
            let sid = val
                .get("sessionId")
                .or_else(|| val.get("session_id"))
                .and_then(Value::as_str)
                .map(str::trim)
                .filter(|s| !s.is_empty())
                .map(str::to_string)
                .unwrap_or_else(|| {
                    file_path
                        .file_stem()
                        .and_then(|s| s.to_str())
                        .unwrap_or("claude-file")
                        .to_string()
                });
            fallback_idx += 1;
            let entry_id = msg
                .get("id")
                .or_else(|| val.get("requestId"))
                .or_else(|| val.get("uuid"))
                .and_then(Value::as_str)
                .map(str::trim)
                .filter(|s| !s.is_empty())
                .map(str::to_string)
                .unwrap_or_else(|| format!("line-{fallback_idx}"));
            let key = format!("{sid}:{entry_id}");
            let model_id = msg
                .get("model")
                .and_then(Value::as_str)
                .map(str::trim)
                .filter(|s| !s.is_empty())
                .map(str::to_string);
            let reported_cost = val
                .get("costUSD")
                .or_else(|| val.get("total_cost_usd"))
                .and_then(Value::as_f64)
                .filter(|v| v.is_finite() && *v >= 0.0);
            let Some(ts) = parse_iso_or_ms_timestamp(val.get("timestamp")) else {
                stats.skipped_undated += 1;
                continue;
            };

            if let Some(existing) = collapsed.get_mut(&key) {
                if output.unwrap_or(0) >= existing.output.unwrap_or(0) {
                    existing.uncached_input = uncached.or(existing.uncached_input);
                    existing.cache_read = cache_read.or(existing.cache_read);
                    existing.cache_write = cache_write.or(existing.cache_write);
                    existing.output = output.or(existing.output);
                    existing.reported_cost = reported_cost.or(existing.reported_cost);
                    existing.model_id = model_id.or_else(|| existing.model_id.clone());
                    existing.timestamp_ms = ts;
                }
            } else {
                order.push(key.clone());
                collapsed.insert(
                    key,
                    ClaudeEntryAccumulator {
                        session_id: sid,
                        model_id,
                        uncached_input: uncached,
                        cache_read,
                        cache_write,
                        output,
                        reported_cost,
                        timestamp_ms: ts,
                    },
                );
            }
        }

        for key in order {
            let Some(entry) = collapsed.remove(&key) else {
                continue;
            };
            if mbots_sessions.contains(&entry.session_id) {
                stats.skipped_overlap += 1;
                continue;
            }
            let coverage = if entry.uncached_input.is_some() && entry.output.is_some() {
                "measured"
            } else {
                "partial"
            };
            let (est_cost, est_savings, pricing_version) = estimate_cost_and_savings(
                "claude",
                entry.model_id.as_deref(),
                entry.uncached_input,
                entry.cache_read,
                entry.cache_write,
                entry.output,
                None,
            );
            let dedup_key = format!("claude:{}:{}", account.id, key);
            match db.insert_imported_usage_record(&NewUsageRecord {
                source: "imported".into(),
                dedup_key: Some(dedup_key),
                computer_id: account.computer_id.clone(),
                provider_id: "claude".into(),
                account_id: Some(account.id.clone()),
                account_name_snapshot: account.name.clone(),
                model_id: entry.model_id,
                attempt_kind: "outside_cli".into(),
                attempt_number: 1,
                status: "completed".into(),
                minion_id: None,
                minion_name_snapshot: None,
                thread_id: None,
                channel_id: None,
                automation_run_id: None,
                external_session_id: Some(entry.session_id),
                uncached_input_tokens: entry.uncached_input,
                cache_read_tokens: entry.cache_read,
                cache_write_tokens: entry.cache_write,
                output_tokens: entry.output,
                reasoning_tokens: None,
                usage_coverage: coverage.to_string(),
                estimated_cost_usd: est_cost,
                estimated_cache_savings_usd: est_savings,
                reported_cost_usd: entry.reported_cost,
                pricing_version,
                started_at: entry.timestamp_ms,
                completed_at: Some(entry.timestamp_ms),
                duration_ms: None,
                selection_mode: None,
                selection_reason: None,
                fallback_state: None,
            })? {
                ImportedInsertOutcome::Inserted(_) => stats.added += 1,
                ImportedInsertOutcome::Duplicate => stats.skipped_duplicate += 1,
            }
        }
    }
    Ok(stats)
}

pub(crate) fn parse_agy_usage_json(raw: &str, captured_at: i64) -> Vec<NewQuotaSnapshot> {
    let Ok(val) = serde_json::from_str::<Value>(raw.trim()) else {
        return vec![NewQuotaSnapshot {
            vendor_account_fingerprint: None,
            plan_label: None,
            window_label: "Account quota".into(),
            used_percent: None,
            resets_at: None,
            status: "unknown".into(),
            note: Some("Antigravity returned an unrecognized quota format.".into()),
            captured_at,
        }];
    };

    let plan_label = val
        .get("plan")
        .or_else(|| val.get("tier"))
        .or_else(|| val.get("planName"))
        .and_then(Value::as_str)
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .map(str::to_string);
    let vendor_fp = val
        .get("accountId")
        .or_else(|| val.get("account_id"))
        .or_else(|| val.get("email"))
        .and_then(Value::as_str)
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .map(|s| format!("sha256:{}", sha256_hex(s.as_bytes())));

    let mut windows: Vec<CliRateLimitWindow> = Vec::new();
    if let Some(arr) = val
        .get("quotas")
        .or_else(|| val.get("windows"))
        .or_else(|| val.get("buckets"))
        .and_then(Value::as_array)
    {
        for item in arr.iter().take(6) {
            let label = item
                .get("label")
                .or_else(|| item.get("name"))
                .or_else(|| item.get("model"))
                .and_then(Value::as_str)
                .map(str::trim)
                .filter(|s| !s.is_empty())
                .unwrap_or("Account quota")
                .to_string();
            let used_percent = item
                .get("usedPercent")
                .or_else(|| item.get("used_percent"))
                .and_then(Value::as_f64)
                .or_else(|| {
                    item.get("remainingPercent")
                        .or_else(|| item.get("remaining_percent"))
                        .and_then(Value::as_f64)
                        .map(|rem| (100.0 - rem).clamp(0.0, 100.0))
                })
                .filter(|v| v.is_finite());
            let resets_at = parse_iso_or_ms_timestamp(
                item.get("resetsAt")
                    .or_else(|| item.get("resets_at"))
                    .or_else(|| item.get("resetTime")),
            );
            if used_percent.is_some() || resets_at.is_some() {
                windows.push(CliRateLimitWindow {
                    window_label: label,
                    used_percent,
                    resets_at,
                });
            }
        }
    } else if let Some(used) = val
        .get("usedPercent")
        .or_else(|| val.get("used_percent"))
        .and_then(Value::as_f64)
        .or_else(|| {
            val.get("remainingPercent")
                .or_else(|| val.get("remaining_percent"))
                .and_then(Value::as_f64)
                .map(|rem| (100.0 - rem).clamp(0.0, 100.0))
        })
        .filter(|v| v.is_finite())
    {
        let resets_at = parse_iso_or_ms_timestamp(
            val.get("resetsAt")
                .or_else(|| val.get("resets_at"))
                .or_else(|| val.get("resetTime")),
        );
        windows.push(CliRateLimitWindow {
            window_label: "Account quota".into(),
            used_percent: Some(used),
            resets_at,
        });
    }

    if windows.is_empty() {
        return vec![NewQuotaSnapshot {
            vendor_account_fingerprint: vendor_fp,
            plan_label,
            window_label: "Account quota".into(),
            used_percent: None,
            resets_at: None,
            status: "unknown".into(),
            note: Some("No quota windows reported by Antigravity.".into()),
            captured_at,
        }];
    }

    windows
        .into_iter()
        .map(|w| NewQuotaSnapshot {
            vendor_account_fingerprint: vendor_fp.clone(),
            plan_label: plan_label.clone(),
            window_label: w.window_label,
            used_percent: w.used_percent,
            resets_at: w.resets_at,
            status: "available".into(),
            note: None,
            captured_at,
        })
        .collect()
}

fn parse_iso_or_ms_timestamp(val: Option<&Value>) -> Option<i64> {
    let v = val?;
    if let Some(num) = v.as_i64() {
        return Some(if num < 10_000_000_000 {
            num.saturating_mul(1000)
        } else {
            num
        });
    }
    if let Some(s) = v.as_str() {
        if let Ok(dt) = chrono::DateTime::parse_from_rfc3339(s.trim()) {
            return Some(dt.timestamp_millis());
        }
    }
    None
}

fn plural_files(count: i64) -> String {
    if count == 1 {
        "1 file".to_string()
    } else {
        format!("{count} files")
    }
}

/// Pure-Rust FIPS 180-4 SHA-256 digest bytes (zero external crates).
#[allow(clippy::chunks_exact_to_as_chunks)]
pub(crate) fn sha256_bytes(data: &[u8]) -> [u8; 32] {
    const K: [u32; 64] = [
        0x428a2f98, 0x71374491, 0xb5c0fbcf, 0xe9b5dba5, 0x3956c25b, 0x59f111f1, 0x923f82a4,
        0xab1c5ed5, 0xd807aa98, 0x12835b01, 0x243185be, 0x550c7dc3, 0x72be5d74, 0x80deb1fe,
        0x9bdc06a7, 0xc19bf174, 0xe49b69c1, 0xefbe4786, 0x0fc19dc6, 0x240ca1cc, 0x2de92c6f,
        0x4a7484aa, 0x5cb0a9dc, 0x76f988da, 0x983e5152, 0xa831c66d, 0xb00327c8, 0xbf597fc7,
        0xc6e00bf3, 0xd5a79147, 0x06ca6351, 0x14292967, 0x27b70a85, 0x2e1b2138, 0x4d2c6dfc,
        0x53380d13, 0x650a7354, 0x766a0abb, 0x81c2c92e, 0x92722c85, 0xa2bfe8a1, 0xa81a664b,
        0xc24b8b70, 0xc76c51a3, 0xd192e819, 0xd6990624, 0xf40e3585, 0x106aa070, 0x19a4c116,
        0x1e376c08, 0x2748774c, 0x34b0bcb5, 0x391c0cb3, 0x4ed8aa4a, 0x5b9cca4f, 0x682e6ff3,
        0x748f82ee, 0x78a5636f, 0x84c87814, 0x8cc70208, 0x90befffa, 0xa4506ceb, 0xbef9a3f7,
        0xc67178f2,
    ];
    let mut h: [u32; 8] = [
        0x6a09e667, 0xbb67ae85, 0x3c6ef372, 0xa54ff53a, 0x510e527f, 0x9b05688c, 0x1f83d9ab,
        0x5be0cd19,
    ];
    let mut msg = data.to_vec();
    let bit_len = (data.len() as u64).wrapping_mul(8);
    msg.push(0x80);
    while (msg.len() % 64) != 56 {
        msg.push(0);
    }
    msg.extend_from_slice(&bit_len.to_be_bytes());

    for chunk in msg.chunks_exact(64) {
        let mut w = [0u32; 64];
        for (i, word) in w.iter_mut().take(16).enumerate() {
            let off = i * 4;
            *word = u32::from_be_bytes([chunk[off], chunk[off + 1], chunk[off + 2], chunk[off + 3]]);
        }
        for i in 16..64 {
            let s0 = w[i - 15].rotate_right(7) ^ w[i - 15].rotate_right(18) ^ (w[i - 15] >> 3);
            let s1 = w[i - 2].rotate_right(17) ^ w[i - 2].rotate_right(19) ^ (w[i - 2] >> 10);
            w[i] = w[i - 16]
                .wrapping_add(s0)
                .wrapping_add(w[i - 7])
                .wrapping_add(s1);
        }
        let [mut a, mut b, mut c, mut d, mut e, mut f, mut g, mut hh] = h;
        for i in 0..64 {
            let s1 = e.rotate_right(6) ^ e.rotate_right(11) ^ e.rotate_right(25);
            let ch = (e & f) ^ ((!e) & g);
            let temp1 = hh
                .wrapping_add(s1)
                .wrapping_add(ch)
                .wrapping_add(K[i])
                .wrapping_add(w[i]);
            let s0 = a.rotate_right(2) ^ a.rotate_right(13) ^ a.rotate_right(22);
            let maj = (a & b) ^ (a & c) ^ (b & c);
            let temp2 = s0.wrapping_add(maj);

            hh = g;
            g = f;
            f = e;
            e = d.wrapping_add(temp1);
            d = c;
            c = b;
            b = a;
            a = temp1.wrapping_add(temp2);
        }
        h[0] = h[0].wrapping_add(a);
        h[1] = h[1].wrapping_add(b);
        h[2] = h[2].wrapping_add(c);
        h[3] = h[3].wrapping_add(d);
        h[4] = h[4].wrapping_add(e);
        h[5] = h[5].wrapping_add(f);
        h[6] = h[6].wrapping_add(g);
        h[7] = h[7].wrapping_add(hh);
    }
    let mut out = [0u8; 32];
    for (i, word) in h.iter().enumerate() {
        out[i * 4..i * 4 + 4].copy_from_slice(&word.to_be_bytes());
    }
    out
}

/// Pure-Rust FIPS 180-4 SHA-256 hex digest (zero external crates).
pub(crate) fn sha256_hex(data: &[u8]) -> String {
    let bytes = sha256_bytes(data);
    let mut out = String::with_capacity(64);
    for b in bytes {
        out.push_str(&format!("{b:02x}"));
    }
    out
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::cli::{parse_cli_line, StreamParserState};
    use rusqlite::params;

    #[test]
    fn sha256_matches_standard_vector_and_pricing_keeps_unknown_models_none() {
        assert_eq!(
            sha256_hex(b"abc"),
            "ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad"
        );
        let (cost, savings, ver) = estimate_cost_and_savings(
            "codex",
            Some("gpt-5"),
            Some(1_000_000),
            Some(1_000_000),
            Some(0),
            Some(100_000),
            Some(0),
        );
        assert!(cost.unwrap() > 2.3 && cost.unwrap() < 2.4);
        assert!(savings.unwrap() > 1.1 && savings.unwrap() < 1.15);
        assert_eq!(ver.as_deref(), Some(PRICING_VERSION));

        // Codex output_tokens already includes reasoning_output_tokens -> must not double-bill.
        let (codex_with_reasoning, _, _) = estimate_cost_and_savings(
            "codex",
            Some("gpt-5"),
            Some(1_000_000),
            Some(1_000_000),
            Some(0),
            Some(100_000),
            Some(40_000),
        );
        assert!((codex_with_reasoning.unwrap() - cost.unwrap()).abs() < 1e-9);

        // OpenCode reports reasoning separately from output -> billed at output rate.
        let (oc_with_reasoning, _, _) = estimate_cost_and_savings(
            "opencode",
            Some("gpt-5"),
            Some(1_000_000),
            Some(1_000_000),
            Some(0),
            Some(100_000),
            Some(40_000),
        );
        assert!((oc_with_reasoning.unwrap() - (cost.unwrap() + 0.40)).abs() < 1e-9);

        // Free and unknown models must never fabricate prices.
        assert_eq!(
            estimate_cost_and_savings(
                "opencode",
                Some("opencode/deepseek-v4.1-flash-free"),
                Some(500),
                Some(1000),
                None,
                Some(100),
                None
            ),
            (None, None, None)
        );
        assert_eq!(
            estimate_cost_and_savings(
                "codex",
                Some("custom-local-model"),
                Some(500),
                None,
                None,
                Some(100),
                None
            ),
            (None, None, None)
        );
    }

    #[test]
    fn cli_stream_parsers_extract_exact_usage_for_all_four_providers() {
        // Codex: input_tokens includes cached_input_tokens -> uncached = 13250 - 9472 = 3778.
        let mut codex_state = StreamParserState::default();
        parse_cli_line(
            CliProviderId::Codex,
            r#"{"type":"turn.completed","model":"gpt-5","usage":{"input_tokens":13250,"cached_input_tokens":9472,"output_tokens":41}}"#,
            &mut codex_state,
        );
        assert_eq!(codex_state.usage.uncached_input_tokens, Some(3778));
        assert_eq!(codex_state.usage.cache_read_tokens, Some(9472));
        assert_eq!(codex_state.usage.output_tokens, Some(41));
        assert_eq!(codex_state.usage.coverage(), "measured");

        // OpenCode: multiple step_finish parts sum and deduplicate by part.id; input excludes cache.
        let mut oc_state = StreamParserState::default();
        parse_cli_line(
            CliProviderId::Opencode,
            r#"{"type":"step_finish","sessionID":"ses_1","part":{"id":"p1","type":"step-finish","cost":0.002,"tokens":{"input":200,"output":50,"reasoning":10,"cache":{"read":3000,"write":0}}}}"#,
            &mut oc_state,
        );
        parse_cli_line(
            CliProviderId::Opencode,
            r#"{"type":"step_finish","sessionID":"ses_1","part":{"id":"p1","type":"step-finish","cost":0.002,"tokens":{"input":200,"output":50,"reasoning":10,"cache":{"read":3000,"write":0}}}}"#,
            &mut oc_state,
        );
        parse_cli_line(
            CliProviderId::Opencode,
            r#"{"type":"step_finish","sessionID":"ses_1","part":{"id":"p2","type":"step-finish","cost":0.003,"tokens":{"input":100,"output":70,"reasoning":5,"cache":{"read":1500,"write":200}}}}"#,
            &mut oc_state,
        );
        assert_eq!(oc_state.usage.uncached_input_tokens, Some(300));
        assert_eq!(oc_state.usage.cache_read_tokens, Some(4500));
        assert_eq!(oc_state.usage.cache_write_tokens, Some(200));
        assert_eq!(oc_state.usage.output_tokens, Some(120));
        assert_eq!(oc_state.usage.reasoning_tokens, Some(15));
        assert!((oc_state.usage.reported_cost_usd.unwrap() - 0.005).abs() < 1e-9);

        // Claude: result usage & total_cost_usd override intermediate assistant usage without double-counting.
        let mut claude_state = StreamParserState::default();
        parse_cli_line(
            CliProviderId::Claude,
            r#"{"type":"assistant","message":{"id":"m1","model":"claude-sonnet-4","usage":{"input_tokens":100,"output_tokens":20},"content":[{"type":"text","text":"Hi"}]}}"#,
            &mut claude_state,
        );
        parse_cli_line(
            CliProviderId::Claude,
            r#"{"type":"result","subtype":"success","is_error":false,"total_cost_usd":0.0145,"usage":{"input_tokens":500,"cache_read_input_tokens":2000,"cache_creation_input_tokens":300,"output_tokens":150},"modelUsage":{"claude-sonnet-4":{}}}"#,
            &mut claude_state,
        );
        assert_eq!(claude_state.usage.model_id.as_deref(), Some("claude-sonnet-4"));
        assert_eq!(claude_state.usage.uncached_input_tokens, Some(500));
        assert_eq!(claude_state.usage.cache_read_tokens, Some(2000));
        assert_eq!(claude_state.usage.cache_write_tokens, Some(300));
        assert_eq!(claude_state.usage.output_tokens, Some(150));
        assert_eq!(claude_state.usage.reported_cost_usd, Some(0.0145));

        // Antigravity: omits usage -> stays honestly unknown.
        let mut agy_state = StreamParserState::default();
        parse_cli_line(
            CliProviderId::Antigravity,
            r#"{"type":"text_delta","text":"Done."}"#,
            &mut agy_state,
        );
        assert_eq!(agy_state.usage.coverage(), "unknown");
    }

    fn test_temp_dir_outside_tmp() -> tempfile::TempDir {
        let base = PathBuf::from(env!("CARGO_MANIFEST_DIR")).join("target");
        let _ = fs::create_dir_all(&base);
        tempfile::Builder::new()
            .prefix("mbots-usage-test-")
            .tempdir_in(base)
            .unwrap()
    }

    #[test]
    fn importers_enforce_consent_dedup_overlap_privacy_and_clean_removal() {
        let dir = test_temp_dir_outside_tmp();
        let db = Database::open(&dir.path().join("mbots.db")).unwrap();
        let accounts_root = ProviderAccountsRoot::new(dir.path().join("provider-accounts"));
        let work_codex = db
            .create_provider_account(LOCAL_COMPUTER_ID, "codex", "Codex · Work", Some("gpt-5"), None)
            .unwrap();
        let work_claude = db
            .create_provider_account(LOCAL_COMPUTER_ID, "claude", "Claude · Work", Some("sonnet"), None)
            .unwrap();
        let work_oc = db
            .create_provider_account(LOCAL_COMPUTER_ID, "opencode", "OpenCode · Work", None, None)
            .unwrap();

        // Consent OFF by default -> import must fail before reading disk.
        assert!(import_provider_history_for_account(&db, &accounts_root, &work_codex.id).is_err());

        // Seed an M Bots turn on work_codex with external_session_id = "sess-mbots-shared".
        let mbots_outcome = CliTurnOutcome {
            content: "CONFIDENTIAL_PROMPT_NEVER_STORE".into(),
            thinking: None,
            tool_events: vec![],
            session_id: Some("sess-mbots-shared".into()),
            status: "completed".into(),
            error_text: None,
            usage: CliTurnUsage {
                model_id: Some("gpt-5".into()),
                uncached_input_tokens: Some(400),
                cache_read_tokens: Some(1200),
                cache_write_tokens: Some(0),
                output_tokens: Some(90),
                reasoning_tokens: Some(10),
                reported_cost_usd: None,
                rate_limits: None,
            },
        };
        record_mbots_attempt(
            &db,
            &AttemptUsageContext {
                computer_id: LOCAL_COMPUTER_ID.into(),
                provider: CliProviderId::Codex,
                account_id: Some(work_codex.id.clone()),
                account_name: work_codex.name.clone(),
                requested_model: Some("gpt-5".into()),
                attempt_kind: "chat",
                attempt_number: 1,
                minion_id: Some("m-1".into()),
                minion_name: Some("Bramble".into()),
                thread_id: Some("t-1".into()),
                channel_id: None,
                automation_run_id: None,
                started_at: 1_000,
                selection_mode: None,
                selection_reason: None,
                fallback_state: None,
            },
            &mbots_outcome,
        )
        .unwrap();

        // Write synthetic Codex isolated history containing 1 overlapping M Bots session + 1 outside session.
        let codex_env = resolve_account_exec_env(&accounts_root, &work_codex).unwrap();
        let codex_home = PathBuf::from(
            codex_env
                .env_vars
                .iter()
                .find(|(k, _)| k == "CODEX_HOME")
                .unwrap()
                .1
                .clone(),
        );
        let sess_dir = codex_home.join("sessions").join("2026").join("12").join("15");
        fs::create_dir_all(&sess_dir).unwrap();
        fs::write(
            sess_dir.join("overlap.jsonl"),
            concat!(
                r#"{"timestamp":"2026-12-15T01:00:00Z","type":"session_meta","payload":{"id":"sess-mbots-shared","creator_account_id":"acct-secret-42"}}"#, "\n",
                r#"{"timestamp":"2026-12-15T01:00:01Z","type":"turn_context","payload":{"model":"gpt-5"}}"#, "\n",
                r#"{"timestamp":"2026-12-15T01:00:02Z","type":"event_msg","payload":{"type":"token_count","info":{"last_token_usage":{"input_tokens":1600,"cached_input_tokens":1200,"output_tokens":90,"total_tokens":1690},"total_token_usage":{"total_tokens":1690}}}}"#, "\n"
            ),
        )
        .unwrap();
        fs::write(
            sess_dir.join("outside.jsonl"),
            concat!(
                r#"{"timestamp":"2026-12-15T02:00:00Z","type":"session_meta","payload":{"id":"sess-outside-1","creator_account_id":"acct-secret-42"}}"#, "\n",
                r#"{"timestamp":"2026-12-15T02:00:01Z","type":"turn_context","payload":{"model":"gpt-5"}}"#, "\n",
                r#"{"timestamp":"2026-12-15T02:00:02Z","type":"event_msg","payload":{"type":"token_count","info":{"last_token_usage":{"input_tokens":10000,"cached_input_tokens":7500,"output_tokens":200,"total_tokens":10200},"total_token_usage":{"total_tokens":10200}},"rate_limits":{"plan_type":"plus","primary":{"used_percent":44.0,"window_minutes":300,"resets_at":1800000000}}}}"#, "\n",
                // Repeated snapshot with same total_tokens must not double-count.
                r#"{"timestamp":"2026-12-15T02:00:03Z","type":"event_msg","payload":{"type":"token_count","info":{"last_token_usage":{"input_tokens":10000,"cached_input_tokens":7500,"output_tokens":200,"total_tokens":10200},"total_token_usage":{"total_tokens":10200}}}}"#, "\n"
            ),
        )
        .unwrap();

        db.set_provider_history_access(&work_codex.id, true).unwrap();
        let first = import_provider_history_for_account(&db, &accounts_root, &work_codex.id).unwrap();
        assert_eq!(first.added_count, 1);
        assert_eq!(first.skipped_overlap_count, 1);
        assert_eq!(first.skipped_duplicate_count, 0);

        // Repeat import -> 0 added, 1 duplicate, 1 overlap.
        let second =
            import_provider_history_for_account(&db, &accounts_root, &work_codex.id).unwrap();
        assert_eq!(second.added_count, 0);
        assert_eq!(second.skipped_duplicate_count, 1);
        assert_eq!(second.skipped_overlap_count, 1);

        // Verify Codex token subtraction & hashed fingerprint (never raw account ID).
        let imported = db
            .list_usage_records(Some("imported"), Some(&work_codex.id), 20)
            .unwrap();
        assert_eq!(imported.len(), 1);
        assert_eq!(imported[0].uncached_input_tokens, Some(2500));
        assert_eq!(imported[0].cache_read_tokens, Some(7500));
        assert_eq!(imported[0].output_tokens, Some(200));
        let quotas = db
            .list_provider_quota_snapshots(Some(LOCAL_COMPUTER_ID))
            .unwrap();
        assert_eq!(quotas.len(), 1);
        assert_eq!(quotas[0].used_percent, Some(44.0));
        assert!(!quotas[0]
            .vendor_account_fingerprint
            .as_deref()
            .unwrap()
            .contains("acct-secret-42"));

        // Write synthetic Claude JSONL with 2 streaming chunks for the same message.id.
        let claude_env = resolve_account_exec_env(&accounts_root, &work_claude).unwrap();
        let claude_dir = PathBuf::from(
            claude_env
                .env_vars
                .iter()
                .find(|(k, _)| k == "CLAUDE_CONFIG_DIR")
                .unwrap()
                .1
                .clone(),
        )
        .join("projects")
        .join("demo");
        fs::create_dir_all(&claude_dir).unwrap();
        fs::write(
            claude_dir.join("conv.jsonl"),
            concat!(
                r#"{"sessionId":"cl-ext-1","timestamp":"2026-12-15T03:00:00Z","message":{"id":"msg_9","model":"claude-sonnet-4","usage":{"input_tokens":300,"cache_read_input_tokens":1000,"output_tokens":15},"content":[{"type":"text","text":"SECRET_TEXT"}]}}"#, "\n",
                r#"{"sessionId":"cl-ext-1","timestamp":"2026-12-15T03:00:01Z","message":{"id":"msg_9","model":"claude-sonnet-4","usage":{"input_tokens":300,"cache_read_input_tokens":1000,"output_tokens":85},"content":[{"type":"text","text":"SECRET_TEXT_FINAL"}]}}"#, "\n"
            ),
        )
        .unwrap();
        db.set_provider_history_access(&work_claude.id, true).unwrap();
        let cl_import =
            import_provider_history_for_account(&db, &accounts_root, &work_claude.id).unwrap();
        assert_eq!(cl_import.added_count, 1);
        let cl_recs = db
            .list_usage_records(Some("imported"), Some(&work_claude.id), 10)
            .unwrap();
        assert_eq!(cl_recs[0].output_tokens, Some(85));

        // Write synthetic OpenCode SQLite DB (session_v2 + session_message).
        let (oc_target_account, oc_dir) = {
            #[cfg(not(windows))]
            {
                let oc_env = resolve_account_exec_env(&accounts_root, &work_oc).unwrap();
                let dir_path = PathBuf::from(
                    oc_env
                        .env_vars
                        .iter()
                        .find(|(k, _)| k == "XDG_DATA_HOME")
                        .unwrap()
                        .1
                        .clone(),
                )
                .join("opencode");
                (work_oc.clone(), dir_path)
            }
            #[cfg(windows)]
            {
                // On Windows, OpenCode isolated XDG accounts are intentionally unsupported;
                // exercise the same read-only SQLite importer directly against the system account.
                assert!(resolve_account_exec_env(&accounts_root, &work_oc).is_err());
                let sys_oc = db.get_provider_account("sys-opencode").unwrap();
                (sys_oc, dir.path().join("opencode-win"))
            }
        };
        fs::create_dir_all(&oc_dir).unwrap();
        let oc_conn = Connection::open(oc_dir.join("opencode.db")).unwrap();
        oc_conn
            .execute_batch(
                "CREATE TABLE session_v2 (id TEXT PRIMARY KEY, model TEXT, time_created INTEGER);
                 CREATE TABLE session_message (id TEXT PRIMARY KEY, session_id TEXT, type TEXT, time_created INTEGER, data TEXT);",
            )
            .unwrap();
        oc_conn
            .execute(
                "INSERT INTO session_v2 VALUES ('oc-ext-1', '{\"id\":\"gpt-5\",\"providerID\":\"openai\"}', 10000)",
                [],
            )
            .unwrap();
        oc_conn
            .execute(
                "INSERT INTO session_message VALUES ('m-1', 'oc-ext-1', 'assistant', 10000, ?1)",
                params![r#"{"cost":0.004,"tokens":{"input":350,"output":95,"reasoning":20,"cache":{"read":4000,"write":0}},"time":{"created":10000,"completed":11500}}"#],
            )
            .unwrap();
        drop(oc_conn);
        #[cfg(not(windows))]
        {
            db.set_provider_history_access(&oc_target_account.id, true)
                .unwrap();
            let oc_import = import_provider_history_for_account(
                &db,
                &accounts_root,
                &oc_target_account.id,
            )
            .unwrap();
            assert_eq!(oc_import.added_count, 1);
        }
        #[cfg(windows)]
        {
            let canon_oc = fs::canonicalize(&oc_dir).unwrap();
            let stats = import_opencode_db(
                &db,
                &oc_target_account,
                &canon_oc,
                &HashSet::new(),
            )
            .unwrap();
            assert_eq!(stats.added, 1);
        }
        let oc_recs = db
            .list_usage_records(Some("imported"), Some(&oc_target_account.id), 10)
            .unwrap();
        assert_eq!(oc_recs[0].reported_cost_usd, Some(0.004));
        assert_eq!(oc_recs[0].uncached_input_tokens, Some(350));

        // Antigravity returns honest unsupported status.
        db.set_provider_history_access("sys-antigravity", true).unwrap();
        let agy_import =
            import_provider_history_for_account(&db, &accounts_root, "sys-antigravity").unwrap();
        assert!(!agy_import.supported);
        assert_eq!(agy_import.status, "unsupported");

        // Disable Codex access and remove imported data -> M Bots record stays 100% intact.
        db.set_provider_history_access(&work_codex.id, false).unwrap();
        let removed = remove_imported_history_for_account(&db, &work_codex.id).unwrap();
        assert_eq!(removed.removed_count, 1);
        assert_eq!(
            db.list_usage_records(Some("mbots"), Some(&work_codex.id), 10)
                .unwrap()
                .len(),
            1
        );
        assert!(db
            .list_usage_records(Some("imported"), Some(&work_codex.id), 10)
            .unwrap()
            .is_empty());

        // Antigravity quota JSON parser handles structured bucket payload cleanly.
        let parsed_agy = parse_agy_usage_json(
            r#"{"plan":"Pro","accountId":"user@example.com","quotas":[{"label":"Gemini Pro","remainingPercent":72.5,"resetsAt":"2026-12-16T00:00:00Z"}]}"#,
            9_000,
        );
        assert_eq!(parsed_agy.len(), 1);
        assert_eq!(parsed_agy[0].status, "available");
        assert!((parsed_agy[0].used_percent.unwrap() - 27.5).abs() < 1e-6);
        assert!(!parsed_agy[0]
            .vendor_account_fingerprint
            .as_deref()
            .unwrap()
            .contains("user@example.com"));
    }

    #[cfg(unix)]
    #[test]
    fn importer_refuses_symlinked_history_directory() {
        let dir = test_temp_dir_outside_tmp();
        let db = Database::open(&dir.path().join("mbots.db")).unwrap();
        let accounts_root = ProviderAccountsRoot::new(dir.path().join("provider-accounts"));
        let work = db
            .create_provider_account(LOCAL_COMPUTER_ID, "codex", "Codex · Link", None, None)
            .unwrap();
        let codex_env = resolve_account_exec_env(&accounts_root, &work).unwrap();
        let codex_home = PathBuf::from(
            codex_env
                .env_vars
                .iter()
                .find(|(k, _)| k == "CODEX_HOME")
                .unwrap()
                .1
                .clone(),
        );
        let outside_target = dir.path().join("outside-secret");
        fs::create_dir_all(&outside_target).unwrap();
        std::os::unix::fs::symlink(&outside_target, codex_home.join("sessions")).unwrap();

        db.set_provider_history_access(&work.id, true).unwrap();
        let err = import_provider_history_for_account(&db, &accounts_root, &work.id).unwrap_err();
        assert!(err.to_lowercase().contains("symbolic link"));
    }
}
