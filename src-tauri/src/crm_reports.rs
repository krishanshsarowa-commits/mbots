use crate::crm::get_deal_with_conn_for_reports;
use crate::db::{generate_id, now_unix_ms, Database};
use crate::library::check_library_access_for_minion_with_conn;
use chrono::{Datelike, Local, TimeZone};
use rusqlite::{params, Connection, OptionalExtension};
use serde::{Deserialize, Serialize};
use serde_json::{json, Value as JsonValue};
use std::collections::{BTreeMap, BTreeSet, HashMap};

pub const VALID_RESEARCH_CATEGORIES: &[&str] = &[
    "company_profile",
    "budget_signal",
    "stakeholder",
    "timeline",
    "risk",
    "competitor",
    "custom",
];

pub const VALID_RESEARCH_CONFIDENCE: &[&str] = &["high", "medium", "low"];

pub const VALID_RESEARCH_SOURCE_KINDS: &[&str] = &[
    "crm_activity",
    "library_file",
    "conversation",
    "connected_app",
    "web_url",
    "owner_input",
];

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct CrmResearchNote {
    pub id: String,
    pub deal_id: Option<String>,
    pub company_id: Option<String>,
    pub contact_id: Option<String>,
    pub category: String,
    pub fact_title: String,
    pub fact_summary: String,
    pub confidence: String,
    pub source_kind: String,
    pub source_label: String,
    pub source_ref: Option<String>,
    pub source_version_number: Option<i64>,
    pub author_kind: String,
    pub author_name: String,
    pub minion_id: Option<String>,
    pub verified_by_owner: bool,
    pub created_at: i64,
    pub updated_at: i64,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct CrmLeadScoreFactor {
    pub key: String,
    pub label: String,
    pub points: i64,
    pub max_points: i64,
    pub evidence_summary: String,
    pub source_kind: String,
    pub source_ref: Option<String>,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct CrmLeadScore {
    pub deal_id: String,
    pub suggested_score: i64,
    pub score_band: String,
    pub effective_score: i64,
    pub is_overridden: bool,
    pub factors: Vec<CrmLeadScoreFactor>,
    pub owner_override_score: Option<i64>,
    pub owner_override_reason: String,
    pub owner_override_at: Option<i64>,
    pub computed_at: i64,
    pub updated_at: i64,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct CrmScoreAuditEvent {
    pub id: String,
    pub deal_id: String,
    pub event_kind: String,
    pub previous_score: Option<i64>,
    pub new_score: Option<i64>,
    pub suggested_score: Option<i64>,
    pub note: String,
    pub actor_name: String,
    pub created_at: i64,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct CrmDealIntelligence {
    pub deal_id: String,
    pub research_notes: Vec<CrmResearchNote>,
    pub lead_score: CrmLeadScore,
    pub audit_events: Vec<CrmScoreAuditEvent>,
}

#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct SaveCrmResearchNoteInput {
    pub id: Option<String>,
    pub deal_id: String,
    pub category: Option<String>,
    pub fact_title: String,
    pub fact_summary: Option<String>,
    pub confidence: Option<String>,
    pub source_kind: Option<String>,
    pub source_label: Option<String>,
    pub source_ref: Option<String>,
    pub source_version_number: Option<i64>,
    pub verified_by_owner: Option<bool>,
    pub correction_note: Option<String>,
}

#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct SetCrmLeadScoreOverrideInput {
    pub deal_id: String,
    pub override_score: Option<i64>,
    pub reason: Option<String>,
}

#[derive(Debug, Clone, Default, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct CrmSalesReportQuery {
    pub granularity: Option<String>, // "month" | "quarter"
    pub currency: Option<String>,
    pub owner_minion_id: Option<String>,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct CrmStageReportRow {
    pub stage_id: String,
    pub stage_name: String,
    pub default_probability: i64,
    pub deal_count: i64,
    pub gross_minor: i64,
    pub weighted_minor: i64,
    pub deal_ids: Vec<String>,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct CrmPeriodForecastRow {
    pub period_key: String,
    pub period_label: String,
    pub deal_count: i64,
    pub gross_minor: i64,
    pub weighted_minor: i64,
    pub deal_ids: Vec<String>,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct CrmWonPeriodRow {
    pub period_key: String,
    pub period_label: String,
    pub deal_count: i64,
    pub won_minor: i64,
    pub deal_ids: Vec<String>,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct CrmBotReportRow {
    pub owner_key: String,
    pub owner_minion_id: Option<String>,
    pub owner_name: String,
    pub owner_role_name: Option<String>,
    pub owner_archived: bool,
    pub open_count: i64,
    pub open_gross_minor: i64,
    pub open_weighted_minor: i64,
    pub won_count: i64,
    pub won_minor: i64,
    pub lost_count: i64,
    pub lost_minor: i64,
    pub open_deal_ids: Vec<String>,
    pub won_deal_ids: Vec<String>,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct CrmCurrencyReport {
    pub currency: String,
    pub open_deal_count: i64,
    pub open_gross_minor: i64,
    pub open_weighted_minor: i64,
    pub won_deal_count: i64,
    pub won_total_minor: i64,
    pub lost_deal_count: i64,
    pub lost_total_minor: i64,
    pub win_rate_percent: Option<i64>,
    pub stages: Vec<CrmStageReportRow>,
    pub close_periods: Vec<CrmPeriodForecastRow>,
    pub won_periods: Vec<CrmWonPeriodRow>,
    pub won_deal_ids: Vec<String>,
    pub lost_deal_ids: Vec<String>,
    pub bots: Vec<CrmBotReportRow>,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct CrmTraceableDeal {
    pub id: String,
    pub title: String,
    pub company_id: Option<String>,
    pub company_name: Option<String>,
    pub primary_contact_id: Option<String>,
    pub primary_contact_name: Option<String>,
    pub stage_id: String,
    pub stage_name: String,
    pub stage_outcome: String,
    pub stage_default_probability: i64,
    pub manual_probability: Option<i64>,
    pub effective_stage_probability: i64,
    pub amount_minor: i64,
    pub weighted_minor: i64,
    pub currency: String,
    pub expected_close_date: Option<String>,
    pub close_period_key: String,
    pub closed_at: Option<i64>,
    pub won_period_key: Option<String>,
    pub close_reason: String,
    pub owner_minion_id: Option<String>,
    pub owner_name: String,
    pub owner_archived: bool,
    pub suggested_score: i64,
    pub effective_lead_score: i64,
    pub is_score_overridden: bool,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct CrmSalesReport {
    pub granularity: String,
    pub generated_at: i64,
    pub available_currencies: Vec<String>,
    pub currencies: Vec<CrmCurrencyReport>,
    pub deals: Vec<CrmTraceableDeal>,
}

pub fn weighted_minor(amount_minor: i64, probability_percent: i64) -> i64 {
    let prob = probability_percent.clamp(0, 100);
    if amount_minor <= 0 || prob == 0 {
        return 0;
    }
    ((amount_minor as i128 * prob as i128 + 50) / 100) as i64
}

fn score_band_for(score: i64) -> String {
    if score >= 70 {
        "high".to_string()
    } else if score >= 40 {
        "medium".to_string()
    } else {
        "low".to_string()
    }
}

fn today_iso_date() -> String {
    let now = Local::now();
    format!("{:04}-{:02}-{:02}", now.year(), now.month(), now.day())
}

fn month_short(m: u32) -> &'static str {
    match m {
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
        _ => "Month",
    }
}

fn period_from_iso_date(iso: Option<&str>, granularity: &str) -> (String, String) {
    let Some(raw) = iso.map(str::trim).filter(|s| s.len() >= 7) else {
        return (
            "unscheduled".to_string(),
            "Unscheduled (no close date)".to_string(),
        );
    };
    let parts: Vec<&str> = raw.split('-').collect();
    if parts.len() < 2 {
        return (
            "unscheduled".to_string(),
            "Unscheduled (no close date)".to_string(),
        );
    }
    let Ok(year) = parts[0].parse::<i32>() else {
        return (
            "unscheduled".to_string(),
            "Unscheduled (no close date)".to_string(),
        );
    };
    let Ok(month) = parts[1].parse::<u32>() else {
        return (
            "unscheduled".to_string(),
            "Unscheduled (no close date)".to_string(),
        );
    };
    if !(1..=12).contains(&month) {
        return (
            "unscheduled".to_string(),
            "Unscheduled (no close date)".to_string(),
        );
    }
    if granularity == "quarter" {
        let q = ((month - 1) / 3) + 1;
        (format!("{year:04}-Q{q}"), format!("Q{q} {year:04}"))
    } else {
        (
            format!("{year:04}-{month:02}"),
            format!("{} {year:04}", month_short(month)),
        )
    }
}

fn period_from_timestamp(ts_ms: i64, granularity: &str) -> (String, String) {
    let dt = Local
        .timestamp_millis_opt(ts_ms)
        .single()
        .unwrap_or_else(Local::now);
    let iso = format!("{:04}-{:02}-{:02}", dt.year(), dt.month(), dt.day());
    period_from_iso_date(Some(&iso), granularity)
}

fn opt_trimmed(raw: Option<&str>, max_chars: usize) -> Option<String> {
    let s = raw?.trim();
    if s.is_empty() {
        return None;
    }
    Some(s.chars().take(max_chars).collect())
}

fn validate_web_url(url: &str) -> Result<String, String> {
    let clean = url.trim();
    let lower = clean.to_ascii_lowercase();
    if !lower.starts_with("https://") && !lower.starts_with("http://") {
        return Err("External research URLs must start with https:// or http://.".into());
    }
    if clean.chars().any(char::is_whitespace) || clean.len() > 500 {
        return Err("Enter a valid web source URL without spaces.".into());
    }
    Ok(clean.to_string())
}

fn map_research_row(r: &rusqlite::Row<'_>) -> rusqlite::Result<CrmResearchNote> {
    let verified: i64 = r.get(15)?;
    Ok(CrmResearchNote {
        id: r.get(0)?,
        deal_id: r.get(1)?,
        company_id: r.get(2)?,
        contact_id: r.get(3)?,
        category: r.get(4)?,
        fact_title: r.get(5)?,
        fact_summary: r.get(6)?,
        confidence: r.get(7)?,
        source_kind: r.get(8)?,
        source_label: r.get(9)?,
        source_ref: r.get(10)?,
        source_version_number: r.get(11)?,
        author_kind: r.get(12)?,
        author_name: r.get(13)?,
        minion_id: r.get(14)?,
        verified_by_owner: verified != 0,
        created_at: r.get(16)?,
        updated_at: r.get(17)?,
    })
}

fn list_research_notes_for_deal_conn(
    conn: &Connection,
    deal_id: &str,
) -> Result<Vec<CrmResearchNote>, String> {
    let mut stmt = conn
        .prepare(
            "SELECT id, deal_id, company_id, contact_id, category, fact_title, fact_summary,
                    confidence, source_kind, source_label, source_ref, source_version_number,
                    author_kind, author_name, minion_id, verified_by_owner, created_at, updated_at
             FROM crm_research_notes
             WHERE deal_id = ?1
             ORDER BY verified_by_owner DESC, updated_at DESC, created_at DESC",
        )
        .map_err(|e| format!("Failed to prepare research notes query: {e}"))?;
    let rows = stmt
        .query_map(params![deal_id], map_research_row)
        .map_err(|e| format!("Failed to read research notes: {e}"))?
        .collect::<Result<Vec<_>, _>>()
        .map_err(|e| e.to_string())?;
    Ok(rows)
}

fn list_score_audit_events_conn(
    conn: &Connection,
    deal_id: &str,
    limit: i64,
) -> Result<Vec<CrmScoreAuditEvent>, String> {
    let mut stmt = conn
        .prepare(
            "SELECT id, deal_id, event_kind, previous_score, new_score, suggested_score,
                    note, actor_name, created_at
             FROM crm_score_audit_events
             WHERE deal_id = ?1
             ORDER BY created_at DESC, rowid DESC
             LIMIT ?2",
        )
        .map_err(|e| format!("Failed to prepare score audit query: {e}"))?;
    let rows = stmt
        .query_map(params![deal_id, limit.clamp(1, 100)], |r| {
            Ok(CrmScoreAuditEvent {
                id: r.get(0)?,
                deal_id: r.get(1)?,
                event_kind: r.get(2)?,
                previous_score: r.get(3)?,
                new_score: r.get(4)?,
                suggested_score: r.get(5)?,
                note: r.get(6)?,
                actor_name: r.get(7)?,
                created_at: r.get(8)?,
            })
        })
        .map_err(|e| format!("Failed to read score audit log: {e}"))?
        .collect::<Result<Vec<_>, _>>()
        .map_err(|e| e.to_string())?;
    Ok(rows)
}

#[allow(clippy::too_many_arguments)]
fn record_score_audit_conn(
    conn: &Connection,
    deal_id: &str,
    event_kind: &str,
    previous_score: Option<i64>,
    new_score: Option<i64>,
    suggested_score: Option<i64>,
    note: &str,
    actor_name: &str,
    now: i64,
) -> Result<(), String> {
    conn.execute(
        "INSERT INTO crm_score_audit_events (
             id, deal_id, event_kind, previous_score, new_score, suggested_score,
             note, actor_name, created_at
         ) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9)",
        params![
            generate_id(),
            deal_id,
            event_kind,
            previous_score,
            new_score,
            suggested_score,
            note.chars().take(600).collect::<String>(),
            actor_name.chars().take(120).collect::<String>(),
            now
        ],
    )
    .map_err(|e| format!("Failed to record score audit event: {e}"))?;
    Ok(())
}

struct StoredOverride {
    score: Option<i64>,
    reason: String,
    at: Option<i64>,
    prev_suggested: Option<i64>,
}

fn read_existing_override_conn(
    conn: &Connection,
    deal_id: &str,
) -> Result<StoredOverride, String> {
    let row: Option<(Option<i64>, String, Option<i64>, i64)> = conn
        .query_row(
            "SELECT owner_override_score, owner_override_reason, owner_override_at, suggested_score
             FROM crm_lead_scores WHERE deal_id = ?1",
            params![deal_id],
            |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?, r.get(3)?)),
        )
        .optional()
        .map_err(|e| format!("Failed to read lead score override: {e}"))?;
    Ok(match row {
        Some((score, reason, at, prev_sugg)) => StoredOverride {
            score,
            reason,
            at,
            prev_suggested: Some(prev_sugg),
        },
        None => StoredOverride {
            score: None,
            reason: String::new(),
            at: None,
            prev_suggested: None,
        },
    })
}

/// Pure deterministic 5-factor explainable lead score computation (0..=100).
/// Strictly separate from manually set stage probabilities (`crm_deals.manual_probability`).
pub(crate) fn compute_and_store_lead_score_conn(
    conn: &Connection,
    deal_id: &str,
    now: i64,
) -> Result<CrmLeadScore, String> {
    let deal = get_deal_with_conn_for_reports(conn, deal_id)?;
    let existing = read_existing_override_conn(conn, deal_id)?;

    // 1. Buyer & Consent Readiness (0..=20)
    let contact_info: Option<(String, Option<String>, String)> = match deal.primary_contact_id {
        Some(ref ct_id) => conn
            .query_row(
                "SELECT full_name, email, consent_status FROM crm_contacts WHERE id = ?1",
                params![ct_id],
                |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?)),
            )
            .optional()
            .map_err(|e| format!("Failed to read contact for lead score: {e}"))?,
        None => None,
    };

    let (buyer_pts, buyer_ev, buyer_ref) = match contact_info {
        Some((name, email, consent)) => {
            if consent == "opted_out" {
                (
                    0,
                    format!("{name} opted out of outreach — hold outreach and confirm account status."),
                    deal.primary_contact_id.clone(),
                )
            } else {
                let mut pts = 8;
                let mut bits = vec![format!("Primary contact {name} linked")];
                if email.as_deref().map(|s| !s.trim().is_empty()).unwrap_or(false) {
                    pts += 5;
                    bits.push("email verified".into());
                } else {
                    bits.push("missing email".into());
                }
                if consent == "opted_in" {
                    pts += 7;
                    bits.push("opted in".into());
                } else {
                    pts += 3;
                    bits.push("consent unknown".into());
                }
                (pts, bits.join(" · "), deal.primary_contact_id.clone())
            }
        }
        None => (
            0,
            "No primary contact linked to this deal yet.".to_string(),
            None,
        ),
    };

    // 2. Verified Research & Signals (0..=25)
    let notes = list_research_notes_for_deal_conn(conn, deal_id)?;
    let mut raw_research_pts: i64 = 0;
    let mut positive_count = 0usize;
    let mut verified_count = 0usize;
    let mut risk_count = 0usize;
    for n in &notes {
        if n.category == "risk" {
            risk_count += 1;
            let penalty = match n.confidence.as_str() {
                "high" => 10,
                "medium" => 6,
                _ => 3,
            };
            raw_research_pts -= penalty;
        } else {
            positive_count += 1;
            if n.verified_by_owner {
                verified_count += 1;
            }
            let gain = match (n.confidence.as_str(), n.verified_by_owner) {
                ("high", true) => 10,
                ("high", false) => 8,
                ("medium", true) => 7,
                ("medium", false) => 5,
                (_, true) => 4,
                (_, false) => 3,
            };
            raw_research_pts += gain;
        }
    }
    let research_pts = raw_research_pts.clamp(0, 25);
    let research_ev = if notes.is_empty() {
        "No research inputs recorded yet. Refresh from CRM & Library or add a cited fact.".to_string()
    } else {
        let mut parts = vec![format!(
            "{positive_count} positive signal{} ({verified_count} owner-verified)",
            if positive_count == 1 { "" } else { "s" }
        )];
        if risk_count > 0 {
            parts.push(format!(
                "{risk_count} active risk{} reducing score",
                if risk_count == 1 { "" } else { "s" }
            ));
        }
        parts.join(" · ")
    };

    // 3. Communication & Evidence Depth (0..=20)
    struct ActStats {
        non_stage: i64,
        files: i64,
        msgs_or_chats: i64,
    }
    let act_stats: ActStats = conn
        .query_row(
            "SELECT
                SUM(CASE WHEN kind != 'stage_change' THEN 1 ELSE 0 END),
                SUM(CASE WHEN kind = 'file' THEN 1 ELSE 0 END),
                SUM(CASE WHEN kind IN ('message', 'conversation', 'followup_delivery') THEN 1 ELSE 0 END)
             FROM crm_activities
             WHERE deal_id = ?1
                OR (?2 IS NOT NULL AND contact_id = ?2)",
            params![deal_id, deal.primary_contact_id],
            |r| {
                Ok(ActStats {
                    non_stage: r.get::<_, Option<i64>>(0)?.unwrap_or(0),
                    files: r.get::<_, Option<i64>>(1)?.unwrap_or(0),
                    msgs_or_chats: r.get::<_, Option<i64>>(2)?.unwrap_or(0),
                })
            },
        )
        .map_err(|e| format!("Failed to aggregate deal activities for lead score: {e}"))?;
    let mut eng_pts = (act_stats.non_stage * 4).min(12);
    if act_stats.files > 0 {
        eng_pts += 4;
    }
    if act_stats.msgs_or_chats > 0 {
        eng_pts += 4;
    }
    eng_pts = eng_pts.clamp(0, 20);
    let eng_ev = if act_stats.non_stage == 0 {
        "No linked notes, files, messages, or conversations yet.".to_string()
    } else {
        format!(
            "{} history item{} ({} Library file{}, {} message/chat link{})",
            act_stats.non_stage,
            if act_stats.non_stage == 1 { "" } else { "s" },
            act_stats.files,
            if act_stats.files == 1 { "" } else { "s" },
            act_stats.msgs_or_chats,
            if act_stats.msgs_or_chats == 1 { "" } else { "s" }
        )
    };

    // 4. Follow-Up Momentum (0..=15)
    struct FupStats {
        delivered: i64,
        active: i64,
        other: i64,
    }
    let fup_stats: FupStats = conn
        .query_row(
            "SELECT
                SUM(CASE WHEN status = 'delivered' THEN 1 ELSE 0 END),
                SUM(CASE WHEN status IN ('scheduled', 'pending_approval', 'approved') THEN 1 ELSE 0 END),
                SUM(CASE WHEN status IN ('rejected', 'stopped', 'failed') THEN 1 ELSE 0 END)
             FROM crm_followups WHERE deal_id = ?1",
            params![deal_id],
            |r| {
                Ok(FupStats {
                    delivered: r.get::<_, Option<i64>>(0)?.unwrap_or(0),
                    active: r.get::<_, Option<i64>>(1)?.unwrap_or(0),
                    other: r.get::<_, Option<i64>>(2)?.unwrap_or(0),
                })
            },
        )
        .map_err(|e| format!("Failed to aggregate follow-ups for lead score: {e}"))?;
    let (fup_pts, fup_ev) = if fup_stats.delivered > 0 {
        (
            15,
            format!(
                "{} confirmed follow-up delivery on record",
                fup_stats.delivered
            ),
        )
    } else if fup_stats.active > 0 {
        (
            11,
            format!(
                "{} active follow-up scheduled or awaiting review",
                fup_stats.active
            ),
        )
    } else if fup_stats.other > 0 {
        (
            4,
            "Prior follow-up was rejected or stopped; review next outreach step.".to_string(),
        )
    } else {
        (0, "No customer follow-up scheduled yet.".to_string())
    };

    // 5. Execution & Close Readiness (0..=20)
    let today = today_iso_date();
    let mut exec_pts = 0i64;
    let mut exec_bits: Vec<String> = Vec::new();
    if deal.amount_minor > 0 {
        exec_pts += 5;
        exec_bits.push(format!("value set ({})", deal.currency));
    } else {
        exec_bits.push("value $0".into());
    }
    if deal.owner_minion_id.is_some() && !deal.owner_minion_archived {
        exec_pts += 5;
        exec_bits.push(format!(
            "assigned to {}",
            deal.owner_minion_name.as_deref().unwrap_or("bot")
        ));
    } else {
        exec_bits.push("no active bot owner".into());
    }
    if !deal.next_step.trim().is_empty() {
        exec_pts += 4;
        exec_bits.push("next step defined".into());
    }
    if let Some(ref close_date) = deal.expected_close_date {
        if deal.stage_outcome != "open" || close_date.as_str() >= today.as_str() {
            exec_pts += 6;
            exec_bits.push(format!("close target {close_date}"));
        } else {
            exec_pts += 1;
            exec_bits.push(format!("close target {close_date} overdue"));
        }
    } else {
        exec_bits.push("no close date set".into());
    }
    exec_pts = exec_pts.clamp(0, 20);

    let suggested_score = (buyer_pts + research_pts + eng_pts + fup_pts + exec_pts).clamp(0, 100);
    let score_band = score_band_for(suggested_score);
    let factors = vec![
        CrmLeadScoreFactor {
            key: "buyer_consent".into(),
            label: "Buyer & consent readiness".into(),
            points: buyer_pts,
            max_points: 20,
            evidence_summary: buyer_ev,
            source_kind: "crm_contact".into(),
            source_ref: buyer_ref,
        },
        CrmLeadScoreFactor {
            key: "research_signals".into(),
            label: "Verified research & signals".into(),
            points: research_pts,
            max_points: 25,
            evidence_summary: research_ev,
            source_kind: "crm_research".into(),
            source_ref: Some(deal.id.clone()),
        },
        CrmLeadScoreFactor {
            key: "engagement_depth".into(),
            label: "Communication & evidence depth".into(),
            points: eng_pts,
            max_points: 20,
            evidence_summary: eng_ev,
            source_kind: "crm_activity".into(),
            source_ref: Some(deal.id.clone()),
        },
        CrmLeadScoreFactor {
            key: "followup_momentum".into(),
            label: "Follow-up momentum".into(),
            points: fup_pts,
            max_points: 15,
            evidence_summary: fup_ev,
            source_kind: "crm_followup".into(),
            source_ref: Some(deal.id.clone()),
        },
        CrmLeadScoreFactor {
            key: "execution_readiness".into(),
            label: "Execution & close readiness".into(),
            points: exec_pts,
            max_points: 20,
            evidence_summary: exec_bits.join(" · "),
            source_kind: "crm_deal".into(),
            source_ref: Some(deal.id.clone()),
        },
    ];
    let factors_json = serde_json::to_string(&factors).unwrap_or_else(|_| "[]".into());

    conn.execute(
        "INSERT INTO crm_lead_scores (
             deal_id, suggested_score, score_band, factors_json,
             owner_override_score, owner_override_reason, owner_override_at,
             computed_at, updated_at
         ) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?8)
         ON CONFLICT(deal_id) DO UPDATE SET
             suggested_score = excluded.suggested_score,
             score_band = excluded.score_band,
             factors_json = excluded.factors_json,
             computed_at = excluded.computed_at,
             updated_at = excluded.updated_at",
        params![
            deal_id,
            suggested_score,
            score_band,
            factors_json,
            existing.score,
            existing.reason,
            existing.at,
            now
        ],
    )
    .map_err(|e| format!("Failed to persist lead score: {e}"))?;

    if existing.prev_suggested.is_none() {
        record_score_audit_conn(
            conn,
            deal_id,
            "score_computed",
            None,
            Some(suggested_score),
            Some(suggested_score),
            "Initial explainable lead score computed from current CRM evidence.",
            "System",
            now,
        )?;
    }

    let effective_score = existing.score.unwrap_or(suggested_score);
    Ok(CrmLeadScore {
        deal_id: deal_id.to_string(),
        suggested_score,
        score_band,
        effective_score,
        is_overridden: existing.score.is_some(),
        factors,
        owner_override_score: existing.score,
        owner_override_reason: existing.reason,
        owner_override_at: existing.at,
        computed_at: now,
        updated_at: now,
    })
}

