use crate::crm::CrmListPage;
use crate::db::{generate_id, now_unix_ms, Database};
use crate::library::check_library_access_for_minion_with_conn;
use crate::usage::sha256_hex;
use rusqlite::{params, types::Value, Connection, OptionalExtension};
use serde::{Deserialize, Serialize};
use serde_json::{json, Value as JsonValue};

pub const VALID_FOLLOWUP_STATUSES: &[&str] = &[
    "scheduled",
    "pending_approval",
    "rejected",
    "approved",
    "delivered",
    "stopped",
    "failed",
];

pub const VALID_FOLLOWUP_CHANNELS: &[&str] = &["test_inbox", "connected_app"];

pub fn format_followup_occurrence_key(followup_id: &str) -> String {
    format!("followup:{followup_id}")
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct StoredFollowupAttachment {
    pub library_item_id: String,
    pub title_snapshot: String,
    pub filename_snapshot: String,
    pub version_number: i64,
    pub sha256: String,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct CrmFollowupAttachment {
    pub library_item_id: String,
    pub title_snapshot: String,
    pub filename_snapshot: String,
    pub version_number: i64,
    pub sha256: String,
    pub current_version: Option<i64>,
    pub is_stale: bool,
    pub missing_on_disk: bool,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct CrmFollowup {
    pub id: String,
    pub occurrence_key: String,
    pub deal_id: Option<String>,
    pub deal_title: Option<String>,
    pub deal_stage_outcome: Option<String>,
    pub deal_archived: bool,
    pub company_id: Option<String>,
    pub company_name: Option<String>,
    pub contact_id: Option<String>,
    pub contact_name: Option<String>,
    pub contact_email: Option<String>,
    pub contact_consent_status: Option<String>,
    pub minion_id: Option<String>,
    pub minion_name: Option<String>,
    pub minion_role_name: Option<String>,
    pub minion_character_id: Option<String>,
    pub minion_palette_id: Option<String>,
    pub minion_archived: bool,
    pub due_at: i64,
    pub status: String,
    pub channel_kind: String,
    pub app_id: Option<String>,
    pub app_name: String,
    pub recipient_name: String,
    pub recipient_email: String,
    pub recipient_email_drifted: bool,
    pub subject: String,
    pub body: String,
    pub attachments: Vec<CrmFollowupAttachment>,
    pub has_stale_attachments: bool,
    pub draft_revision: i64,
    pub draft_hash: String,
    pub approved_revision: Option<i64>,
    pub approved_hash: Option<String>,
    pub approved_at: Option<i64>,
    pub stopped_reason: String,
    pub stopped_at: Option<i64>,
    pub delivered_at: Option<i64>,
    pub last_error: Option<String>,
    pub decision_count: i64,
    pub delivery_count: i64,
    pub created_at: i64,
    pub updated_at: i64,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct CrmFollowupDecision {
    pub id: String,
    pub followup_id: String,
    pub draft_revision: i64,
    pub draft_hash: String,
    pub decision: String, // "approved" | "rejected" | "invalidated" | "stopped"
    pub note: String,
    pub decided_by: String,
    pub decided_at: i64,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct CrmFollowupDelivery {
    pub id: String,
    pub followup_id: String,
    pub draft_revision: i64,
    pub draft_hash: String,
    pub channel_kind: String,
    pub app_id: Option<String>,
    pub app_name_snapshot: String,
    pub recipient_name: String,
    pub recipient_email: String,
    pub subject: String,
    pub body: String,
    pub attachments: Vec<StoredFollowupAttachment>,
    pub consent_snapshot: String,
    pub status: String, // "delivered" | "failed"
    pub delivery_ref: String,
    pub error_message: Option<String>,
    pub delivered_at: i64,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct CrmFollowupDetail {
    pub followup: CrmFollowup,
    pub decisions: Vec<CrmFollowupDecision>,
    pub deliveries: Vec<CrmFollowupDelivery>,
}

#[derive(Debug, Clone, Default, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct CrmFollowupQuery {
    pub deal_id: Option<String>,
    pub contact_id: Option<String>,
    pub company_id: Option<String>,
    pub status: Option<String>,
    pub include_terminal: Option<bool>,
    pub limit: Option<i64>,
    pub offset: Option<i64>,
}

#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct SaveCrmFollowupInput {
    pub id: Option<String>,
    pub deal_id: Option<String>,
    pub company_id: Option<String>,
    pub contact_id: Option<String>,
    pub minion_id: Option<String>,
    pub due_at: i64,
    pub channel_kind: Option<String>, // "test_inbox" | "connected_app"
    pub app_id: Option<String>,
    pub recipient_name: Option<String>,
    pub recipient_email: String,
    pub subject: String,
    pub body: String,
    #[serde(default)]
    pub attachment_item_ids: Vec<String>,
    #[serde(default)]
    pub mark_ready_for_review: bool,
}

#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct RescheduleCrmFollowupInput {
    pub followup_id: String,
    pub due_at: i64,
}

#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct DecideCrmFollowupInput {
    pub followup_id: String,
    pub action: String, // "reject" | "approve" | "approve_and_send"
    pub expected_draft_hash: Option<String>,
    pub note: Option<String>,
}

fn opt_trimmed(raw: Option<&str>, max_chars: usize) -> Option<String> {
    let s = raw?.trim();
    if s.is_empty() {
        return None;
    }
    Some(s.chars().take(max_chars).collect())
}

pub fn compute_followup_draft_hash(
    channel_kind: &str,
    app_id: Option<&str>,
    recipient_name: &str,
    recipient_email: &str,
    subject: &str,
    body: &str,
    attachments: &[StoredFollowupAttachment],
) -> String {
    let mut att_canonical: Vec<JsonValue> = attachments
        .iter()
        .map(|a| {
            json!({
                "id": a.library_item_id,
                "v": a.version_number,
                "sha": a.sha256,
            })
        })
        .collect();
    att_canonical.sort_by_key(|a| a.to_string());
    let canonical = json!({
        "channel": channel_kind,
        "appId": app_id.unwrap_or(""),
        "recipientName": recipient_name.trim(),
        "recipientEmail": recipient_email.trim().to_ascii_lowercase(),
        "subject": subject.trim(),
        "body": body.trim(),
        "attachments": att_canonical,
    })
    .to_string();
    sha256_hex(canonical.as_bytes())
}

const FOLLOWUP_SELECT_SQL: &str = "
    SELECT
        f.id,
        f.occurrence_key,
        f.deal_id,
        d.title,
        ds.outcome,
        COALESCE(d.archived, 0),
        f.company_id,
        co.name,
        f.contact_id,
        ct.full_name,
        ct.email,
        ct.consent_status,
        f.minion_id,
        m.name,
        r.name,
        m.character_id,
        m.palette_id,
        f.minion_name_snapshot,
        f.minion_role_snapshot,
        f.due_at,
        f.status,
        f.channel_kind,
        f.app_id,
        ca.name,
        f.recipient_name,
        f.recipient_email,
        f.subject,
        f.body,
        f.attachments_json,
        f.draft_revision,
        f.draft_hash,
        f.approved_revision,
        f.approved_hash,
        f.approved_at,
        f.stopped_reason,
        f.stopped_at,
        f.delivered_at,
        f.last_error,
        (SELECT COUNT(*) FROM crm_followup_decisions dec WHERE dec.followup_id = f.id) AS decision_count,
        (SELECT COUNT(*) FROM crm_followup_deliveries del WHERE del.followup_id = f.id AND del.status = 'delivered') AS delivery_count,
        f.created_at,
        f.updated_at
    FROM crm_followups f
    LEFT JOIN crm_deals d ON d.id = f.deal_id
    LEFT JOIN crm_stages ds ON ds.id = d.stage_id
    LEFT JOIN crm_companies co ON co.id = f.company_id
    LEFT JOIN crm_contacts ct ON ct.id = f.contact_id
    LEFT JOIN minions m ON m.id = f.minion_id
    LEFT JOIN roles r ON r.id = m.role_id
    LEFT JOIN connected_apps ca ON ca.id = f.app_id
";

fn hydrate_attachments(
    conn: &Connection,
    attachments_json: &str,
) -> (Vec<CrmFollowupAttachment>, bool) {
    let stored: Vec<StoredFollowupAttachment> =
        serde_json::from_str(attachments_json).unwrap_or_default();
    let mut out = Vec::with_capacity(stored.len());
    let mut has_stale = false;
    for a in stored {
        let live: Option<(i64, i64)> = conn
            .query_row(
                "SELECT current_version, missing_on_disk FROM library_items WHERE id = ?1",
                params![a.library_item_id],
                |r| Ok((r.get(0)?, r.get(1)?)),
            )
            .optional()
            .unwrap_or(None);
        let (current_version, missing_on_disk, is_stale) = match live {
            Some((cur_ver, missing)) => {
                let is_missing = missing != 0;
                let stale = cur_ver != a.version_number || is_missing;
                (Some(cur_ver), is_missing, stale)
            }
            None => (None, true, true),
        };
        if is_stale {
            has_stale = true;
        }
        out.push(CrmFollowupAttachment {
            library_item_id: a.library_item_id,
            title_snapshot: a.title_snapshot,
            filename_snapshot: a.filename_snapshot,
            version_number: a.version_number,
            sha256: a.sha256,
            current_version,
            is_stale,
            missing_on_disk,
        });
    }
    (out, has_stale)
}

fn map_followup_row(conn: &Connection, row: &rusqlite::Row<'_>) -> rusqlite::Result<CrmFollowup> {
    let contact_email: Option<String> = row.get(10)?;
    let minion_id: Option<String> = row.get(12)?;
    let live_minion_name: Option<String> = row.get(13)?;
    let live_minion_role: Option<String> = row.get(14)?;
    let live_minion_char: Option<String> = row.get(15)?;
    let live_minion_palette: Option<String> = row.get(16)?;
    let snap_minion_name: Option<String> = row.get(17)?;
    let snap_minion_role: Option<String> = row.get(18)?;
    let channel_kind: String = row.get(21)?;
    let app_name_opt: Option<String> = row.get(23)?;
    let recipient_email: String = row.get(25)?;
    let attachments_json: String = row.get(28)?;

    let (attachments, has_stale_attachments) = hydrate_attachments(conn, &attachments_json);
    let minion_archived = minion_id.is_none()
        && snap_minion_name
            .as_deref()
            .is_some_and(|s| !s.trim().is_empty());

    let recipient_email_drifted = contact_email
        .as_deref()
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .is_some_and(|live_em| {
            !recipient_email.trim().is_empty()
                && !live_em.eq_ignore_ascii_case(recipient_email.trim())
        });

    let app_name = if channel_kind == "test_inbox" {
        "Local Test Inbox".to_string()
    } else {
        app_name_opt.unwrap_or_else(|| "Connected App".to_string())
    };

    Ok(CrmFollowup {
        id: row.get(0)?,
        occurrence_key: row.get(1)?,
        deal_id: row.get(2)?,
        deal_title: row.get(3)?,
        deal_stage_outcome: row.get(4)?,
        deal_archived: row.get::<_, i64>(5)? != 0,
        company_id: row.get(6)?,
        company_name: row.get(7)?,
        contact_id: row.get(8)?,
        contact_name: row.get(9)?,
        contact_email,
        contact_consent_status: row.get(11)?,
        minion_id,
        minion_name: live_minion_name.or(snap_minion_name),
        minion_role_name: live_minion_role.or(snap_minion_role),
        minion_character_id: live_minion_char,
        minion_palette_id: live_minion_palette,
        minion_archived,
        due_at: row.get(19)?,
        status: row.get(20)?,
        channel_kind,
        app_id: row.get(22)?,
        app_name,
        recipient_name: row.get(24)?,
        recipient_email,
        recipient_email_drifted,
        subject: row.get(26)?,
        body: row.get(27)?,
        attachments,
        has_stale_attachments,
        draft_revision: row.get(29)?,
        draft_hash: row.get(30)?,
        approved_revision: row.get(31)?,
        approved_hash: row.get(32)?,
        approved_at: row.get(33)?,
        stopped_reason: row.get(34)?,
        stopped_at: row.get(35)?,
        delivered_at: row.get(36)?,
        last_error: row.get(37)?,
        decision_count: row.get(38)?,
        delivery_count: row.get(39)?,
        created_at: row.get(40)?,
        updated_at: row.get(41)?,
    })
}

fn get_followup_with_conn(conn: &Connection, id: &str) -> Result<CrmFollowup, String> {
    let sql = format!("{FOLLOWUP_SELECT_SQL} WHERE f.id = ?1");
    conn.query_row(&sql, params![id], |r| map_followup_row(conn, r))
        .optional()
        .map_err(|e| format!("Failed to load follow-up: {e}"))?
        .ok_or_else(|| "Follow-up not found.".to_string())
}

fn list_decisions_with_conn(
    conn: &Connection,
    followup_id: &str,
) -> Result<Vec<CrmFollowupDecision>, String> {
    let mut stmt = conn
        .prepare(
            "SELECT id, followup_id, draft_revision, draft_hash, decision, note, decided_by, decided_at
             FROM crm_followup_decisions
             WHERE followup_id = ?1
             ORDER BY decided_at DESC, rowid DESC",
        )
        .map_err(|e| format!("Failed to query follow-up decisions: {e}"))?;
    let rows = stmt
        .query_map(params![followup_id], |r| {
            Ok(CrmFollowupDecision {
                id: r.get(0)?,
                followup_id: r.get(1)?,
                draft_revision: r.get(2)?,
                draft_hash: r.get(3)?,
                decision: r.get(4)?,
                note: r.get(5)?,
                decided_by: r.get(6)?,
                decided_at: r.get(7)?,
            })
        })
        .map_err(|e| format!("Failed to read follow-up decisions: {e}"))?
        .collect::<Result<Vec<_>, _>>()
        .map_err(|e| e.to_string())?;
    Ok(rows)
}

fn list_deliveries_with_conn(
    conn: &Connection,
    followup_id: Option<&str>,
    channel_kind: Option<&str>,
    limit: i64,
) -> Result<Vec<CrmFollowupDelivery>, String> {
    let mut where_parts: Vec<String> = Vec::new();
    let mut bind: Vec<Value> = Vec::new();
    if let Some(fid) = followup_id {
        let p = bind.len() + 1;
        where_parts.push(format!("followup_id = ?{p}"));
        bind.push(Value::Text(fid.to_string()));
    }
    if let Some(ck) = channel_kind {
        let p = bind.len() + 1;
        where_parts.push(format!("channel_kind = ?{p}"));
        bind.push(Value::Text(ck.to_string()));
    }
    let where_sql = if where_parts.is_empty() {
        String::new()
    } else {
        format!("WHERE {}", where_parts.join(" AND "))
    };
    let lim_p = bind.len() + 1;
    bind.push(Value::Integer(limit.clamp(1, 200)));
    let sql = format!(
        "SELECT id, followup_id, draft_revision, draft_hash, channel_kind, app_id,
                app_name_snapshot, recipient_name, recipient_email, subject, body,
                attachments_json, consent_snapshot, status, delivery_ref, error_message, delivered_at
         FROM crm_followup_deliveries
         {where_sql}
         ORDER BY delivered_at DESC, rowid DESC
         LIMIT ?{lim_p}"
    );
    let mut stmt = conn
        .prepare(&sql)
        .map_err(|e| format!("Failed to prepare deliveries query: {e}"))?;
    let rows = stmt
        .query_map(rusqlite::params_from_iter(bind.iter()), |r| {
            let att_json: String = r.get(11)?;
            let attachments: Vec<StoredFollowupAttachment> =
                serde_json::from_str(&att_json).unwrap_or_default();
            Ok(CrmFollowupDelivery {
                id: r.get(0)?,
                followup_id: r.get(1)?,
                draft_revision: r.get(2)?,
                draft_hash: r.get(3)?,
                channel_kind: r.get(4)?,
                app_id: r.get(5)?,
                app_name_snapshot: r.get(6)?,
                recipient_name: r.get(7)?,
                recipient_email: r.get(8)?,
                subject: r.get(9)?,
                body: r.get(10)?,
                attachments,
                consent_snapshot: r.get(12)?,
                status: r.get(13)?,
                delivery_ref: r.get(14)?,
                error_message: r.get(15)?,
                delivered_at: r.get(16)?,
            })
        })
        .map_err(|e| format!("Failed to read deliveries: {e}"))?
        .collect::<Result<Vec<_>, _>>()
        .map_err(|e| e.to_string())?;
    Ok(rows)
}

#[allow(clippy::too_many_arguments)]
fn insert_followup_activity(
    conn: &Connection,
    company_id: Option<&str>,
    contact_id: Option<&str>,
    deal_id: Option<&str>,
    kind: &str,
    direction: &str,
    title: &str,
    body: &str,
    minion_id: Option<&str>,
    app_id: Option<&str>,
    app_name: Option<&str>,
    recipient_email: Option<&str>,
    now: i64,
) -> Result<(), String> {
    let id = generate_id();
    conn.execute(
        "INSERT INTO crm_activities (
            id, company_id, contact_id, deal_id, kind, direction, title, body,
            author_kind, author_name, minion_id, app_id, app_name_snapshot,
            recipient_ref, occurred_at, created_at, updated_at
         ) VALUES (
            ?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8,
            'owner', 'Owner', ?9, ?10, ?11,
            ?12, ?13, ?13, ?13
         )",
        params![
            id,
            company_id,
            contact_id,
            deal_id,
            kind,
            direction,
            title.chars().take(200).collect::<String>(),
            body.chars().take(4000).collect::<String>(),
            minion_id,
            app_id,
            app_name,
            recipient_email,
            now
        ],
    )
    .map_err(|e| format!("Failed to record follow-up customer history: {e}"))?;
    Ok(())
}

#[allow(clippy::too_many_arguments)]
fn record_decision_in_tx(
    conn: &Connection,
    followup_id: &str,
    draft_revision: i64,
    draft_hash: &str,
    decision: &str,
    note: &str,
    decided_by: &str,
    now: i64,
) -> Result<String, String> {
    let id = generate_id();
    conn.execute(
        "INSERT INTO crm_followup_decisions (
             id, followup_id, draft_revision, draft_hash, decision, note, decided_by, decided_at
         ) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8)",
        params![
            id,
            followup_id,
            draft_revision,
            draft_hash,
            decision,
            note.chars().take(1000).collect::<String>(),
            decided_by,
            now
        ],
    )
    .map_err(|e| format!("Failed to record follow-up decision: {e}"))?;
    Ok(id)
}

