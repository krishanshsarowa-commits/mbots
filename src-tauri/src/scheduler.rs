use crate::browser::BrowserManager;
use crate::cli::{ChatRuntime, CliProviderId, CliTurnOutcome};
use crate::db::{
    now_unix_ms, ActionApproval, Automation, AutomationRun, Database, FinishCheckConfig, Minion,
    NewAutomationRun,
};
use crate::mcp_gateway::{ActionApprovalEvent, ApprovalBroker};
use crate::secrets::SecretStore;
use crate::service;
use crate::team::{
    resolve_minion_provider_and_model, run_manager_turn_with_delegation, ActionRuntimeHooks,
};
use crate::workspace::{RunLogEntry, WorkspaceRoot};
use chrono::{Datelike, Duration as ChronoDuration, Local, NaiveDate, NaiveDateTime, NaiveTime, TimeZone, Timelike};
use serde::{Deserialize, Serialize};
use std::collections::HashMap;
use std::path::PathBuf;
use std::sync::{Arc, Condvar, Mutex};
use std::thread::{self, JoinHandle};
use std::time::Duration;

pub const AUTOMATIONS_EVENT_NAME: &str = "automations:event";
pub const CATCH_UP_WINDOW_MS: i64 = 12 * 3_600 * 1000;
const TICK_INTERVAL: Duration = Duration::from_secs(20);
const STARTUP_GRACE: Duration = Duration::from_secs(4);

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct AutomationUiEvent {
    pub kind: String, // "run_started" | "run_updated" | "briefing_updated"
    pub run: Option<AutomationRun>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct MorningBriefingSnapshot {
    pub greeting: String,
    pub runs: Vec<AutomationRun>,
    pub pending_approvals: Vec<ActionApproval>,
    pub unread_count: usize,
    pub completed_count: usize,
    pub backup_used_count: usize,
    pub needs_approval_count: usize,
    pub failed_count: usize,
    pub latest_digest: Option<AutomationRun>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct AutostartStatus {
    pub supported: bool,
    pub enabled: bool,
    pub note: String,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct StarterAutomationTemplate {
    pub id: &'static str,
    pub name: &'static str,
    pub role_hint: &'static str,
    pub schedule_kind: &'static str,
    pub schedule_time: &'static str,
    pub schedule_days: &'static [u8],
    pub prompt: &'static str,
    pub required_terms: &'static [&'static str],
    pub check_instructions: &'static str,
}

pub const STARTER_AUTOMATION_TEMPLATES: &[StarterAutomationTemplate] = &[
    StarterAutomationTemplate {
        id: "morning-cash-check",
        name: "Morning cash & invoice check",
        role_hint: "cfo",
        schedule_kind: "weekdays",
        schedule_time: "07:30",
        schedule_days: &[],
        prompt: "Prepare a crisp morning financial brief covering current cash position, any overdue invoices or bills due this week, and the top 3 financial actions for today.",
        required_terms: &["cash", "invoice", "priorit"],
        check_instructions: "Include clear totals and concrete next steps.",
    },
    StarterAutomationTemplate {
        id: "daily-sales-followup",
        name: "Daily sales pipeline digest",
        role_hint: "sales",
        schedule_kind: "weekdays",
        schedule_time: "08:00",
        schedule_days: &[],
        prompt: "Review active leads and pending customer follow-ups, highlight the warmest deals to move forward today, and draft any recommended outreach for owner review.",
        required_terms: &["lead", "follow", "next"],
        check_instructions: "List concrete prospects or follow-up priorities without sending anything unapproved.",
    },
    StarterAutomationTemplate {
        id: "weekly-portal-check",
        name: "Weekly supplier portal check",
        role_hint: "ops",
        schedule_kind: "weekly",
        schedule_time: "08:30",
        schedule_days: &[1],
        prompt: "Check our supplier or vendor status for this week, flag any delayed deliveries or low inventory items, and list clear actions needed before noon.",
        required_terms: &["status", "action"],
        check_instructions: "Summarize concrete findings and call out any delays clearly.",
    },
    StarterAutomationTemplate {
        id: "friday-exec-recap",
        name: "Weekly executive summary",
        role_hint: "ceo",
        schedule_kind: "weekly",
        schedule_time: "17:00",
        schedule_days: &[5],
        prompt: "Write a concise weekly business recap covering key wins, open risks or blockers, and the top 3 priorities for next week.",
        required_terms: &["wins", "risk", "next week"],
        check_instructions: "Keep it scannable in 60 seconds with clear bullets.",
    },
];

pub fn parse_hh_mm(raw: &str) -> (u32, u32) {
    if let Some((h, m)) = raw.trim().split_once(':') {
        if let (Ok(hh), Ok(mm)) = (h.parse::<u32>(), m.parse::<u32>()) {
            if hh <= 23 && mm <= 59 {
                return (hh, mm);
            }
        }
    }
    (8, 0)
}

fn local_datetime_to_unix_ms(dt: NaiveDateTime) -> Option<i64> {
    Local
        .from_local_datetime(&dt)
        .earliest()
        .or_else(|| Local.from_local_datetime(&dt).latest())
        .or_else(|| {
            // Spring-forward DST gap: shift forward 1 hour cleanly.
            Local
                .from_local_datetime(&(dt + ChronoDuration::hours(1)))
                .earliest()
        })
        .map(|z| z.timestamp_millis())
}

/// Computes the next local-timezone execution timestamp (Unix ms) strictly after `from_ms`.
pub fn compute_next_run_at(
    schedule_kind: &str,
    schedule_time: &str,
    schedule_days: &[u8],
    interval_hours: u32,
    from_ms: i64,
) -> Option<i64> {
    let clamped_hours = interval_hours.clamp(1, 24) as i64;
    if schedule_kind == "interval_hours" {
        return Some(from_ms.saturating_add(clamped_hours * 3_600 * 1000));
    }

    let (hour, minute) = parse_hh_mm(schedule_time);
    let target_time = NaiveTime::from_hms_opt(hour, minute, 0)?;
    let now_local = Local
        .timestamp_millis_opt(from_ms)
        .single()
        .unwrap_or_else(Local::now);
    let start_date = now_local.date_naive();

    match schedule_kind {
        "daily" => {
            for offset in 0..=2 {
                let d = start_date + ChronoDuration::days(offset);
                if let Some(ts) = local_datetime_to_unix_ms(d.and_time(target_time)) {
                    if ts > from_ms {
                        return Some(ts);
                    }
                }
            }
            None
        }
        "weekdays" => {
            for offset in 0..=7 {
                let d = start_date + ChronoDuration::days(offset);
                let wd = d.weekday().num_days_from_sunday();
                if wd == 0 || wd == 6 {
                    continue;
                }
                if let Some(ts) = local_datetime_to_unix_ms(d.and_time(target_time)) {
                    if ts > from_ms {
                        return Some(ts);
                    }
                }
            }
            None
        }
        "weekly" => {
            let days: Vec<u8> = if schedule_days.is_empty() {
                vec![1]
            } else {
                schedule_days.to_vec()
            };
            for offset in 0..=14 {
                let d = start_date + ChronoDuration::days(offset);
                let wd = d.weekday().num_days_from_sunday() as u8;
                if !days.contains(&wd) {
                    continue;
                }
                if let Some(ts) = local_datetime_to_unix_ms(d.and_time(target_time)) {
                    if ts > from_ms {
                        return Some(ts);
                    }
                }
            }
            None
        }
        "monthly" => {
            let target_day = schedule_days.first().copied().unwrap_or(1).clamp(1, 28) as u32;
            let mut year = start_date.year();
            let mut month = start_date.month();
            for _ in 0..3 {
                if let Some(d) = NaiveDate::from_ymd_opt(year, month, target_day) {
                    if let Some(ts) = local_datetime_to_unix_ms(d.and_time(target_time)) {
                        if ts > from_ms {
                            return Some(ts);
                        }
                    }
                }
                if month == 12 {
                    month = 1;
                    year += 1;
                } else {
                    month += 1;
                }
            }
            None
        }
        _ => None,
    }
}

pub fn compute_next_for_automation(auto: &Automation, from_ms: i64) -> Option<i64> {
    if !auto.enabled {
        return None;
    }
    compute_next_run_at(
        &auto.schedule_kind,
        &auto.schedule_time,
        &auto.schedule_days,
        auto.interval_hours,
        from_ms,
    )
}

/// Resolves an optional backup `(CliProviderId, Option<String>)` distinct from the primary pair.
pub fn resolve_backup_provider_and_model(
    db: &Database,
    minion: &Minion,
    primary: (CliProviderId, Option<&str>),
) -> Option<(CliProviderId, Option<String>)> {
    let provider_str = minion
        .backup_provider_id
        .clone()
        .or_else(|| db.get_setting("backup_provider").ok().flatten())
        .map(|s| s.trim().to_string())
        .filter(|s| !s.is_empty())?;
    let backup_provider = CliProviderId::from_str_id(&provider_str).ok()?;
    let backup_model = if minion.backup_provider_id.is_some() {
        minion.backup_model_id.clone()
    } else {
        db.get_setting(&format!("backup_model:{}", backup_provider.as_str()))
            .ok()
            .flatten()
            .or_else(|| {
                db.get_setting(&format!("default_model:{}", backup_provider.as_str()))
                    .ok()
                    .flatten()
            })
            .map(|s| s.trim().to_string())
            .filter(|s| !s.is_empty())
    };
    if backup_provider == primary.0 && backup_model.as_deref() == primary.1 {
        return None;
    }
    Some((backup_provider, backup_model))
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct FinishCheckEvaluation {
    pub passed: bool,
    pub missing_items: Vec<String>,
    pub summary: String,
}

pub fn evaluate_finish_check(
    config: &FinishCheckConfig,
    output: &str,
) -> FinishCheckEvaluation {
    let trimmed = output.trim();
    let mut missing = Vec::new();

    if config.require_non_empty && trimmed.chars().count() < 20 {
        missing.push("a complete written summary".to_string());
    }

    let lower = trimmed.to_ascii_lowercase();
    for term in &config.required_terms {
        let clean = term.trim();
        if clean.is_empty() {
            continue;
        }
        if !lower.contains(&clean.to_ascii_lowercase()) {
            missing.push(format!("mention of \"{clean}\""));
        }
    }

    if missing.is_empty() {
        let summary = if config.required_terms.is_empty() && config.check_instructions.trim().is_empty()
        {
            "Deliverable check passed.".to_string()
        } else {
            format!(
                "All {} finish check{} passed.",
                config.required_terms.len() + usize::from(config.require_non_empty),
                if config.required_terms.is_empty() { "" } else { "s" }
            )
        };
        FinishCheckEvaluation {
            passed: true,
            missing_items: Vec::new(),
            summary,
        }
    } else {
        let summary = format!("Missing {}.", missing.join(", "));
        FinishCheckEvaluation {
            passed: false,
            missing_items: missing,
            summary,
        }
    }
}

pub fn build_morning_briefing(
    db: &Database,
    hours_back: i64,
) -> Result<MorningBriefingSnapshot, String> {
    let now = now_unix_ms();
    let since_ms = now.saturating_sub(hours_back.clamp(1, 168) * 3_600 * 1000);
    let runs = db.list_recent_briefing_runs(since_ms, 50)?;
    let pending_approvals = db.list_pending_approvals()?;

    let mut completed_count = 0usize;
    let mut backup_used_count = 0usize;
    let mut needs_approval_count = 0usize;
    let mut failed_count = 0usize;
    let mut unread_runs = 0usize;
    let mut latest_digest: Option<AutomationRun> = None;

    for run in &runs {
        if run.trigger_kind == "briefing" && latest_digest.is_none() && run.status == "completed" {
            latest_digest = Some(run.clone());
        }
        if run.acknowledged_at.is_none() && run.status != "running" {
            unread_runs += 1;
        }
        if run.used_backup_model {
            backup_used_count += 1;
        }
        match run.status.as_str() {
            "completed" => completed_count += 1,
            "needs_approval" => needs_approval_count += 1,
            "failed" => failed_count += 1,
            _ => {}
        }
    }

    let hour = Local::now().hour();
    let greeting = if hour < 12 {
        "Good morning"
    } else if hour < 17 {
        "Good afternoon"
    } else {
        "Good evening"
    }
    .to_string();

    Ok(MorningBriefingSnapshot {
        greeting,
        runs,
        unread_count: unread_runs + pending_approvals.len(),
        pending_approvals,
        completed_count,
        backup_used_count,
        needs_approval_count,
        failed_count,
        latest_digest,
    })
}

#[derive(Clone)]
pub struct SchedulerContext {
    pub db: Arc<Database>,
    pub workspace: Arc<WorkspaceRoot>,
    pub runtime: Arc<ChatRuntime>,
    pub secrets: Arc<SecretStore>,
    pub broker: Arc<ApprovalBroker>,
    pub browser: Arc<BrowserManager>,
    pub on_approval: Arc<dyn Fn(ActionApprovalEvent) + Send + Sync>,
    pub on_automation_event: Arc<dyn Fn(AutomationUiEvent) + Send + Sync>,
}

pub struct SchedulerRuntime {
    stop_state: Arc<(Mutex<bool>, Condvar)>,
    active_runs: Arc<Mutex<HashMap<String, String>>>, // run_id -> reservation run_key
    ticker_handle: Mutex<Option<JoinHandle<()>>>,
}

impl SchedulerRuntime {
    pub fn new() -> Self {
        Self {
            stop_state: Arc::new((Mutex::new(false), Condvar::new())),
            active_runs: Arc::new(Mutex::new(HashMap::new())),
            ticker_handle: Mutex::new(None),
        }
    }

    pub fn start_background_loop(self: &Arc<Self>, ctx: SchedulerContext) {
        if std::env::var("MBOTS_PERF_EXIT").as_deref() == Ok("1") {
            return;
        }
        let Ok(mut guard) = self.ticker_handle.lock() else {
            return;
        };
        if guard.is_some() {
            return;
        }
        let stop_state = Arc::clone(&self.stop_state);
        let scheduler = Arc::clone(self);
        if let Ok(handle) = thread::Builder::new()
            .name("mbots-scheduler".into())
            .spawn(move || {
                // Grace period so app cold start & first paint never contend with background ticks.
                if wait_or_stopped(&stop_state, STARTUP_GRACE) {
                    return;
                }
                loop {
                    scheduler.tick_once(&ctx);
                    if wait_or_stopped(&stop_state, TICK_INTERVAL) {
                        break;
                    }
                }
            })
        {
            *guard = Some(handle);
        }
    }

    pub fn tick_once(self: &Arc<Self>, ctx: &SchedulerContext) {
        let now = now_unix_ms();
        let Ok(claimed) = ctx
            .db
            .claim_due_automations(now, CATCH_UP_WINDOW_MS, compute_next_for_automation)
        else {
            return;
        };
        for (automation, trigger_kind) in claimed {
            let sched = Arc::clone(self);
            let ctx_clone = ctx.clone();
            let _ = thread::Builder::new()
                .name("mbots-auto-run".into())
                .spawn(move || {
                    let _ = sched.execute_automation(&ctx_clone, &automation, &trigger_kind, None);
                });
        }
    }

    pub fn trigger_manual_run(
        self: &Arc<Self>,
        ctx: &SchedulerContext,
        automation_id: &str,
        detected_default: Option<String>,
    ) -> Result<AutomationRun, String> {
        let automation = ctx.db.get_automation(automation_id)?;
        if ctx.db.has_running_automation(&automation.id)? {
            return Err("This automation is already running.".into());
        }
        let minion = ctx.db.get_minion(&automation.minion_id)?;
        let role_name = ctx
            .db
            .get_role(&minion.role_id)
            .map(|r| r.name)
            .unwrap_or_else(|_| "Teammate".to_string());
        let resolved_primary =
            resolve_minion_provider_and_model(&ctx.db, &minion, detected_default.as_deref()).ok();
        let run = ctx.db.begin_automation_run(&NewAutomationRun {
            automation_id: Some(automation.id.clone()),
            minion_id: Some(minion.id.clone()),
            minion_name: minion.name.clone(),
            minion_role_name: role_name,
            minion_character_id: minion.character_id.clone(),
            minion_palette_id: minion.palette_id.clone(),
            automation_name: automation.name.clone(),
            trigger_kind: "manual".to_string(),
            provider_id: resolved_primary.as_ref().map(|(p, _)| p.as_str().to_string()),
            model_id: resolved_primary.and_then(|(_, m)| m),
            thread_id: None,
            message_id: None,
        })?;
        (ctx.on_automation_event)(AutomationUiEvent {
            kind: "run_started".into(),
            run: Some(run.clone()),
        });

        let sched = Arc::clone(self);
        let ctx_bg = ctx.clone();
        let run_id = run.id.clone();
        let _ = thread::Builder::new()
            .name("mbots-auto-manual".into())
            .spawn(move || {
                sched.execute_existing_run(
                    &ctx_bg,
                    &automation,
                    &run_id,
                    detected_default.as_deref(),
                );
            });
        Ok(run)
    }

    pub fn execute_automation(
        self: &Arc<Self>,
        ctx: &SchedulerContext,
        automation: &Automation,
        trigger_kind: &str,
        detected_default: Option<&str>,
    ) -> Result<AutomationRun, String> {
        let minion = ctx.db.get_minion(&automation.minion_id)?;
        let role_name = ctx
            .db
            .get_role(&minion.role_id)
            .map(|r| r.name)
            .unwrap_or_else(|_| "Teammate".to_string());
        let resolved_primary =
            resolve_minion_provider_and_model(&ctx.db, &minion, detected_default).ok();
        let run = ctx.db.begin_automation_run(&NewAutomationRun {
            automation_id: Some(automation.id.clone()),
            minion_id: Some(minion.id.clone()),
            minion_name: minion.name.clone(),
            minion_role_name: role_name,
            minion_character_id: minion.character_id.clone(),
            minion_palette_id: minion.palette_id.clone(),
            automation_name: automation.name.clone(),
            trigger_kind: trigger_kind.to_string(),
            provider_id: resolved_primary.as_ref().map(|(p, _)| p.as_str().to_string()),
            model_id: resolved_primary.and_then(|(_, m)| m),
            thread_id: None,
            message_id: None,
        })?;
        (ctx.on_automation_event)(AutomationUiEvent {
            kind: "run_started".into(),
            run: Some(run.clone()),
        });
        Ok(self.execute_existing_run(ctx, automation, &run.id, detected_default))
    }

    pub fn stop_run(&self, ctx: &SchedulerContext, run_id: &str) -> bool {
        let key = self
            .active_runs
            .lock()
            .ok()
            .and_then(|map| map.get(run_id).cloned());
        if let Some(run_key) = key {
            ctx.runtime.cancel_thread(&run_key);
            ctx.broker.cancel_run(&run_key);
            return true;
        }
        false
    }

    pub fn generate_briefing_digest(
        self: &Arc<Self>,
        ctx: &SchedulerContext,
        detected_default: Option<&str>,
    ) -> Result<AutomationRun, String> {
        let minions = ctx.db.list_minions()?;
        let lead = minions
            .iter()
            .find(|m| m.role_id == "ceo")
            .or_else(|| minions.iter().find(|m| m.pinned_at.is_some()))
            .or_else(|| minions.first())
            .cloned()
            .ok_or_else(|| "Hire at least one teammate before generating a Morning Briefing.".to_string())?;
        let role_name = ctx
            .db
            .get_role(&lead.role_id)
            .map(|r| r.name)
            .unwrap_or_else(|_| "Lead".to_string());

        let snapshot = build_morning_briefing(&ctx.db, 24)?;
        let recent_completed: Vec<&AutomationRun> = snapshot
            .runs
            .iter()
            .filter(|r| r.trigger_kind != "briefing" && !r.summary_markdown.trim().is_empty())
            .take(10)
            .collect();

        let digest_prompt = if recent_completed.is_empty() {
            "Prepare a concise 60-second Morning Business Briefing with 3 focus areas for today, reminding the owner they can schedule overnight automations for each teammate.".to_string()
        } else {
            let mut block = String::from(
                "Synthesize the following overnight updates from your team into a crisp, 60-second Morning Business Briefing with sections for Highlights, Needs Attention, and Top 3 Priorities Today:\n\n",
            );
            for item in recent_completed {
                let snippet: String = item.summary_markdown.chars().take(1_200).collect();
                block.push_str(&format!(
                    "### {} ({}) — {}\n{}\n\n",
                    item.minion_name, item.minion_role_name, item.automation_name, snippet
                ));
            }
            block
        };

        let synthetic = Automation {
            id: String::new(),
            minion_id: lead.id.clone(),
            name: "Morning Executive Digest".into(),
            prompt: digest_prompt,
            workflow_id: None,
            schedule_kind: "daily".into(),
            schedule_time: "08:00".into(),
            schedule_days: vec![],
            interval_hours: 24,
            enabled: false,
            catch_up_missed: false,
            delivery_mode: "briefing_only".into(),
            finish_check: FinishCheckConfig {
                require_non_empty: true,
                required_terms: vec![],
                check_instructions: "Keep it crisp, actionable, and executive-ready.".into(),
                max_retries: 1,
            },
            next_run_at: None,
            last_run_at: None,
            last_status: None,
            created_at: now_unix_ms(),
            updated_at: now_unix_ms(),
        };

        let resolved_primary =
            resolve_minion_provider_and_model(&ctx.db, &lead, detected_default).ok();
        let run = ctx.db.begin_automation_run(&NewAutomationRun {
            automation_id: None,
            minion_id: Some(lead.id.clone()),
            minion_name: lead.name.clone(),
            minion_role_name: role_name,
            minion_character_id: lead.character_id.clone(),
            minion_palette_id: lead.palette_id.clone(),
            automation_name: synthetic.name.clone(),
            trigger_kind: "briefing".to_string(),
            provider_id: resolved_primary.as_ref().map(|(p, _)| p.as_str().to_string()),
            model_id: resolved_primary.and_then(|(_, m)| m),
            thread_id: None,
            message_id: None,
        })?;
        (ctx.on_automation_event)(AutomationUiEvent {
            kind: "run_started".into(),
            run: Some(run.clone()),
        });

        let sched = Arc::clone(self);
        let ctx_bg = ctx.clone();
        let run_id = run.id.clone();
        let detected_owned = detected_default.map(str::to_string);
        let _ = thread::Builder::new()
            .name("mbots-briefing-digest".into())
            .spawn(move || {
                sched.execute_existing_run(
                    &ctx_bg,
                    &synthetic,
                    &run_id,
                    detected_owned.as_deref(),
                );
            });
        Ok(run)
    }

    pub fn shutdown(&self) {
        let (lock, cvar) = &*self.stop_state;
        if let Ok(mut stopped) = lock.lock() {
            *stopped = true;
            cvar.notify_all();
        }
        if let Ok(mut guard) = self.ticker_handle.lock() {
            if let Some(handle) = guard.take() {
                let _ = handle.join();
            }
        }
    }

    fn execute_existing_run(
        &self,
        ctx: &SchedulerContext,
        automation: &Automation,
        run_id: &str,
        detected_default: Option<&str>,
    ) -> AutomationRun {
        let run_key = format!("auto:{run_id}");
        if let Ok(mut guard) = self.active_runs.lock() {
            guard.insert(run_id.to_string(), run_key.clone());
        }

        let finished = self.run_automation_body(ctx, automation, run_id, &run_key, detected_default);

        if let Ok(mut guard) = self.active_runs.lock() {
            guard.remove(run_id);
        }

        (ctx.on_automation_event)(AutomationUiEvent {
            kind: "run_updated".into(),
            run: Some(finished.clone()),
        });
        finished
    }

    fn run_automation_body(
        &self,
        ctx: &SchedulerContext,
        automation: &Automation,
        run_id: &str,
        run_key: &str,
        detected_default: Option<&str>,
    ) -> AutomationRun {
        let fail_run = |msg: &str| {
            ctx.db
                .finalize_automation_run(
                    run_id,
                    "failed",
                    None,
                    None,
                    false,
                    None,
                    Some(false),
                    Some(msg),
                    0,
                    "",
                    None,
                    None,
                    Some(msg),
                )
                .unwrap_or_else(|_| fallback_failed_run(run_id, automation, msg))
        };

        let Ok(minion) = ctx.db.get_minion(&automation.minion_id) else {
            return fail_run("This teammate is no longer on your team.");
        };
        let Ok(reservation) = ctx.runtime.reserve(run_key) else {
            return fail_run("Could not reserve a runner slot for this automation.");
        };
        let Ok((workspace_dir, agents_md, memory_md)) =
            service::read_minion_grounding_impl(&ctx.db, &ctx.workspace, &minion.id)
        else {
            return fail_run("Could not open this teammate's workspace.");
        };

        let primary = resolve_minion_provider_and_model(&ctx.db, &minion, detected_default);
        let (primary_provider, primary_model) = match primary {
            Ok(pair) => pair,
            Err(_) => {
                // If no primary is configured, try backup provider directly!
                if let Some((bp, bm)) = resolve_backup_provider_and_model(
                    &ctx.db,
                    &minion,
                    (CliProviderId::Codex, Some("__none__")),
                ) {
                    (bp, bm)
                } else {
                    return fail_run(
                        "Connect an AI tool in AI Providers before running scheduled automations.",
                    );
                }
            }
        };

        let backup_opt = resolve_backup_provider_and_model(
            &ctx.db,
            &minion,
            (primary_provider, primary_model.as_deref()),
        );

        // Prepare prompt with optional Show Me workflow guidance & finish-check expectations.
        let mut full_prompt = format!(
            "Scheduled automation \"{}\":\n\n{}",
            automation.name, automation.prompt
        );
        if let Some(ref wf_id) = automation.workflow_id {
            if let Ok(wf) = ctx.db.get_browser_workflow(wf_id) {
                let browser_cfg = ctx.db.get_minion_browser_settings(&minion.id).ok();
                if browser_cfg.as_ref().is_some_and(|c| c.access_mode == "interactive") {
                    full_prompt.push_str(&format!(
                        "\n\nAttached Show Me browser workflow: {:?} (id: {}). Use `browser_run_workflow` with workflowId {:?} in your Minion Browser, inspect the resulting page, and summarize your findings clearly.",
                        wf.name, wf.id, wf.id
                    ));
                } else {
                    full_prompt.push_str(&format!(
                        "\n\nNote: Show Me workflow {:?} is attached, but browser interaction is currently turned off. Summarize what you know and remind the owner to enable 'Can interact' in your Browser tab.",
                        wf.name
                    ));
                }
            }
        }
        if !automation.finish_check.required_terms.is_empty()
            || !automation.finish_check.check_instructions.trim().is_empty()
        {
            full_prompt.push_str("\n\nFinish check requirements:");
            if !automation.finish_check.required_terms.is_empty() {
                full_prompt.push_str(&format!(
                    "\n- Explicitly cover: {}",
                    automation.finish_check.required_terms.join(", ")
                ));
            }
            if !automation.finish_check.check_instructions.trim().is_empty() {
                full_prompt.push_str(&format!(
                    "\n- {}",
                    automation.finish_check.check_instructions.trim()
                ));
            }
        }

        // Resolve target thread for chat delivery (if configured).
        let (target_thread_id, assistant_msg_id) =
            resolve_delivery_thread_and_message(&ctx.db, &minion.id, automation, primary_provider, primary_model.as_deref());

        let db_for_approval = Arc::clone(&ctx.db);
        let run_id_for_approval = run_id.to_string();
        let on_approval_outer = Arc::clone(&ctx.on_approval);
        let on_auto_event = Arc::clone(&ctx.on_automation_event);

        let hooks = ActionRuntimeHooks {
            secrets: Arc::clone(&ctx.secrets),
            broker: Arc::clone(&ctx.broker),
            browser: Some(Arc::clone(&ctx.browser)),
            on_approval: Arc::new(move |ev: ActionApprovalEvent| {
                if ev.kind == "requested" {
                    if let Ok(updated) = db_for_approval.mark_automation_run_needs_approval(&run_id_for_approval) {
                        on_auto_event(AutomationUiEvent {
                            kind: "run_updated".into(),
                            run: Some(updated),
                        });
                    }
                }
                on_approval_outer(ev);
            }),
        };

        let thread_id_for_run = target_thread_id
            .clone()
            .unwrap_or_else(|| format!("briefing-{run_id}"));
        let msg_id_for_run = assistant_msg_id
            .clone()
            .unwrap_or_else(|| format!("briefing-msg-{run_id}"));

        // Execute with automatic Backup Model Failover + Finish Checks!
        let exec_res = run_with_failover_and_finish_checks(
            &ctx.db,
            &ctx.workspace,
            &reservation,
            &thread_id_for_run,
            &msg_id_for_run,
            &minion,
            (primary_provider, primary_model.as_deref()),
            backup_opt
                .as_ref()
                .map(|(p, m)| (*p, m.as_deref())),
            detected_default,
            workspace_dir,
            agents_md,
            memory_md,
            &full_prompt,
            &automation.finish_check,
            Some(&hooks),
        );

        let (
            final_status,
            used_provider,
            used_model,
            used_backup,
            backup_reason,
            fc_eval,
            retry_count,
            content,
            err_text,
        ) = match exec_res {
            Ok(done) => {
                let status = if done.outcome.status == "stopped" {
                    "stopped"
                } else if done.outcome.status == "error" {
                    "failed"
                } else {
                    "completed"
                };
                (
                    status,
                    done.provider,
                    done.model,
                    done.used_backup,
                    done.backup_reason,
                    done.finish_check,
                    done.retry_count,
                    done.outcome.content,
                    done.outcome.error_text,
                )
            }
            Err(err) => (
                "failed",
                primary_provider,
                primary_model.clone(),
                false,
                None,
                FinishCheckEvaluation {
                    passed: false,
                    missing_items: vec![],
                    summary: err.clone(),
                },
                0,
                String::new(),
                Some(err),
            ),
        };

        if let Some(ref msg_id) = assistant_msg_id {
            let msg_status = match final_status {
                "completed" => "completed",
                "stopped" => "stopped",
                _ => "error",
            };
            let _ = ctx.db.finalize_message(
                msg_id,
                &content,
                None,
                &[],
                msg_status,
                Some(used_provider.as_str()),
                used_model.as_deref(),
                err_text.as_deref(),
            );
        }

        let summary_for_log = if !content.trim().is_empty() {
            content.clone()
        } else if let Some(ref err) = err_text {
            format!("Error: {err}")
        } else {
            format!("Automation {final_status}")
        };
        let _ = service::append_minion_run_log_impl(
            &ctx.db,
            &ctx.workspace,
            &minion.id,
            &RunLogEntry {
                thread_title: format!("Scheduled: {}", automation.name),
                provider_label: if used_backup {
                    format!("{} (backup)", used_provider.display_name())
                } else {
                    used_provider.display_name().to_string()
                },
                model: used_model.clone(),
                status: final_status.to_string(),
                user_prompt: automation.prompt.clone(),
                summary: summary_for_log,
            },
        );

        ctx.db
            .finalize_automation_run(
                run_id,
                final_status,
                Some(used_provider.as_str()),
                used_model.as_deref(),
                used_backup,
                backup_reason.as_deref(),
                Some(fc_eval.passed),
                Some(&fc_eval.summary),
                retry_count,
                &content,
                target_thread_id.as_deref(),
                assistant_msg_id.as_deref(),
                err_text.as_deref(),
            )
            .unwrap_or_else(|_| fallback_failed_run(run_id, automation, "Could not save run results."))
    }
}

impl Default for SchedulerRuntime {
    fn default() -> Self {
        Self::new()
    }
}

impl Drop for SchedulerRuntime {
    fn drop(&mut self) {
        self.shutdown();
    }
}

fn wait_or_stopped(stop_state: &(Mutex<bool>, Condvar), duration: Duration) -> bool {
    let (lock, cvar) = stop_state;
    let Ok(guard) = lock.lock() else {
        return true;
    };
    if *guard {
        return true;
    }
    let Ok((guard_after, _)) = cvar.wait_timeout(guard, duration) else {
        return true;
    };
    *guard_after
}

fn resolve_delivery_thread_and_message(
    db: &Database,
    minion_id: &str,
    automation: &Automation,
    provider: CliProviderId,
    model: Option<&str>,
) -> (Option<String>, Option<String>) {
    if automation.delivery_mode == "briefing_only" {
        return (None, None);
    }
    let threads = db.list_threads(minion_id).unwrap_or_default();
    let target_thread = if automation.delivery_mode == "dedicated_thread" {
        let title = format!("Schedule: {}", automation.name);
        threads
            .into_iter()
            .find(|t| t.title == title)
            .or_else(|| db.create_thread(minion_id, &title).ok())
    } else {
        threads.into_iter().find(|t| t.is_main)
    };
    let Some(thread) = target_thread else {
        return (None, None);
    };
    let user_label = format!("[Scheduled: {}] {}", automation.name, automation.prompt);
    match db.begin_turn(&thread.id, &user_label, provider.as_str(), model) {
        Ok((_, assistant)) => (Some(thread.id), Some(assistant.id)),
        Err(_) => (Some(thread.id), None),
    }
}

pub struct FailoverRunOutput {
    pub outcome: CliTurnOutcome,
    pub provider: CliProviderId,
    pub model: Option<String>,
    pub used_backup: bool,
    pub backup_reason: Option<String>,
    pub finish_check: FinishCheckEvaluation,
    pub retry_count: u8,
}

#[allow(clippy::too_many_arguments)]
pub fn run_with_failover_and_finish_checks(
    db: &Arc<Database>,
    workspace: &Arc<WorkspaceRoot>,
    reservation: &crate::cli::Reservation,
    thread_id: &str,
    parent_message_id: &str,
    minion: &Minion,
    primary: (CliProviderId, Option<&str>),
    backup: Option<(CliProviderId, Option<&str>)>,
    detected_default: Option<&str>,
    workspace_dir: PathBuf,
    agents_md: String,
    memory_md: String,
    prompt: &str,
    finish_check: &FinishCheckConfig,
    actions: Option<&ActionRuntimeHooks>,
) -> Result<FailoverRunOutput, String> {
    let run_once = |prov: CliProviderId, mdl: Option<&str>, msg: &str| {
        run_manager_turn_with_delegation(
            db,
            workspace,
            reservation,
            thread_id,
            parent_message_id,
            minion,
            prov,
            mdl,
            detected_default,
            workspace_dir.clone(),
            agents_md.clone(),
            memory_md.clone(),
            msg,
            None,
            actions,
            &|_| {},
            &|_| {},
        )
    };

    let mut active_provider = primary.0;
    let mut active_model = primary.1.map(str::to_string);
    let mut used_backup = false;
    let mut backup_reason: Option<String> = None;

    let mut outcome = match run_once(primary.0, primary.1, prompt) {
        Ok(out) if out.status == "completed" && !out.content.trim().is_empty() => out,
        primary_res => {
            if reservation.is_cancelled() {
                return Ok(FailoverRunOutput {
                    outcome: CliTurnOutcome {
                        content: String::new(),
                        thinking: None,
                        tool_events: vec![],
                        session_id: None,
                        status: "stopped".into(),
                        error_text: None,
                    },
                    provider: primary.0,
                    model: primary.1.map(str::to_string),
                    used_backup: false,
                    backup_reason: None,
                    finish_check: FinishCheckEvaluation {
                        passed: false,
                        missing_items: vec![],
                        summary: "Stopped before finishing.".into(),
                    },
                    retry_count: 0,
                });
            }
            if let Some((backup_prov, backup_mdl)) = backup {
                used_backup = true;
                active_provider = backup_prov;
                active_model = backup_mdl.map(str::to_string);
                backup_reason = Some(format!(
                    "Primary {} was unavailable — switched to backup {}.",
                    primary.0.display_name(),
                    backup_prov.display_name()
                ));
                run_once(backup_prov, backup_mdl, prompt)?
            } else {
                primary_res?
            }
        }
    };

    let mut retry_count = 0u8;
    let mut fc_eval = evaluate_finish_check(finish_check, &outcome.content);

    if outcome.status == "completed"
        && !fc_eval.passed
        && finish_check.max_retries > 0
        && !reservation.is_cancelled()
    {
        retry_count = 1;
        let retry_prompt = format!(
            "{prompt}\n\nYour first draft missed the finish check ({}).\n\
             Previous draft:\n{}\n\n\
             Please provide a complete, self-contained final response that explicitly addresses every missing item.",
            fc_eval.summary,
            outcome.content.chars().take(2_500).collect::<String>()
        );
        if let Ok(retried) = run_once(active_provider, active_model.as_deref(), &retry_prompt) {
            if retried.status == "completed" && !retried.content.trim().is_empty() {
                outcome = retried;
                fc_eval = evaluate_finish_check(finish_check, &outcome.content);
            }
        }
    }

    Ok(FailoverRunOutput {
        outcome,
        provider: active_provider,
        model: active_model,
        used_backup,
        backup_reason,
        finish_check: fc_eval,
        retry_count,
    })
}

fn fallback_failed_run(run_id: &str, automation: &Automation, msg: &str) -> AutomationRun {
    let now = now_unix_ms();
    AutomationRun {
        id: run_id.to_string(),
        automation_id: (!automation.id.is_empty()).then(|| automation.id.clone()),
        minion_id: Some(automation.minion_id.clone()),
        minion_name: "Teammate".into(),
        minion_role_name: "Teammate".into(),
        minion_character_id: "cobalt".into(),
        minion_palette_id: "indigo".into(),
        automation_name: automation.name.clone(),
        trigger_kind: "scheduled".into(),
        status: "failed".into(),
        provider_id: None,
        model_id: None,
        used_backup_model: false,
        backup_reason: None,
        finish_check_passed: Some(false),
        finish_check_summary: Some(msg.to_string()),
        retry_count: 0,
        summary_markdown: String::new(),
        thread_id: None,
        message_id: None,
        error_text: Some(msg.to_string()),
        acknowledged_at: None,
        started_at: now,
        completed_at: Some(now),
    }
}

// ---- Opt-in Launch at Sign-in helper (pure Rust, zero crates) ----

#[cfg(any(target_os = "linux", target_os = "macos"))]
fn startup_file_exists(path: &std::path::Path) -> Result<bool, String> {
    use std::os::unix::fs::MetadataExt;
    let unsafe_path = "Choose a regular, private startup file for M Bots.";
    if !path.is_absolute() {
        return Err(unsafe_path.into());
    }
    for dir in path.ancestors().skip(1) {
        match dir.symlink_metadata() {
            Ok(m) if !m.is_dir() => return Err(unsafe_path.into()),
            Err(e) if e.kind() != std::io::ErrorKind::NotFound => return Err(unsafe_path.into()),
            _ => {}
        }
    }
    match path.symlink_metadata() {
        Ok(m) if m.is_file() && m.nlink() == 1 => Ok(true),
        Err(e) if e.kind() == std::io::ErrorKind::NotFound => Ok(false),
        _ => Err(unsafe_path.into()),
    }
}

#[cfg(any(target_os = "linux", target_os = "macos"))]
fn update_startup_file(path: &std::path::Path, contents: Option<&str>) -> Result<(), String> {
    use std::io::Write;
    let exists = startup_file_exists(path)?;
    let error = "Could not update launch at sign-in.";
    if let Some(text) = contents {
        let parent = path.parent().ok_or(error)?;
        std::fs::create_dir_all(parent).map_err(|_| error)?;
        startup_file_exists(path)?;
        // Never open the destination for writing. A same-directory rename replaces
        // the directory entry, even if a link is swapped in after validation.
        let mut tmp = tempfile::NamedTempFile::new_in(parent).map_err(|_| error)?;
        tmp.write_all(text.as_bytes()).map_err(|_| error)?;
        tmp.persist(path).map_err(|_| error)?;
    } else if exists {
        std::fs::remove_file(path).map_err(|_| error)?;
    }
    Ok(())
}

#[cfg(target_os = "linux")]
fn desktop_exec(exe: &std::path::Path) -> Result<String, String> {
    let path = exe.to_str().filter(|s| exe.is_absolute() && !s.chars().any(char::is_control))
        .ok_or("Move M Bots to a folder with a valid name.")?;
    // Desktop entry readers decode string escapes before parsing quoted Exec.
    let mut quoted = String::from("\"");
    for c in path.chars() {
        match c {
            '"' | '$' | '\x60' | '\\' => quoted.push('\\'),
            '%' => quoted.push('%'),
            _ => {}
        }
        quoted.push(c);
    }
    quoted.push('"');
    Ok(quoted.replace('\\', "\\\\"))
}

#[cfg(any(windows, test))]
fn windows_run_value(exe: &str) -> Result<String, String> {
    if exe.contains(['"', '%']) || exe.chars().any(char::is_control) || !exe.to_ascii_lowercase().ends_with(".exe")
        || exe.encode_utf16().count() + 2 > 260 {
        return Err("Move M Bots to a shorter folder path without special characters.".into());
    }
    Ok(format!("\"{exe}\""))
}

#[cfg(target_os = "windows")]
fn registry_command() -> Option<std::process::Command> {
    use std::os::windows::process::CommandExt;
    let system = PathBuf::from(std::env::var_os("SystemRoot")?);
    if !system.is_absolute() { return None; }
    let mut cmd = std::process::Command::new(system.join("System32").join("reg.exe"));
    cmd.creation_flags(0x0800_0000);
    Some(cmd)
}

pub fn get_autostart_status() -> AutostartStatus {
    if cfg!(test) || std::env::var_os("MBOTS_DATA_DIR").is_some() {
        return AutostartStatus {
            supported: true,
            enabled: false,
            note: "Launch at sign-in is disabled in isolated test mode.".into(),
        };
    }

    #[cfg(target_os = "linux")]
    {
        let path = linux_autostart_path();
        let enabled = path.as_ref().is_some_and(|p| startup_file_exists(p).unwrap_or(false));
        AutostartStatus {
            supported: path.is_some(),
            enabled,
            note: if enabled {
                "M Bots starts automatically when you sign in so schedules stay on time.".into()
            } else {
                "Turn on so M Bots starts when you sign in and runs your schedules.".into()
            },
        }
    }

    #[cfg(target_os = "windows")]
    {
        let enabled = windows_autostart_exists();
        AutostartStatus {
            supported: true,
            enabled,
            note: if enabled {
                "M Bots starts automatically when you sign in to Windows.".into()
            } else {
                "Turn on so M Bots launches when you sign in and catches up overnight schedules.".into()
            },
        }
    }

    #[cfg(target_os = "macos")]
    {
        let path = macos_launch_agent_path();
        let enabled = path.as_ref().is_some_and(|p| startup_file_exists(p).unwrap_or(false));
        AutostartStatus {
            supported: path.is_some(),
            enabled,
            note: if enabled {
                "M Bots starts automatically when you sign in to macOS.".into()
            } else {
                "Turn on so M Bots starts when you sign in and keeps schedules running.".into()
            },
        }
    }

    #[cfg(not(any(target_os = "linux", target_os = "windows", target_os = "macos")))]
    {
        AutostartStatus {
            supported: false,
            enabled: false,
            note: "Launch at sign-in is not available on this platform.".into(),
        }
    }
}

pub fn set_autostart_enabled(enabled: bool) -> Result<AutostartStatus, String> {
    if cfg!(test) || std::env::var_os("MBOTS_DATA_DIR").is_some() {
        return Ok(get_autostart_status());
    }

    #[cfg(target_os = "linux")]
    {
        let path = linux_autostart_path()
            .ok_or_else(|| "Could not find your desktop autostart folder.".to_string())?;
        if enabled {
            let exe = std::env::current_exe()
                .map_err(|_| "Could not resolve M Bots executable path.".to_string())?;
            let escaped = desktop_exec(&exe)?;
            let desktop = format!(
                "[Desktop Entry]\nType=Application\nName=M Bots\nComment=Run your AI team schedules\nExec=\"{escaped}\"\nTerminal=false\nX-GNOME-Autostart-enabled=true\n"
            );
            update_startup_file(&path, Some(&desktop))?;
        } else {
            update_startup_file(&path, None)?;
        }
        Ok(get_autostart_status())
    }

    #[cfg(target_os = "windows")]
    {
        let mut cmd = registry_command().ok_or("Could not find Windows system tools.")?;
        cmd.args([if enabled { "add" } else { "delete" },
            r"HKCU\Software\Microsoft\Windows\CurrentVersion\Run", "/v", "M Bots", "/f"]);
        if enabled {
            let exe = std::env::current_exe().map_err(|_| "Could not find M Bots.")?;
            let value = windows_run_value(exe.to_str().ok_or("Invalid M Bots folder name.")?)?;
            cmd.args(["/t", "REG_SZ", "/d", &value]);
        }
        if !cmd.output().is_ok_and(|o| o.status.success()) {
            return Err("Could not update launch at sign-in on Windows.".into());
        }
        Ok(get_autostart_status())
    }

    #[cfg(target_os = "macos")]
    {
        let path = macos_launch_agent_path()
            .ok_or_else(|| "Could not find macOS LaunchAgents folder.".to_string())?;
        if enabled {
            let exe = std::env::current_exe()
                .map_err(|_| "Could not resolve M Bots executable path.".to_string())?;
            let escaped = exe.to_str().filter(|s| !s.chars().any(char::is_control))
                .ok_or("Move M Bots to a folder with a valid name.")?
                .replace('&', "&amp;").replace('<', "&lt;").replace('>', "&gt;");
            let plist = format!(
                "<?xml version=\"1.0\" encoding=\"UTF-8\"?>\n<!DOCTYPE plist PUBLIC \"-//Apple//DTD PLIST 1.0//EN\" \"http://www.apple.com/DTDs/PropertyList-1.0.dtd\">\n<plist version=\"1.0\"><dict><key>Label</key><string>com.mbots.desktop</string><key>ProgramArguments</key><array><string>{}</string></array><key>RunAtLoad</key><true/></dict></plist>\n",
                escaped
            );
            update_startup_file(&path, Some(&plist))?;
        } else {
            update_startup_file(&path, None)?;
        }
        Ok(get_autostart_status())
    }

    #[cfg(not(any(target_os = "linux", target_os = "windows", target_os = "macos")))]
    {
        let _ = enabled;
        Err("Launch at sign-in is not supported on this platform.".into())
    }
}

#[cfg(target_os = "linux")]
fn linux_autostart_path() -> Option<PathBuf> {
    let base = std::env::var_os("XDG_CONFIG_HOME")
        .map(PathBuf::from)
        .filter(|p| p.is_absolute())
        .or_else(|| std::env::var_os("HOME").map(|h| PathBuf::from(h).join(".config")))?;
    Some(base.join("autostart").join("mbots.desktop"))
}

#[cfg(target_os = "windows")]
fn windows_autostart_exists() -> bool {
    let Some(mut cmd) = registry_command() else { return false };
    cmd
        .args([
            "query",
            r"HKCU\Software\Microsoft\Windows\CurrentVersion\Run",
            "/v",
            "M Bots",
        ])
        .output()
        .is_ok_and(|o| o.status.success())
}

#[cfg(target_os = "macos")]
fn macos_launch_agent_path() -> Option<PathBuf> {
    let home = std::env::var_os("HOME").map(PathBuf::from)?;
    Some(home.join("Library").join("LaunchAgents").join("com.mbots.desktop.plist"))
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::cli::detect_providers;
    use crate::db::SaveAutomationInput;

    #[test]
    fn windows_startup_is_one_literal_executable() {
        assert_eq!(windows_run_value(r"C:\M Bots & Co\mbots.exe").unwrap(), r#""C:\M Bots & Co\mbots.exe""#);
        for bad in [r"C:\%TEMP%\mbots.exe", "app\"\nother.exe", "app.cmd"] {
            assert!(windows_run_value(bad).is_err());
        }
    }

    #[cfg(target_os = "linux")]
    #[test]
    fn desktop_exec_and_startup_file_resist_injection_and_links() {
        use std::os::unix::fs::symlink;
        assert!(desktop_exec(std::path::Path::new("/app\nExec=other")).is_err());
        assert_eq!(desktop_exec(std::path::Path::new("/M Bots/%f$\"\\\x60")).unwrap(),
            "\"/M Bots/%%f\\\\$\\\\\"\\\\\\\\\\\\\x60\"");
        let temp = tempfile::tempdir().unwrap();
        let file = temp.path().join("test.desktop");
        let target = temp.path().join("private");
        std::fs::write(&target, "original").unwrap();
        symlink(&target, &file).unwrap();
        assert!(update_startup_file(&file, Some("new")).is_err());
        std::fs::remove_file(&file).unwrap();
        std::fs::hard_link(&target, &file).unwrap();
        assert!(update_startup_file(&file, Some("new")).is_err());
        assert_eq!(std::fs::read_to_string(&target).unwrap(), "original");
        std::fs::remove_file(&file).unwrap();
        symlink(temp.path(), temp.path().join("link")).unwrap();
        assert!(update_startup_file(&temp.path().join("link/test.desktop"), Some("new")).is_err());
        update_startup_file(&file, Some("first")).unwrap();
        update_startup_file(&file, Some("second")).unwrap();
        assert_eq!(std::fs::read_to_string(&file).unwrap(), "second");
        update_startup_file(&file, None).unwrap();
        assert!(!file.exists());
    }

    #[test]
    fn schedule_calculator_handles_daily_weekdays_weekly_interval_and_monthly() {
        let base = Local
            .from_local_datetime(
                &NaiveDate::from_ymd_opt(2026, 12, 11)
                    .unwrap() // Friday
                    .and_hms_opt(9, 0, 0)
                    .unwrap(),
            )
            .earliest()
            .unwrap()
            .timestamp_millis();

        // Daily at 08:00 from Friday 09:00 -> Saturday 08:00
        let next_daily = compute_next_run_at("daily", "08:00", &[], 4, base).unwrap();
        let d_daily = Local.timestamp_millis_opt(next_daily).unwrap();
        assert_eq!(d_daily.weekday(), chrono::Weekday::Sat);
        assert_eq!(d_daily.hour(), 8);

        // Weekdays at 08:00 from Friday 09:00 -> skips Sat & Sun -> Monday 08:00
        let next_wd = compute_next_run_at("weekdays", "08:00", &[], 4, base).unwrap();
        let d_wd = Local.timestamp_millis_opt(next_wd).unwrap();
        assert_eq!(d_wd.weekday(), chrono::Weekday::Mon);
        assert_eq!(d_wd.hour(), 8);

        // Weekly on Wednesday (3) at 14:30
        let next_wk = compute_next_run_at("weekly", "14:30", &[3], 4, base).unwrap();
        let d_wk = Local.timestamp_millis_opt(next_wk).unwrap();
        assert_eq!(d_wk.weekday(), chrono::Weekday::Wed);
        assert_eq!((d_wk.hour(), d_wk.minute()), (14, 30));

        // Interval every 6 hours
        let next_iv = compute_next_run_at("interval_hours", "08:00", &[], 6, base).unwrap();
        assert_eq!(next_iv - base, 6 * 3_600 * 1000);

        // Monthly on the 1st from Dec 11 -> Jan 1 next year
        let next_mo = compute_next_run_at("monthly", "09:00", &[1], 4, base).unwrap();
        let d_mo = Local.timestamp_millis_opt(next_mo).unwrap();
        assert_eq!((d_mo.year(), d_mo.month(), d_mo.day()), (2027, 1, 1));
    }

    #[test]
    fn finish_check_validates_non_empty_and_required_terms() {
        let cfg = FinishCheckConfig {
            require_non_empty: true,
            required_terms: vec!["cash".into(), "overdue invoices".into()],
            check_instructions: String::new(),
            max_retries: 1,
        };
        let bad = evaluate_finish_check(&cfg, "Everything looks fine.");
        assert!(!bad.passed);
        assert_eq!(bad.missing_items.len(), 2);

        let good = evaluate_finish_check(
            &cfg,
            "Cash balance is $42,800 today. Two overdue invoices total $3,150.",
        );
        assert!(good.passed);
    }

    #[test]
    fn backup_provider_resolution_skips_identical_primary_and_respects_global_fallback() {
        let db = Database::open_in_memory().unwrap();
        let minion = db
            .hire_transaction(|tx| {
                tx.insert_minion("Mochi", "cfo", "mochi", "mint", "mochi", 100, None, None, None)
            })
            .unwrap();
        db.set_setting("backup_provider", "opencode").unwrap();
        let resolved =
            resolve_backup_provider_and_model(&db, &minion, (CliProviderId::Codex, None));
        assert_eq!(resolved, Some((CliProviderId::Opencode, None)));

        // Identical provider+model returns None to prevent useless duplicate retry
        let same =
            resolve_backup_provider_and_model(&db, &minion, (CliProviderId::Opencode, None));
        assert_eq!(same, None);
    }

    #[cfg(unix)]
    #[test]
    fn mock_cli_backup_failover_and_finish_check_retry_end_to_end() {
        use std::os::unix::fs::PermissionsExt;

        let _env_lock = crate::cli::MOCK_ENV.lock().unwrap();
        let dir = tempfile::tempdir().unwrap();
        let db = Arc::new(Database::open_in_memory().unwrap());
        let ws = Arc::new(WorkspaceRoot::new(dir.path().join("MBots")).unwrap());
        let runtime = Arc::new(ChatRuntime::new());
        let secrets = Arc::new(SecretStore::new(dir.path().join("secrets")));
        let broker = Arc::new(ApprovalBroker::new());
        let browser = Arc::new(BrowserManager::new_for_tests(dir.path().to_path_buf()));

        let minion =
            service::create_minion_impl(&db, &ws, "Mochi", "cfo", "mochi", "mint", None).unwrap();
        db.set_minion_provider(&minion.id, Some("codex"), None)
            .unwrap();
        db.set_minion_backup_provider(&minion.id, Some("opencode"), None)
            .unwrap();
        let minion = db.get_minion(&minion.id).unwrap();

        // Primary mock (codex) fails with exit code 1; backup mock (opencode) fails finish check on attempt 1, passes on retry!
        let fail_script = dir.path().join("mock-codex-fail.sh");
        std::fs::write(&fail_script, "#!/bin/sh\necho 'rate limit' >&2\nexit 1\n").unwrap();
        std::fs::set_permissions(&fail_script, std::fs::Permissions::from_mode(0o755)).unwrap();

        let counter_file = dir.path().join("backup-attempt.txt");
        let backup_script = dir.path().join("mock-opencode-ok.sh");
        let script = format!(
            r#"#!/bin/sh
cat >/dev/null
if [ ! -f "{0}" ]; then
  echo 1 > "{0}"
  printf '{{"type":"text","part":{{"text":"Quick update: team check ran fine."}}}}\n'
else
  printf '{{"type":"text","part":{{"text":"Morning brief: Cash balance is $48,200 and 2 overdue invoices total $2,400."}}}}\n'
fi
"#,
            counter_file.display()
        );
        std::fs::write(&backup_script, script).unwrap();
        std::fs::set_permissions(&backup_script, std::fs::Permissions::from_mode(0o755)).unwrap();

        let codex_key = CliProviderId::Codex.env_override_key();
        let opencode_key = CliProviderId::Opencode.env_override_key();
        let prev_codex = std::env::var_os(codex_key);
        let prev_oc = std::env::var_os(opencode_key);
        unsafe {
            std::env::set_var(codex_key, &fail_script);
            std::env::set_var(opencode_key, &backup_script);
        }

        let auto = db
            .save_automation(
                &SaveAutomationInput {
                    id: None,
                    minion_id: minion.id.clone(),
                    name: "Morning cash check".into(),
                    prompt: "Report cash and overdue invoices.".into(),
                    workflow_id: None,
                    schedule_kind: "daily".into(),
                    schedule_time: Some("07:30".into()),
                    schedule_days: None,
                    interval_hours: None,
                    enabled: Some(true),
                    catch_up_missed: Some(true),
                    delivery_mode: Some("briefing_and_chat".into()),
                    finish_check: Some(FinishCheckConfig {
                        require_non_empty: true,
                        required_terms: vec!["cash".into(), "overdue invoices".into()],
                        check_instructions: "Include exact dollar figures.".into(),
                        max_retries: 1,
                    }),
                },
                Some(now_unix_ms() + 60_000),
            )
            .unwrap();

        let ctx = SchedulerContext {
            db: Arc::clone(&db),
            workspace: Arc::clone(&ws),
            runtime: Arc::clone(&runtime),
            secrets,
            broker,
            browser,
            on_approval: Arc::new(|_| {}),
            on_automation_event: Arc::new(|_| {}),
        };
        let sched = Arc::new(SchedulerRuntime::new());
        let run = sched
            .execute_automation(&ctx, &auto, "scheduled", Some("codex"))
            .unwrap();

        unsafe {
            match prev_codex {
                Some(v) => std::env::set_var(codex_key, v),
                None => std::env::remove_var(codex_key),
            }
            match prev_oc {
                Some(v) => std::env::set_var(opencode_key, v),
                None => std::env::remove_var(opencode_key),
            }
        }

        assert_eq!(run.status, "completed");
        assert!(run.used_backup_model, "Expected backup model failover to trigger");
        assert_eq!(run.provider_id.as_deref(), Some("opencode"));
        assert_eq!(run.retry_count, 1, "Expected finish check to trigger 1 automatic retry");
        assert_eq!(run.finish_check_passed, Some(true));
        assert!(run.summary_markdown.contains("$48,200"));

        let briefing = build_morning_briefing(&db, 24).unwrap();
        assert_eq!(briefing.completed_count, 1);
        assert_eq!(briefing.backup_used_count, 1);
        assert_eq!(briefing.unread_count, 1);
    }

    #[test]
    #[ignore = "Live CLI scheduled automation smoke test; run locally with `cargo test live_scheduled_automation_smoke -- --ignored --nocapture`"]
    fn live_scheduled_automation_smoke() {
        let dir = tempfile::tempdir().unwrap();
        let db = Arc::new(Database::open_in_memory().unwrap());
        let ws = Arc::new(WorkspaceRoot::new(dir.path().join("MBots")).unwrap());
        let runtime = Arc::new(ChatRuntime::new());
        let secrets = Arc::new(SecretStore::new(dir.path().join("secrets")));
        let broker = Arc::new(ApprovalBroker::new());
        let browser = Arc::new(BrowserManager::new_for_tests(dir.path().to_path_buf()));

        let providers = detect_providers(&runtime);
        let ready = providers
            .iter()
            .find(|p| p.id == "codex" && p.ready)
            .or_else(|| providers.iter().find(|p| p.ready))
            .expect("at least one ready CLI for live scheduled automation smoke");

        let minion =
            service::create_minion_impl(&db, &ws, "Mochi", "cfo", "mochi", "mint", None).unwrap();
        let auto = db
            .save_automation(
                &SaveAutomationInput {
                    id: None,
                    minion_id: minion.id.clone(),
                    name: "Live morning brief smoke".into(),
                    prompt: "Write a 2-bullet morning finance note mentioning Cash and Priorities. Keep it under 40 words.".into(),
                    workflow_id: None,
                    schedule_kind: "daily".into(),
                    schedule_time: Some("07:30".into()),
                    schedule_days: None,
                    interval_hours: None,
                    enabled: Some(true),
                    catch_up_missed: Some(true),
                    delivery_mode: Some("briefing_and_chat".into()),
                    finish_check: Some(FinishCheckConfig {
                        require_non_empty: true,
                        required_terms: vec!["cash".into(), "priorit".into()],
                        check_instructions: String::new(),
                        max_retries: 1,
                    }),
                },
                Some(now_unix_ms() + 60_000),
            )
            .unwrap();

        let ctx = SchedulerContext {
            db: Arc::clone(&db),
            workspace: Arc::clone(&ws),
            runtime,
            secrets,
            broker,
            browser,
            on_approval: Arc::new(|_| {}),
            on_automation_event: Arc::new(|_| {}),
        };
        let sched = Arc::new(SchedulerRuntime::new());
        let run = sched
            .execute_automation(&ctx, &auto, "manual", Some(&ready.id))
            .unwrap();
        eprintln!(
            "[live automation smoke] provider={:?} status={} finish_check={:?} summary={:?}",
            run.provider_id, run.status, run.finish_check_passed, run.summary_markdown
        );
        assert_eq!(run.status, "completed");
        assert_eq!(run.finish_check_passed, Some(true));
        let briefing = build_morning_briefing(&db, 24).unwrap();
        assert_eq!(briefing.completed_count, 1);
    }
}