/// Synthesize source-cited research inputs cleanly from the deal's own real CRM records,
/// linked company/contact profile, and linked Library documents (never inventing ungrounded claims).
fn synthesize_local_research_conn(
    conn: &Connection,
    deal_id: &str,
    now: i64,
) -> Result<usize, String> {
    let deal = get_deal_with_conn_for_reports(conn, deal_id)?;
    let mut added = 0usize;

    // Helper: insert if no note exists with matching (deal_id, source_kind, source_ref)
    let mut upsert_if_new = |category: &str,
                             title: &str,
                             summary: &str,
                             confidence: &str,
                             source_kind: &str,
                             source_label: &str,
                             source_ref: &str,
                             source_ver: Option<i64>|
     -> Result<(), String> {
        let exists: i64 = conn
            .query_row(
                "SELECT COUNT(*) FROM crm_research_notes
                 WHERE deal_id = ?1 AND source_kind = ?2 AND source_ref = ?3",
                params![deal_id, source_kind, source_ref],
                |r| r.get(0),
            )
            .map_err(|e| format!("Failed to check existing research note: {e}"))?;
        if exists > 0 {
            return Ok(());
        }
        conn.execute(
            "INSERT INTO crm_research_notes (
                 id, deal_id, company_id, contact_id, category, fact_title, fact_summary,
                 confidence, source_kind, source_label, source_ref, source_version_number,
                 author_kind, author_name, minion_id, verified_by_owner, created_at, updated_at
             ) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11, ?12, 'bot', ?13, ?14, 0, ?15, ?15)",
            params![
                generate_id(),
                deal_id,
                deal.company_id,
                deal.primary_contact_id,
                category,
                title.chars().take(160).collect::<String>(),
                summary.chars().take(1200).collect::<String>(),
                confidence,
                source_kind,
                source_label.chars().take(180).collect::<String>(),
                source_ref,
                source_ver,
                deal.owner_minion_name.as_deref().unwrap_or("CRM Research"),
                deal.owner_minion_id,
                now
            ],
        )
        .map_err(|e| format!("Failed to insert synthesized research note: {e}"))?;
        added += 1;
        Ok(())
    };

    // 1. Linked Company profile input
    if let Some(ref co_id) = deal.company_id {
        struct CompanyResearchRow {
            name: String,
            domain: Option<String>,
            industry: Option<String>,
            location: Option<String>,
            summary: String,
        }
        let co_row = conn
            .query_row(
                "SELECT name, domain, industry, location, summary FROM crm_companies WHERE id = ?1",
                params![co_id],
                |r| {
                    Ok(CompanyResearchRow {
                        name: r.get(0)?,
                        domain: r.get(1)?,
                        industry: r.get(2)?,
                        location: r.get(3)?,
                        summary: r.get(4)?,
                    })
                },
            )
            .optional()
            .map_err(|e| format!("Failed to inspect company for research: {e}"))?;
        if let Some(CompanyResearchRow {
            name,
            domain,
            industry,
            location,
            summary,
        }) = co_row
        {
            let mut bits = Vec::new();
            if let Some(ind) = industry.filter(|s| !s.trim().is_empty()) {
                bits.push(ind);
            }
            if let Some(loc) = location.filter(|s| !s.trim().is_empty()) {
                bits.push(loc);
            }
            if let Some(dom) = domain.filter(|s| !s.trim().is_empty()) {
                bits.push(dom);
            }
            if !summary.trim().is_empty() {
                bits.push(summary.trim().to_string());
            }
            let detail = if bits.is_empty() {
                format!("{name} is linked as the customer account.")
            } else {
                bits.join(" · ")
            };
            upsert_if_new(
                "company_profile",
                &format!("Account profile: {name}"),
                &detail,
                "high",
                "crm_activity",
                &format!("CRM Company · {name}"),
                &format!("company:{co_id}"),
                None,
            )?;
        }
    }

    // 2. Linked Primary Contact stakeholder input
    if let Some(ref ct_id) = deal.primary_contact_id {
        let ct_row: Option<(String, Option<String>, Option<String>, String)> = conn
            .query_row(
                "SELECT full_name, job_title, email, consent_status FROM crm_contacts WHERE id = ?1",
                params![ct_id],
                |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?, r.get(3)?)),
            )
            .optional()
            .map_err(|e| format!("Failed to inspect contact for research: {e}"))?;
        if let Some((name, job_title, email, consent)) = ct_row {
            let category = if consent == "opted_out" {
                "risk"
            } else {
                "stakeholder"
            };
            let title = if consent == "opted_out" {
                format!("Outreach opt-out risk: {name}")
            } else {
                format!(
                    "Primary buyer: {name}{}",
                    job_title
                        .as_deref()
                        .filter(|s| !s.trim().is_empty())
                        .map(|j| format!(" ({j})"))
                        .unwrap_or_default()
                )
            };
            let summary = format!(
                "Contact {} · consent: {}",
                email.as_deref().unwrap_or("no email on file"),
                match consent.as_str() {
                    "opted_in" => "opted in",
                    "opted_out" => "opted out",
                    _ => "unknown",
                }
            );
            upsert_if_new(
                category,
                &title,
                &summary,
                "high",
                "crm_activity",
                &format!("CRM Contact · {name}"),
                &format!("contact:{ct_id}"),
                None,
            )?;
        }
    }

    // 3. Linked Library files & CRM notes/calls/messages
    struct ActRow {
        id: String,
        kind: String,
        title: String,
        body: String,
        library_item_id: Option<String>,
        library_version: Option<i64>,
        library_title: Option<String>,
        thread_id: Option<String>,
        channel_id: Option<String>,
    }
    let mut stmt = conn
        .prepare(
            "SELECT id, kind, title, body, library_item_id, library_version_number,
                    library_title_snapshot, thread_id, channel_id
             FROM crm_activities
             WHERE (deal_id = ?1 OR (?2 IS NOT NULL AND contact_id = ?2))
               AND kind IN ('file', 'note', 'call', 'meeting', 'message', 'conversation')
             ORDER BY occurred_at DESC
             LIMIT 12",
        )
        .map_err(|e| format!("Failed to query activities for research: {e}"))?;
    let acts: Vec<ActRow> = stmt
        .query_map(params![deal_id, deal.primary_contact_id], |r| {
            Ok(ActRow {
                id: r.get(0)?,
                kind: r.get(1)?,
                title: r.get(2)?,
                body: r.get(3)?,
                library_item_id: r.get(4)?,
                library_version: r.get(5)?,
                library_title: r.get(6)?,
                thread_id: r.get(7)?,
                channel_id: r.get(8)?,
            })
        })
        .map_err(|e| format!("Failed to read activities for research: {e}"))?
        .collect::<Result<_, _>>()
        .map_err(|e| e.to_string())?;
    drop(stmt);

    for act in acts {
        if act.kind == "file" {
            if let Some(ref item_id) = act.library_item_id {
                let ver = act.library_version.unwrap_or(1);
                let title = act.library_title.as_deref().unwrap_or(&act.title);
                let lower = format!("{} {}", title, act.body).to_ascii_lowercase();
                let cat = if lower.contains("price") || lower.contains("quote") || lower.contains("proposal") || lower.contains("budget") {
                    "budget_signal"
                } else {
                    "company_profile"
                };
                let summary = if act.body.trim().is_empty() {
                    format!("Linked Library document \"{title}\" (v{ver}) attached to customer record.")
                } else {
                    act.body.clone()
                };
                upsert_if_new(
                    cat,
                    &format!("Document evidence: {title}"),
                    &summary,
                    "high",
                    "library_file",
                    &format!("Library · {title} (v{ver})"),
                    item_id,
                    Some(ver),
                )?;
            }
        } else if act.kind == "conversation" {
            let ref_id = act
                .thread_id
                .as_deref()
                .map(|t| format!("thread:{t}"))
                .or_else(|| act.channel_id.as_deref().map(|c| format!("channel:{c}")))
                .unwrap_or_else(|| format!("activity:{}", act.id));
            upsert_if_new(
                "timeline",
                &format!("Team discussion: {}", act.title),
                if act.body.trim().is_empty() {
                    "Linked team conversation providing deal context."
                } else {
                    act.body.as_str()
                },
                "medium",
                "conversation",
                &format!("Conversation · {}", act.title),
                &ref_id,
                None,
            )?;
        } else {
            let lower = format!("{} {}", act.title, act.body).to_ascii_lowercase();
            let cat = if lower.contains("risk") || lower.contains("blocker") || lower.contains("delay") || lower.contains("concern") {
                "risk"
            } else if lower.contains("budget") || lower.contains("price") || lower.contains("seat") || lower.contains("quote") {
                "budget_signal"
            } else if lower.contains("timeline") || lower.contains("quarter") || lower.contains("deadline") || lower.contains("launch") {
                "timeline"
            } else {
                "custom"
            };
            upsert_if_new(
                cat,
                &act.title,
                if act.body.trim().is_empty() {
                    "Recorded in CRM communication history."
                } else {
                    act.body.as_str()
                },
                "medium",
                "crm_activity",
                &format!("CRM {} · {}", act.kind, act.title),
                &format!("activity:{}", act.id),
                None,
            )?;
        }
    }

    // 4. Overdue close date risk signal when applicable
    if deal.stage_outcome == "open" {
        if let Some(ref close_date) = deal.expected_close_date {
            if close_date.as_str() < today_iso_date().as_str() {
                upsert_if_new(
                    "risk",
                    &format!("Expected close date ({close_date}) is overdue"),
                    "Update expected close date or confirm current buying timeline with the buyer.",
                    "medium",
                    "crm_activity",
                    &format!("Deal timeline · {}", deal.title),
                    &format!("deal-overdue:{deal_id}"),
                    None,
                )?;
            }
        }
    }

    Ok(added)
}