fn stop_single_followup_in_tx(
    conn: &Connection,
    followup_id: &str,
    reason: &str,
    now: i64,
) -> Result<bool, String> {
    struct StopRow {
        status: String,
        rev: i64,
        hash: String,
        co_id: Option<String>,
        ct_id: Option<String>,
        d_id: Option<String>,
        subject: String,
    }
    let row = conn
        .query_row(
            "SELECT status, draft_revision, draft_hash, company_id, contact_id, deal_id, subject
             FROM crm_followups WHERE id = ?1",
            params![followup_id],
            |r| {
                Ok(StopRow {
                    status: r.get(0)?,
                    rev: r.get(1)?,
                    hash: r.get(2)?,
                    co_id: r.get(3)?,
                    ct_id: r.get(4)?,
                    d_id: r.get(5)?,
                    subject: r.get(6)?,
                })
            },
        )
        .optional()
        .map_err(|e| format!("Failed to inspect follow-up for stop: {e}"))?;
    let Some(StopRow {
        status,
        rev,
        hash,
        co_id,
        ct_id,
        d_id,
        subject,
    }) = row
    else {
        return Ok(false);
    };
    if matches!(status.as_str(), "delivered" | "stopped") {
        return Ok(false);
    }
    conn.execute(
        "UPDATE crm_followups
         SET status = 'stopped', stopped_reason = ?1, stopped_at = ?2,
             approved_revision = NULL, approved_hash = NULL, approved_at = NULL, updated_at = ?2
         WHERE id = ?3",
        params![reason, now, followup_id],
    )
    .map_err(|e| format!("Failed to stop follow-up: {e}"))?;
    record_decision_in_tx(conn, followup_id, rev, &hash, "stopped", reason, "System", now)?;
    insert_followup_activity(
        conn,
        co_id.as_deref(),
        ct_id.as_deref(),
        d_id.as_deref(),
        "followup_stopped",
        "internal",
        &format!("Stopped follow-up: {}", if subject.trim().is_empty() { "Customer reminder" } else { subject.trim() }),
        reason,
        None,
        None,
        None,
        None,
        now,
    )?;
    Ok(true)
}

/// Automatically stop all non-terminal follow-ups linked to `contact_id` (e.g. when contact opts out).
pub(crate) fn stop_active_followups_for_contact_in_tx(
    conn: &Connection,
    contact_id: &str,
    reason: &str,
    now: i64,
) -> Result<usize, String> {
    let mut stmt = conn
        .prepare(
            "SELECT id FROM crm_followups
             WHERE contact_id = ?1 AND status NOT IN ('delivered', 'stopped')",
        )
        .map_err(|e| format!("Failed to list contact follow-ups for auto-stop: {e}"))?;
    let ids: Vec<String> = stmt
        .query_map(params![contact_id], |r| r.get(0))
        .map_err(|e| format!("Failed to read contact follow-up ids: {e}"))?
        .collect::<Result<_, _>>()
        .map_err(|e| e.to_string())?;
    drop(stmt);
    let mut count = 0;
    for fid in ids {
        if stop_single_followup_in_tx(conn, &fid, reason, now)? {
            count += 1;
        }
    }
    Ok(count)
}

/// Automatically stop all non-terminal follow-ups linked to `deal_id` (e.g. when deal closes or archives).
pub(crate) fn stop_active_followups_for_deal_in_tx(
    conn: &Connection,
    deal_id: &str,
    reason: &str,
    now: i64,
) -> Result<usize, String> {
    let mut stmt = conn
        .prepare(
            "SELECT id FROM crm_followups
             WHERE deal_id = ?1 AND status NOT IN ('delivered', 'stopped')",
        )
        .map_err(|e| format!("Failed to list deal follow-ups for auto-stop: {e}"))?;
    let ids: Vec<String> = stmt
        .query_map(params![deal_id], |r| r.get(0))
        .map_err(|e| format!("Failed to read deal follow-up ids: {e}"))?
        .collect::<Result<_, _>>()
        .map_err(|e| e.to_string())?;
    drop(stmt);
    let mut count = 0;
    for fid in ids {
        if stop_single_followup_in_tx(conn, &fid, reason, now)? {
            count += 1;
        }
    }
    Ok(count)
}

fn resolve_attachments_for_save(
    conn: &Connection,
    item_ids: &[String],
    minion_id: Option<&str>,
) -> Result<Vec<StoredFollowupAttachment>, String> {
    let mut out = Vec::new();
    let mut seen = std::collections::HashSet::new();
    for raw in item_ids {
        let id = raw.trim();
        if id.is_empty() || !seen.insert(id.to_string()) {
            continue;
        }
        let row: Option<(String, String, i64, String, i64)> = conn
            .query_row(
                "SELECT title, filename, current_version, sha256, missing_on_disk
                 FROM library_items WHERE id = ?1",
                params![id],
                |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?, r.get(3)?, r.get(4)?)),
            )
            .optional()
            .map_err(|e| format!("Failed to inspect Library attachment: {e}"))?;
        let Some((title, filename, current_version, sha256, missing)) = row else {
            return Err("Selected Library attachment is no longer available.".into());
        };
        if missing != 0 {
            return Err(format!("Library file '{title}' is missing on disk."));
        }
        if let Some(mid) = minion_id {
            let decision = check_library_access_for_minion_with_conn(
                conn, mid, id, "read", None, None, None, false,
            )?;
            if !decision.permitted {
                return Err(format!(
                    "The assigned bot does not have Library access to '{title}'. Share it with that bot or role in Library first."
                ));
            }
        }
        out.push(StoredFollowupAttachment {
            library_item_id: id.to_string(),
            title_snapshot: title,
            filename_snapshot: filename,
            version_number: current_version,
            sha256,
        });
    }
    Ok(out)
}

fn live_presend_recheck_in_tx(
    conn: &Connection,
    f: &CrmFollowup,
    expected_draft_hash: Option<&str>,
    now: i64,
) -> Result<(String, String), String> {
    // 1. Live consent check
    if let Some(ref ct_id) = f.contact_id {
        let live_ct: Option<(String, Option<String>)> = conn
            .query_row(
                "SELECT consent_status, email FROM crm_contacts WHERE id = ?1",
                params![ct_id],
                |r| Ok((r.get(0)?, r.get(1)?)),
            )
            .optional()
            .map_err(|e| format!("Failed to recheck contact consent: {e}"))?;
        if let Some((consent, live_email)) = live_ct {
            if consent == "opted_out" {
                let _ = stop_single_followup_in_tx(
                    conn,
                    &f.id,
                    "Stopped automatically: contact opted out of outreach.",
                    now,
                );
                return Err(
                    "Cannot approve or send because this contact has opted out. Future follow-ups have been stopped."
                        .into(),
                );
            }
            if let Some(ref le) = live_email {
                let trimmed = le.trim();
                if !trimmed.is_empty() && !trimmed.eq_ignore_ascii_case(f.recipient_email.trim()) {
                    return Err(format!(
                        "Recipient email changed on the contact record ({trimmed}). Update the draft recipient before approving."
                    ));
                }
            }
        }
    }

    // 2. Live deal open/archived check
    if let Some(ref d_id) = f.deal_id {
        let live_deal: Option<(String, i64, String)> = conn
            .query_row(
                "SELECT s.outcome, d.archived, s.name
                 FROM crm_deals d JOIN crm_stages s ON s.id = d.stage_id
                 WHERE d.id = ?1",
                params![d_id],
                |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?)),
            )
            .optional()
            .map_err(|e| format!("Failed to recheck deal stage: {e}"))?;
        if let Some((outcome, archived, stage_name)) = live_deal {
            if outcome != "open" || archived != 0 {
                let reason = if archived != 0 {
                    "Stopped automatically: deal was archived.".to_string()
                } else {
                    format!("Stopped automatically: deal closed ({stage_name}).")
                };
                let _ = stop_single_followup_in_tx(conn, &f.id, &reason, now);
                return Err(format!(
                    "Cannot approve or send because this deal is no longer open ({stage_name}). Future follow-ups have been stopped."
                ));
            }
        }
    }

    // 3. Exact recipient & message checks
    let clean_email = f.recipient_email.trim();
    if clean_email.is_empty() || !clean_email.contains('@') {
        return Err("Enter a valid recipient email address before approving.".into());
    }
    if f.subject.trim().is_empty() || f.body.trim().is_empty() {
        return Err("Both subject and message body are required before approving.".into());
    }

    // 4. Draft hash freshness check (edits invalidate prior approval)
    if let Some(exp) = expected_draft_hash.map(str::trim).filter(|s| !s.is_empty()) {
        if exp != f.draft_hash {
            return Err(
                "This draft was edited after you opened it. Review the latest revision before approving."
                    .into(),
            );
        }
    }

    // 5. Live B.10 Library attachment version & ACL recheck
    for att in &f.attachments {
        if att.missing_on_disk || att.current_version.is_none() {
            return Err(format!(
                "Attached Library file '{}' is no longer available. Update the draft attachments before sending.",
                att.title_snapshot
            ));
        }
        if att.is_stale {
            return Err(format!(
                "Library file '{}' was updated to v{} (draft uses v{}). Refresh the draft to confirm the latest version before sending.",
                att.title_snapshot,
                att.current_version.unwrap_or(att.version_number),
                att.version_number
            ));
        }
        if let Some(ref mid) = f.minion_id {
            let decision = check_library_access_for_minion_with_conn(
                conn,
                mid,
                &att.library_item_id,
                "read",
                None,
                None,
                None,
                false,
            )?;
            if !decision.permitted {
                return Err(format!(
                    "Library access to '{}' was revoked for {}. Update permissions or remove the attachment before sending.",
                    att.title_snapshot,
                    f.minion_name.as_deref().unwrap_or("this bot")
                ));
            }
        }
    }

    // 6. Channel & Connected App check
    let app_name_snap = if f.channel_kind == "connected_app" {
        let Some(ref aid) = f.app_id else {
            return Err("Choose a connected messaging app or switch to Local Test Inbox.".into());
        };
        let row: Option<(String, String)> = conn
            .query_row(
                "SELECT name, status FROM connected_apps WHERE id = ?1",
                params![aid],
                |r| Ok((r.get(0)?, r.get(1)?)),
            )
            .optional()
            .map_err(|e| format!("Failed to check connected app status: {e}"))?;
        let Some((name, status)) = row else {
            return Err("Selected messaging app is no longer connected.".into());
        };
        if status != "connected" {
            return Err(format!(
                "Cannot send via {name} because it is currently {status}. Reconnect it in Apps or use Local Test Inbox."
            ));
        }
        name
    } else {
        "Local Test Inbox".to_string()
    };

    let consent_snap = f
        .contact_consent_status
        .clone()
        .unwrap_or_else(|| "unknown".into());
    Ok((app_name_snap, consent_snap))
}