impl Database {
    pub fn get_crm_deal_intelligence(&self, deal_id: &str) -> Result<CrmDealIntelligence, String> {
        let mut conn = self.lock_conn()?;
        let tx = conn
            .transaction_with_behavior(rusqlite::TransactionBehavior::Immediate)
            .map_err(|e| format!("Failed to load deal intelligence: {e}"))?;
        let now = now_unix_ms();
        let lead_score = compute_and_store_lead_score_conn(&tx, deal_id, now)?;
        let research_notes = list_research_notes_for_deal_conn(&tx, deal_id)?;
        let audit_events = list_score_audit_events_conn(&tx, deal_id, 40)?;
        tx.commit()
            .map_err(|e| format!("Failed to commit deal intelligence refresh: {e}"))?;
        Ok(CrmDealIntelligence {
            deal_id: deal_id.to_string(),
            research_notes,
            lead_score,
            audit_events,
        })
    }

    pub fn refresh_crm_deal_research(&self, deal_id: &str) -> Result<CrmDealIntelligence, String> {
        let mut conn = self.lock_conn()?;
        let tx = conn
            .transaction_with_behavior(rusqlite::TransactionBehavior::Immediate)
            .map_err(|e| format!("Failed to start research refresh: {e}"))?;
        let now = now_unix_ms();
        let prev = read_existing_override_conn(&tx, deal_id)?;
        let added = synthesize_local_research_conn(&tx, deal_id, now)?;
        let lead_score = compute_and_store_lead_score_conn(&tx, deal_id, now)?;
        if added > 0 {
            record_score_audit_conn(
                &tx,
                deal_id,
                "research_added",
                prev.prev_suggested,
                Some(lead_score.suggested_score),
                Some(lead_score.suggested_score),
                &format!(
                    "Synthesized {added} source-backed research input{} from CRM & Library.",
                    if added == 1 { "" } else { "s" }
                ),
                "CRM Research",
                now,
            )?;
        }
        let research_notes = list_research_notes_for_deal_conn(&tx, deal_id)?;
        let audit_events = list_score_audit_events_conn(&tx, deal_id, 40)?;
        tx.commit()
            .map_err(|e| format!("Failed to commit research refresh: {e}"))?;
        Ok(CrmDealIntelligence {
            deal_id: deal_id.to_string(),
            research_notes,
            lead_score,
            audit_events,
        })
    }