impl Database {
    pub fn list_crm_followups(
        &self,
        query: &CrmFollowupQuery,
    ) -> Result<CrmListPage<CrmFollowup>, String> {
        let conn = self.lock_conn()?;
        let limit = query.limit.unwrap_or(100).clamp(1, 200);
        let offset = query.offset.unwrap_or(0).max(0);
        let include_terminal = query.include_terminal.unwrap_or(true);

        let mut where_parts: Vec<String> = Vec::new();
        let mut bind: Vec<Value> = Vec::new();

        if let Some(did) = query.deal_id.as_deref().map(str::trim).filter(|s| !s.is_empty()) {
            let p = bind.len() + 1;
            where_parts.push(format!("f.deal_id = ?{p}"));
            bind.push(Value::Text(did.to_string()));
        }
        if let Some(cid) = query
            .contact_id
            .as_deref()
            .map(str::trim)
            .filter(|s| !s.is_empty())
        {
            let p = bind.len() + 1;
            where_parts.push(format!("f.contact_id = ?{p}"));
            bind.push(Value::Text(cid.to_string()));
        }
        if let Some(coid) = query
            .company_id
            .as_deref()
            .map(str::trim)
            .filter(|s| !s.is_empty())
        {
            let p = bind.len() + 1;
            where_parts.push(format!("f.company_id = ?{p}"));
            bind.push(Value::Text(coid.to_string()));
        }
        if let Some(st) = query.status.as_deref().map(str::trim).filter(|s| !s.is_empty()) {
            if VALID_FOLLOWUP_STATUSES.contains(&st) {
                let p = bind.len() + 1;
                where_parts.push(format!("f.status = ?{p}"));
                bind.push(Value::Text(st.to_string()));
            }
        } else if !include_terminal {
            where_parts.push("f.status NOT IN ('delivered', 'stopped')".into());
        }

        let where_sql = if where_parts.is_empty() {
            String::new()
        } else {
            format!("WHERE {}", where_parts.join(" AND "))
        };

        let count_sql = format!("SELECT COUNT(*) FROM crm_followups f {where_sql}");
        let total: i64 = conn
            .query_row(&count_sql, rusqlite::params_from_iter(bind.iter()), |r| r.get(0))
            .map_err(|e| format!("Failed to count follow-ups: {e}"))?;

        let lim_p = bind.len() + 1;
        let off_p = bind.len() + 2;
        bind.push(Value::Integer(limit));
        bind.push(Value::Integer(offset));

        let sql = format!(
            "{FOLLOWUP_SELECT_SQL} {where_sql} ORDER BY CASE WHEN f.status IN ('pending_approval', 'approved', 'rejected', 'scheduled') THEN 0 ELSE 1 END ASC, f.due_at ASC LIMIT ?{lim_p} OFFSET ?{off_p}"
        );
        let mut stmt = conn
            .prepare(&sql)
            .map_err(|e| format!("Failed to prepare follow-ups query: {e}"))?;
        let items: Vec<CrmFollowup> = stmt
            .query_map(rusqlite::params_from_iter(bind.iter()), |r| {
                map_followup_row(&conn, r)
            })
            .map_err(|e| format!("Failed to list follow-ups: {e}"))?
            .collect::<Result<_, _>>()
            .map_err(|e| format!("Failed to read follow-up row: {e}"))?;

        let has_more = offset + (items.len() as i64) < total;
        Ok(CrmListPage {
            items,
            total,
            has_more,
        })
    }

    pub fn list_crm_followups_in_range(
        &self,
        start_ms: i64,
        end_ms: i64,
        limit: i64,
    ) -> Result<Vec<CrmFollowup>, String> {
        let conn = self.lock_conn()?;
        let sql = format!(
            "{FOLLOWUP_SELECT_SQL}
             WHERE (f.due_at >= ?1 AND f.due_at <= ?2)
                OR f.status IN ('pending_approval', 'approved')
             ORDER BY f.due_at ASC
             LIMIT ?3"
        );
        let mut stmt = conn
            .prepare(&sql)
            .map_err(|e| format!("Failed to prepare calendar follow-ups query: {e}"))?;
        let items: Vec<CrmFollowup> = stmt
            .query_map(params![start_ms, end_ms, limit.clamp(1, 500)], |r| {
                map_followup_row(&conn, r)
            })
            .map_err(|e| format!("Failed to load calendar follow-ups: {e}"))?
            .collect::<Result<_, _>>()
            .map_err(|e| format!("Failed to read calendar follow-up: {e}"))?;
        Ok(items)
    }

    pub fn get_crm_followup_detail(&self, followup_id: &str) -> Result<CrmFollowupDetail, String> {
        let conn = self.lock_conn()?;
        let followup = get_followup_with_conn(&conn, followup_id)?;
        let decisions = list_decisions_with_conn(&conn, followup_id)?;
        let deliveries = list_deliveries_with_conn(&conn, Some(followup_id), None, 20)?;
        Ok(CrmFollowupDetail {
            followup,
            decisions,
            deliveries,
        })
    }

    pub fn list_crm_test_inbox(&self, limit: i64) -> Result<Vec<CrmFollowupDelivery>, String> {
        let conn = self.lock_conn()?;
        list_deliveries_with_conn(&conn, None, Some("test_inbox"), limit)
    }

    pub fn save_crm_followup(&self, input: &SaveCrmFollowupInput) -> Result<CrmFollowupDetail, String> {
        let channel_kind = input
            .channel_kind
            .as_deref()
            .map(str::trim)
            .filter(|s| !s.is_empty())
            .unwrap_or("test_inbox");
        if !VALID_FOLLOWUP_CHANNELS.contains(&channel_kind) {
            return Err("Choose Local Test Inbox or a connected messaging app.".into());
        }
        let recipient_email = input.recipient_email.trim();
        if recipient_email.is_empty() || !recipient_email.contains('@') {
            return Err("Enter a valid recipient email address.".into());
        }
        let subject = input.subject.trim();
        if subject.is_empty() {
            return Err("Subject is required for a customer follow-up draft.".into());
        }
        let body = input.body.trim();
        if body.is_empty() {
            return Err("Write a follow-up message before saving.".into());
        }
        if input.due_at <= 0 {
            return Err("Choose a valid reminder date and time.".into());
        }

        let mut conn = self.lock_conn()?;
        let tx = conn
            .transaction_with_behavior(rusqlite::TransactionBehavior::Immediate)
            .map_err(|e| format!("Failed to save follow-up: {e}"))?;
        let now = now_unix_ms();

        // Resolve linked Deal -> Contact -> Company
        let deal_id = opt_trimmed(input.deal_id.as_deref(), 80);
        let mut company_id = opt_trimmed(input.company_id.as_deref(), 80);
        let mut contact_id = opt_trimmed(input.contact_id.as_deref(), 80);

        if let Some(ref did) = deal_id {
            struct DealScopeRow {
                company_id: Option<String>,
                contact_id: Option<String>,
                outcome: String,
                archived: i64,
                stage_name: String,
            }
            let row = tx
                .query_row(
                    "SELECT d.company_id, d.primary_contact_id, s.outcome, d.archived, s.name
                     FROM crm_deals d JOIN crm_stages s ON s.id = d.stage_id
                     WHERE d.id = ?1",
                    params![did],
                    |r| {
                        Ok(DealScopeRow {
                            company_id: r.get(0)?,
                            contact_id: r.get(1)?,
                            outcome: r.get(2)?,
                            archived: r.get(3)?,
                            stage_name: r.get(4)?,
                        })
                    },
                )
                .optional()
                .map_err(|e| format!("Failed to verify deal for follow-up: {e}"))?;
            let Some(DealScopeRow {
                company_id: d_co,
                contact_id: d_ct,
                outcome,
                archived,
                stage_name,
            }) = row
            else {
                return Err("Selected deal no longer exists.".into());
            };
            if outcome != "open" || archived != 0 {
                return Err(format!(
                    "Cannot schedule a follow-up on a closed deal ({stage_name})."
                ));
            }
            if company_id.is_none() {
                company_id = d_co;
            }
            if contact_id.is_none() {
                contact_id = d_ct;
            }
        }

        let mut recipient_name = opt_trimmed(input.recipient_name.as_deref(), 120).unwrap_or_default();
        if let Some(ref cid) = contact_id {
            let row: Option<(Option<String>, String, String)> = tx
                .query_row(
                    "SELECT company_id, full_name, consent_status FROM crm_contacts WHERE id = ?1",
                    params![cid],
                    |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?)),
                )
                .optional()
                .map_err(|e| format!("Failed to verify contact for follow-up: {e}"))?;
            let Some((ct_co, ct_name, consent)) = row else {
                return Err("Selected contact no longer exists.".into());
            };
            if consent == "opted_out" {
                return Err(
                    "This contact has opted out of outreach. Follow-ups cannot be scheduled for opted-out leads."
                        .into(),
                );
            }
            if company_id.is_none() {
                company_id = ct_co;
            }
            if recipient_name.is_empty() {
                recipient_name = ct_name;
            }
        }

        // Resolve assigned bot + snapshots
        let minion_id = opt_trimmed(input.minion_id.as_deref(), 80);
        let (minion_name_snap, minion_role_snap): (Option<String>, Option<String>) =
            if let Some(ref mid) = minion_id {
                let row: Option<(String, String)> = tx
                    .query_row(
                        "SELECT m.name, COALESCE(r.name, m.role_id)
                         FROM minions m LEFT JOIN roles r ON r.id = m.role_id
                         WHERE m.id = ?1",
                        params![mid],
                        |r| Ok((r.get(0)?, r.get(1)?)),
                    )
                    .optional()
                    .map_err(|e| format!("Failed to verify assigned bot: {e}"))?;
                let Some((mn, rn)) = row else {
                    return Err("Selected bot is no longer on the team.".into());
                };
                (Some(mn), Some(rn))
            } else {
                (None, None)
            };

        let app_id = if channel_kind == "connected_app" {
            let aid = opt_trimmed(input.app_id.as_deref(), 80)
                .ok_or_else(|| "Choose a connected messaging app.".to_string())?;
            let status: Option<String> = tx
                .query_row(
                    "SELECT status FROM connected_apps WHERE id = ?1",
                    params![aid],
                    |r| r.get(0),
                )
                .optional()
                .map_err(|e| format!("Failed to verify connected app: {e}"))?;
            if status.as_deref() != Some("connected") {
                return Err("Selected messaging app is not currently connected.".into());
            }
            Some(aid)
        } else {
            None
        };

        let attachments =
            resolve_attachments_for_save(&tx, &input.attachment_item_ids, minion_id.as_deref())?;
        let attachments_json = serde_json::to_string(&attachments).unwrap_or_else(|_| "[]".into());
        let subject_clean: String = subject.chars().take(200).collect();
        let body_clean: String = body.chars().take(8000).collect();
        let email_clean: String = recipient_email.chars().take(160).collect();
        let new_hash = compute_followup_draft_hash(
            channel_kind,
            app_id.as_deref(),
            &recipient_name,
            &email_clean,
            &subject_clean,
            &body_clean,
            &attachments,
        );

        let saved_id = if let Some(existing_id) =
            input.id.as_deref().map(str::trim).filter(|s| !s.is_empty())
        {
            let prev = get_followup_with_conn(&tx, existing_id)?;
            if matches!(prev.status.as_str(), "delivered" | "stopped") {
                return Err(format!(
                    "Cannot edit a follow-up that is already {}.",
                    prev.status
                ));
            }
            let content_changed = prev.draft_hash != new_hash;
            let next_revision = if content_changed {
                prev.draft_revision + 1
            } else {
                prev.draft_revision
            };
            let had_approval = prev.approved_hash.is_some() || prev.status == "approved";
            let (next_status, next_app_rev, next_app_hash, next_app_at) = if content_changed {
                let st = if prev.status == "rejected"
                    || had_approval
                    || input.mark_ready_for_review
                    || input.due_at <= now
                {
                    "pending_approval".to_string()
                } else {
                    prev.status.clone()
                };
                (st, None, None, None)
            } else {
                let st = if input.mark_ready_for_review && prev.status == "scheduled" {
                    "pending_approval".to_string()
                } else {
                    prev.status.clone()
                };
                (st, prev.approved_revision, prev.approved_hash.clone(), prev.approved_at)
            };

            tx.execute(
                "UPDATE crm_followups
                 SET deal_id = ?1, company_id = ?2, contact_id = ?3,
                     minion_id = ?4, minion_name_snapshot = ?5, minion_role_snapshot = ?6,
                     due_at = ?7, status = ?8, channel_kind = ?9, app_id = ?10,
                     recipient_name = ?11, recipient_email = ?12, subject = ?13, body = ?14,
                     attachments_json = ?15, draft_revision = ?16, draft_hash = ?17,
                     approved_revision = ?18, approved_hash = ?19, approved_at = ?20,
                     last_error = NULL, updated_at = ?21
                 WHERE id = ?22",
                params![
                    deal_id,
                    company_id,
                    contact_id,
                    minion_id,
                    minion_name_snap,
                    minion_role_snap,
                    input.due_at,
                    next_status,
                    channel_kind,
                    app_id,
                    recipient_name,
                    email_clean,
                    subject_clean,
                    body_clean,
                    attachments_json,
                    next_revision,
                    new_hash,
                    next_app_rev,
                    next_app_hash,
                    next_app_at,
                    now,
                    existing_id
                ],
            )
            .map_err(|e| format!("Failed to update follow-up draft: {e}"))?;

            if content_changed && had_approval {
                record_decision_in_tx(
                    &tx,
                    existing_id,
                    prev.draft_revision,
                    &prev.draft_hash,
                    "invalidated",
                    &format!(
                        "Prior approval for draft v{} was cleared because the draft was edited to v{}.",
                        prev.draft_revision, next_revision
                    ),
                    "System",
                    now,
                )?;
                insert_followup_activity(
                    &tx,
                    company_id.as_deref(),
                    contact_id.as_deref(),
                    deal_id.as_deref(),
                    "followup_decision",
                    "internal",
                    &format!("Approval invalidated on edit (v{} → v{})", prev.draft_revision, next_revision),
                    "Review and re-approve the revised draft before sending.",
                    minion_id.as_deref(),
                    app_id.as_deref(),
                    None,
                    Some(&email_clean),
                    now,
                )?;
            }
            existing_id.to_string()
        } else {
            let id = generate_id();
            let occ_key = format_followup_occurrence_key(&id);
            let initial_status = if input.mark_ready_for_review || input.due_at <= now {
                "pending_approval"
            } else {
                "scheduled"
            };
            tx.execute(
                "INSERT INTO crm_followups (
                     id, occurrence_key, deal_id, company_id, contact_id,
                     minion_id, minion_name_snapshot, minion_role_snapshot,
                     due_at, status, channel_kind, app_id,
                     recipient_name, recipient_email, subject, body, attachments_json,
                     draft_revision, draft_hash, created_at, updated_at
                 ) VALUES (
                     ?1, ?2, ?3, ?4, ?5,
                     ?6, ?7, ?8,
                     ?9, ?10, ?11, ?12,
                     ?13, ?14, ?15, ?16, ?17,
                     1, ?18, ?19, ?19
                 )",
                params![
                    id,
                    occ_key,
                    deal_id,
                    company_id,
                    contact_id,
                    minion_id,
                    minion_name_snap,
                    minion_role_snap,
                    input.due_at,
                    initial_status,
                    channel_kind,
                    app_id,
                    recipient_name,
                    email_clean,
                    subject_clean,
                    body_clean,
                    attachments_json,
                    new_hash,
                    now
                ],
            )
            .map_err(|e| format!("Failed to schedule follow-up: {e}"))?;
            id
        };

        let followup = get_followup_with_conn(&tx, &saved_id)?;
        let decisions = list_decisions_with_conn(&tx, &saved_id)?;
        let deliveries = list_deliveries_with_conn(&tx, Some(&saved_id), None, 20)?;
        tx.commit()
            .map_err(|e| format!("Failed to commit follow-up save: {e}"))?;
        Ok(CrmFollowupDetail {
            followup,
            decisions,
            deliveries,
        })
    }

    /// Reschedule an existing follow-up in place, preserving its single `occurrence_key` across Calendar & CRM!
    pub fn reschedule_crm_followup(
        &self,
        input: &RescheduleCrmFollowupInput,
    ) -> Result<CrmFollowupDetail, String> {
        if input.due_at <= 0 {
            return Err("Choose a valid reminder date and time.".into());
        }
        let mut conn = self.lock_conn()?;
        let tx = conn
            .transaction_with_behavior(rusqlite::TransactionBehavior::Immediate)
            .map_err(|e| format!("Failed to reschedule follow-up: {e}"))?;
        let existing = get_followup_with_conn(&tx, input.followup_id.trim())?;
        if matches!(existing.status.as_str(), "delivered" | "stopped") {
            return Err(format!(
                "Cannot reschedule a follow-up that is already {}.",
                existing.status
            ));
        }
        let now = now_unix_ms();
        tx.execute(
            "UPDATE crm_followups SET due_at = ?1, updated_at = ?2 WHERE id = ?3",
            params![input.due_at, now, existing.id],
        )
        .map_err(|e| format!("Failed to update follow-up reminder time: {e}"))?;

        let followup = get_followup_with_conn(&tx, &existing.id)?;
        let decisions = list_decisions_with_conn(&tx, &existing.id)?;
        let deliveries = list_deliveries_with_conn(&tx, Some(&existing.id), None, 20)?;
        tx.commit()
            .map_err(|e| format!("Failed to commit follow-up reschedule: {e}"))?;
        Ok(CrmFollowupDetail {
            followup,
            decisions,
            deliveries,
        })
    }

    pub fn decide_crm_followup(
        &self,
        input: &DecideCrmFollowupInput,
    ) -> Result<CrmFollowupDetail, String> {
        let action = input.action.trim();
        if !matches!(action, "reject" | "approve" | "approve_and_send") {
            return Err("Unsupported follow-up decision.".into());
        }
        let note: String = input
            .note
            .as_deref()
            .unwrap_or("")
            .trim()
            .chars()
            .take(1000)
            .collect();

        let mut conn = self.lock_conn()?;
        let tx = conn
            .transaction_with_behavior(rusqlite::TransactionBehavior::Immediate)
            .map_err(|e| format!("Failed to process follow-up decision: {e}"))?;
        let f = get_followup_with_conn(&tx, input.followup_id.trim())?;
        let now = now_unix_ms();

        if f.status == "delivered" {
            return Err("This follow-up was already delivered once.".into());
        }
        if f.status == "stopped" {
            return Err("This follow-up has already been stopped.".into());
        }

        if action == "reject" {
            tx.execute(
                "UPDATE crm_followups
                 SET status = 'rejected', approved_revision = NULL, approved_hash = NULL,
                     approved_at = NULL, updated_at = ?1
                 WHERE id = ?2",
                params![now, f.id],
            )
            .map_err(|e| format!("Failed to reject follow-up draft: {e}"))?;
            record_decision_in_tx(
                &tx,
                &f.id,
                f.draft_revision,
                &f.draft_hash,
                "rejected",
                &note,
                "Owner",
                now,
            )?;
            insert_followup_activity(
                &tx,
                f.company_id.as_deref(),
                f.contact_id.as_deref(),
                f.deal_id.as_deref(),
                "followup_decision",
                "internal",
                &format!("Rejected follow-up draft v{}: {}", f.draft_revision, f.subject),
                if note.is_empty() {
                    "Draft declined for revision."
                } else {
                    &note
                },
                f.minion_id.as_deref(),
                f.app_id.as_deref(),
                Some(&f.app_name),
                Some(&f.recipient_email),
                now,
            )?;
            let followup = get_followup_with_conn(&tx, &f.id)?;
            let decisions = list_decisions_with_conn(&tx, &f.id)?;
            let deliveries = list_deliveries_with_conn(&tx, Some(&f.id), None, 20)?;
            tx.commit()
                .map_err(|e| format!("Failed to commit rejection: {e}"))?;
            return Ok(CrmFollowupDetail {
                followup,
                decisions,
                deliveries,
            });
        }

        // Live pre-send recheck for "approve" and "approve_and_send"
        let (app_name_snap, consent_snap) = match live_presend_recheck_in_tx(
            &tx,
            &f,
            input.expected_draft_hash.as_deref(),
            now,
        ) {
            Ok(ok) => ok,
            Err(err) => {
                // Commit auto-stop changes if opt-out or closed-deal triggered a stop!
                let _ = tx.commit();
                return Err(err);
            }
        };

        // Record approval if not already approved for this exact (revision, hash)
        let already_approved_this =
            f.approved_revision == Some(f.draft_revision) && f.approved_hash.as_deref() == Some(&f.draft_hash);
        if !already_approved_this {
            tx.execute(
                "UPDATE crm_followups
                 SET status = 'approved', approved_revision = ?1, approved_hash = ?2,
                     approved_at = ?3, last_error = NULL, updated_at = ?3
                 WHERE id = ?4",
                params![f.draft_revision, f.draft_hash, now, f.id],
            )
            .map_err(|e| format!("Failed to approve follow-up draft: {e}"))?;
            record_decision_in_tx(
                &tx,
                &f.id,
                f.draft_revision,
                &f.draft_hash,
                "approved",
                &note,
                "Owner",
                now,
            )?;
            insert_followup_activity(
                &tx,
                f.company_id.as_deref(),
                f.contact_id.as_deref(),
                f.deal_id.as_deref(),
                "followup_decision",
                "internal",
                &format!("Approved follow-up draft v{}: {}", f.draft_revision, f.subject),
                if note.is_empty() {
                    "Approved after checking recipient, message, and attachment versions."
                } else {
                    &note
                },
                f.minion_id.as_deref(),
                f.app_id.as_deref(),
                Some(&app_name_snap),
                Some(&f.recipient_email),
                now,
            )?;
        }

        if action == "approve_and_send" {
            let existing_delivered: i64 = tx
                .query_row(
                    "SELECT COUNT(*) FROM crm_followup_deliveries
                     WHERE followup_id = ?1 AND status = 'delivered'",
                    params![f.id],
                    |r| r.get(0),
                )
                .map_err(|e| format!("Failed to verify single delivery constraint: {e}"))?;
            if existing_delivered > 0 {
                return Err("This follow-up was already delivered once.".into());
            }

            let del_id = generate_id();
            let del_ref = if f.channel_kind == "test_inbox" {
                format!("test-inbox:{del_id}")
            } else {
                format!("connected-app:{del_id}")
            };
            let stored_atts: Vec<StoredFollowupAttachment> = f
                .attachments
                .iter()
                .map(|a| StoredFollowupAttachment {
                    library_item_id: a.library_item_id.clone(),
                    title_snapshot: a.title_snapshot.clone(),
                    filename_snapshot: a.filename_snapshot.clone(),
                    version_number: a.version_number,
                    sha256: a.sha256.clone(),
                })
                .collect();
            let att_json = serde_json::to_string(&stored_atts).unwrap_or_else(|_| "[]".into());
            let att_summary = if stored_atts.is_empty() {
                String::new()
            } else {
                let labels: Vec<String> = stored_atts
                    .iter()
                    .map(|a| format!("{} (v{})", a.title_snapshot, a.version_number))
                    .collect();
                format!(" · Attachments: {}", labels.join(", "))
            };

            tx.execute(
                "INSERT INTO crm_followup_deliveries (
                     id, followup_id, draft_revision, draft_hash, channel_kind, app_id,
                     app_name_snapshot, recipient_name, recipient_email, subject, body,
                     attachments_json, consent_snapshot, status, delivery_ref, error_message, delivered_at
                 ) VALUES (
                     ?1, ?2, ?3, ?4, ?5, ?6,
                     ?7, ?8, ?9, ?10, ?11,
                     ?12, ?13, 'delivered', ?14, NULL, ?15
                 )",
                params![
                    del_id,
                    f.id,
                    f.draft_revision,
                    f.draft_hash,
                    f.channel_kind,
                    f.app_id,
                    app_name_snap,
                    f.recipient_name,
                    f.recipient_email,
                    f.subject,
                    f.body,
                    att_json,
                    consent_snap,
                    del_ref,
                    now
                ],
            )
            .map_err(|e| format!("Failed to record confirmed delivery: {e}"))?;

            tx.execute(
                "UPDATE crm_followups
                 SET status = 'delivered', delivered_at = ?1, last_error = NULL, updated_at = ?1
                 WHERE id = ?2",
                params![now, f.id],
            )
            .map_err(|e| format!("Failed to mark follow-up delivered: {e}"))?;

            insert_followup_activity(
                &tx,
                f.company_id.as_deref(),
                f.contact_id.as_deref(),
                f.deal_id.as_deref(),
                "followup_delivery",
                "outbound",
                &format!("Delivered to {app_name_snap}: {}", f.subject),
                &format!(
                    "Confirmed delivery of draft v{} to {}{att_summary}.\n\n{}",
                    f.draft_revision, f.recipient_email, f.body
                ),
                f.minion_id.as_deref(),
                f.app_id.as_deref(),
                Some(&app_name_snap),
                Some(&f.recipient_email),
                now,
            )?;
        }

        let followup = get_followup_with_conn(&tx, &f.id)?;
        let decisions = list_decisions_with_conn(&tx, &f.id)?;
        let deliveries = list_deliveries_with_conn(&tx, Some(&f.id), None, 20)?;
        tx.commit()
            .map_err(|e| format!("Failed to commit follow-up decision: {e}"))?;
        Ok(CrmFollowupDetail {
            followup,
            decisions,
            deliveries,
        })
    }

    pub fn stop_crm_followup(
        &self,
        followup_id: &str,
        reason: Option<&str>,
    ) -> Result<CrmFollowupDetail, String> {
        let mut conn = self.lock_conn()?;
        let tx = conn
            .transaction_with_behavior(rusqlite::TransactionBehavior::Immediate)
            .map_err(|e| format!("Failed to stop follow-up: {e}"))?;
        let clean_reason = reason
            .map(str::trim)
            .filter(|s| !s.is_empty())
            .unwrap_or("Stopped by owner");
        let now = now_unix_ms();
        let _ = stop_single_followup_in_tx(&tx, followup_id.trim(), clean_reason, now)?;
        let followup = get_followup_with_conn(&tx, followup_id.trim())?;
        let decisions = list_decisions_with_conn(&tx, followup_id.trim())?;
        let deliveries = list_deliveries_with_conn(&tx, Some(followup_id.trim()), None, 20)?;
        tx.commit()
            .map_err(|e| format!("Failed to commit follow-up stop: {e}"))?;
        Ok(CrmFollowupDetail {
            followup,
            decisions,
            deliveries,
        })
    }

    /// Background tick helper: checks due `'scheduled'` follow-ups; stops opted-out or closed-deal ones
    /// and promotes valid due follow-ups to `'pending_approval'` (NEVER auto-sending without owner approval).
    pub fn process_due_crm_followups(&self, now_ms: i64) -> Result<usize, String> {
        let mut conn = self.lock_conn()?;
        let tx = conn
            .transaction_with_behavior(rusqlite::TransactionBehavior::Immediate)
            .map_err(|e| format!("Failed to process due follow-ups: {e}"))?;
        let mut stmt = tx
            .prepare(
                "SELECT f.id, ct.consent_status, ds.outcome, COALESCE(d.archived, 0), ds.name
                 FROM crm_followups f
                 LEFT JOIN crm_contacts ct ON ct.id = f.contact_id
                 LEFT JOIN crm_deals d ON d.id = f.deal_id
                 LEFT JOIN crm_stages ds ON ds.id = d.stage_id
                 WHERE f.status = 'scheduled' AND f.due_at <= ?1",
            )
            .map_err(|e| format!("Failed to query due follow-ups: {e}"))?;
        struct DueRow {
            fid: String,
            consent: Option<String>,
            outcome: Option<String>,
            archived: i64,
            stage_name: Option<String>,
        }
        let due_rows: Vec<DueRow> = stmt
            .query_map(params![now_ms], |r| {
                Ok(DueRow {
                    fid: r.get(0)?,
                    consent: r.get(1)?,
                    outcome: r.get(2)?,
                    archived: r.get(3)?,
                    stage_name: r.get(4)?,
                })
            })
            .map_err(|e| format!("Failed to read due follow-ups: {e}"))?
            .collect::<Result<_, _>>()
            .map_err(|e| e.to_string())?;
        drop(stmt);

        let mut promoted = 0;
        for DueRow {
            fid,
            consent,
            outcome,
            archived,
            stage_name,
        } in due_rows
        {
            if consent.as_deref() == Some("opted_out") {
                let _ = stop_single_followup_in_tx(
                    &tx,
                    &fid,
                    "Stopped automatically: contact opted out of outreach.",
                    now_ms,
                )?;
                continue;
            }
            if archived != 0 || matches!(outcome.as_deref(), Some("won" | "lost")) {
                let reason = if archived != 0 {
                    "Stopped automatically: deal was archived.".to_string()
                } else {
                    format!(
                        "Stopped automatically: deal closed ({}).",
                        stage_name.as_deref().unwrap_or("Closed")
                    )
                };
                let _ = stop_single_followup_in_tx(&tx, &fid, &reason, now_ms)?;
                continue;
            }
            tx.execute(
                "UPDATE crm_followups SET status = 'pending_approval', updated_at = ?1 WHERE id = ?2",
                params![now_ms, fid],
            )
            .map_err(|e| format!("Failed to promote due follow-up: {e}"))?;
            promoted += 1;
        }
        tx.commit()
            .map_err(|e| format!("Failed to commit due follow-up tick: {e}"))?;
        Ok(promoted)
    }

    /// Bot-safe read-only list of CRM follow-ups enforcing live B.10 ACLs on attachments.
    pub fn list_followups_for_minion(
        &self,
        minion_id: &str,
        deal_id: Option<&str>,
        contact_id: Option<&str>,
        limit: i64,
    ) -> Result<JsonValue, String> {
        let page = self.list_crm_followups(&CrmFollowupQuery {
            deal_id: deal_id.map(str::to_string),
            contact_id: contact_id.map(str::to_string),
            include_terminal: Some(true),
            limit: Some(limit.clamp(1, 30)),
            offset: Some(0),
            ..Default::default()
        })?;
        let conn = self.lock_conn()?;
        let mut items_json = Vec::with_capacity(page.items.len());
        let mut redacted_attachments = 0usize;
        for f in page.items {
            let mut safe_atts = Vec::new();
            for a in f.attachments {
                let decision = check_library_access_for_minion_with_conn(
                    &conn,
                    minion_id,
                    &a.library_item_id,
                    "read",
                    None,
                    None,
                    None,
                    false,
                )?;
                if !decision.permitted {
                    redacted_attachments += 1;
                    continue;
                }
                safe_atts.push(json!({
                    "libraryItemId": a.library_item_id,
                    "title": a.title_snapshot,
                    "versionNumber": a.version_number,
                    "isStale": a.is_stale,
                }));
            }
            items_json.push(json!({
                "followupId": f.id,
                "occurrenceKey": f.occurrence_key,
                "status": f.status,
                "dueAt": f.due_at,
                "dealId": f.deal_id,
                "dealTitle": f.deal_title,
                "contactId": f.contact_id,
                "contactName": f.contact_name,
                "contactConsentStatus": f.contact_consent_status,
                "recipientEmail": f.recipient_email,
                "subject": f.subject,
                "draftRevision": f.draft_revision,
                "channelKind": f.channel_kind,
                "stoppedReason": f.stopped_reason,
                "attachments": safe_atts,
            }));
        }
        Ok(json!({
            "total": page.total,
            "followups": items_json,
            "redactedRestrictedAttachments": redacted_attachments,
        }))
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::crm::{
        MoveCrmDealStageInput, SaveCrmCompanyInput, SaveCrmContactInput, SaveCrmDealInput,
    };
    use crate::library::{
        replace_library_file_impl, upload_library_file_impl, ReplaceLibraryFileInput,
        SetLibraryAccessInput, UploadLibraryFileInput,
    };
    use crate::scheduler::build_calendar_range;
    use crate::workspace::WorkspaceRoot;

    #[test]
    fn b14_schedule_reschedule_reject_revise_invalidate_approve_one_delivery_and_auto_stop() {
        let dir = tempfile::tempdir().unwrap();
        let db = Database::open(&dir.path().join("mbots.db")).unwrap();
        let ws = WorkspaceRoot::new(dir.path().join("ws")).unwrap();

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

        // Sales-only price sheet v1 in Library
        let sheet = upload_library_file_impl(
            &db,
            &ws,
            UploadLibraryFileInput {
                filename: "northstar-price-sheet.csv".into(),
                title: Some("Northstar Price Sheet".into()),
                folder_id: None,
                source_path: None,
                content_base64: Some(crate::cdp::base64_encode(b"Tier,Price\nStandard,$1200\n")),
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
                industry: Some("Design".into()),
                website: None,
                phone: None,
                location: None,
                summary: None,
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
        let deal = db
            .save_crm_deal(&SaveCrmDealInput {
                id: None,
                title: "Northstar Studio Annual Plan".into(),
                company_id: Some(co.id.clone()),
                primary_contact_id: Some(sarah.id.clone()),
                stage_id: Some("stage-proposal".into()),
                amount_minor: Some(2_400_000),
                currency: Some("USD".into()),
                manual_probability: None,
                clear_manual_probability: false,
                expected_close_date: Some("2027-03-31".into()),
                close_reason: None,
                owner_minion_id: Some(sales.id.clone()),
                next_step: Some("Send pricing follow-up".into()),
                summary: None,
            })
            .unwrap();

        let wed_ms = now_unix_ms() + 2 * 86_400_000;
        let thu_ms = wed_ms + 86_400_000;

        // 1. Schedule draft v1 linked to deal, contact, Sales bot, and Library price sheet v1
        let created = db
            .save_crm_followup(&SaveCrmFollowupInput {
                id: None,
                deal_id: Some(deal.id.clone()),
                company_id: Some(co.id.clone()),
                contact_id: Some(sarah.id.clone()),
                minion_id: Some(sales.id.clone()),
                due_at: wed_ms,
                channel_kind: Some("test_inbox".into()),
                app_id: None,
                recipient_name: Some("Sarah Chen".into()),
                recipient_email: "sarah@northstar.studio".into(),
                subject: "Northstar Studio Pricing Follow-up".into(),
                body: "Hi Sarah, sharing our standard tier pricing.".into(),
                attachment_item_ids: vec![sheet.id.clone()],
                mark_ready_for_review: false,
            })
            .unwrap();
        let fid = created.followup.id.clone();
        let occ_key = created.followup.occurrence_key.clone();
        assert_eq!(created.followup.status, "scheduled");
        assert_eq!(created.followup.draft_revision, 1);

        // 2. Reschedule date once (Wed -> Thu): verify EXACTLY ONE calendar occurrence on Thu, zero on Wed!
        let moved = db
            .reschedule_crm_followup(&RescheduleCrmFollowupInput {
                followup_id: fid.clone(),
                due_at: thu_ms,
            })
            .unwrap();
        assert_eq!(moved.followup.occurrence_key, occ_key);
        assert_eq!(moved.followup.due_at, thu_ms);

        let cal = build_calendar_range(
            &db,
            wed_ms - 86_400_000,
            thu_ms + 86_400_000,
            now_unix_ms(),
        )
        .unwrap();
        let matching_occ: Vec<_> = cal
            .occurrences
            .iter()
            .filter(|o| o.occurrence_key == occ_key)
            .collect();
        assert_eq!(matching_occ.len(), 1, "Rescheduling must keep exactly one calendar occurrence");
        assert_eq!(matching_occ[0].scheduled_for_at, thu_ms);
        assert_eq!(matching_occ[0].followup_id.as_deref(), Some(fid.as_str()));

        // 3. Reject draft v1 -> decision recorded separately, zero deliveries!
        let rejected = db
            .decide_crm_followup(&DecideCrmFollowupInput {
                followup_id: fid.clone(),
                action: "reject".into(),
                expected_draft_hash: None,
                note: Some("Please mention the 50-seat volume discount.".into()),
            })
            .unwrap();
        assert_eq!(rejected.followup.status, "rejected");
        assert_eq!(rejected.decisions.len(), 1);
        assert_eq!(rejected.decisions[0].decision, "rejected");
        assert!(rejected.deliveries.is_empty());

        // 4. Revise draft to v2 -> approve -> edit again to v3 -> verify prior approval is INVALIDATED!
        let rev2 = db
            .save_crm_followup(&SaveCrmFollowupInput {
                id: Some(fid.clone()),
                deal_id: Some(deal.id.clone()),
                company_id: Some(co.id.clone()),
                contact_id: Some(sarah.id.clone()),
                minion_id: Some(sales.id.clone()),
                due_at: thu_ms,
                channel_kind: Some("test_inbox".into()),
                app_id: None,
                recipient_name: Some("Sarah Chen".into()),
                recipient_email: "sarah@northstar.studio".into(),
                subject: "Northstar Studio Pricing Follow-up (Updated)".into(),
                body: "Hi Sarah, here is the 50-seat volume discount breakdown.".into(),
                attachment_item_ids: vec![sheet.id.clone()],
                mark_ready_for_review: true,
            })
            .unwrap();
        assert_eq!(rev2.followup.draft_revision, 2);
        assert_eq!(rev2.followup.status, "pending_approval");

        let approved_v2 = db
            .decide_crm_followup(&DecideCrmFollowupInput {
                followup_id: fid.clone(),
                action: "approve".into(),
                expected_draft_hash: Some(rev2.followup.draft_hash.clone()),
                note: Some("Looks accurate.".into()),
            })
            .unwrap();
        assert_eq!(approved_v2.followup.status, "approved");
        assert_eq!(approved_v2.followup.approved_revision, Some(2));

        // Editing an approved draft clears prior approval and logs 'invalidated'
        let rev3 = db
            .save_crm_followup(&SaveCrmFollowupInput {
                id: Some(fid.clone()),
                deal_id: Some(deal.id.clone()),
                company_id: Some(co.id.clone()),
                contact_id: Some(sarah.id.clone()),
                minion_id: Some(sales.id.clone()),
                due_at: thu_ms,
                channel_kind: Some("test_inbox".into()),
                app_id: None,
                recipient_name: Some("Sarah Chen".into()),
                recipient_email: "sarah@northstar.studio".into(),
                subject: "Northstar Studio Pricing Follow-up (Final)".into(),
                body: "Hi Sarah, final 50-seat volume pricing attached.".into(),
                attachment_item_ids: vec![sheet.id.clone()],
                mark_ready_for_review: true,
            })
            .unwrap();
        assert_eq!(rev3.followup.draft_revision, 3);
        assert_eq!(rev3.followup.status, "pending_approval");
        assert!(rev3.followup.approved_hash.is_none());
        assert!(rev3.decisions.iter().any(|d| d.decision == "invalidated"));

        // 5. Replace Library file to v2 -> stale attachment check BLOCKS send until draft refreshes to v2!
        replace_library_file_impl(
            &db,
            &ws,
            ReplaceLibraryFileInput {
                item_id: sheet.id.clone(),
                filename: "northstar-price-sheet.csv".into(),
                title: None,
                source_path: None,
                content_base64: Some(crate::cdp::base64_encode(b"Tier,Price\nEnterprise,$1050\n")),
                change_note: Some("Added 50-seat volume tier".into()),
            },
        )
        .unwrap();
        let stale_err = db
            .decide_crm_followup(&DecideCrmFollowupInput {
                followup_id: fid.clone(),
                action: "approve_and_send".into(),
                expected_draft_hash: Some(rev3.followup.draft_hash.clone()),
                note: None,
            })
            .unwrap_err();
        assert!(stale_err.contains("updated to v2"), "Expected stale attachment block, got: {stale_err}");

        // Refresh draft to v2 attachment (draft rev 4) -> approve & deliver ONCE to Local Test Inbox!
        let rev4 = db
            .save_crm_followup(&SaveCrmFollowupInput {
                id: Some(fid.clone()),
                deal_id: Some(deal.id.clone()),
                company_id: Some(co.id.clone()),
                contact_id: Some(sarah.id.clone()),
                minion_id: Some(sales.id.clone()),
                due_at: thu_ms,
                channel_kind: Some("test_inbox".into()),
                app_id: None,
                recipient_name: Some("Sarah Chen".into()),
                recipient_email: "sarah@northstar.studio".into(),
                subject: "Northstar Studio Pricing Follow-up (Final)".into(),
                body: "Hi Sarah, final 50-seat volume pricing attached (v2 sheet).".into(),
                attachment_item_ids: vec![sheet.id.clone()],
                mark_ready_for_review: true,
            })
            .unwrap();
        assert_eq!(rev4.followup.attachments[0].version_number, 2);
        assert!(!rev4.followup.has_stale_attachments);

        let delivered = db
            .decide_crm_followup(&DecideCrmFollowupInput {
                followup_id: fid.clone(),
                action: "approve_and_send".into(),
                expected_draft_hash: Some(rev4.followup.draft_hash.clone()),
                note: Some("Approved v2 sheet for test inbox.".into()),
            })
            .unwrap();
        assert_eq!(delivered.followup.status, "delivered");
        assert_eq!(delivered.deliveries.len(), 1);
        assert_eq!(delivered.deliveries[0].channel_kind, "test_inbox");
        assert_eq!(delivered.deliveries[0].attachments[0].version_number, 2);

        // Second send attempt must be rejected (exactly one delivery!)
        assert!(db
            .decide_crm_followup(&DecideCrmFollowupInput {
                followup_id: fid.clone(),
                action: "approve_and_send".into(),
                expected_draft_hash: Some(rev4.followup.draft_hash.clone()),
                note: None,
            })
            .is_err());

        // Local Test Inbox shows exactly 1 delivery; Customer History has decisions + 1 delivery
        let inbox = db.list_crm_test_inbox(20).unwrap();
        assert_eq!(inbox.len(), 1);
        let contact_hist = db.get_crm_contact_detail(&sarah.id).unwrap();
        assert_eq!(
            contact_hist
                .activities
                .iter()
                .filter(|a| a.kind == "followup_delivery")
                .count(),
            1
        );
        assert!(
            contact_hist
                .activities
                .iter()
                .filter(|a| a.kind == "followup_decision")
                .count()
                >= 2
        );

        // MCP B.10 ACL check: CFO bot gets Sales-only attachment redacted cleanly
        let cfo_fu = db
            .list_followups_for_minion(&cfo.id, Some(&deal.id), None, 20)
            .unwrap();
        assert_eq!(cfo_fu["redactedRestrictedAttachments"], 1);

        // 6. Auto-stop when a deal closes (Won)!
        let future_fu = db
            .save_crm_followup(&SaveCrmFollowupInput {
                id: None,
                deal_id: Some(deal.id.clone()),
                company_id: Some(co.id.clone()),
                contact_id: Some(sarah.id.clone()),
                minion_id: Some(sales.id.clone()),
                due_at: thu_ms + 86_400_000,
                channel_kind: Some("test_inbox".into()),
                app_id: None,
                recipient_name: Some("Sarah Chen".into()),
                recipient_email: "sarah@northstar.studio".into(),
                subject: "Check-in next week".into(),
                body: "Checking in on contract signature.".into(),
                attachment_item_ids: vec![],
                mark_ready_for_review: false,
            })
            .unwrap();
        db.move_crm_deal_stage(&MoveCrmDealStageInput {
            deal_id: deal.id.clone(),
            stage_id: "stage-won".into(),
            target_position: None,
            close_reason: Some("Signed annual order form".into()),
        })
        .unwrap();
        let stopped_by_close = db.get_crm_followup_detail(&future_fu.followup.id).unwrap();
        assert_eq!(stopped_by_close.followup.status, "stopped");
        assert!(stopped_by_close.followup.stopped_reason.contains("Won"));

        // 7. Auto-stop when a lead opts out!
        let deal2 = db
            .save_crm_deal(&SaveCrmDealInput {
                id: None,
                title: "Northstar Studio Add-on".into(),
                company_id: Some(co.id.clone()),
                primary_contact_id: Some(sarah.id.clone()),
                stage_id: Some("stage-lead".into()),
                amount_minor: Some(600_000),
                currency: Some("USD".into()),
                manual_probability: None,
                clear_manual_probability: false,
                expected_close_date: None,
                close_reason: None,
                owner_minion_id: Some(sales.id.clone()),
                next_step: None,
                summary: None,
            })
            .unwrap();
        let opt_out_fu = db
            .save_crm_followup(&SaveCrmFollowupInput {
                id: None,
                deal_id: Some(deal2.id.clone()),
                company_id: Some(co.id.clone()),
                contact_id: Some(sarah.id.clone()),
                minion_id: Some(sales.id.clone()),
                due_at: thu_ms + 2 * 86_400_000,
                channel_kind: Some("test_inbox".into()),
                app_id: None,
                recipient_name: Some("Sarah Chen".into()),
                recipient_email: "sarah@northstar.studio".into(),
                subject: "Add-on intro".into(),
                body: "Quick note on add-on modules.".into(),
                attachment_item_ids: vec![],
                mark_ready_for_review: false,
            })
            .unwrap();
        db.save_crm_contact(&SaveCrmContactInput {
            id: Some(sarah.id.clone()),
            company_id: Some(co.id.clone()),
            full_name: "Sarah Chen".into(),
            job_title: Some("Founder".into()),
            email: Some("sarah@northstar.studio".into()),
            phone: None,
            preferred_channel: Some("email".into()),
            consent_status: Some("opted_out".into()),
            notes_summary: None,
            owner_minion_id: Some(sales.id.clone()),
        })
        .unwrap();
        let stopped_by_optout = db.get_crm_followup_detail(&opt_out_fu.followup.id).unwrap();
        assert_eq!(stopped_by_optout.followup.status, "stopped");
        assert!(stopped_by_optout.followup.stopped_reason.contains("opted out"));

        // Creating a new follow-up for an opted-out contact is rejected cleanly
        assert!(db
            .save_crm_followup(&SaveCrmFollowupInput {
                id: None,
                deal_id: Some(deal2.id.clone()),
                company_id: Some(co.id.clone()),
                contact_id: Some(sarah.id.clone()),
                minion_id: Some(sales.id.clone()),
                due_at: thu_ms + 3 * 86_400_000,
                channel_kind: Some("test_inbox".into()),
                app_id: None,
                recipient_name: Some("Sarah Chen".into()),
                recipient_email: "sarah@northstar.studio".into(),
                subject: "Blocked".into(),
                body: "Should be blocked.".into(),
                attachment_item_ids: vec![],
                mark_ready_for_review: false,
            })
            .is_err());

        // 8. Reopen database and verify full persistence!
        drop(db);
        let reopened = Database::open(&dir.path().join("mbots.db")).unwrap();
        assert_eq!(reopened.list_crm_test_inbox(20).unwrap().len(), 1);
        assert_eq!(
            reopened.get_crm_followup_detail(&fid).unwrap().followup.status,
            "delivered"
        );
        assert_eq!(
            reopened
                .get_crm_followup_detail(&opt_out_fu.followup.id)
                .unwrap()
                .followup
                .status,
            "stopped"
        );
    }
}