    pub fn save_crm_research_note(
        &self,
        input: &SaveCrmResearchNoteInput,
    ) -> Result<CrmDealIntelligence, String> {
        let deal_id = input.deal_id.trim();
        if deal_id.is_empty() {
            return Err("Deal ID is required for a research note.".into());
        }
        let fact_title = input.fact_title.trim();
        if fact_title.is_empty() {
            return Err("Research fact title is required.".into());
        }
        let fact_title: String = fact_title.chars().take(160).collect();
        let fact_summary: String = input
            .fact_summary
            .as_deref()
            .unwrap_or("")
            .trim()
            .chars()
            .take(1600)
            .collect();
        let category = input
            .category
            .as_deref()
            .map(str::trim)
            .filter(|s| !s.is_empty())
            .unwrap_or("company_profile");
        if !VALID_RESEARCH_CATEGORIES.contains(&category) {
            return Err("Unsupported research category.".into());
        }
        let confidence = input
            .confidence
            .as_deref()
            .map(str::trim)
            .filter(|s| !s.is_empty())
            .unwrap_or("medium");
        if !VALID_RESEARCH_CONFIDENCE.contains(&confidence) {
            return Err("Unsupported research confidence level.".into());
        }
        let source_kind = input
            .source_kind
            .as_deref()
            .map(str::trim)
            .filter(|s| !s.is_empty())
            .unwrap_or("owner_input");
        if !VALID_RESEARCH_SOURCE_KINDS.contains(&source_kind) {
            return Err("Unsupported research source kind.".into());
        }
        let mut source_ref = opt_trimmed(input.source_ref.as_deref(), 500);
        if source_kind == "web_url" {
            let url = source_ref
                .as_deref()
                .ok_or_else(|| "Enter a source URL starting with https://.".to_string())?;
            source_ref = Some(validate_web_url(url)?);
        }
        let source_label = opt_trimmed(input.source_label.as_deref(), 180).unwrap_or_else(|| {
            match source_kind {
                "web_url" => source_ref.clone().unwrap_or_else(|| "Web source".into()),
                "library_file" => "Library document".into(),
                "crm_activity" => "CRM record".into(),
                "conversation" => "Team conversation".into(),
                "connected_app" => "Connected app".into(),
                _ => "Owner verified input".into(),
            }
        });

        let mut conn = self.lock_conn()?;
        let tx = conn
            .transaction_with_behavior(rusqlite::TransactionBehavior::Immediate)
            .map_err(|e| format!("Failed to save research note: {e}"))?;
        let deal = get_deal_with_conn_for_reports(&tx, deal_id)?;
        let now = now_unix_ms();
        let prev = read_existing_override_conn(&tx, deal_id)?;

        // If citing a Library item, capture its current version cleanly.
        let mut source_version_number = input.source_version_number;
        if source_kind == "library_file" {
            if let Some(ref item_id) = source_ref {
                let ver: Option<i64> = tx
                    .query_row(
                        "SELECT current_version FROM library_items WHERE id = ?1",
                        params![item_id],
                        |r| r.get(0),
                    )
                    .optional()
                    .map_err(|e| format!("Failed to verify Library source: {e}"))?;
                let Some(v) = ver else {
                    return Err("Cited Library file no longer exists.".into());
                };
                source_version_number = Some(v);
            }
        }

        if let Some(existing_id) = input.id.as_deref().map(str::trim).filter(|s| !s.is_empty()) {
            let verified = i64::from(input.verified_by_owner.unwrap_or(true));
            let changed = tx
                .execute(
                    "UPDATE crm_research_notes
                     SET category = ?1, fact_title = ?2, fact_summary = ?3, confidence = ?4,
                         source_kind = ?5, source_label = ?6, source_ref = ?7,
                         source_version_number = ?8, verified_by_owner = ?9, updated_at = ?10
                     WHERE id = ?11 AND deal_id = ?12",
                    params![
                        category,
                        fact_title,
                        fact_summary,
                        confidence,
                        source_kind,
                        source_label,
                        source_ref,
                        source_version_number,
                        verified,
                        now,
                        existing_id,
                        deal_id
                    ],
                )
                .map_err(|e| format!("Failed to update research note: {e}"))?;
            if changed == 0 {
                return Err("Research note not found on this deal.".into());
            }
            let lead_score = compute_and_store_lead_score_conn(&tx, deal_id, now)?;
            let note_text = input
                .correction_note
                .as_deref()
                .map(str::trim)
                .filter(|s| !s.is_empty())
                .map(str::to_string)
                .unwrap_or_else(|| format!("Corrected input: \"{fact_title}\" ({category}, {confidence})."));
            record_score_audit_conn(
                &tx,
                deal_id,
                "research_corrected",
                prev.prev_suggested,
                Some(lead_score.suggested_score),
                Some(lead_score.suggested_score),
                &note_text,
                "Owner",
                now,
            )?;
            let research_notes = list_research_notes_for_deal_conn(&tx, deal_id)?;
            let audit_events = list_score_audit_events_conn(&tx, deal_id, 40)?;
            tx.commit()
                .map_err(|e| format!("Failed to commit research correction: {e}"))?;
            return Ok(CrmDealIntelligence {
                deal_id: deal_id.to_string(),
                research_notes,
                lead_score,
                audit_events,
            });
        }

        let verified = i64::from(input.verified_by_owner.unwrap_or(true));
        tx.execute(
            "INSERT INTO crm_research_notes (
                 id, deal_id, company_id, contact_id, category, fact_title, fact_summary,
                 confidence, source_kind, source_label, source_ref, source_version_number,
                 author_kind, author_name, minion_id, verified_by_owner, created_at, updated_at
             ) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11, ?12, 'owner', 'Owner', NULL, ?13, ?14, ?14)",
            params![
                generate_id(),
                deal_id,
                deal.company_id,
                deal.primary_contact_id,
                category,
                fact_title,
                fact_summary,
                confidence,
                source_kind,
                source_label,
                source_ref,
                source_version_number,
                verified,
                now
            ],
        )
        .map_err(|e| format!("Failed to add research note: {e}"))?;

        let lead_score = compute_and_store_lead_score_conn(&tx, deal_id, now)?;
        record_score_audit_conn(
            &tx,
            deal_id,
            "research_added",
            prev.prev_suggested,
            Some(lead_score.suggested_score),
            Some(lead_score.suggested_score),
            &format!("Added research input: \"{fact_title}\" ({source_label})."),
            "Owner",
            now,
        )?;
        let research_notes = list_research_notes_for_deal_conn(&tx, deal_id)?;
        let audit_events = list_score_audit_events_conn(&tx, deal_id, 40)?;
        tx.commit()
            .map_err(|e| format!("Failed to commit research note: {e}"))?;
        Ok(CrmDealIntelligence {
            deal_id: deal_id.to_string(),
            research_notes,
            lead_score,
            audit_events,
        })
    }

    pub fn delete_crm_research_note(&self, note_id: &str) -> Result<CrmDealIntelligence, String> {
        let mut conn = self.lock_conn()?;
        let tx = conn
            .transaction_with_behavior(rusqlite::TransactionBehavior::Immediate)
            .map_err(|e| format!("Failed to remove research note: {e}"))?;
        let row: Option<(Option<String>, String)> = tx
            .query_row(
                "SELECT deal_id, fact_title FROM crm_research_notes WHERE id = ?1",
                params![note_id.trim()],
                |r| Ok((r.get(0)?, r.get(1)?)),
            )
            .optional()
            .map_err(|e| format!("Failed to locate research note: {e}"))?;
        let Some((Some(deal_id), title)) = row else {
            return Err("Research note not found.".into());
        };
        let now = now_unix_ms();
        let prev = read_existing_override_conn(&tx, &deal_id)?;
        tx.execute("DELETE FROM crm_research_notes WHERE id = ?1", params![note_id.trim()])
            .map_err(|e| format!("Failed to delete research note: {e}"))?;
        let lead_score = compute_and_store_lead_score_conn(&tx, &deal_id, now)?;
        record_score_audit_conn(
            &tx,
            &deal_id,
            "research_corrected",
            prev.prev_suggested,
            Some(lead_score.suggested_score),
            Some(lead_score.suggested_score),
            &format!("Removed research input: \"{title}\"."),
            "Owner",
            now,
        )?;
        let research_notes = list_research_notes_for_deal_conn(&tx, &deal_id)?;
        let audit_events = list_score_audit_events_conn(&tx, &deal_id, 40)?;
        tx.commit()
            .map_err(|e| format!("Failed to commit research removal: {e}"))?;
        Ok(CrmDealIntelligence {
            deal_id,
            research_notes,
            lead_score,
            audit_events,
        })
    }

    pub fn set_crm_deal_score_override(
        &self,
        input: &SetCrmLeadScoreOverrideInput,
    ) -> Result<CrmDealIntelligence, String> {
        let deal_id = input.deal_id.trim();
        if deal_id.is_empty() {
            return Err("Deal ID is required.".into());
        }
        if let Some(score) = input.override_score {
            if !(0..=100).contains(&score) {
                return Err("Lead score override must be between 0 and 100.".into());
            }
        }
        let reason: String = input
            .reason
            .as_deref()
            .unwrap_or("")
            .trim()
            .chars()
            .take(500)
            .collect();

        let mut conn = self.lock_conn()?;
        let tx = conn
            .transaction_with_behavior(rusqlite::TransactionBehavior::Immediate)
            .map_err(|e| format!("Failed to update score override: {e}"))?;
        let now = now_unix_ms();
        let base = compute_and_store_lead_score_conn(&tx, deal_id, now)?;
        let prev_effective = base.effective_score;

        if let Some(score) = input.override_score {
            tx.execute(
                "UPDATE crm_lead_scores
                 SET owner_override_score = ?1, owner_override_reason = ?2,
                     owner_override_at = ?3, updated_at = ?3
                 WHERE deal_id = ?4",
                params![score, reason, now, deal_id],
            )
            .map_err(|e| format!("Failed to save score override: {e}"))?;
            let audit_note = if reason.is_empty() {
                format!("Overrode suggested score ({}) to {score}.", base.suggested_score)
            } else {
                format!(
                    "Overrode suggested score ({}) to {score}: {reason}",
                    base.suggested_score
                )
            };
            record_score_audit_conn(
                &tx,
                deal_id,
                "score_overridden",
                Some(prev_effective),
                Some(score),
                Some(base.suggested_score),
                &audit_note,
                "Owner",
                now,
            )?;
        } else {
            tx.execute(
                "UPDATE crm_lead_scores
                 SET owner_override_score = NULL, owner_override_reason = '',
                     owner_override_at = NULL, updated_at = ?1
                 WHERE deal_id = ?2",
                params![now, deal_id],
            )
            .map_err(|e| format!("Failed to clear score override: {e}"))?;
            record_score_audit_conn(
                &tx,
                deal_id,
                "override_cleared",
                Some(prev_effective),
                Some(base.suggested_score),
                Some(base.suggested_score),
                "Cleared manual lead score override; using explainable suggested score.",
                "Owner",
                now,
            )?;
        }

        let lead_score = compute_and_store_lead_score_conn(&tx, deal_id, now)?;
        let research_notes = list_research_notes_for_deal_conn(&tx, deal_id)?;
        let audit_events = list_score_audit_events_conn(&tx, deal_id, 40)?;
        tx.commit()
            .map_err(|e| format!("Failed to commit score override: {e}"))?;
        Ok(CrmDealIntelligence {
            deal_id: deal_id.to_string(),
            research_notes,
            lead_score,
            audit_events,
        })
    }

    /// Build exact multi-currency forecasts and sales reports strictly using stage/manual
    /// probabilities (never lead scores), keeping actual won revenue separate, and returning
    /// every contributing deal so every headline total is 100% traceable.
    pub fn get_crm_sales_report(
        &self,
        query: &CrmSalesReportQuery,
    ) -> Result<CrmSalesReport, String> {
        let granularity = match query.granularity.as_deref().map(str::trim) {
            Some("quarter") => "quarter".to_string(),
            _ => "month".to_string(),
        };
        let currency_filter = query
            .currency
            .as_deref()
            .map(|s| s.trim().to_ascii_uppercase())
            .filter(|s| !s.is_empty());
        let owner_filter = query
            .owner_minion_id
            .as_deref()
            .map(str::trim)
            .filter(|s| !s.is_empty());

        let mut conn = self.lock_conn()?;
        let tx = conn
            .transaction_with_behavior(rusqlite::TransactionBehavior::Immediate)
            .map_err(|e| format!("Failed to start sales report query: {e}"))?;
        let now = now_unix_ms();

        // Load all stages in display order
        struct StageRow {
            id: String,
            name: String,
            default_probability: i64,
            outcome: String,
        }
        let mut stage_stmt = tx
            .prepare(
                "SELECT id, name, default_probability, outcome
                 FROM crm_stages
                 ORDER BY sort_order ASC, created_at ASC",
            )
            .map_err(|e| format!("Failed to prepare stages for report: {e}"))?;
        let stages: Vec<StageRow> = stage_stmt
            .query_map([], |r| {
                Ok(StageRow {
                    id: r.get(0)?,
                    name: r.get(1)?,
                    default_probability: r.get(2)?,
                    outcome: r.get(3)?,
                })
            })
            .map_err(|e| format!("Failed to read stages for report: {e}"))?
            .collect::<Result<_, _>>()
            .map_err(|e| e.to_string())?;
        drop(stage_stmt);

        // Load all non-archived deal IDs
        let mut deal_id_stmt = tx
            .prepare("SELECT id FROM crm_deals WHERE archived = 0 ORDER BY updated_at DESC")
            .map_err(|e| format!("Failed to list deals for report: {e}"))?;
        let deal_ids: Vec<String> = deal_id_stmt
            .query_map([], |r| r.get(0))
            .map_err(|e| format!("Failed to read deal IDs for report: {e}"))?
            .collect::<Result<_, _>>()
            .map_err(|e| e.to_string())?;
        drop(deal_id_stmt);

        let mut available_currencies_set: BTreeSet<String> = BTreeSet::new();
        let mut traceable_deals: Vec<CrmTraceableDeal> = Vec::new();
        let mut deals_by_currency: BTreeMap<String, Vec<usize>> = BTreeMap::new();

        for did in deal_ids {
            let deal = get_deal_with_conn_for_reports(&tx, &did)?;
            let cur = deal.currency.to_ascii_uppercase();
            available_currencies_set.insert(cur.clone());

            if let Some(ref req_cur) = currency_filter {
                if &cur != req_cur {
                    continue;
                }
            }
            if let Some(req_owner) = owner_filter {
                if req_owner == "__unassigned__" {
                    if deal.owner_minion_id.is_some() {
                        continue;
                    }
                } else if deal.owner_minion_id.as_deref() != Some(req_owner) {
                    continue;
                }
            }

            let score = compute_and_store_lead_score_conn(&tx, &did, now)?;
            let eff_prob = deal.effective_probability;
            let w_minor = if deal.stage_outcome == "open" {
                weighted_minor(deal.amount_minor, eff_prob)
            } else if deal.stage_outcome == "won" {
                deal.amount_minor
            } else {
                0
            };
            let (close_key, _close_label) =
                period_from_iso_date(deal.expected_close_date.as_deref(), &granularity);
            let won_period_key = if deal.stage_outcome == "won" {
                let (wk, _) = match deal.closed_at {
                    Some(ts) => period_from_timestamp(ts, &granularity),
                    None => period_from_iso_date(deal.expected_close_date.as_deref(), &granularity),
                };
                Some(wk)
            } else {
                None
            };
            let owner_name = deal
                .owner_minion_name
                .clone()
                .unwrap_or_else(|| "Unassigned".to_string());

            let idx = traceable_deals.len();
            traceable_deals.push(CrmTraceableDeal {
                id: deal.id,
                title: deal.title,
                company_id: deal.company_id,
                company_name: deal.company_name,
                primary_contact_id: deal.primary_contact_id,
                primary_contact_name: deal.primary_contact_name,
                stage_id: deal.stage_id,
                stage_name: deal.stage_name,
                stage_outcome: deal.stage_outcome,
                stage_default_probability: deal.stage_default_probability,
                manual_probability: deal.manual_probability,
                effective_stage_probability: eff_prob,
                amount_minor: deal.amount_minor,
                weighted_minor: w_minor,
                currency: cur.clone(),
                expected_close_date: deal.expected_close_date,
                close_period_key: close_key,
                closed_at: deal.closed_at,
                won_period_key,
                close_reason: deal.close_reason,
                owner_minion_id: deal.owner_minion_id,
                owner_name,
                owner_archived: deal.owner_minion_archived,
                suggested_score: score.suggested_score,
                effective_lead_score: score.effective_score,
                is_score_overridden: score.is_overridden,
            });
            deals_by_currency.entry(cur).or_default().push(idx);
        }

        let mut currency_reports: Vec<CrmCurrencyReport> = Vec::new();
        for (cur, indices) in deals_by_currency {
            let mut open_deal_count = 0i64;
            let mut open_gross_minor = 0i64;
            let mut open_weighted_minor = 0i64;
            let mut won_deal_count = 0i64;
            let mut won_total_minor = 0i64;
            let mut lost_deal_count = 0i64;
            let mut lost_total_minor = 0i64;
            let mut won_deal_ids: Vec<String> = Vec::new();
            let mut lost_deal_ids: Vec<String> = Vec::new();

            let mut stage_buckets: HashMap<String, (i64, i64, i64, Vec<String>)> = HashMap::new();
            let mut period_buckets: BTreeMap<String, (String, i64, i64, i64, Vec<String>)> =
                BTreeMap::new();
            let mut won_buckets: BTreeMap<String, (String, i64, i64, Vec<String>)> =
                BTreeMap::new();
            let mut bot_buckets: BTreeMap<String, CrmBotReportRow> = BTreeMap::new();

            for idx in indices {
                let d = &traceable_deals[idx];
                let owner_key = match (&d.owner_minion_id, d.owner_archived) {
                    (Some(mid), _) => format!("minion:{mid}"),
                    (None, true) => format!("archived:{}", d.owner_name.to_lowercase()),
                    (None, false) => "unassigned".to_string(),
                };
                let bot_row = bot_buckets
                    .entry(owner_key.clone())
                    .or_insert_with(|| CrmBotReportRow {
                        owner_key,
                        owner_minion_id: d.owner_minion_id.clone(),
                        owner_name: d.owner_name.clone(),
                        owner_role_name: None,
                        owner_archived: d.owner_archived,
                        open_count: 0,
                        open_gross_minor: 0,
                        open_weighted_minor: 0,
                        won_count: 0,
                        won_minor: 0,
                        lost_count: 0,
                        lost_minor: 0,
                        open_deal_ids: Vec::new(),
                        won_deal_ids: Vec::new(),
                    });

                match d.stage_outcome.as_str() {
                    "open" => {
                        open_deal_count += 1;
                        open_gross_minor += d.amount_minor;
                        open_weighted_minor += d.weighted_minor;

                        let sb = stage_buckets.entry(d.stage_id.clone()).or_default();
                        sb.0 += 1;
                        sb.1 += d.amount_minor;
                        sb.2 += d.weighted_minor;
                        sb.3.push(d.id.clone());

                        let (pk, plabel) =
                            period_from_iso_date(d.expected_close_date.as_deref(), &granularity);
                        let pb = period_buckets
                            .entry(pk)
                            .or_insert_with(|| (plabel, 0, 0, 0, Vec::new()));
                        pb.1 += 1;
                        pb.2 += d.amount_minor;
                        pb.3 += d.weighted_minor;
                        pb.4.push(d.id.clone());

                        bot_row.open_count += 1;
                        bot_row.open_gross_minor += d.amount_minor;
                        bot_row.open_weighted_minor += d.weighted_minor;
                        bot_row.open_deal_ids.push(d.id.clone());
                    }
                    "won" => {
                        won_deal_count += 1;
                        won_total_minor += d.amount_minor;
                        won_deal_ids.push(d.id.clone());

                        let (wk, wlabel) = match d.closed_at {
                            Some(ts) => period_from_timestamp(ts, &granularity),
                            None => period_from_iso_date(
                                d.expected_close_date.as_deref(),
                                &granularity,
                            ),
                        };
                        let wb = won_buckets
                            .entry(wk)
                            .or_insert_with(|| (wlabel, 0, 0, Vec::new()));
                        wb.1 += 1;
                        wb.2 += d.amount_minor;
                        wb.3.push(d.id.clone());

                        bot_row.won_count += 1;
                        bot_row.won_minor += d.amount_minor;
                        bot_row.won_deal_ids.push(d.id.clone());
                    }
                    _ => {
                        lost_deal_count += 1;
                        lost_total_minor += d.amount_minor;
                        lost_deal_ids.push(d.id.clone());

                        bot_row.lost_count += 1;
                        bot_row.lost_minor += d.amount_minor;
                    }
                }
            }

            let stage_rows: Vec<CrmStageReportRow> = stages
                .iter()
                .filter(|s| s.outcome == "open")
                .map(|s| {
                    let (cnt, gross, weighted, ids) =
                        stage_buckets.remove(&s.id).unwrap_or_default();
                    CrmStageReportRow {
                        stage_id: s.id.clone(),
                        stage_name: s.name.clone(),
                        default_probability: s.default_probability,
                        deal_count: cnt,
                        gross_minor: gross,
                        weighted_minor: weighted,
                        deal_ids: ids,
                    }
                })
                .collect();

            let mut close_periods: Vec<CrmPeriodForecastRow> = Vec::new();
            let mut unscheduled_row: Option<CrmPeriodForecastRow> = None;
            for (pk, (plabel, cnt, gross, weighted, ids)) in period_buckets {
                let row = CrmPeriodForecastRow {
                    period_key: pk.clone(),
                    period_label: plabel,
                    deal_count: cnt,
                    gross_minor: gross,
                    weighted_minor: weighted,
                    deal_ids: ids,
                };
                if pk == "unscheduled" {
                    unscheduled_row = Some(row);
                } else {
                    close_periods.push(row);
                }
            }
            if let Some(u) = unscheduled_row {
                close_periods.push(u);
            }

            let won_periods: Vec<CrmWonPeriodRow> = won_buckets
                .into_iter()
                .map(|(wk, (wlabel, cnt, won_m, ids))| CrmWonPeriodRow {
                    period_key: wk,
                    period_label: wlabel,
                    deal_count: cnt,
                    won_minor: won_m,
                    deal_ids: ids,
                })
                .collect();

            let mut bots: Vec<CrmBotReportRow> = bot_buckets.into_values().collect();
            bots.sort_by(|a, b| {
                b.open_weighted_minor
                    .cmp(&a.open_weighted_minor)
                    .then_with(|| b.won_minor.cmp(&a.won_minor))
                    .then_with(|| a.owner_name.cmp(&b.owner_name))
            });

            let closed_total = won_deal_count + lost_deal_count;
            let win_rate_percent = if closed_total > 0 {
                Some((won_deal_count * 100 + closed_total / 2) / closed_total)
            } else {
                None
            };

            currency_reports.push(CrmCurrencyReport {
                currency: cur,
                open_deal_count,
                open_gross_minor,
                open_weighted_minor,
                won_deal_count,
                won_total_minor,
                lost_deal_count,
                lost_total_minor,
                win_rate_percent,
                stages: stage_rows,
                close_periods,
                won_periods,
                won_deal_ids,
                lost_deal_ids,
                bots,
            });
        }

        currency_reports.sort_by(|a, b| {
            (b.open_gross_minor + b.won_total_minor)
                .cmp(&(a.open_gross_minor + a.won_total_minor))
                .then_with(|| {
                    (b.open_deal_count + b.won_deal_count)
                        .cmp(&(a.open_deal_count + a.won_deal_count))
                })
                .then_with(|| a.currency.cmp(&b.currency))
        });

        tx.commit()
            .map_err(|e| format!("Failed to commit sales report transaction: {e}"))?;

        Ok(CrmSalesReport {
            granularity,
            generated_at: now,
            available_currencies: available_currencies_set.into_iter().collect(),
            currencies: currency_reports,
            deals: traceable_deals,
        })
    }

    /// Read-only MCP tool helper enforcing live B.10 Library ACL redaction on research notes!
    pub fn get_deal_research_and_score_for_minion(
        &self,
        minion_id: &str,
        deal_id: &str,
    ) -> Result<JsonValue, String> {
        let intel = self.get_crm_deal_intelligence(deal_id)?;
        let conn = self.lock_conn()?;
        let mut visible_notes = Vec::new();
        let mut redacted_count = 0usize;
        for note in intel.research_notes {
            if note.source_kind == "library_file" {
                if let Some(ref item_id) = note.source_ref {
                    let dec = check_library_access_for_minion_with_conn(
                        &conn, minion_id, item_id, "read", None, None, None, false,
                    )?;
                    if !dec.permitted {
                        redacted_count += 1;
                        continue;
                    }
                }
            }
            visible_notes.push(note);
        }
        Ok(json!({
            "dealId": intel.deal_id,
            "leadScore": intel.lead_score,
            "researchNotes": visible_notes,
            "redactedLibraryNoteCount": redacted_count,
        }))
    }

    /// Read-only MCP tool helper returning exact per-currency pipeline & won revenue summary.
    pub fn get_sales_report_for_minion(
        &self,
        granularity: Option<&str>,
        currency: Option<&str>,
    ) -> Result<JsonValue, String> {
        let report = self.get_crm_sales_report(&CrmSalesReportQuery {
            granularity: granularity.map(str::to_string),
            currency: currency.map(str::to_string),
            owner_minion_id: None,
        })?;
        Ok(serde_json::to_value(&report).unwrap_or_else(|_| json!({})))
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::crm::{
        AddCrmNoteInput, LinkCrmFileInput, SaveCrmCompanyInput, SaveCrmContactInput,
        SaveCrmDealInput,
    };
    use crate::library::{upload_library_file_impl, SetLibraryAccessInput, UploadLibraryFileInput};
    use crate::workspace::WorkspaceRoot;

    #[test]
    fn b15_research_sources_correction_override_separation_acl_and_exact_multicurrency_traceability()
    {
        let dir = tempfile::tempdir().unwrap();
        let db = Database::open(&dir.path().join("mbots.db")).unwrap();
        let ws = WorkspaceRoot::new(dir.path().join("bots")).unwrap();

        let sales = db
            .hire_transaction(|tx| {
                tx.insert_minion("Bramble", "sales", "bramble", "sky", "bramble", 1, None, None, None)
            })
            .unwrap();
        let cfo = db
            .hire_transaction(|tx| {
                tx.insert_minion("Mochi", "cfo", "mochi", "lilac", "mochi", 1, None, None, None)
            })
            .unwrap();

        // Sales-only Library document (must be redacted from Mochi via MCP!)
        let sheet = upload_library_file_impl(
            &db,
            &ws,
            UploadLibraryFileInput {
                filename: "northstar-price-sheet.csv".into(),
                title: Some("Northstar Price Sheet".into()),
                folder_id: None,
                source_path: None,
                content_base64: Some(crate::cdp::base64_encode(b"Tier,Price\nEnterprise,$1050\n")),
            },
        )
        .unwrap();
        db.set_library_item_access(&SetLibraryAccessInput {
            item_id: sheet.id.clone(),
            knowledge_scope: "selected".into(),
            role_ids: vec!["sales".into()],
            minion_ids: vec![],
            requires_isolation: Some(true),
        })
        .unwrap();

        let co = db
            .save_crm_company(&SaveCrmCompanyInput {
                id: None,
                name: "Northstar Studio".into(),
                domain: Some("northstar.studio".into()),
                industry: Some("Design Systems".into()),
                website: None,
                phone: None,
                location: Some("San Francisco".into()),
                summary: Some("Expanding to 50 seats".into()),
                owner_minion_id: Some(sales.id.clone()),
                allow_duplicate: None,
            })
            .unwrap();
        let sarah = db
            .save_crm_contact(&SaveCrmContactInput {
                id: None,
                company_id: Some(co.id.clone()),
                full_name: "Sarah Chen".into(),
                job_title: Some("Founder".into()),
                email: Some("sarah@northstar.studio".into()),
                phone: None,
                preferred_channel: Some("email".into()),
                consent_status: Some("opted_in".into()),
                notes_summary: None,
                owner_minion_id: Some(sales.id.clone()),
            })
            .unwrap();

        // 1. Create open USD deal ($36,500, manual stage prob 65%), open USD deal ($10,000, Lead 10%),
        //    open EUR deal (€8,500, Qualified 25%), and Won USD deal ($12,000) + Lost USD deal ($5,000)
        let deal_usd_1 = db
            .save_crm_deal(&SaveCrmDealInput {
                id: None,
                title: "Northstar 50-Seat Expansion".into(),
                company_id: Some(co.id.clone()),
                primary_contact_id: Some(sarah.id.clone()),
                stage_id: Some("stage-proposal".into()),
                amount_minor: Some(3_650_000),
                currency: Some("USD".into()),
                manual_probability: Some(65),
                clear_manual_probability: false,
                expected_close_date: Some("2027-03-31".into()),
                close_reason: None,
                owner_minion_id: Some(sales.id.clone()),
                next_step: Some("Confirm 50-seat order form".into()),
                summary: None,
            })
            .unwrap();
        let deal_usd_2 = db
            .save_crm_deal(&SaveCrmDealInput {
                id: None,
                title: "Northstar Training Pack".into(),
                company_id: Some(co.id.clone()),
                primary_contact_id: Some(sarah.id.clone()),
                stage_id: Some("stage-lead".into()),
                amount_minor: Some(1_000_000),
                currency: Some("USD".into()),
                manual_probability: None,
                clear_manual_probability: false,
                expected_close_date: None, // Unscheduled bucket!
                close_reason: None,
                owner_minion_id: Some(sales.id.clone()),
                next_step: None,
                summary: None,
            })
            .unwrap();
        let deal_eur = db
            .save_crm_deal(&SaveCrmDealInput {
                id: None,
                title: "Helios EU Pilot".into(),
                company_id: Some(co.id.clone()),
                primary_contact_id: Some(sarah.id.clone()),
                stage_id: Some("stage-qualified".into()),
                amount_minor: Some(850_000),
                currency: Some("EUR".into()),
                manual_probability: None,
                clear_manual_probability: false,
                expected_close_date: Some("2027-04-15".into()),
                close_reason: None,
                owner_minion_id: Some(cfo.id.clone()),
                next_step: None,
                summary: None,
            })
            .unwrap();
        let deal_won = db
            .save_crm_deal(&SaveCrmDealInput {
                id: None,
                title: "Northstar Pilot Onboarding".into(),
                company_id: Some(co.id.clone()),
                primary_contact_id: Some(sarah.id.clone()),
                stage_id: Some("stage-won".into()),
                amount_minor: Some(1_200_000),
                currency: Some("USD".into()),
                manual_probability: None,
                clear_manual_probability: false,
                expected_close_date: Some("2027-01-15".into()),
                close_reason: Some("Signed pilot".into()),
                owner_minion_id: Some(sales.id.clone()),
                next_step: None,
                summary: None,
            })
            .unwrap();
        let _deal_lost = db
            .save_crm_deal(&SaveCrmDealInput {
                id: None,
                title: "Legacy Migration Add-on".into(),
                company_id: Some(co.id.clone()),
                primary_contact_id: None,
                stage_id: Some("stage-lost".into()),
                amount_minor: Some(500_000),
                currency: Some("USD".into()),
                manual_probability: None,
                clear_manual_probability: false,
                expected_close_date: Some("2027-01-20".into()),
                close_reason: Some("Deferred".into()),
                owner_minion_id: Some(sales.id.clone()),
                next_step: None,
                summary: None,
            })
            .unwrap();

        // Link Sales-only Library price sheet + risk note to deal_usd_1
        db.link_crm_file(&LinkCrmFileInput {
            company_id: Some(co.id.clone()),
            contact_id: Some(sarah.id.clone()),
            deal_id: Some(deal_usd_1.id.clone()),
            library_item_id: sheet.id.clone(),
            note: Some("Quoted 50-seat volume pricing".into()),
        })
        .unwrap();
        db.add_crm_note(&AddCrmNoteInput {
            company_id: Some(co.id.clone()),
            contact_id: Some(sarah.id.clone()),
            deal_id: Some(deal_usd_1.id.clone()),
            kind: Some("call".into()),
            title: "Budget timing delay risk".into(),
            body: "Procurement review might slip into Q2.".into(),
            occurred_at: None,
        })
        .unwrap();

        // 2. Refresh local source-backed research -> inspect sources & risk penalty!
        let intel = db.refresh_crm_deal_research(&deal_usd_1.id).unwrap();
        assert!(intel.research_notes.len() >= 3);
        let risk_note = intel
            .research_notes
            .iter()
            .find(|n| n.category == "risk")
            .expect("Expected synthesized risk input");
        let score_with_risk = intel.lead_score.suggested_score;

        // 3. Correct the risk input into a high-confidence owner-verified budget signal -> suggested score MUST rise!
        let corrected = db
            .save_crm_research_note(&SaveCrmResearchNoteInput {
                id: Some(risk_note.id.clone()),
                deal_id: deal_usd_1.id.clone(),
                category: Some("budget_signal".into()),
                fact_title: "Q1 budget confirmed by CFO".into(),
                fact_summary: Some("Procurement signed off on 50-seat budget for March close.".into()),
                confidence: Some("high".into()),
                source_kind: Some("crm_activity".into()),
                source_label: Some("CRM Call · CFO confirmation".into()),
                source_ref: risk_note.source_ref.clone(),
                source_version_number: None,
                verified_by_owner: Some(true),
                correction_note: Some("Procurement cleared — converted risk to confirmed budget.".into()),
            })
            .unwrap();
        assert!(
            corrected.lead_score.suggested_score > score_with_risk,
            "Correcting risk into verified budget signal must increase suggested score ({} -> {})",
            score_with_risk,
            corrected.lead_score.suggested_score
        );
        assert!(corrected
            .audit_events
            .iter()
            .any(|e| e.event_kind == "research_corrected"));

        // 4. Override suggested score to 92 while keeping manual stage probability strictly at 65%!
        let overridden = db
            .set_crm_deal_score_override(&SetCrmLeadScoreOverrideInput {
                deal_id: deal_usd_1.id.clone(),
                override_score: Some(92),
                reason: Some("Founder verbally committed during executive call.".into()),
            })
            .unwrap();
        assert!(overridden.lead_score.is_overridden);
        assert_eq!(overridden.lead_score.effective_score, 92);
        assert_eq!(
            overridden.lead_score.suggested_score,
            corrected.lead_score.suggested_score
        );
        let deal_after = db.get_crm_deal_detail(&deal_usd_1.id).unwrap();
        assert_eq!(deal_after.deal.manual_probability, Some(65));
        assert_eq!(deal_after.deal.effective_probability, 65);

        // 5. Verify live B.10 Library ACL redaction in MCP helper!
        let bramble_mcp = db
            .get_deal_research_and_score_for_minion(&sales.id, &deal_usd_1.id)
            .unwrap();
        assert_eq!(bramble_mcp["redactedLibraryNoteCount"], 0);
        let mochi_mcp = db
            .get_deal_research_and_score_for_minion(&cfo.id, &deal_usd_1.id)
            .unwrap();
        assert_eq!(mochi_mcp["redactedLibraryNoteCount"], 1);
        assert!(!mochi_mcp["researchNotes"]
            .to_string()
            .contains("Northstar Price Sheet"));

        // 6. Verify exact multi-currency forecasts, stage totals, won separation & deal traceability!
        let report = db
            .get_crm_sales_report(&CrmSalesReportQuery {
                granularity: Some("month".into()),
                currency: None,
                owner_minion_id: None,
            })
            .unwrap();
        assert_eq!(report.available_currencies, vec!["EUR", "USD"]);
        assert_eq!(report.currencies.len(), 2);

        let usd = report.currencies.iter().find(|c| c.currency == "USD").unwrap();
        let eur = report.currencies.iter().find(|c| c.currency == "EUR").unwrap();

        // USD open: $36,500 * 65% = $23,725 (2_372_500) + $10,000 * 10% = $1,000 (100_000) -> gross 4_650_000, weighted 2_472_500!
        // Notice: weighted pipeline uses 65% stage prob, NOT 92 lead score!
        assert_eq!(usd.open_deal_count, 2);
        assert_eq!(usd.open_gross_minor, 4_650_000);
        assert_eq!(usd.open_weighted_minor, 2_472_500);
        // Actual wins strictly separate: $12,000 (1_200_000); win rate 1 won / (1 won + 1 lost) = 50%
        assert_eq!(usd.won_deal_count, 1);
        assert_eq!(usd.won_total_minor, 1_200_000);
        assert_eq!(usd.lost_deal_count, 1);
        assert_eq!(usd.lost_total_minor, 500_000);
        assert_eq!(usd.win_rate_percent, Some(50));
        assert_eq!(usd.won_deal_ids, vec![deal_won.id.clone()]);

        // Stage sums & period sums equal open totals identically!
        assert_eq!(usd.stages.iter().map(|s| s.gross_minor).sum::<i64>(), usd.open_gross_minor);
        assert_eq!(usd.stages.iter().map(|s| s.weighted_minor).sum::<i64>(), usd.open_weighted_minor);
        assert_eq!(usd.close_periods.iter().map(|p| p.gross_minor).sum::<i64>(), usd.open_gross_minor);
        assert_eq!(usd.close_periods.iter().map(|p| p.weighted_minor).sum::<i64>(), usd.open_weighted_minor);
        assert!(usd.close_periods.iter().any(|p| p.period_key == "2027-03" && p.deal_ids == vec![deal_usd_1.id.clone()]));
        assert!(usd.close_periods.iter().any(|p| p.period_key == "unscheduled" && p.deal_ids == vec![deal_usd_2.id.clone()]));

        // EUR kept strictly separate: €8,500 * 25% = €2,125 (212_500)
        assert_eq!(eur.open_deal_count, 1);
        assert_eq!(eur.open_gross_minor, 850_000);
        assert_eq!(eur.open_weighted_minor, 212_500);
        assert_eq!(eur.won_total_minor, 0);
        assert_eq!(eur.win_rate_percent, None);
        assert!(eur.close_periods[0].deal_ids == vec![deal_eur.id.clone()]);

        // Quarterly granularity collapses 2027-03 -> 2027-Q1 cleanly
        let q_report = db
            .get_crm_sales_report(&CrmSalesReportQuery {
                granularity: Some("quarter".into()),
                currency: Some("USD".into()),
                owner_minion_id: None,
            })
            .unwrap();
        assert_eq!(q_report.currencies.len(), 1);
        assert!(q_report.currencies[0]
            .close_periods
            .iter()
            .any(|p| p.period_key == "2027-Q1" && p.weighted_minor == 2_372_500));
    }
}
