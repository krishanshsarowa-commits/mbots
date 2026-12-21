use crate::db::{generate_id, now_unix_ms, Database};
use crate::library::check_library_access_for_minion_with_conn;
use rusqlite::{params, types::Value, Connection, OptionalExtension};
use serde::{Deserialize, Serialize};
use serde_json::{json, Value as JsonValue};
use std::collections::HashSet;

pub const VALID_CONSENT_STATUSES: &[&str] = &["unknown", "opted_in", "opted_out"];
pub const VALID_PREFERRED_CHANNELS: &[&str] = &["email", "phone", "slack", "chat"];
pub const VALID_NOTE_KINDS: &[&str] = &["note", "call", "meeting"];
pub const VALID_ACTIVITY_KINDS: &[&str] = &[
    "note",
    "call",
    "meeting",
    "message",
    "file",
    "conversation",
    "stage_change",
    "followup_decision",
    "followup_delivery",
    "followup_stopped",
];
pub const VALID_STAGE_OUTCOMES: &[&str] = &["open", "won", "lost"];

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct CrmCompany {
    pub id: String,
    pub name: String,
    pub domain: Option<String>,
    pub industry: Option<String>,
    pub website: Option<String>,
    pub phone: Option<String>,
    pub location: Option<String>,
    pub summary: String,
    pub owner_minion_id: Option<String>,
    pub archived: bool,
    pub contact_count: i64,
    pub deal_count: i64,
    pub activity_count: i64,
    pub last_activity_at: Option<i64>,
    pub created_at: i64,
    pub updated_at: i64,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct CrmContact {
    pub id: String,
    pub company_id: Option<String>,
    pub company_name: Option<String>,
    pub company_domain: Option<String>,
    pub full_name: String,
    pub job_title: Option<String>,
    pub email: Option<String>,
    pub phone: Option<String>,
    pub preferred_channel: Option<String>,
    pub consent_status: String,
    pub notes_summary: String,
    pub owner_minion_id: Option<String>,
    pub archived: bool,
    pub deal_count: i64,
    pub activity_count: i64,
    pub last_activity_at: Option<i64>,
    pub created_at: i64,
    pub updated_at: i64,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct CrmStage {
    pub id: String,
    pub name: String,
    pub sort_order: i64,
    pub default_probability: i64,
    pub outcome: String, // "open" | "won" | "lost"
    pub is_default: bool,
    pub deal_count: i64,
    pub created_at: i64,
    pub updated_at: i64,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct CrmDeal {
    pub id: String,
    pub title: String,
    pub company_id: Option<String>,
    pub company_name: Option<String>,
    pub primary_contact_id: Option<String>,
    pub primary_contact_name: Option<String>,
    pub primary_contact_email: Option<String>,
    pub stage_id: String,
    pub stage_name: String,
    pub stage_outcome: String,
    pub stage_default_probability: i64,
    pub stage_position: i64,
    pub amount_minor: i64,
    pub currency: String,
    pub manual_probability: Option<i64>,
    pub effective_probability: i64,
    pub expected_close_date: Option<String>,
    pub closed_at: Option<i64>,
    pub close_reason: String,
    pub owner_minion_id: Option<String>,
    pub owner_minion_name: Option<String>,
    pub owner_minion_role_name: Option<String>,
    pub owner_minion_character_id: Option<String>,
    pub owner_minion_palette_id: Option<String>,
    pub owner_minion_archived: bool,
    pub next_step: String,
    pub summary: String,
    pub archived: bool,
    pub activity_count: i64,
    pub last_activity_at: Option<i64>,
    pub created_at: i64,
    pub updated_at: i64,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct CrmActivity {
    pub id: String,
    pub company_id: Option<String>,
    pub company_name_snapshot: Option<String>,
    pub contact_id: Option<String>,
    pub contact_name_snapshot: Option<String>,
    pub deal_id: Option<String>,
    pub deal_title_snapshot: Option<String>,
    pub kind: String,
    pub direction: Option<String>,
    pub title: String,
    pub body: String,
    pub author_kind: String,
    pub author_name: String,
    pub minion_id: Option<String>,
    pub app_id: Option<String>,
    pub app_slug: Option<String>,
    pub app_name_snapshot: Option<String>,
    pub external_message_id: Option<String>,
    pub external_thread_ref: Option<String>,
    pub sender_ref: Option<String>,
    pub recipient_ref: Option<String>,
    pub library_item_id: Option<String>,
    pub library_version_number: Option<i64>,
    pub library_title_snapshot: Option<String>,
    pub thread_id: Option<String>,
    pub channel_id: Option<String>,
    pub message_id: Option<String>,
    pub conversation_title_snapshot: Option<String>,
    pub permission_checked_at: Option<i64>,
    pub occurred_at: i64,
    pub created_at: i64,
    pub updated_at: i64,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct CrmListPage<T> {
    pub items: Vec<T>,
    pub total: i64,
    pub has_more: bool,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct CrmCompanyDetail {
    pub company: CrmCompany,
    pub contacts: Vec<CrmContact>,
    pub deals: Vec<CrmDeal>,
    pub activities: Vec<CrmActivity>,
    pub total_activities: i64,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct CrmContactDetail {
    pub contact: CrmContact,
    pub company: Option<CrmCompany>,
    pub deals: Vec<CrmDeal>,
    pub activities: Vec<CrmActivity>,
    pub total_activities: i64,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct CrmDealDetail {
    pub deal: CrmDeal,
    pub stage: CrmStage,
    pub company: Option<CrmCompany>,
    pub primary_contact: Option<CrmContact>,
    pub activities: Vec<CrmActivity>,
    pub total_activities: i64,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct CrmDuplicateCandidate {
    pub entity_kind: String, // "company" | "contact"
    pub id: String,
    pub display_name: String,
    pub subtitle: String,
    pub match_reason: String,
    pub exact_conflict: bool,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct LinkablePermittedMessage {
    pub app_id: String,
    pub app_slug: String,
    pub app_name: String,
    pub external_message_id: String,
    pub external_thread_ref: Option<String>,
    pub direction: String,
    pub subject: String,
    pub snippet: String,
    pub sender_ref: Option<String>,
    pub recipient_ref: Option<String>,
    pub occurred_at: i64,
    pub source_kind: String, // "approval" | "app_sync"
    pub already_linked: bool,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct CrmLinkableThread {
    pub thread_id: String,
    pub minion_id: String,
    pub minion_name: String,
    pub title: String,
    pub message_count: i64,
    pub updated_at: i64,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct CrmLinkableChannel {
    pub channel_id: String,
    pub name: String,
    pub description: String,
    pub updated_at: i64,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct CrmLinkableConversations {
    pub threads: Vec<CrmLinkableThread>,
    pub channels: Vec<CrmLinkableChannel>,
}

#[derive(Debug, Clone, Default, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct CrmListQuery {
    pub search: Option<String>,
    pub company_id: Option<String>,
    pub consent_status: Option<String>,
    pub include_archived: Option<bool>,
    pub limit: Option<i64>,
    pub offset: Option<i64>,
}

#[derive(Debug, Clone, Default, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct CrmActivityQuery {
    pub company_id: Option<String>,
    pub contact_id: Option<String>,
    #[serde(default)]
    pub deal_id: Option<String>,
    pub kind: Option<String>,
    pub limit: Option<i64>,
    pub offset: Option<i64>,
}

#[derive(Debug, Clone, Default, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct CrmDealQuery {
    pub search: Option<String>,
    pub stage_id: Option<String>,
    pub outcome: Option<String>, // "open" | "won" | "lost"
    pub owner_minion_id: Option<String>,
    pub unassigned_only: Option<bool>,
    pub company_id: Option<String>,
    pub contact_id: Option<String>,
    pub currency: Option<String>,
    pub include_archived: Option<bool>,
    pub sort_by: Option<String>,
    pub sort_dir: Option<String>,
    pub limit: Option<i64>,
    pub offset: Option<i64>,
}

#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct SaveCrmStageInput {
    pub id: Option<String>,
    pub name: String,
    pub default_probability: i64,
    pub outcome: String, // "open" | "won" | "lost"
}

#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct SaveCrmDealInput {
    pub id: Option<String>,
    pub title: String,
    pub company_id: Option<String>,
    pub primary_contact_id: Option<String>,
    pub stage_id: Option<String>,
    pub amount_minor: Option<i64>,
    pub currency: Option<String>,
    pub manual_probability: Option<i64>,
    #[serde(default)]
    pub clear_manual_probability: bool,
    pub expected_close_date: Option<String>,
    pub close_reason: Option<String>,
    pub owner_minion_id: Option<String>,
    pub next_step: Option<String>,
    pub summary: Option<String>,
}

#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct MoveCrmDealStageInput {
    pub deal_id: String,
    pub stage_id: String,
    pub target_position: Option<i64>,
    pub close_reason: Option<String>,
}

#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct SaveCrmCompanyInput {
    pub id: Option<String>,
    pub name: String,
    pub domain: Option<String>,
    pub industry: Option<String>,
    pub website: Option<String>,
    pub phone: Option<String>,
    pub location: Option<String>,
    pub summary: Option<String>,
    pub owner_minion_id: Option<String>,
    pub allow_duplicate: Option<bool>,
}

#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct SaveCrmContactInput {
    pub id: Option<String>,
    pub company_id: Option<String>,
    pub full_name: String,
    pub job_title: Option<String>,
    pub email: Option<String>,
    pub phone: Option<String>,
    pub preferred_channel: Option<String>,
    pub consent_status: Option<String>,
    pub notes_summary: Option<String>,
    pub owner_minion_id: Option<String>,
}

#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct CheckCrmDuplicatesInput {
    pub entity_kind: String, // "company" | "contact"
    pub exclude_id: Option<String>,
    pub name: Option<String>,
    pub domain: Option<String>,
    pub email: Option<String>,
    pub phone: Option<String>,
    pub company_id: Option<String>,
}

#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct AddCrmNoteInput {
    pub company_id: Option<String>,
    pub contact_id: Option<String>,
    #[serde(default)]
    pub deal_id: Option<String>,
    pub kind: Option<String>, // "note" | "call" | "meeting"
    pub title: String,
    pub body: String,
    pub occurred_at: Option<i64>,
}

#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct LinkCrmFileInput {
    pub company_id: Option<String>,
    pub contact_id: Option<String>,
    #[serde(default)]
    pub deal_id: Option<String>,
    pub library_item_id: String,
    pub note: Option<String>,
}

#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct LinkCrmConversationInput {
    pub company_id: Option<String>,
    pub contact_id: Option<String>,
    #[serde(default)]
    pub deal_id: Option<String>,
    pub thread_id: Option<String>,
    pub channel_id: Option<String>,
    pub note: Option<String>,
}

#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct LinkCrmMessageInput {
    pub company_id: Option<String>,
    pub contact_id: Option<String>,
    #[serde(default)]
    pub deal_id: Option<String>,
    pub app_id: String,
    pub external_message_id: String,
    pub external_thread_ref: Option<String>,
    pub direction: Option<String>,
    pub subject: String,
    pub snippet: String,
    pub sender_ref: Option<String>,
    pub recipient_ref: Option<String>,
    pub occurred_at: Option<i64>,
}

// ---- Normalization helpers ----

fn opt_trimmed(raw: Option<&str>, max_chars: usize) -> Option<String> {
    let s = raw?.trim();
    if s.is_empty() {
        return None;
    }
    Some(s.chars().take(max_chars).collect())
}

pub fn normalize_company_name(raw: &str) -> String {
    let cleaned: String = raw
        .to_lowercase()
        .chars()
        .map(|c| if c.is_ascii_alphanumeric() { c } else { ' ' })
        .collect();
    let mut parts: Vec<&str> = cleaned.split_whitespace().collect();
    while let Some(last) = parts.last().copied() {
        if matches!(
            last,
            "inc" | "incorporated" | "llc" | "ltd" | "limited" | "corp" | "corporation" | "co" | "company" | "plc" | "gmbh"
        ) && parts.len() > 1
        {
            parts.pop();
        } else {
            break;
        }
    }
    parts.join(" ")
}

pub fn normalize_person_name(raw: &str) -> String {
    raw.split_whitespace()
        .collect::<Vec<_>>()
        .join(" ")
        .to_lowercase()
}

pub fn normalize_domain(raw: Option<&str>) -> Option<String> {
    let mut s = raw?.trim().to_lowercase();
    if s.is_empty() {
        return None;
    }
    for prefix in ["https://", "http://", "//"] {
        if let Some(rest) = s.strip_prefix(prefix) {
            s = rest.to_string();
        }
    }
    if let Some(host) = s.split(['/', '?', '#']).next() {
        s = host.to_string();
    }
    if let Some(at_pos) = s.rfind('@') {
        s = s[at_pos + 1..].to_string();
    }
    if let Some(rest) = s.strip_prefix("www.") {
        s = rest.to_string();
    }
    let s = s.trim_matches('.').trim().to_string();
    if s.is_empty() || !s.contains('.') || s.chars().any(char::is_whitespace) {
        return None;
    }
    Some(s)
}

pub fn normalize_email(raw: Option<&str>) -> Option<String> {
    let s = raw?.trim().to_lowercase();
    if s.is_empty() || !s.contains('@') || s.chars().any(char::is_whitespace) {
        return None;
    }
    Some(s)
}

pub fn normalize_phone(raw: Option<&str>) -> Option<String> {
    let digits: String = raw?.chars().filter(|c| c.is_ascii_digit()).collect();
    if digits.len() < 6 {
        return None;
    }
    Some(digits)
}

fn consent_rank(status: &str) -> u8 {
    match status {
        "opted_out" => 3,
        "opted_in" => 2,
        _ => 1,
    }
}

pub fn validate_currency(raw: Option<&str>) -> Result<String, String> {
    let trimmed = raw.map(str::trim).filter(|s| !s.is_empty()).unwrap_or("USD");
    let upper = trimmed.to_ascii_uppercase();
    if upper.len() != 3 || !upper.chars().all(|c| c.is_ascii_alphabetic()) {
        return Err("Use a 3-letter currency code such as USD, EUR, or GBP.".into());
    }
    Ok(upper)
}

pub fn validate_expected_close_date(raw: Option<&str>) -> Result<Option<String>, String> {
    let Some(trimmed) = raw.map(str::trim).filter(|s| !s.is_empty()) else {
        return Ok(None);
    };
    let parts: Vec<&str> = trimmed.split('-').collect();
    if parts.len() != 3 || parts[0].len() != 4 || parts[1].len() != 2 || parts[2].len() != 2 {
        return Err("Use YYYY-MM-DD for expected close date.".into());
    }
    let year: i32 = parts[0]
        .parse()
        .map_err(|_| "Use YYYY-MM-DD for expected close date.".to_string())?;
    let month: u32 = parts[1]
        .parse()
        .map_err(|_| "Use YYYY-MM-DD for expected close date.".to_string())?;
    let day: u32 = parts[2]
        .parse()
        .map_err(|_| "Use YYYY-MM-DD for expected close date.".to_string())?;
    if !(1970..=2100).contains(&year) || !(1..=12).contains(&month) {
        return Err("Enter a valid expected close date.".into());
    }
    let is_leap = (year % 4 == 0 && year % 100 != 0) || (year % 400 == 0);
    let max_day = match month {
        1 | 3 | 5 | 7 | 8 | 10 | 12 => 31,
        4 | 6 | 9 | 11 => 30,
        2 => {
            if is_leap {
                29
            } else {
                28
            }
        }
        _ => 0,
    };
    if day < 1 || day > max_day {
        return Err("Enter a valid calendar day for expected close date.".into());
    }
    Ok(Some(format!("{year:04}-{month:02}-{day:02}")))
}

fn map_company_row(row: &rusqlite::Row<'_>) -> rusqlite::Result<CrmCompany> {
    Ok(CrmCompany {
        id: row.get(0)?,
        name: row.get(1)?,
        domain: row.get(2)?,
        industry: row.get(3)?,
        website: row.get(4)?,
        phone: row.get(5)?,
        location: row.get(6)?,
        summary: row.get(7)?,
        owner_minion_id: row.get(8)?,
        archived: row.get::<_, i64>(9)? != 0,
        contact_count: row.get(10)?,
        deal_count: row.get(11)?,
        activity_count: row.get(12)?,
        last_activity_at: row.get(13)?,
        created_at: row.get(14)?,
        updated_at: row.get(15)?,
    })
}

fn map_contact_row(row: &rusqlite::Row<'_>) -> rusqlite::Result<CrmContact> {
    Ok(CrmContact {
        id: row.get(0)?,
        company_id: row.get(1)?,
        company_name: row.get(2)?,
        company_domain: row.get(3)?,
        full_name: row.get(4)?,
        job_title: row.get(5)?,
        email: row.get(6)?,
        phone: row.get(7)?,
        preferred_channel: row.get(8)?,
        consent_status: row.get(9)?,
        notes_summary: row.get(10)?,
        owner_minion_id: row.get(11)?,
        archived: row.get::<_, i64>(12)? != 0,
        deal_count: row.get(13)?,
        activity_count: row.get(14)?,
        last_activity_at: row.get(15)?,
        created_at: row.get(16)?,
        updated_at: row.get(17)?,
    })
}

fn map_stage_row(row: &rusqlite::Row<'_>) -> rusqlite::Result<CrmStage> {
    Ok(CrmStage {
        id: row.get(0)?,
        name: row.get(1)?,
        sort_order: row.get(2)?,
        default_probability: row.get(3)?,
        outcome: row.get(4)?,
        is_default: row.get::<_, i64>(5)? != 0,
        deal_count: row.get(6)?,
        created_at: row.get(7)?,
        updated_at: row.get(8)?,
    })
}

fn map_deal_row(row: &rusqlite::Row<'_>) -> rusqlite::Result<CrmDeal> {
    let stage_default_probability: i64 = row.get(10)?;
    let manual_probability: Option<i64> = row.get(14)?;
    let owner_minion_id: Option<String> = row.get(18)?;
    let live_owner_name: Option<String> = row.get(19)?;
    let live_owner_role: Option<String> = row.get(20)?;
    let live_owner_char: Option<String> = row.get(21)?;
    let live_owner_palette: Option<String> = row.get(22)?;
    let snapshot_owner_name: Option<String> = row.get(23)?;
    let snapshot_owner_role: Option<String> = row.get(24)?;

    let owner_minion_archived = owner_minion_id.is_none()
        && snapshot_owner_name
            .as_deref()
            .is_some_and(|s| !s.trim().is_empty());
    let owner_minion_name = live_owner_name.or(snapshot_owner_name);
    let owner_minion_role_name = live_owner_role.or(snapshot_owner_role);

    Ok(CrmDeal {
        id: row.get(0)?,
        title: row.get(1)?,
        company_id: row.get(2)?,
        company_name: row.get(3)?,
        primary_contact_id: row.get(4)?,
        primary_contact_name: row.get(5)?,
        primary_contact_email: row.get(6)?,
        stage_id: row.get(7)?,
        stage_name: row.get(8)?,
        stage_outcome: row.get(9)?,
        stage_default_probability,
        stage_position: row.get(11)?,
        amount_minor: row.get(12)?,
        currency: row.get(13)?,
        manual_probability,
        effective_probability: manual_probability.unwrap_or(stage_default_probability),
        expected_close_date: row.get(15)?,
        closed_at: row.get(16)?,
        close_reason: row.get(17)?,
        owner_minion_id,
        owner_minion_name,
        owner_minion_role_name,
        owner_minion_character_id: live_owner_char,
        owner_minion_palette_id: live_owner_palette,
        owner_minion_archived,
        next_step: row.get(25)?,
        summary: row.get(26)?,
        archived: row.get::<_, i64>(27)? != 0,
        activity_count: row.get(28)?,
        last_activity_at: row.get(29)?,
        created_at: row.get(30)?,
        updated_at: row.get(31)?,
    })
}

fn map_activity_row(row: &rusqlite::Row<'_>) -> rusqlite::Result<CrmActivity> {
    Ok(CrmActivity {
        id: row.get(0)?,
        company_id: row.get(1)?,
        company_name_snapshot: row.get(2)?,
        contact_id: row.get(3)?,
        contact_name_snapshot: row.get(4)?,
        deal_id: row.get(5)?,
        deal_title_snapshot: row.get(6)?,
        kind: row.get(7)?,
        direction: row.get(8)?,
        title: row.get(9)?,
        body: row.get(10)?,
        author_kind: row.get(11)?,
        author_name: row.get(12)?,
        minion_id: row.get(13)?,
        app_id: row.get(14)?,
        app_slug: row.get(15)?,
        app_name_snapshot: row.get(16)?,
        external_message_id: row.get(17)?,
        external_thread_ref: row.get(18)?,
        sender_ref: row.get(19)?,
        recipient_ref: row.get(20)?,
        library_item_id: row.get(21)?,
        library_version_number: row.get(22)?,
        library_title_snapshot: row.get(23)?,
        thread_id: row.get(24)?,
        channel_id: row.get(25)?,
        message_id: row.get(26)?,
        conversation_title_snapshot: row.get(27)?,
        permission_checked_at: row.get(28)?,
        occurred_at: row.get(29)?,
        created_at: row.get(30)?,
        updated_at: row.get(31)?,
    })
}

const COMPANY_SELECT_SQL: &str = "
    SELECT
        co.id, co.name, co.domain, co.industry, co.website, co.phone, co.location,
        co.summary, co.owner_minion_id, co.archived,
        (SELECT COUNT(*) FROM crm_contacts ct WHERE ct.company_id = co.id AND ct.archived = 0) AS contact_count,
        (SELECT COUNT(*) FROM crm_deals d WHERE d.company_id = co.id AND d.archived = 0) AS deal_count,
        (SELECT COUNT(*) FROM crm_activities a WHERE a.company_id = co.id) AS activity_count,
        (SELECT MAX(a.occurred_at) FROM crm_activities a WHERE a.company_id = co.id) AS last_activity_at,
        co.created_at, co.updated_at
    FROM crm_companies co
";

const CONTACT_SELECT_SQL: &str = "
    SELECT
        ct.id, ct.company_id, co.name, co.domain,
        ct.full_name, ct.job_title, ct.email, ct.phone,
        ct.preferred_channel, ct.consent_status, ct.notes_summary,
        ct.owner_minion_id, ct.archived,
        (SELECT COUNT(*) FROM crm_deals d WHERE d.primary_contact_id = ct.id AND d.archived = 0) AS deal_count,
        (SELECT COUNT(*) FROM crm_activities a WHERE a.contact_id = ct.id) AS activity_count,
        (SELECT MAX(a.occurred_at) FROM crm_activities a WHERE a.contact_id = ct.id) AS last_activity_at,
        ct.created_at, ct.updated_at
    FROM crm_contacts ct
    LEFT JOIN crm_companies co ON co.id = ct.company_id
";

const STAGE_SELECT_SQL: &str = "
    SELECT
        s.id, s.name, s.sort_order, s.default_probability, s.outcome, s.is_default,
        (SELECT COUNT(*) FROM crm_deals d WHERE d.stage_id = s.id AND d.archived = 0) AS deal_count,
        s.created_at, s.updated_at
    FROM crm_stages s
";

const DEAL_SELECT_SQL: &str = "
    SELECT
        d.id,
        d.title,
        d.company_id,
        co.name,
        d.primary_contact_id,
        ct.full_name,
        ct.email,
        d.stage_id,
        s.name,
        s.outcome,
        s.default_probability,
        d.stage_position,
        d.amount_minor,
        d.currency,
        d.manual_probability,
        d.expected_close_date,
        d.closed_at,
        d.close_reason,
        d.owner_minion_id,
        m.name,
        r.name,
        m.character_id,
        m.palette_id,
        d.owner_minion_name_snapshot,
        d.owner_minion_role_snapshot,
        d.next_step,
        d.summary,
        d.archived,
        (SELECT COUNT(*) FROM crm_activities a WHERE a.deal_id = d.id) AS activity_count,
        (SELECT MAX(a.occurred_at) FROM crm_activities a WHERE a.deal_id = d.id) AS last_activity_at,
        d.created_at,
        d.updated_at
    FROM crm_deals d
    JOIN crm_stages s ON s.id = d.stage_id
    LEFT JOIN crm_companies co ON co.id = d.company_id
    LEFT JOIN crm_contacts ct ON ct.id = d.primary_contact_id
    LEFT JOIN minions m ON m.id = d.owner_minion_id
    LEFT JOIN roles r ON r.id = m.role_id
";

const ACTIVITY_SELECT_SQL: &str = "
    SELECT
        a.id,
        a.company_id,
        co.name,
        a.contact_id,
        ct.full_name,
        a.deal_id,
        d.title,
        a.kind,
        a.direction,
        a.title,
        a.body,
        a.author_kind,
        a.author_name,
        a.minion_id,
        a.app_id,
        a.app_slug,
        a.app_name_snapshot,
        a.external_message_id,
        a.external_thread_ref,
        a.sender_ref,
        a.recipient_ref,
        a.library_item_id,
        a.library_version_number,
        a.library_title_snapshot,
        a.thread_id,
        a.channel_id,
        a.message_id,
        a.conversation_title_snapshot,
        a.permission_checked_at,
        a.occurred_at,
        a.created_at,
        a.updated_at
    FROM crm_activities a
    LEFT JOIN crm_companies co ON co.id = a.company_id
    LEFT JOIN crm_contacts ct ON ct.id = a.contact_id
    LEFT JOIN crm_deals d ON d.id = a.deal_id
";

fn get_company_with_conn(conn: &Connection, id: &str) -> Result<CrmCompany, String> {
    let sql = format!("{COMPANY_SELECT_SQL} WHERE co.id = ?1");
    conn.query_row(&sql, params![id], map_company_row)
        .optional()
        .map_err(|e| format!("Failed to load company: {e}"))?
        .ok_or_else(|| "Company not found.".to_string())
}

fn get_contact_with_conn(conn: &Connection, id: &str) -> Result<CrmContact, String> {
    let sql = format!("{CONTACT_SELECT_SQL} WHERE ct.id = ?1");
    conn.query_row(&sql, params![id], map_contact_row)
        .optional()
        .map_err(|e| format!("Failed to load contact: {e}"))?
        .ok_or_else(|| "Contact not found.".to_string())
}

fn get_stage_with_conn(conn: &Connection, id: &str) -> Result<CrmStage, String> {
    let sql = format!("{STAGE_SELECT_SQL} WHERE s.id = ?1");
    conn.query_row(&sql, params![id], map_stage_row)
        .optional()
        .map_err(|e| format!("Failed to load pipeline stage: {e}"))?
        .ok_or_else(|| "Pipeline stage not found.".to_string())
}

fn get_deal_with_conn(conn: &Connection, id: &str) -> Result<CrmDeal, String> {
    let sql = format!("{DEAL_SELECT_SQL} WHERE d.id = ?1");
    conn.query_row(&sql, params![id], map_deal_row)
        .optional()
        .map_err(|e| format!("Failed to load deal: {e}"))?
        .ok_or_else(|| "Deal not found.".to_string())
}

pub(crate) fn get_deal_with_conn_for_reports(conn: &Connection, id: &str) -> Result<CrmDeal, String> {
    get_deal_with_conn(conn, id)
}

fn get_activity_with_conn(conn: &Connection, id: &str) -> Result<CrmActivity, String> {
    let sql = format!("{ACTIVITY_SELECT_SQL} WHERE a.id = ?1");
    conn.query_row(&sql, params![id], map_activity_row)
        .optional()
        .map_err(|e| format!("Failed to load activity: {e}"))?
        .ok_or_else(|| "History item not found.".to_string())
}

type TargetScope = (Option<String>, Option<String>, Option<String>);

fn resolve_target_scope(
    conn: &Connection,
    company_id: Option<&str>,
    contact_id: Option<&str>,
    deal_id: Option<&str>,
) -> Result<TargetScope, String> {
    let cleaned_deal = deal_id.map(str::trim).filter(|s| !s.is_empty());
    let cleaned_contact = contact_id.map(str::trim).filter(|s| !s.is_empty());
    let cleaned_company = company_id.map(str::trim).filter(|s| !s.is_empty());
    if cleaned_deal.is_none() && cleaned_contact.is_none() && cleaned_company.is_none() {
        return Err("Choose a deal, contact, or company first.".into());
    }
    let mut final_company = cleaned_company.map(ToString::to_string);
    let mut final_contact = cleaned_contact.map(ToString::to_string);
    let final_deal = if let Some(did) = cleaned_deal {
        let found: Option<(String, Option<String>, Option<String>)> = conn
            .query_row(
                "SELECT id, company_id, primary_contact_id FROM crm_deals WHERE id = ?1",
                params![did],
                |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?)),
            )
            .optional()
            .map_err(|e| format!("Failed to verify deal: {e}"))?;
        let Some((id, linked_co, linked_ct)) = found else {
            return Err("Selected deal does not exist.".into());
        };
        if final_company.is_none() {
            final_company = linked_co;
        }
        if final_contact.is_none() {
            final_contact = linked_ct;
        }
        Some(id)
    } else {
        None
    };

    if let Some(ref cid) = final_contact {
        let found: Option<(String, Option<String>)> = conn
            .query_row(
                "SELECT id, company_id FROM crm_contacts WHERE id = ?1",
                params![cid],
                |r| Ok((r.get(0)?, r.get(1)?)),
            )
            .optional()
            .map_err(|e| format!("Failed to verify contact: {e}"))?;
        let Some((_, linked_co)) = found else {
            return Err("Selected contact does not exist.".into());
        };
        if final_company.is_none() {
            final_company = linked_co;
        }
    }

    if let Some(ref co_id) = final_company {
        let exists: i64 = conn
            .query_row(
                "SELECT COUNT(*) FROM crm_companies WHERE id = ?1",
                params![co_id],
                |r| r.get(0),
            )
            .map_err(|e| format!("Failed to verify company: {e}"))?;
        if exists == 0 {
            return Err("Selected company does not exist.".into());
        }
    }

    Ok((final_company, final_contact, final_deal))
}

fn find_company_duplicates_with_conn(
    conn: &Connection,
    exclude_id: Option<&str>,
    name: Option<&str>,
    domain: Option<&str>,
) -> Result<Vec<CrmDuplicateCandidate>, String> {
    let mut out = Vec::new();
    let mut seen = HashSet::new();
    let norm_domain = normalize_domain(domain);
    let norm_name = name
        .map(normalize_company_name)
        .filter(|s| !s.is_empty());

    if let Some(ref nd) = norm_domain {
        let mut stmt = conn
            .prepare(
                "SELECT id, name, domain, industry FROM crm_companies
                 WHERE archived = 0 AND normalized_domain = ?1 AND (?2 IS NULL OR id != ?2)
                 LIMIT 5",
            )
            .map_err(|e| format!("Failed to check company domain duplicates: {e}"))?;
        let rows = stmt
            .query_map(params![nd, exclude_id], |r| {
                Ok((
                    r.get::<_, String>(0)?,
                    r.get::<_, String>(1)?,
                    r.get::<_, Option<String>>(2)?,
                    r.get::<_, Option<String>>(3)?,
                ))
            })
            .map_err(|e| format!("Failed to query company domain duplicates: {e}"))?;
        for row in rows {
            let (id, cname, dom, ind) = row.map_err(|e| e.to_string())?;
            if seen.insert(id.clone()) {
                let sub = [dom, ind].into_iter().flatten().collect::<Vec<_>>().join(" · ");
                out.push(CrmDuplicateCandidate {
                    entity_kind: "company".into(),
                    id,
                    display_name: cname,
                    subtitle: sub,
                    match_reason: format!("Same website domain ({nd})"),
                    exact_conflict: true,
                });
            }
        }
    }

    if let Some(ref nn) = norm_name {
        let mut stmt = conn
            .prepare(
                "SELECT id, name, domain, industry FROM crm_companies
                 WHERE archived = 0 AND normalized_name = ?1 AND (?2 IS NULL OR id != ?2)
                 LIMIT 5",
            )
            .map_err(|e| format!("Failed to check company name duplicates: {e}"))?;
        let rows = stmt
            .query_map(params![nn, exclude_id], |r| {
                Ok((
                    r.get::<_, String>(0)?,
                    r.get::<_, String>(1)?,
                    r.get::<_, Option<String>>(2)?,
                    r.get::<_, Option<String>>(3)?,
                ))
            })
            .map_err(|e| format!("Failed to query company name duplicates: {e}"))?;
        for row in rows {
            let (id, cname, dom, ind) = row.map_err(|e| e.to_string())?;
            if seen.insert(id.clone()) {
                let sub = [dom, ind].into_iter().flatten().collect::<Vec<_>>().join(" · ");
                out.push(CrmDuplicateCandidate {
                    entity_kind: "company".into(),
                    id,
                    display_name: cname,
                    subtitle: sub,
                    match_reason: "Matching company name".into(),
                    exact_conflict: false,
                });
            }
        }
    }

    Ok(out)
}

fn find_contact_duplicates_with_conn(
    conn: &Connection,
    exclude_id: Option<&str>,
    full_name: Option<&str>,
    email: Option<&str>,
    phone: Option<&str>,
    company_id: Option<&str>,
) -> Result<Vec<CrmDuplicateCandidate>, String> {
    let mut out = Vec::new();
    let mut seen = HashSet::new();
    let norm_email = normalize_email(email);
    let norm_phone = normalize_phone(phone);
    let norm_name = full_name
        .map(normalize_person_name)
        .filter(|s| !s.is_empty());

    if let Some(ref ne) = norm_email {
        let mut stmt = conn
            .prepare(
                "SELECT ct.id, ct.full_name, ct.email, co.name
                 FROM crm_contacts ct
                 LEFT JOIN crm_companies co ON co.id = ct.company_id
                 WHERE ct.archived = 0 AND ct.normalized_email = ?1 AND (?2 IS NULL OR ct.id != ?2)
                 LIMIT 5",
            )
            .map_err(|e| format!("Failed to check email duplicates: {e}"))?;
        let rows = stmt
            .query_map(params![ne, exclude_id], |r| {
                Ok((
                    r.get::<_, String>(0)?,
                    r.get::<_, String>(1)?,
                    r.get::<_, Option<String>>(2)?,
                    r.get::<_, Option<String>>(3)?,
                ))
            })
            .map_err(|e| format!("Failed to query email duplicates: {e}"))?;
        for row in rows {
            let (id, name, em, co) = row.map_err(|e| e.to_string())?;
            if seen.insert(id.clone()) {
                let sub = [co, em].into_iter().flatten().collect::<Vec<_>>().join(" · ");
                out.push(CrmDuplicateCandidate {
                    entity_kind: "contact".into(),
                    id,
                    display_name: name,
                    subtitle: sub,
                    match_reason: format!("Same email address ({ne})"),
                    exact_conflict: true,
                });
            }
        }
    }

    if let Some(ref np) = norm_phone {
        let mut stmt = conn
            .prepare(
                "SELECT ct.id, ct.full_name, ct.phone, co.name
                 FROM crm_contacts ct
                 LEFT JOIN crm_companies co ON co.id = ct.company_id
                 WHERE ct.archived = 0 AND ct.normalized_phone = ?1 AND (?2 IS NULL OR ct.id != ?2)
                 LIMIT 5",
            )
            .map_err(|e| format!("Failed to check phone duplicates: {e}"))?;
        let rows = stmt
            .query_map(params![np, exclude_id], |r| {
                Ok((
                    r.get::<_, String>(0)?,
                    r.get::<_, String>(1)?,
                    r.get::<_, Option<String>>(2)?,
                    r.get::<_, Option<String>>(3)?,
                ))
            })
            .map_err(|e| format!("Failed to query phone duplicates: {e}"))?;
        for row in rows {
            let (id, name, ph, co) = row.map_err(|e| e.to_string())?;
            if seen.insert(id.clone()) {
                let sub = [co, ph].into_iter().flatten().collect::<Vec<_>>().join(" · ");
                out.push(CrmDuplicateCandidate {
                    entity_kind: "contact".into(),
                    id,
                    display_name: name,
                    subtitle: sub,
                    match_reason: "Same phone number".into(),
                    exact_conflict: false,
                });
            }
        }
    }

    if let Some(ref nn) = norm_name {
        let mut stmt = conn
            .prepare(
                "SELECT ct.id, ct.full_name, ct.email, co.name, ct.company_id
                 FROM crm_contacts ct
                 LEFT JOIN crm_companies co ON co.id = ct.company_id
                 WHERE ct.archived = 0 AND ct.normalized_name = ?1 AND (?2 IS NULL OR ct.id != ?2)
                 LIMIT 5",
            )
            .map_err(|e| format!("Failed to check name duplicates: {e}"))?;
        let rows = stmt
            .query_map(params![nn, exclude_id], |r| {
                Ok((
                    r.get::<_, String>(0)?,
                    r.get::<_, String>(1)?,
                    r.get::<_, Option<String>>(2)?,
                    r.get::<_, Option<String>>(3)?,
                    r.get::<_, Option<String>>(4)?,
                ))
            })
            .map_err(|e| format!("Failed to query name duplicates: {e}"))?;
        for row in rows {
            let (id, name, em, co, existing_co_id) = row.map_err(|e| e.to_string())?;
            let same_company = company_id.is_some() && existing_co_id.as_deref() == company_id;
            if seen.insert(id.clone()) {
                let sub = [co, em].into_iter().flatten().collect::<Vec<_>>().join(" · ");
                out.push(CrmDuplicateCandidate {
                    entity_kind: "contact".into(),
                    id,
                    display_name: name,
                    subtitle: sub,
                    match_reason: if same_company {
                        "Same name at this company".into()
                    } else {
                        "Matching full name".into()
                    },
                    exact_conflict: false,
                });
            }
        }
    }

    Ok(out)
}

impl Database {
    pub fn workspace_has_crm_records(&self) -> Result<bool, String> {
        let conn = self.lock_conn()?;
        let exists: i64 = conn
            .query_row(
                "SELECT EXISTS(
                    SELECT 1 FROM crm_contacts WHERE archived = 0
                    UNION ALL
                    SELECT 1 FROM crm_companies WHERE archived = 0
                    UNION ALL
                    SELECT 1 FROM crm_deals WHERE archived = 0
                 )",
                [],
                |r| r.get(0),
            )
            .map_err(|e| format!("Failed to check CRM workspace state: {e}"))?;
        Ok(exists != 0)
    }

    pub fn list_crm_companies(&self, query: &CrmListQuery) -> Result<CrmListPage<CrmCompany>, String> {
        let conn = self.lock_conn()?;
        let limit = query.limit.unwrap_or(50).clamp(1, 200);
        let offset = query.offset.unwrap_or(0).max(0);
        let include_archived = query.include_archived.unwrap_or(false);
        let search = query
            .search
            .as_deref()
            .map(str::trim)
            .filter(|s| !s.is_empty())
            .map(|s| format!("%{}%", s.to_lowercase()));

        let mut where_parts: Vec<String> = Vec::new();
        let mut bind: Vec<Value> = Vec::new();
        if !include_archived {
            where_parts.push("co.archived = 0".into());
        }
        if let Some(pat) = search {
            let p = bind.len() + 1;
            where_parts.push(format!(
                "(LOWER(co.name) LIKE ?{p} OR LOWER(COALESCE(co.domain, '')) LIKE ?{p} OR LOWER(COALESCE(co.industry, '')) LIKE ?{p} OR LOWER(COALESCE(co.location, '')) LIKE ?{p} OR LOWER(co.summary) LIKE ?{p})"
            ));
            bind.push(Value::Text(pat));
        }
        let where_sql = if where_parts.is_empty() {
            String::new()
        } else {
            format!("WHERE {}", where_parts.join(" AND "))
        };

        let count_sql = format!("SELECT COUNT(*) FROM crm_companies co {where_sql}");
        let total: i64 = conn
            .query_row(&count_sql, rusqlite::params_from_iter(bind.iter()), |r| r.get(0))
            .map_err(|e| format!("Failed to count companies: {e}"))?;

        let lim_idx = bind.len() + 1;
        let off_idx = bind.len() + 2;
        bind.push(Value::Integer(limit));
        bind.push(Value::Integer(offset));

        let sql = format!(
            "{COMPANY_SELECT_SQL} {where_sql} ORDER BY co.updated_at DESC, LOWER(co.name) ASC LIMIT ?{lim_idx} OFFSET ?{off_idx}"
        );
        let mut stmt = conn
            .prepare(&sql)
            .map_err(|e| format!("Failed to prepare companies query: {e}"))?;
        let items: Vec<CrmCompany> = stmt
            .query_map(rusqlite::params_from_iter(bind.iter()), map_company_row)
            .map_err(|e| format!("Failed to list companies: {e}"))?
            .collect::<Result<_, _>>()
            .map_err(|e| format!("Failed to read company row: {e}"))?;

        let has_more = offset + (items.len() as i64) < total;
        Ok(CrmListPage {
            items,
            total,
            has_more,
        })
    }

    pub fn list_crm_contacts(&self, query: &CrmListQuery) -> Result<CrmListPage<CrmContact>, String> {
        let conn = self.lock_conn()?;
        let limit = query.limit.unwrap_or(50).clamp(1, 200);
        let offset = query.offset.unwrap_or(0).max(0);
        let include_archived = query.include_archived.unwrap_or(false);
        let search = query
            .search
            .as_deref()
            .map(str::trim)
            .filter(|s| !s.is_empty())
            .map(|s| format!("%{}%", s.to_lowercase()));

        let mut where_parts: Vec<String> = Vec::new();
        let mut bind: Vec<Value> = Vec::new();
        if !include_archived {
            where_parts.push("ct.archived = 0".into());
        }
        if let Some(co_id) = query.company_id.as_deref().map(str::trim).filter(|s| !s.is_empty()) {
            let p = bind.len() + 1;
            where_parts.push(format!("ct.company_id = ?{p}"));
            bind.push(Value::Text(co_id.to_string()));
        }
        if let Some(cs) = query.consent_status.as_deref().map(str::trim).filter(|s| !s.is_empty()) {
            let p = bind.len() + 1;
            where_parts.push(format!("ct.consent_status = ?{p}"));
            bind.push(Value::Text(cs.to_string()));
        }
        if let Some(pat) = search {
            let p = bind.len() + 1;
            where_parts.push(format!(
                "(LOWER(ct.full_name) LIKE ?{p} OR LOWER(COALESCE(ct.email, '')) LIKE ?{p} OR LOWER(COALESCE(ct.job_title, '')) LIKE ?{p} OR LOWER(COALESCE(ct.phone, '')) LIKE ?{p} OR LOWER(COALESCE(co.name, '')) LIKE ?{p} OR LOWER(COALESCE(co.domain, '')) LIKE ?{p} OR LOWER(ct.notes_summary) LIKE ?{p})"
            ));
            bind.push(Value::Text(pat));
        }

        let where_sql = if where_parts.is_empty() {
            String::new()
        } else {
            format!("WHERE {}", where_parts.join(" AND "))
        };

        let count_sql = format!(
            "SELECT COUNT(*) FROM crm_contacts ct LEFT JOIN crm_companies co ON co.id = ct.company_id {where_sql}"
        );
        let total: i64 = conn
            .query_row(&count_sql, rusqlite::params_from_iter(bind.iter()), |r| r.get(0))
            .map_err(|e| format!("Failed to count contacts: {e}"))?;

        let lim_idx = bind.len() + 1;
        let off_idx = bind.len() + 2;
        bind.push(Value::Integer(limit));
        bind.push(Value::Integer(offset));

        let sql = format!(
            "{CONTACT_SELECT_SQL} {where_sql} ORDER BY ct.updated_at DESC, LOWER(ct.full_name) ASC LIMIT ?{lim_idx} OFFSET ?{off_idx}"
        );
        let mut stmt = conn
            .prepare(&sql)
            .map_err(|e| format!("Failed to prepare contacts query: {e}"))?;
        let items: Vec<CrmContact> = stmt
            .query_map(rusqlite::params_from_iter(bind.iter()), map_contact_row)
            .map_err(|e| format!("Failed to list contacts: {e}"))?
            .collect::<Result<_, _>>()
            .map_err(|e| format!("Failed to read contact row: {e}"))?;

        let has_more = offset + (items.len() as i64) < total;
        Ok(CrmListPage {
            items,
            total,
            has_more,
        })
    }

    pub fn list_crm_activities(
        &self,
        query: &CrmActivityQuery,
    ) -> Result<CrmListPage<CrmActivity>, String> {
        let conn = self.lock_conn()?;
        list_crm_activities_with_conn(&conn, query)
    }

    pub fn get_crm_company_detail(&self, company_id: &str) -> Result<CrmCompanyDetail, String> {
        let conn = self.lock_conn()?;
        let company = get_company_with_conn(&conn, company_id)?;
        let contacts_sql = format!(
            "{CONTACT_SELECT_SQL} WHERE ct.company_id = ?1 AND ct.archived = 0 ORDER BY LOWER(ct.full_name) ASC"
        );
        let mut stmt = conn
            .prepare(&contacts_sql)
            .map_err(|e| format!("Failed to query company contacts: {e}"))?;
        let contacts: Vec<CrmContact> = stmt
            .query_map(params![company_id], map_contact_row)
            .map_err(|e| format!("Failed to read company contacts: {e}"))?
            .collect::<Result<_, _>>()
            .map_err(|e| format!("Failed to map company contact: {e}"))?;

        let deals = list_crm_deals_with_conn(
            &conn,
            &CrmDealQuery {
                company_id: Some(company_id.to_string()),
                limit: Some(50),
                offset: Some(0),
                ..Default::default()
            },
        )?
        .items;

        let act_page = list_crm_activities_with_conn(
            &conn,
            &CrmActivityQuery {
                company_id: Some(company_id.to_string()),
                contact_id: None,
                deal_id: None,
                kind: None,
                limit: Some(100),
                offset: Some(0),
            },
        )?;

        Ok(CrmCompanyDetail {
            company,
            contacts,
            deals,
            activities: act_page.items,
            total_activities: act_page.total,
        })
    }

    pub fn get_crm_contact_detail(&self, contact_id: &str) -> Result<CrmContactDetail, String> {
        let conn = self.lock_conn()?;
        let contact = get_contact_with_conn(&conn, contact_id)?;
        let company = match contact.company_id.as_deref() {
            Some(co_id) => get_company_with_conn(&conn, co_id).ok(),
            None => None,
        };
        let deals = list_crm_deals_with_conn(
            &conn,
            &CrmDealQuery {
                contact_id: Some(contact_id.to_string()),
                limit: Some(50),
                offset: Some(0),
                ..Default::default()
            },
        )?
        .items;
        let act_page = list_crm_activities_with_conn(
            &conn,
            &CrmActivityQuery {
                company_id: None,
                contact_id: Some(contact_id.to_string()),
                deal_id: None,
                kind: None,
                limit: Some(100),
                offset: Some(0),
            },
        )?;
        Ok(CrmContactDetail {
            contact,
            company,
            deals,
            activities: act_page.items,
            total_activities: act_page.total,
        })
    }

    pub fn check_crm_duplicates(
        &self,
        input: &CheckCrmDuplicatesInput,
    ) -> Result<Vec<CrmDuplicateCandidate>, String> {
        let conn = self.lock_conn()?;
        match input.entity_kind.as_str() {
            "company" => find_company_duplicates_with_conn(
                &conn,
                input.exclude_id.as_deref(),
                input.name.as_deref(),
                input.domain.as_deref(),
            ),
            "contact" => find_contact_duplicates_with_conn(
                &conn,
                input.exclude_id.as_deref(),
                input.name.as_deref(),
                input.email.as_deref(),
                input.phone.as_deref(),
                input.company_id.as_deref(),
            ),
            _ => Err("Duplicate check requires entityKind 'company' or 'contact'.".into()),
        }
    }

    pub fn save_crm_company(&self, input: &SaveCrmCompanyInput) -> Result<CrmCompany, String> {
        let name = input.name.trim();
        if name.is_empty() {
            return Err("Company name is required.".into());
        }
        let name: String = name.chars().take(120).collect();
        let norm_name = normalize_company_name(&name);
        let website = opt_trimmed(input.website.as_deref(), 240);
        let domain_raw = opt_trimmed(input.domain.as_deref(), 160).or_else(|| website.clone());
        let norm_domain = normalize_domain(domain_raw.as_deref());
        let display_domain = norm_domain
            .clone()
            .or_else(|| opt_trimmed(input.domain.as_deref(), 160));
        let industry = opt_trimmed(input.industry.as_deref(), 100);
        let phone = opt_trimmed(input.phone.as_deref(), 60);
        let location = opt_trimmed(input.location.as_deref(), 140);
        let summary: String = input
            .summary
            .as_deref()
            .unwrap_or("")
            .trim()
            .chars()
            .take(2000)
            .collect();
        let owner_minion_id = opt_trimmed(input.owner_minion_id.as_deref(), 80);

        let conn = self.lock_conn()?;
        let now = now_unix_ms();

        // Guard against accidental exact-domain duplicates unless explicitly allowed
        if !input.allow_duplicate.unwrap_or(false) {
            if let Some(ref nd) = norm_domain {
                let existing: Option<(String, String)> = conn
                    .query_row(
                        "SELECT id, name FROM crm_companies
                         WHERE archived = 0 AND normalized_domain = ?1 AND (?2 IS NULL OR id != ?2)
                         LIMIT 1",
                        params![nd, input.id.as_deref()],
                        |r| Ok((r.get(0)?, r.get(1)?)),
                    )
                    .optional()
                    .map_err(|e| format!("Failed to check duplicate company domain: {e}"))?;
                if let Some((eid, ename)) = existing {
                    return Err(format!(
                        "DUPLICATE_COMPANY:{eid}:A company with domain {nd} already exists ({ename}). Open or merge instead."
                    ));
                }
            }
        }

        if let Some(existing_id) = input.id.as_deref().map(str::trim).filter(|s| !s.is_empty()) {
            let changed = conn
                .execute(
                    "UPDATE crm_companies
                     SET name = ?1, normalized_name = ?2, domain = ?3, normalized_domain = ?4,
                         industry = ?5, website = ?6, phone = ?7, location = ?8, summary = ?9,
                         owner_minion_id = ?10, updated_at = ?11
                     WHERE id = ?12",
                    params![
                        name,
                        norm_name,
                        display_domain,
                        norm_domain,
                        industry,
                        website,
                        phone,
                        location,
                        summary,
                        owner_minion_id,
                        now,
                        existing_id
                    ],
                )
                .map_err(|e| format!("Failed to update company: {e}"))?;
            if changed == 0 {
                return Err("Company not found.".into());
            }
            return get_company_with_conn(&conn, existing_id);
        }

        let id = generate_id();
        conn.execute(
            "INSERT INTO crm_companies (
                id, name, normalized_name, domain, normalized_domain, industry, website, phone,
                location, summary, owner_minion_id, archived, created_at, updated_at
             ) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11, 0, ?12, ?12)",
            params![
                id,
                name,
                norm_name,
                display_domain,
                norm_domain,
                industry,
                website,
                phone,
                location,
                summary,
                owner_minion_id,
                now
            ],
        )
        .map_err(|e| format!("Failed to create company: {e}"))?;
        get_company_with_conn(&conn, &id)
    }

    pub fn save_crm_contact(&self, input: &SaveCrmContactInput) -> Result<CrmContact, String> {
        let full_name = input.full_name.trim();
        if full_name.is_empty() {
            return Err("Contact name is required.".into());
        }
        let full_name: String = full_name.chars().take(120).collect();
        let norm_name = normalize_person_name(&full_name);
        let company_id = opt_trimmed(input.company_id.as_deref(), 80);
        let job_title = opt_trimmed(input.job_title.as_deref(), 100);
        let email = opt_trimmed(input.email.as_deref(), 160);
        let norm_email = normalize_email(email.as_deref());
        let phone = opt_trimmed(input.phone.as_deref(), 60);
        let norm_phone = normalize_phone(phone.as_deref());
        let preferred_channel = opt_trimmed(input.preferred_channel.as_deref(), 20);
        if let Some(ref ch) = preferred_channel {
            if !VALID_PREFERRED_CHANNELS.contains(&ch.as_str()) {
                return Err("Unsupported preferred channel.".into());
            }
        }
        let consent_status = input
            .consent_status
            .as_deref()
            .map(str::trim)
            .filter(|s| !s.is_empty())
            .unwrap_or("unknown");
        if !VALID_CONSENT_STATUSES.contains(&consent_status) {
            return Err("Unsupported consent status.".into());
        }
        let notes_summary: String = input
            .notes_summary
            .as_deref()
            .unwrap_or("")
            .trim()
            .chars()
            .take(2000)
            .collect();
        let owner_minion_id = opt_trimmed(input.owner_minion_id.as_deref(), 80);

        let conn = self.lock_conn()?;
        let now = now_unix_ms();

        if let Some(ref co_id) = company_id {
            let exists: i64 = conn
                .query_row(
                    "SELECT COUNT(*) FROM crm_companies WHERE id = ?1",
                    params![co_id],
                    |r| r.get(0),
                )
                .map_err(|e| format!("Failed to verify company: {e}"))?;
            if exists == 0 {
                return Err("Selected company does not exist.".into());
            }
        }

        // Exact normalized email conflict is ALWAYS blocked so duplicate contact records never split history.
        if let Some(ref ne) = norm_email {
            let existing: Option<(String, String)> = conn
                .query_row(
                    "SELECT id, full_name FROM crm_contacts
                     WHERE archived = 0 AND normalized_email = ?1 AND (?2 IS NULL OR id != ?2)
                     LIMIT 1",
                    params![ne, input.id.as_deref()],
                    |r| Ok((r.get(0)?, r.get(1)?)),
                )
                .optional()
                .map_err(|e| format!("Failed to check duplicate contact email: {e}"))?;
            if let Some((eid, ename)) = existing {
                return Err(format!(
                    "DUPLICATE_CONTACT:{eid}:A contact with email {ne} already exists ({ename}). Open or merge instead."
                ));
            }
        }

        if let Some(existing_id) = input.id.as_deref().map(str::trim).filter(|s| !s.is_empty()) {
            let changed = conn
                .execute(
                    "UPDATE crm_contacts
                     SET company_id = ?1, full_name = ?2, normalized_name = ?3, job_title = ?4,
                         email = ?5, normalized_email = ?6, phone = ?7, normalized_phone = ?8,
                         preferred_channel = ?9, consent_status = ?10, notes_summary = ?11,
                         owner_minion_id = ?12, updated_at = ?13
                     WHERE id = ?14",
                    params![
                        company_id,
                        full_name,
                        norm_name,
                        job_title,
                        email,
                        norm_email,
                        phone,
                        norm_phone,
                        preferred_channel,
                        consent_status,
                        notes_summary,
                        owner_minion_id,
                        now,
                        existing_id
                    ],
                )
                .map_err(|e| format!("Failed to update contact: {e}"))?;
            if changed == 0 {
                return Err("Contact not found.".into());
            }
            // Keep company attribution consistent on the contact's existing activities if moved.
            if let Some(ref co_id) = company_id {
                let _ = conn.execute(
                    "UPDATE crm_activities SET company_id = ?1 WHERE contact_id = ?2 AND company_id IS NULL",
                    params![co_id, existing_id],
                );
            }
            if consent_status == "opted_out" {
                let _ = crate::crm_followups::stop_active_followups_for_contact_in_tx(
                    &conn,
                    existing_id,
                    "Stopped automatically: contact opted out of outreach.",
                    now,
                )?;
            }
            return get_contact_with_conn(&conn, existing_id);
        }

        let id = generate_id();
        conn.execute(
            "INSERT INTO crm_contacts (
                id, company_id, full_name, normalized_name, job_title, email, normalized_email,
                phone, normalized_phone, preferred_channel, consent_status, notes_summary,
                owner_minion_id, archived, created_at, updated_at
             ) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11, ?12, ?13, 0, ?14, ?14)",
            params![
                id,
                company_id,
                full_name,
                norm_name,
                job_title,
                email,
                norm_email,
                phone,
                norm_phone,
                preferred_channel,
                consent_status,
                notes_summary,
                owner_minion_id,
                now
            ],
        )
        .map_err(|e| format!("Failed to create contact: {e}"))?;
        if let Some(ref co_id) = company_id {
            let _ = conn.execute(
                "UPDATE crm_companies SET updated_at = ?1 WHERE id = ?2",
                params![now, co_id],
            );
        }
        get_contact_with_conn(&conn, &id)
    }

    pub fn archive_crm_company(&self, company_id: &str, archived: bool) -> Result<(), String> {
        let conn = self.lock_conn()?;
        let now = now_unix_ms();
        let changed = conn
            .execute(
                "UPDATE crm_companies SET archived = ?1, updated_at = ?2 WHERE id = ?3",
                params![i64::from(archived), now, company_id],
            )
            .map_err(|e| format!("Failed to update company archive status: {e}"))?;
        if changed == 0 {
            return Err("Company not found.".into());
        }
        Ok(())
    }

    pub fn archive_crm_contact(&self, contact_id: &str, archived: bool) -> Result<(), String> {
        let conn = self.lock_conn()?;
        let now = now_unix_ms();
        let changed = conn
            .execute(
                "UPDATE crm_contacts SET archived = ?1, updated_at = ?2 WHERE id = ?3",
                params![i64::from(archived), now, contact_id],
            )
            .map_err(|e| format!("Failed to update contact archive status: {e}"))?;
        if changed == 0 {
            return Err("Contact not found.".into());
        }
        Ok(())
    }

    /// Atomically merge `source_id` into `target_id`, preserving all history and strictest opt-out consent.
    pub fn merge_crm_contacts(
        &self,
        source_id: &str,
        target_id: &str,
    ) -> Result<CrmContact, String> {
        if source_id == target_id {
            return Err("Choose two different contacts to merge.".into());
        }
        let mut conn = self.lock_conn()?;
        let tx = conn
            .transaction_with_behavior(rusqlite::TransactionBehavior::Immediate)
            .map_err(|e| format!("Failed to start contact merge: {e}"))?;
        let source = get_contact_with_conn(&tx, source_id)?;
        let target = get_contact_with_conn(&tx, target_id)?;
        let now = now_unix_ms();

        let merged_company = target.company_id.clone().or(source.company_id.clone());
        let merged_title = target.job_title.clone().or(source.job_title.clone());
        let merged_email = target.email.clone().or(source.email.clone());
        let merged_norm_email = normalize_email(merged_email.as_deref());
        let merged_phone = target.phone.clone().or(source.phone.clone());
        let merged_norm_phone = normalize_phone(merged_phone.as_deref());
        let merged_channel = target
            .preferred_channel
            .clone()
            .or(source.preferred_channel.clone());
        let merged_consent =
            if consent_rank(&source.consent_status) > consent_rank(&target.consent_status) {
                source.consent_status.clone()
            } else {
                target.consent_status.clone()
            };
        let merged_notes = match (
            target.notes_summary.trim().is_empty(),
            source.notes_summary.trim().is_empty(),
        ) {
            (false, false) if target.notes_summary.trim() != source.notes_summary.trim() => {
                format!(
                    "{}\n\n[Merged from {}]\n{}",
                    target.notes_summary.trim(),
                    source.full_name,
                    source.notes_summary.trim()
                )
            }
            (true, false) => source.notes_summary.clone(),
            _ => target.notes_summary.clone(),
        };

        // Remove duplicate external message links on source that already exist on target before reassigning.
        tx.execute(
            "DELETE FROM crm_activities
             WHERE contact_id = ?1
               AND external_message_id IS NOT NULL
               AND EXISTS (
                   SELECT 1 FROM crm_activities t
                   WHERE t.contact_id = ?2
                     AND t.app_id IS crm_activities.app_id
                     AND t.external_message_id = crm_activities.external_message_id
               )",
            params![source_id, target_id],
        )
        .map_err(|e| format!("Failed to deduplicate external messages during merge: {e}"))?;

        tx.execute(
            "UPDATE crm_activities
             SET contact_id = ?1,
                 company_id = COALESCE(?2, company_id),
                 updated_at = ?3
             WHERE contact_id = ?4",
            params![target_id, merged_company, now, source_id],
        )
        .map_err(|e| format!("Failed to move contact history during merge: {e}"))?;

        tx.execute(
            "UPDATE crm_deals
             SET primary_contact_id = ?1,
                 company_id = COALESCE(?2, company_id),
                 updated_at = ?3
             WHERE primary_contact_id = ?4",
            params![target_id, merged_company, now, source_id],
        )
        .map_err(|e| format!("Failed to move contact deals during merge: {e}"))?;

        tx.execute(
            "UPDATE crm_followups
             SET contact_id = ?1,
                 company_id = COALESCE(?2, company_id),
                 updated_at = ?3
             WHERE contact_id = ?4",
            params![target_id, merged_company, now, source_id],
        )
        .map_err(|e| format!("Failed to move contact follow-ups during merge: {e}"))?;

        tx.execute(
            "UPDATE crm_research_notes
             SET contact_id = ?1,
                 company_id = COALESCE(?2, company_id),
                 updated_at = ?3
             WHERE contact_id = ?4",
            params![target_id, merged_company, now, source_id],
        )
        .map_err(|e| format!("Failed to move contact research notes during merge: {e}"))?;

        tx.execute("DELETE FROM crm_contacts WHERE id = ?1", params![source_id])
            .map_err(|e| format!("Failed to remove merged duplicate contact: {e}"))?;

        tx.execute(
            "UPDATE crm_contacts
             SET company_id = ?1, job_title = ?2, email = ?3, normalized_email = ?4,
                 phone = ?5, normalized_phone = ?6, preferred_channel = ?7,
                 consent_status = ?8, notes_summary = ?9, updated_at = ?10
             WHERE id = ?11",
            params![
                merged_company,
                merged_title,
                merged_email,
                merged_norm_email,
                merged_phone,
                merged_norm_phone,
                merged_channel,
                merged_consent,
                merged_notes,
                now,
                target_id
            ],
        )
        .map_err(|e| format!("Failed to update surviving contact during merge: {e}"))?;

        if merged_consent == "opted_out" {
            let _ = crate::crm_followups::stop_active_followups_for_contact_in_tx(
                &tx,
                target_id,
                "Stopped automatically: merged contact is opted out of outreach.",
                now,
            )?;
        }

        let merged = get_contact_with_conn(&tx, target_id)?;
        tx.commit()
            .map_err(|e| format!("Failed to commit contact merge: {e}"))?;
        Ok(merged)
    }

    /// Atomically merge `source_id` company into `target_id` company, preserving all contacts and history.
    pub fn merge_crm_companies(
        &self,
        source_id: &str,
        target_id: &str,
    ) -> Result<CrmCompany, String> {
        if source_id == target_id {
            return Err("Choose two different companies to merge.".into());
        }
        let mut conn = self.lock_conn()?;
        let tx = conn
            .transaction_with_behavior(rusqlite::TransactionBehavior::Immediate)
            .map_err(|e| format!("Failed to start company merge: {e}"))?;
        let source = get_company_with_conn(&tx, source_id)?;
        let target = get_company_with_conn(&tx, target_id)?;
        let now = now_unix_ms();

        let merged_domain = target.domain.clone().or(source.domain.clone());
        let merged_norm_domain = normalize_domain(merged_domain.as_deref());
        let merged_industry = target.industry.clone().or(source.industry.clone());
        let merged_website = target.website.clone().or(source.website.clone());
        let merged_phone = target.phone.clone().or(source.phone.clone());
        let merged_location = target.location.clone().or(source.location.clone());
        let merged_summary = match (
            target.summary.trim().is_empty(),
            source.summary.trim().is_empty(),
        ) {
            (false, false) if target.summary.trim() != source.summary.trim() => {
                format!(
                    "{}\n\n[Merged from {}]\n{}",
                    target.summary.trim(),
                    source.name,
                    source.summary.trim()
                )
            }
            (true, false) => source.summary.clone(),
            _ => target.summary.clone(),
        };

        tx.execute(
            "UPDATE crm_contacts SET company_id = ?1, updated_at = ?2 WHERE company_id = ?3",
            params![target_id, now, source_id],
        )
        .map_err(|e| format!("Failed to move contacts during company merge: {e}"))?;

        tx.execute(
            "UPDATE crm_activities SET company_id = ?1, updated_at = ?2 WHERE company_id = ?3",
            params![target_id, now, source_id],
        )
        .map_err(|e| format!("Failed to move company history during merge: {e}"))?;

        tx.execute(
            "UPDATE crm_deals SET company_id = ?1, updated_at = ?2 WHERE company_id = ?3",
            params![target_id, now, source_id],
        )
        .map_err(|e| format!("Failed to move company deals during merge: {e}"))?;

        tx.execute(
            "UPDATE crm_followups SET company_id = ?1, updated_at = ?2 WHERE company_id = ?3",
            params![target_id, now, source_id],
        )
        .map_err(|e| format!("Failed to move company follow-ups during merge: {e}"))?;

        tx.execute(
            "UPDATE crm_research_notes SET company_id = ?1, updated_at = ?2 WHERE company_id = ?3",
            params![target_id, now, source_id],
        )
        .map_err(|e| format!("Failed to move company research notes during merge: {e}"))?;

        tx.execute("DELETE FROM crm_companies WHERE id = ?1", params![source_id])
            .map_err(|e| format!("Failed to remove merged duplicate company: {e}"))?;

        tx.execute(
            "UPDATE crm_companies
             SET domain = ?1, normalized_domain = ?2, industry = ?3, website = ?4,
                 phone = ?5, location = ?6, summary = ?7, updated_at = ?8
             WHERE id = ?9",
            params![
                merged_domain,
                merged_norm_domain,
                merged_industry,
                merged_website,
                merged_phone,
                merged_location,
                merged_summary,
                now,
                target_id
            ],
        )
        .map_err(|e| format!("Failed to update surviving company during merge: {e}"))?;

        let merged = get_company_with_conn(&tx, target_id)?;
        tx.commit()
            .map_err(|e| format!("Failed to commit company merge: {e}"))?;
        Ok(merged)
    }

    pub fn add_crm_note(&self, input: &AddCrmNoteInput) -> Result<CrmActivity, String> {
        let kind = input
            .kind
            .as_deref()
            .map(str::trim)
            .filter(|s| !s.is_empty())
            .unwrap_or("note");
        if !VALID_NOTE_KINDS.contains(&kind) {
            return Err("Note type must be Note, Call, or Meeting.".into());
        }
        let title = input.title.trim();
        let body = input.body.trim();
        if title.is_empty() && body.is_empty() {
            return Err("Write a note title or summary first.".into());
        }
        let final_title: String = if title.is_empty() {
            body.chars().take(80).collect()
        } else {
            title.chars().take(160).collect()
        };
        let final_body: String = body.chars().take(8000).collect();

        let conn = self.lock_conn()?;
        let (company_id, contact_id, deal_id) = resolve_target_scope(
            &conn,
            input.company_id.as_deref(),
            input.contact_id.as_deref(),
            input.deal_id.as_deref(),
        )?;
        let now = now_unix_ms();
        let occurred_at = input.occurred_at.unwrap_or(now);
        let id = generate_id();
        conn.execute(
            "INSERT INTO crm_activities (
                id, company_id, contact_id, deal_id, kind, direction, title, body,
                author_kind, author_name, occurred_at, created_at, updated_at
             ) VALUES (?1, ?2, ?3, ?4, ?5, 'internal', ?6, ?7, 'owner', 'Owner', ?8, ?9, ?9)",
            params![
                id,
                company_id,
                contact_id,
                deal_id,
                kind,
                final_title,
                final_body,
                occurred_at,
                now
            ],
        )
        .map_err(|e| format!("Failed to save CRM note: {e}"))?;
        touch_targets(
            &conn,
            company_id.as_deref(),
            contact_id.as_deref(),
            deal_id.as_deref(),
            now,
        );
        get_activity_with_conn(&conn, &id)
    }

    pub fn link_crm_file(&self, input: &LinkCrmFileInput) -> Result<CrmActivity, String> {
        let conn = self.lock_conn()?;
        let (company_id, contact_id, deal_id) = resolve_target_scope(
            &conn,
            input.company_id.as_deref(),
            input.contact_id.as_deref(),
            input.deal_id.as_deref(),
        )?;

        let item_info: Option<(String, String, i64, String)> = conn
            .query_row(
                "SELECT id, title, current_version, filename FROM library_items WHERE id = ?1",
                params![input.library_item_id.trim()],
                |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?, r.get(3)?)),
            )
            .optional()
            .map_err(|e| format!("Failed to inspect Library file: {e}"))?;
        let Some((item_id, item_title, current_version, filename)) = item_info else {
            return Err("That Library file is no longer available.".into());
        };

        let now = now_unix_ms();
        let note_body: String = input
            .note
            .as_deref()
            .unwrap_or("")
            .trim()
            .chars()
            .take(1000)
            .collect();

        // Idempotent link: if the same file is already linked to this exact contact/company/deal, update version snapshot.
        let existing_id: Option<String> = conn
            .query_row(
                "SELECT id FROM crm_activities
                 WHERE kind = 'file' AND library_item_id = ?1
                   AND contact_id IS ?2 AND company_id IS ?3 AND deal_id IS ?4
                 LIMIT 1",
                params![item_id, contact_id, company_id, deal_id],
                |r| r.get(0),
            )
            .optional()
            .map_err(|e| format!("Failed to check existing file link: {e}"))?;

        if let Some(aid) = existing_id {
            conn.execute(
                "UPDATE crm_activities
                 SET library_version_number = ?1, library_title_snapshot = ?2,
                     title = ?3, body = CASE WHEN ?4 != '' THEN ?4 ELSE body END, updated_at = ?5
                 WHERE id = ?6",
                params![
                    current_version,
                    item_title,
                    format!("{item_title} ({filename})"),
                    note_body,
                    now,
                    aid
                ],
            )
            .map_err(|e| format!("Failed to refresh linked file: {e}"))?;
            touch_targets(
                &conn,
                company_id.as_deref(),
                contact_id.as_deref(),
                deal_id.as_deref(),
                now,
            );
            return get_activity_with_conn(&conn, &aid);
        }

        let id = generate_id();
        conn.execute(
            "INSERT INTO crm_activities (
                id, company_id, contact_id, deal_id, kind, direction, title, body,
                author_kind, author_name, library_item_id, library_version_number,
                library_title_snapshot, occurred_at, created_at, updated_at
             ) VALUES (?1, ?2, ?3, ?4, 'file', 'internal', ?5, ?6, 'owner', 'Owner', ?7, ?8, ?9, ?10, ?10, ?10)",
            params![
                id,
                company_id,
                contact_id,
                deal_id,
                format!("{item_title} ({filename})"),
                note_body,
                item_id,
                current_version,
                item_title,
                now
            ],
        )
        .map_err(|e| format!("Failed to link Library file to CRM: {e}"))?;
        touch_targets(
            &conn,
            company_id.as_deref(),
            contact_id.as_deref(),
            deal_id.as_deref(),
            now,
        );
        get_activity_with_conn(&conn, &id)
    }

    pub fn link_crm_conversation(
        &self,
        input: &LinkCrmConversationInput,
    ) -> Result<CrmActivity, String> {
        let conn = self.lock_conn()?;
        let (company_id, contact_id, deal_id) = resolve_target_scope(
            &conn,
            input.company_id.as_deref(),
            input.contact_id.as_deref(),
            input.deal_id.as_deref(),
        )?;

        let tid = input.thread_id.as_deref().map(str::trim).filter(|s| !s.is_empty());
        let cid = input.channel_id.as_deref().map(str::trim).filter(|s| !s.is_empty());
        if tid.is_none() && cid.is_none() {
            return Err("Choose a chat thread or channel to link.".into());
        }

        let (minion_id, conv_title, final_tid, final_cid) = if let Some(thread_id) = tid {
            let row: Option<(String, String, String)> = conn
                .query_row(
                    "SELECT t.minion_id, m.name, t.title
                     FROM threads t
                     JOIN minions m ON m.id = t.minion_id
                     WHERE t.id = ?1",
                    params![thread_id],
                    |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?)),
                )
                .optional()
                .map_err(|e| format!("Failed to look up conversation thread: {e}"))?;
            let Some((mid, mname, ttitle)) = row else {
                return Err("That chat thread is no longer available.".into());
            };
            (
                Some(mid),
                format!("{mname} · {ttitle}"),
                Some(thread_id.to_string()),
                None,
            )
        } else {
            let channel_id = cid.unwrap();
            let row: Option<String> = conn
                .query_row(
                    "SELECT name FROM channels WHERE id = ?1",
                    params![channel_id],
                    |r| r.get(0),
                )
                .optional()
                .map_err(|e| format!("Failed to look up channel: {e}"))?;
            let Some(ch_name) = row else {
                return Err("That channel is no longer available.".into());
            };
            (
                None,
                format!("#{ch_name}"),
                None,
                Some(channel_id.to_string()),
            )
        };

        let now = now_unix_ms();
        let note_body: String = input
            .note
            .as_deref()
            .unwrap_or("")
            .trim()
            .chars()
            .take(1000)
            .collect();

        // Idempotent conversation link per target contact/company/deal
        let existing_id: Option<String> = conn
            .query_row(
                "SELECT id FROM crm_activities
                 WHERE kind = 'conversation'
                   AND thread_id IS ?1 AND channel_id IS ?2
                   AND contact_id IS ?3 AND company_id IS ?4 AND deal_id IS ?5
                 LIMIT 1",
                params![final_tid, final_cid, contact_id, company_id, deal_id],
                |r| r.get(0),
            )
            .optional()
            .map_err(|e| format!("Failed to check existing conversation link: {e}"))?;

        if let Some(aid) = existing_id {
            conn.execute(
                "UPDATE crm_activities
                 SET conversation_title_snapshot = ?1, title = ?1,
                     body = CASE WHEN ?2 != '' THEN ?2 ELSE body END, updated_at = ?3
                 WHERE id = ?4",
                params![conv_title, note_body, now, aid],
            )
            .map_err(|e| format!("Failed to refresh linked conversation: {e}"))?;
            touch_targets(
                &conn,
                company_id.as_deref(),
                contact_id.as_deref(),
                deal_id.as_deref(),
                now,
            );
            return get_activity_with_conn(&conn, &aid);
        }

        let id = generate_id();
        conn.execute(
            "INSERT INTO crm_activities (
                id, company_id, contact_id, deal_id, kind, direction, title, body,
                author_kind, author_name, minion_id, thread_id, channel_id,
                conversation_title_snapshot, occurred_at, created_at, updated_at
             ) VALUES (?1, ?2, ?3, ?4, 'conversation', 'internal', ?5, ?6, 'owner', 'Owner', ?7, ?8, ?9, ?5, ?10, ?10, ?10)",
            params![
                id,
                company_id,
                contact_id,
                deal_id,
                conv_title,
                note_body,
                minion_id,
                final_tid,
                final_cid,
                now
            ],
        )
        .map_err(|e| format!("Failed to link conversation to CRM: {e}"))?;
        touch_targets(
            &conn,
            company_id.as_deref(),
            contact_id.as_deref(),
            deal_id.as_deref(),
            now,
        );
        get_activity_with_conn(&conn, &id)
    }

    pub fn list_crm_linkable_conversations(&self) -> Result<CrmLinkableConversations, String> {
        let conn = self.lock_conn()?;
        let mut t_stmt = conn
            .prepare(
                "SELECT t.id, t.minion_id, m.name, t.title,
                        (SELECT COUNT(*) FROM messages msg WHERE msg.thread_id = t.id) AS msg_count,
                        t.updated_at
                 FROM threads t
                 JOIN minions m ON m.id = t.minion_id
                 ORDER BY t.updated_at DESC
                 LIMIT 60",
            )
            .map_err(|e| format!("Failed to prepare threads list: {e}"))?;
        let threads: Vec<CrmLinkableThread> = t_stmt
            .query_map([], |r| {
                Ok(CrmLinkableThread {
                    thread_id: r.get(0)?,
                    minion_id: r.get(1)?,
                    minion_name: r.get(2)?,
                    title: r.get(3)?,
                    message_count: r.get(4)?,
                    updated_at: r.get(5)?,
                })
            })
            .map_err(|e| format!("Failed to list linkable threads: {e}"))?
            .collect::<Result<_, _>>()
            .map_err(|e| format!("Failed to read thread row: {e}"))?;

        let mut c_stmt = conn
            .prepare(
                "SELECT id, name, description, updated_at
                 FROM channels
                 ORDER BY updated_at DESC
                 LIMIT 40",
            )
            .map_err(|e| format!("Failed to prepare channels list: {e}"))?;
        let channels: Vec<CrmLinkableChannel> = c_stmt
            .query_map([], |r| {
                Ok(CrmLinkableChannel {
                    channel_id: r.get(0)?,
                    name: r.get(1)?,
                    description: r.get(2)?,
                    updated_at: r.get(3)?,
                })
            })
            .map_err(|e| format!("Failed to list linkable channels: {e}"))?
            .collect::<Result<_, _>>()
            .map_err(|e| format!("Failed to read channel row: {e}"))?;

        Ok(CrmLinkableConversations { threads, channels })
    }

    /// Gather permitted messages from currently connected B.04 apps (confirmed B.04 messaging approvals).
    pub fn list_linkable_permitted_messages(
        &self,
        contact_id: Option<&str>,
        company_id: Option<&str>,
    ) -> Result<Vec<LinkablePermittedMessage>, String> {
        let conn = self.lock_conn()?;
        let contact = match contact_id.map(str::trim).filter(|s| !s.is_empty()) {
            Some(cid) => Some(get_contact_with_conn(&conn, cid)?),
            None => None,
        };
        let eff_company_id = company_id
            .map(str::trim)
            .filter(|s| !s.is_empty())
            .map(ToString::to_string)
            .or_else(|| contact.as_ref().and_then(|c| c.company_id.clone()));
        let company = match eff_company_id.as_deref() {
            Some(co_id) => get_company_with_conn(&conn, co_id).ok(),
            None => None,
        };

        let contact_email = contact
            .as_ref()
            .and_then(|c| normalize_email(c.email.as_deref()));
        let company_domain = company
            .as_ref()
            .and_then(|co| normalize_domain(co.domain.as_deref()));

        // Only surface messages from apps whose CURRENT status is 'connected'!
        let mut stmt = conn
            .prepare(
                "SELECT ap.id, ap.app_id, ca.slug, ca.name, ap.action_title, ap.summary_json,
                        ap.result_summary, ap.created_at, COALESCE(ap.executed_at, ap.decided_at, ap.created_at)
                 FROM action_approvals ap
                 JOIN connected_apps ca ON ca.id = ap.app_id
                 WHERE ca.status = 'connected'
                   AND ap.status = 'completed'
                   AND (ap.risk_level = 'send' OR ca.slug IN ('gmail', 'slack', 'hubspot'))
                 ORDER BY COALESCE(ap.executed_at, ap.created_at) DESC
                 LIMIT 60",
            )
            .map_err(|e| format!("Failed to query permitted app messages: {e}"))?;

        let rows = stmt
            .query_map([], |r| {
                Ok((
                    r.get::<_, String>(0)?,
                    r.get::<_, String>(1)?,
                    r.get::<_, String>(2)?,
                    r.get::<_, String>(3)?,
                    r.get::<_, String>(4)?,
                    r.get::<_, String>(5)?,
                    r.get::<_, Option<String>>(6)?,
                    r.get::<_, i64>(8)?,
                ))
            })
            .map_err(|e| format!("Failed to read permitted app messages: {e}"))?;

        let mut results = Vec::new();
        for row in rows {
            let (ap_id, app_id, app_slug, app_name, action_title, summary_json, result_summary, ts) =
                row.map_err(|e| e.to_string())?;

            let mut recipient_ref: Option<String> = None;
            let mut subject: Option<String> = None;
            let mut body_preview: Option<String> = None;
            if let Ok(fields) = serde_json::from_str::<Vec<JsonValue>>(&summary_json) {
                for f in fields {
                    let lbl = f
                        .get("label")
                        .and_then(JsonValue::as_str)
                        .unwrap_or("")
                        .to_lowercase();
                    let val = f
                        .get("value")
                        .and_then(JsonValue::as_str)
                        .unwrap_or("")
                        .trim()
                        .to_string();
                    if val.is_empty() {
                        continue;
                    }
                    if matches!(lbl.as_str(), "to" | "recipient" | "email" | "channel" | "customer") {
                        recipient_ref = Some(val);
                    } else if matches!(lbl.as_str(), "subject" | "title") {
                        subject = Some(val);
                    } else if matches!(lbl.as_str(), "message" | "body" | "text" | "preview") {
                        body_preview = Some(val);
                    }
                }
            }

            // If we have a contact email or company domain, prioritize matching or general connected messages
            let haystack = format!(
                "{} {} {} {}",
                recipient_ref.as_deref().unwrap_or(""),
                subject.as_deref().unwrap_or(""),
                body_preview.as_deref().unwrap_or(""),
                result_summary.as_deref().unwrap_or("")
            )
            .to_lowercase();

            if let Some(ref em) = contact_email {
                if recipient_ref.is_some()
                    && !haystack.contains(em)
                    && company_domain
                        .as_deref()
                        .is_none_or(|dom| !haystack.contains(dom))
                {
                    // Skip messages explicitly addressed to a different unrelated recipient
                    continue;
                }
            }

            let ext_msg_id = format!("approval:{ap_id}");
            let already_linked: i64 = conn
                .query_row(
                    "SELECT COUNT(*) FROM crm_activities
                     WHERE app_id = ?1 AND external_message_id = ?2
                       AND (?3 IS NULL OR contact_id = ?3)",
                    params![app_id, ext_msg_id, contact.as_ref().map(|c| c.id.as_str())],
                    |r| r.get(0),
                )
                .unwrap_or(0);

            results.push(LinkablePermittedMessage {
                app_id,
                app_slug,
                app_name,
                external_message_id: ext_msg_id,
                external_thread_ref: None,
                direction: "outbound".into(),
                subject: subject.unwrap_or(action_title),
                snippet: body_preview
                    .or(result_summary)
                    .unwrap_or_else(|| "Approved message sent via connected app.".into()),
                sender_ref: Some("Owner (approved)".into()),
                recipient_ref,
                occurred_at: ts,
                source_kind: "approval".into(),
                already_linked: already_linked > 0,
            });
        }

        Ok(results)
    }

    /// Link a permitted message from a currently connected B.04 app, deduplicated by `(app_id, external_message_id, contact_id)`.
    pub fn link_crm_permitted_message(
        &self,
        input: &LinkCrmMessageInput,
    ) -> Result<CrmActivity, String> {
        let ext_id = input.external_message_id.trim();
        if ext_id.is_empty() {
            return Err("Message reference is required.".into());
        }
        let subject = input.subject.trim();
        if subject.is_empty() {
            return Err("Message subject is required.".into());
        }
        let direction = match input.direction.as_deref().unwrap_or("inbound").trim() {
            "inbound" => "inbound",
            "outbound" => "outbound",
            _ => "inbound",
        };

        let conn = self.lock_conn()?;
        let (company_id, contact_id, deal_id) = resolve_target_scope(
            &conn,
            input.company_id.as_deref(),
            input.contact_id.as_deref(),
            input.deal_id.as_deref(),
        )?;

        // Enforce live B.04 Connected App permission: app must exist and be actively connected!
        let app_row: Option<(String, String, String, String)> = conn
            .query_row(
                "SELECT id, slug, name, status FROM connected_apps WHERE id = ?1",
                params![input.app_id.trim()],
                |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?, r.get(3)?)),
            )
            .optional()
            .map_err(|e| format!("Failed to check connected app status: {e}"))?;
        let Some((app_id, app_slug, app_name, app_status)) = app_row else {
            return Err("Connected app not found. Connect the app in Apps first.".into());
        };
        if app_status != "connected" {
            return Err(format!(
                "Cannot link message because {app_name} is currently {app_status}. Reconnect it in Apps first."
            ));
        }

        // Idempotent dedup on (app_id, external_message_id, contact_id, company_id)
        let existing_id: Option<String> = conn
            .query_row(
                "SELECT id FROM crm_activities
                 WHERE app_id = ?1 AND external_message_id = ?2
                   AND contact_id IS ?3 AND (contact_id IS NOT NULL OR company_id IS ?4)
                 LIMIT 1",
                params![app_id, ext_id, contact_id, company_id],
                |r| r.get(0),
            )
            .optional()
            .map_err(|e| format!("Failed to check duplicate message link: {e}"))?;
        if let Some(aid) = existing_id {
            if let Some(ref did) = deal_id {
                let _ = conn.execute(
                    "UPDATE crm_activities SET deal_id = COALESCE(deal_id, ?1), updated_at = ?2 WHERE id = ?3",
                    params![did, now_unix_ms(), aid],
                );
            }
            return get_activity_with_conn(&conn, &aid);
        }

        let now = now_unix_ms();
        let occurred_at = input.occurred_at.unwrap_or(now);
        let id = generate_id();
        let author_kind = if direction == "outbound" {
            "owner"
        } else {
            "external"
        };
        let author_name = if direction == "outbound" {
            input
                .sender_ref
                .as_deref()
                .map(str::trim)
                .filter(|s| !s.is_empty())
                .unwrap_or("Owner")
                .to_string()
        } else {
            input
                .sender_ref
                .as_deref()
                .map(str::trim)
                .filter(|s| !s.is_empty())
                .unwrap_or("Contact")
                .to_string()
        };

        conn.execute(
            "INSERT INTO crm_activities (
                id, company_id, contact_id, deal_id, kind, direction, title, body,
                author_kind, author_name, app_id, app_slug, app_name_snapshot,
                external_message_id, external_thread_ref, sender_ref, recipient_ref,
                permission_checked_at, occurred_at, created_at, updated_at
             ) VALUES (
                ?1, ?2, ?3, ?4, 'message', ?5, ?6, ?7,
                ?8, ?9, ?10, ?11, ?12,
                ?13, ?14, ?15, ?16,
                ?17, ?18, ?17, ?17
             )",
            params![
                id,
                company_id,
                contact_id,
                deal_id,
                direction,
                subject.chars().take(200).collect::<String>(),
                input.snippet.trim().chars().take(4000).collect::<String>(),
                author_kind,
                author_name.chars().take(120).collect::<String>(),
                app_id,
                app_slug,
                app_name,
                ext_id,
                opt_trimmed(input.external_thread_ref.as_deref(), 200),
                opt_trimmed(input.sender_ref.as_deref(), 160),
                opt_trimmed(input.recipient_ref.as_deref(), 160),
                now,
                occurred_at
            ],
        )
        .map_err(|e| format!("Failed to link permitted message: {e}"))?;

        touch_targets(
            &conn,
            company_id.as_deref(),
            contact_id.as_deref(),
            deal_id.as_deref(),
            now,
        );
        get_activity_with_conn(&conn, &id)
    }

    // ---- Pipeline Stages & Deals (B.13) ----

    pub fn list_crm_stages(&self) -> Result<Vec<CrmStage>, String> {
        let conn = self.lock_conn()?;
        list_crm_stages_with_conn(&conn)
    }

    pub fn save_crm_stage(&self, input: &SaveCrmStageInput) -> Result<CrmStage, String> {
        let name = input.name.trim();
        if name.is_empty() {
            return Err("Stage name is required.".into());
        }
        let name: String = name.chars().take(48).collect();
        let norm_name = normalize_person_name(&name);
        let outcome = input.outcome.trim();
        if !VALID_STAGE_OUTCOMES.contains(&outcome) {
            return Err("Stage outcome must be open, won, or lost.".into());
        }
        if !(0..=100).contains(&input.default_probability) {
            return Err("Default stage probability must be between 0 and 100.".into());
        }

        let mut conn = self.lock_conn()?;
        let tx = conn
            .transaction_with_behavior(rusqlite::TransactionBehavior::Immediate)
            .map_err(|e| format!("Failed to save pipeline stage: {e}"))?;
        let now = now_unix_ms();

        let duplicate: i64 = tx
            .query_row(
                "SELECT COUNT(*) FROM crm_stages
                 WHERE normalized_name = ?1 AND (?2 IS NULL OR id != ?2)",
                params![norm_name, input.id.as_deref()],
                |r| r.get(0),
            )
            .map_err(|e| format!("Failed to check duplicate stage name: {e}"))?;
        if duplicate > 0 {
            return Err("A pipeline stage with that name already exists.".into());
        }

        let saved_id = if let Some(existing_id) =
            input.id.as_deref().map(str::trim).filter(|s| !s.is_empty())
        {
            let prev = get_stage_with_conn(&tx, existing_id)?;
            if prev.outcome != outcome {
                let remaining_same: i64 = tx
                    .query_row(
                        "SELECT COUNT(*) FROM crm_stages WHERE outcome = ?1 AND id != ?2",
                        params![prev.outcome, existing_id],
                        |r| r.get(0),
                    )
                    .map_err(|e| format!("Failed to validate stage outcomes: {e}"))?;
                if remaining_same == 0 {
                    return Err(format!(
                        "Keep at least one '{}' stage in the pipeline.",
                        prev.outcome
                    ));
                }
            }
            tx.execute(
                "UPDATE crm_stages
                 SET name = ?1, normalized_name = ?2, default_probability = ?3,
                     outcome = ?4, updated_at = ?5
                 WHERE id = ?6",
                params![
                    name,
                    norm_name,
                    input.default_probability,
                    outcome,
                    now,
                    existing_id
                ],
            )
            .map_err(|e| format!("Failed to update pipeline stage: {e}"))?;
            existing_id.to_string()
        } else {
            let max_order: i64 = tx
                .query_row(
                    "SELECT COALESCE(MAX(sort_order), 0) FROM crm_stages",
                    [],
                    |r| r.get(0),
                )
                .map_err(|e| format!("Failed to calculate stage order: {e}"))?;
            let id = format!("stage-{}", generate_id());
            tx.execute(
                "INSERT INTO crm_stages (
                     id, name, normalized_name, sort_order, default_probability,
                     outcome, is_default, created_at, updated_at
                 ) VALUES (?1, ?2, ?3, ?4, ?5, ?6, 0, ?7, ?7)",
                params![
                    id,
                    name,
                    norm_name,
                    max_order + 10,
                    input.default_probability,
                    outcome,
                    now
                ],
            )
            .map_err(|e| format!("Failed to create pipeline stage: {e}"))?;
            id
        };

        let stage = get_stage_with_conn(&tx, &saved_id)?;
        tx.commit()
            .map_err(|e| format!("Failed to commit stage save: {e}"))?;
        Ok(stage)
    }

    pub fn reorder_crm_stages(&self, stage_ids: &[String]) -> Result<Vec<CrmStage>, String> {
        let mut conn = self.lock_conn()?;
        let tx = conn
            .transaction_with_behavior(rusqlite::TransactionBehavior::Immediate)
            .map_err(|e| format!("Failed to reorder stages: {e}"))?;
        let now = now_unix_ms();
        let mut order: i64 = 10;
        let mut seen = HashSet::new();
        for sid in stage_ids {
            let clean = sid.trim();
            if clean.is_empty() || !seen.insert(clean.to_string()) {
                continue;
            }
            tx.execute(
                "UPDATE crm_stages SET sort_order = ?1, updated_at = ?2 WHERE id = ?3",
                params![order, now, clean],
            )
            .map_err(|e| format!("Failed to update stage sort order: {e}"))?;
            order += 10;
        }
        let stages = list_crm_stages_with_conn(&tx)?;
        tx.commit()
            .map_err(|e| format!("Failed to commit stage reorder: {e}"))?;
        Ok(stages)
    }

    pub fn delete_crm_stage(
        &self,
        stage_id: &str,
        reassign_stage_id: Option<&str>,
    ) -> Result<(), String> {
        let mut conn = self.lock_conn()?;
        let tx = conn
            .transaction_with_behavior(rusqlite::TransactionBehavior::Immediate)
            .map_err(|e| format!("Failed to delete stage: {e}"))?;
        let target = get_stage_with_conn(&tx, stage_id)?;

        let remaining_same: i64 = tx
            .query_row(
                "SELECT COUNT(*) FROM crm_stages WHERE outcome = ?1 AND id != ?2",
                params![target.outcome, stage_id],
                |r| r.get(0),
            )
            .map_err(|e| format!("Failed to check remaining stages: {e}"))?;
        if remaining_same == 0 {
            return Err(format!(
                "Cannot delete '{}' because at least one '{}' stage is required.",
                target.name, target.outcome
            ));
        }

        let deal_count: i64 = tx
            .query_row(
                "SELECT COUNT(*) FROM crm_deals WHERE stage_id = ?1",
                params![stage_id],
                |r| r.get(0),
            )
            .map_err(|e| format!("Failed to count deals in stage: {e}"))?;

        if deal_count > 0 {
            let Some(new_sid) = reassign_stage_id.map(str::trim).filter(|s| !s.is_empty()) else {
                return Err(format!(
                    "Choose a replacement stage for the {deal_count} deal(s) currently in '{}'.",
                    target.name
                ));
            };
            if new_sid == stage_id {
                return Err("Choose a different stage to move existing deals into.".into());
            }
            let dest = get_stage_with_conn(&tx, new_sid)?;
            let now = now_unix_ms();
            let closed_update = if dest.outcome == "open" {
                "closed_at = NULL"
            } else {
                "closed_at = COALESCE(closed_at, ?2)"
            };
            let sql = format!(
                "UPDATE crm_deals SET stage_id = ?1, {closed_update}, updated_at = ?2 WHERE stage_id = ?3"
            );
            tx.execute(&sql, params![dest.id, now, stage_id])
                .map_err(|e| format!("Failed to reassign deals before deleting stage: {e}"))?;
        }

        tx.execute("DELETE FROM crm_stages WHERE id = ?1", params![stage_id])
            .map_err(|e| format!("Failed to delete pipeline stage: {e}"))?;
        tx.commit()
            .map_err(|e| format!("Failed to commit stage deletion: {e}"))?;
        Ok(())
    }

    pub fn list_crm_deals(&self, query: &CrmDealQuery) -> Result<CrmListPage<CrmDeal>, String> {
        let conn = self.lock_conn()?;
        list_crm_deals_with_conn(&conn, query)
    }

    pub fn get_crm_deal_detail(&self, deal_id: &str) -> Result<CrmDealDetail, String> {
        let conn = self.lock_conn()?;
        let deal = get_deal_with_conn(&conn, deal_id)?;
        let stage = get_stage_with_conn(&conn, &deal.stage_id)?;
        let company = match deal.company_id.as_deref() {
            Some(co_id) => get_company_with_conn(&conn, co_id).ok(),
            None => None,
        };
        let primary_contact = match deal.primary_contact_id.as_deref() {
            Some(ct_id) => get_contact_with_conn(&conn, ct_id).ok(),
            None => None,
        };
        let act_page = list_crm_activities_with_conn(
            &conn,
            &CrmActivityQuery {
                company_id: None,
                contact_id: None,
                deal_id: Some(deal_id.to_string()),
                kind: None,
                limit: Some(100),
                offset: Some(0),
            },
        )?;
        Ok(CrmDealDetail {
            deal,
            stage,
            company,
            primary_contact,
            activities: act_page.items,
            total_activities: act_page.total,
        })
    }

    pub fn save_crm_deal(&self, input: &SaveCrmDealInput) -> Result<CrmDeal, String> {
        let title = input.title.trim();
        if title.is_empty() {
            return Err("Deal title is required.".into());
        }
        let title: String = title.chars().take(160).collect();
        let norm_title = normalize_person_name(&title);
        let amount_minor = input.amount_minor.unwrap_or(0);
        if amount_minor < 0 {
            return Err("Deal value cannot be negative.".into());
        }
        let currency = validate_currency(input.currency.as_deref())?;
        if let Some(prob) = input.manual_probability {
            if !(0..=100).contains(&prob) {
                return Err("Manual probability must be between 0 and 100.".into());
            }
        }
        let expected_close_date = validate_expected_close_date(input.expected_close_date.as_deref())?;
        let close_reason_input: String = input
            .close_reason
            .as_deref()
            .unwrap_or("")
            .trim()
            .chars()
            .take(240)
            .collect();
        let next_step: String = input
            .next_step
            .as_deref()
            .unwrap_or("")
            .trim()
            .chars()
            .take(240)
            .collect();
        let summary: String = input
            .summary
            .as_deref()
            .unwrap_or("")
            .trim()
            .chars()
            .take(2000)
            .collect();

        let mut conn = self.lock_conn()?;
        let tx = conn
            .transaction_with_behavior(rusqlite::TransactionBehavior::Immediate)
            .map_err(|e| format!("Failed to save deal: {e}"))?;
        let now = now_unix_ms();

        // Validate company and primary contact; infer company from contact if omitted
        let mut company_id = opt_trimmed(input.company_id.as_deref(), 80);
        let primary_contact_id = opt_trimmed(input.primary_contact_id.as_deref(), 80);
        if let Some(ref ct_id) = primary_contact_id {
            let found: Option<Option<String>> = tx
                .query_row(
                    "SELECT company_id FROM crm_contacts WHERE id = ?1",
                    params![ct_id],
                    |r| r.get(0),
                )
                .optional()
                .map_err(|e| format!("Failed to verify primary contact: {e}"))?;
            let Some(ct_co) = found else {
                return Err("Selected contact does not exist.".into());
            };
            if company_id.is_none() {
                company_id = ct_co;
            }
        }
        if let Some(ref co_id) = company_id {
            let exists: i64 = tx
                .query_row(
                    "SELECT COUNT(*) FROM crm_companies WHERE id = ?1",
                    params![co_id],
                    |r| r.get(0),
                )
                .map_err(|e| format!("Failed to verify company: {e}"))?;
            if exists == 0 {
                return Err("Selected company does not exist.".into());
            }
        }

        // Resolve target stage (default to first open stage if omitted)
        let target_stage = match opt_trimmed(input.stage_id.as_deref(), 80) {
            Some(sid) => get_stage_with_conn(&tx, &sid)?,
            None => {
                let stages = list_crm_stages_with_conn(&tx)?;
                stages
                    .into_iter()
                    .find(|s| s.outcome == "open")
                    .ok_or_else(|| "No open pipeline stage exists.".to_string())?
            }
        };

        // Resolve assigned bot + snapshots
        let owner_minion_id = opt_trimmed(input.owner_minion_id.as_deref(), 80);
        let (owner_name_snap, owner_role_snap): (Option<String>, Option<String>) =
            if let Some(ref mid) = owner_minion_id {
                let found: Option<(String, String)> = tx
                    .query_row(
                        "SELECT m.name, COALESCE(r.name, m.role_id)
                         FROM minions m
                         LEFT JOIN roles r ON r.id = m.role_id
                         WHERE m.id = ?1",
                        params![mid],
                        |r| Ok((r.get(0)?, r.get(1)?)),
                    )
                    .optional()
                    .map_err(|e| format!("Failed to verify assigned bot: {e}"))?;
                let Some((mname, rname)) = found else {
                    return Err("Selected bot is no longer on the team.".into());
                };
                (Some(mname), Some(rname))
            } else {
                (None, None)
            };

        let saved_id = if let Some(existing_id) =
            input.id.as_deref().map(str::trim).filter(|s| !s.is_empty())
        {
            let prev = get_deal_with_conn(&tx, existing_id)?;
            let stage_changed = prev.stage_id != target_stage.id;
            let next_pos = if stage_changed {
                next_stage_position_with_conn(&tx, &target_stage.id)?
            } else {
                prev.stage_position
            };
            let manual_prob = if input.clear_manual_probability {
                None
            } else if input.manual_probability.is_some() {
                input.manual_probability
            } else {
                prev.manual_probability
            };
            let (closed_at, close_reason) = if target_stage.outcome == "open" {
                (None, String::new())
            } else {
                (
                    prev.closed_at.or(Some(now)),
                    if close_reason_input.is_empty() {
                        prev.close_reason.clone()
                    } else {
                        close_reason_input
                    },
                )
            };

            tx.execute(
                "UPDATE crm_deals
                 SET title = ?1, normalized_title = ?2, company_id = ?3, primary_contact_id = ?4,
                     stage_id = ?5, stage_position = ?6, amount_minor = ?7, currency = ?8,
                     manual_probability = ?9, expected_close_date = ?10, closed_at = ?11,
                     close_reason = ?12, owner_minion_id = ?13,
                     owner_minion_name_snapshot = ?14, owner_minion_role_snapshot = ?15,
                     next_step = ?16, summary = ?17, updated_at = ?18
                 WHERE id = ?19",
                params![
                    title,
                    norm_title,
                    company_id,
                    primary_contact_id,
                    target_stage.id,
                    next_pos,
                    amount_minor,
                    currency,
                    manual_prob,
                    expected_close_date,
                    closed_at,
                    close_reason,
                    owner_minion_id,
                    owner_name_snap,
                    owner_role_snap,
                    next_step,
                    summary,
                    now,
                    existing_id
                ],
            )
            .map_err(|e| format!("Failed to update deal: {e}"))?;

            if stage_changed {
                record_stage_change_activity(
                    &tx,
                    existing_id,
                    company_id.as_deref(),
                    primary_contact_id.as_deref(),
                    &prev.stage_name,
                    &target_stage.name,
                    &close_reason,
                    now,
                )?;
            }
            if target_stage.outcome != "open" {
                let _ = crate::crm_followups::stop_active_followups_for_deal_in_tx(
                    &tx,
                    existing_id,
                    &format!("Stopped automatically: deal closed ({}).", target_stage.name),
                    now,
                )?;
            }
            existing_id.to_string()
        } else {
            let id = generate_id();
            let pos = next_stage_position_with_conn(&tx, &target_stage.id)?;
            let closed_at = if target_stage.outcome == "open" {
                None
            } else {
                Some(now)
            };
            let close_reason = if target_stage.outcome == "open" {
                String::new()
            } else {
                close_reason_input
            };
            let manual_prob = if input.clear_manual_probability {
                None
            } else {
                input.manual_probability
            };
            tx.execute(
                "INSERT INTO crm_deals (
                     id, title, normalized_title, company_id, primary_contact_id,
                     stage_id, stage_position, amount_minor, currency, manual_probability,
                     expected_close_date, closed_at, close_reason, owner_minion_id,
                     owner_minion_name_snapshot, owner_minion_role_snapshot,
                     next_step, summary, archived, created_at, updated_at
                 ) VALUES (
                     ?1, ?2, ?3, ?4, ?5,
                     ?6, ?7, ?8, ?9, ?10,
                     ?11, ?12, ?13, ?14,
                     ?15, ?16,
                     ?17, ?18, 0, ?19, ?19
                 )",
                params![
                    id,
                    title,
                    norm_title,
                    company_id,
                    primary_contact_id,
                    target_stage.id,
                    pos,
                    amount_minor,
                    currency,
                    manual_prob,
                    expected_close_date,
                    closed_at,
                    close_reason,
                    owner_minion_id,
                    owner_name_snap,
                    owner_role_snap,
                    next_step,
                    summary,
                    now
                ],
            )
            .map_err(|e| format!("Failed to create deal: {e}"))?;
            id
        };

        touch_targets(
            &tx,
            company_id.as_deref(),
            primary_contact_id.as_deref(),
            Some(&saved_id),
            now,
        );
        let deal = get_deal_with_conn(&tx, &saved_id)?;
        tx.commit()
            .map_err(|e| format!("Failed to commit deal save: {e}"))?;
        Ok(deal)
    }

    pub fn move_crm_deal_stage(&self, input: &MoveCrmDealStageInput) -> Result<CrmDeal, String> {
        let mut conn = self.lock_conn()?;
        let tx = conn
            .transaction_with_behavior(rusqlite::TransactionBehavior::Immediate)
            .map_err(|e| format!("Failed to move deal stage: {e}"))?;
        let deal = get_deal_with_conn(&tx, input.deal_id.trim())?;
        let dest = get_stage_with_conn(&tx, input.stage_id.trim())?;
        let now = now_unix_ms();

        // Gather sibling deal IDs in destination stage (excluding the moved deal)
        let mut stmt = tx
            .prepare(
                "SELECT id FROM crm_deals
                 WHERE stage_id = ?1 AND archived = 0 AND id != ?2
                 ORDER BY stage_position ASC, updated_at DESC",
            )
            .map_err(|e| format!("Failed to inspect destination stage deals: {e}"))?;
        let mut siblings: Vec<String> = stmt
            .query_map(params![dest.id, deal.id], |r| r.get(0))
            .map_err(|e| format!("Failed to read destination stage deals: {e}"))?
            .collect::<Result<_, _>>()
            .map_err(|e| e.to_string())?;
        drop(stmt);

        let insert_idx = match input.target_position {
            Some(pos) if pos >= 0 => (pos as usize).min(siblings.len()),
            _ => siblings.len(),
        };
        siblings.insert(insert_idx, deal.id.clone());

        let stage_changed = deal.stage_id != dest.id;
        let close_reason_opt = input
            .close_reason
            .as_deref()
            .map(str::trim)
            .filter(|s| !s.is_empty())
            .map(|s| s.chars().take(240).collect::<String>());
        let (closed_at, close_reason) = if dest.outcome == "open" {
            (None, String::new())
        } else {
            (
                deal.closed_at.or(Some(now)),
                close_reason_opt.unwrap_or_else(|| deal.close_reason.clone()),
            )
        };

        for (idx, sid) in siblings.iter().enumerate() {
            let pos = (idx as i64) * 10;
            if sid == &deal.id {
                tx.execute(
                    "UPDATE crm_deals
                     SET stage_id = ?1, stage_position = ?2, closed_at = ?3,
                         close_reason = ?4, updated_at = ?5
                     WHERE id = ?6",
                    params![dest.id, pos, closed_at, close_reason, now, sid],
                )
                .map_err(|e| format!("Failed to update moved deal stage: {e}"))?;
            } else {
                tx.execute(
                    "UPDATE crm_deals SET stage_position = ?1 WHERE id = ?2",
                    params![pos, sid],
                )
                .map_err(|e| format!("Failed to reorder stage deals: {e}"))?;
            }
        }

        if stage_changed {
            record_stage_change_activity(
                &tx,
                &deal.id,
                deal.company_id.as_deref(),
                deal.primary_contact_id.as_deref(),
                &deal.stage_name,
                &dest.name,
                &close_reason,
                now,
            )?;
        }
        if dest.outcome != "open" {
            let _ = crate::crm_followups::stop_active_followups_for_deal_in_tx(
                &tx,
                &deal.id,
                &format!("Stopped automatically: deal closed ({}).", dest.name),
                now,
            )?;
        }

        touch_targets(
            &tx,
            deal.company_id.as_deref(),
            deal.primary_contact_id.as_deref(),
            Some(&deal.id),
            now,
        );
        let updated = get_deal_with_conn(&tx, &deal.id)?;
        tx.commit()
            .map_err(|e| format!("Failed to commit deal stage move: {e}"))?;
        Ok(updated)
    }

    pub fn archive_crm_deal(&self, deal_id: &str, archived: bool) -> Result<(), String> {
        let mut conn = self.lock_conn()?;
        let tx = conn
            .transaction_with_behavior(rusqlite::TransactionBehavior::Immediate)
            .map_err(|e| format!("Failed to update deal archive status: {e}"))?;
        let now = now_unix_ms();
        let changed = tx
            .execute(
                "UPDATE crm_deals SET archived = ?1, updated_at = ?2 WHERE id = ?3",
                params![i64::from(archived), now, deal_id],
            )
            .map_err(|e| format!("Failed to update deal archive status: {e}"))?;
        if changed == 0 {
            return Err("Deal not found.".into());
        }
        if archived {
            let _ = crate::crm_followups::stop_active_followups_for_deal_in_tx(
                &tx,
                deal_id,
                "Stopped automatically: deal was archived.",
                now,
            )?;
        }
        tx.commit()
            .map_err(|e| format!("Failed to commit deal archive: {e}"))?;
        Ok(())
    }

    pub fn delete_crm_activity(&self, activity_id: &str) -> Result<(), String> {
        let conn = self.lock_conn()?;
        let changed = conn
            .execute("DELETE FROM crm_activities WHERE id = ?1", params![activity_id])
            .map_err(|e| format!("Failed to delete CRM activity: {e}"))?;
        if changed == 0 {
            return Err("History item not found.".into());
        }
        Ok(())
    }

    /// Bot-safe read-only search across active CRM contacts and companies (used by built-in MCP tool).
    pub fn search_crm_for_minion(&self, query: &str, limit: i64) -> Result<JsonValue, String> {
        let contacts = self.list_crm_contacts(&CrmListQuery {
            search: Some(query.to_string()),
            limit: Some(limit.clamp(1, 30)),
            offset: Some(0),
            ..Default::default()
        })?;
        let companies = self.list_crm_companies(&CrmListQuery {
            search: Some(query.to_string()),
            limit: Some(limit.clamp(1, 20)),
            offset: Some(0),
            ..Default::default()
        })?;
        Ok(json!({
            "contacts": contacts.items.into_iter().map(|c| json!({
                "contactId": c.id,
                "fullName": c.full_name,
                "jobTitle": c.job_title,
                "email": c.email,
                "phone": c.phone,
                "companyId": c.company_id,
                "companyName": c.company_name,
                "consentStatus": c.consent_status,
                "activityCount": c.activity_count,
            })).collect::<Vec<_>>(),
            "companies": companies.items.into_iter().map(|co| json!({
                "companyId": co.id,
                "name": co.name,
                "domain": co.domain,
                "industry": co.industry,
                "contactCount": co.contact_count,
                "activityCount": co.activity_count,
            })).collect::<Vec<_>>(),
        }))
    }

    /// Bot-safe read-only contact history enforcing live B.04 app permissions and B.10 Library ACLs!
    pub fn get_contact_history_for_minion(
        &self,
        minion_id: &str,
        contact_id: &str,
        limit: i64,
    ) -> Result<JsonValue, String> {
        let conn = self.lock_conn()?;
        let contact = get_contact_with_conn(&conn, contact_id)?;
        let company = match contact.company_id.as_deref() {
            Some(co_id) => get_company_with_conn(&conn, co_id).ok(),
            None => None,
        };
        let page = list_crm_activities_with_conn(
            &conn,
            &CrmActivityQuery {
                company_id: None,
                contact_id: Some(contact_id.to_string()),
                deal_id: None,
                kind: None,
                limit: Some(limit.clamp(1, 50)),
                offset: Some(0),
            },
        )?;
        let (visible_activities, redacted_files, redacted_messages) =
            filter_activities_for_minion_with_conn(&conn, minion_id, page.items)?;

        Ok(json!({
            "contact": {
                "contactId": contact.id,
                "fullName": contact.full_name,
                "jobTitle": contact.job_title,
                "email": contact.email,
                "phone": contact.phone,
                "preferredChannel": contact.preferred_channel,
                "consentStatus": contact.consent_status,
                "notesSummary": contact.notes_summary,
                "companyName": company.as_ref().map(|c| c.name.clone()),
                "companyDomain": company.as_ref().and_then(|c| c.domain.clone()),
            },
            "activities": visible_activities,
            "redactedRestrictedFiles": redacted_files,
            "redactedUnpermittedMessages": redacted_messages,
        }))
    }

    /// Bot-safe read-only list of CRM deals (optionally filtered to deals assigned to this bot).
    pub fn list_deals_for_minion(
        &self,
        minion_id: &str,
        query: Option<&str>,
        only_mine: bool,
        limit: i64,
    ) -> Result<JsonValue, String> {
        let page = self.list_crm_deals(&CrmDealQuery {
            search: query.map(str::to_string),
            owner_minion_id: if only_mine {
                Some(minion_id.to_string())
            } else {
                None
            },
            limit: Some(limit.clamp(1, 30)),
            offset: Some(0),
            ..Default::default()
        })?;
        Ok(json!({
            "total": page.total,
            "deals": page.items.into_iter().map(|d| json!({
                "dealId": d.id,
                "title": d.title,
                "stageId": d.stage_id,
                "stageName": d.stage_name,
                "stageOutcome": d.stage_outcome,
                "amountMinor": d.amount_minor,
                "currency": d.currency,
                "effectiveProbability": d.effective_probability,
                "expectedCloseDate": d.expected_close_date,
                "companyId": d.company_id,
                "companyName": d.company_name,
                "primaryContactId": d.primary_contact_id,
                "primaryContactName": d.primary_contact_name,
                "ownerMinionId": d.owner_minion_id,
                "ownerMinionName": d.owner_minion_name,
                "ownerMinionRoleName": d.owner_minion_role_name,
                "nextStep": d.next_step,
            })).collect::<Vec<_>>(),
        }))
    }

    /// Bot-safe read-only deal detail & timeline enforcing live B.04 app permissions and B.10 Library ACLs!
    pub fn get_deal_for_minion(
        &self,
        minion_id: &str,
        deal_id: &str,
        limit: i64,
    ) -> Result<JsonValue, String> {
        let conn = self.lock_conn()?;
        let deal = get_deal_with_conn(&conn, deal_id)?;
        let page = list_crm_activities_with_conn(
            &conn,
            &CrmActivityQuery {
                company_id: None,
                contact_id: None,
                deal_id: Some(deal_id.to_string()),
                kind: None,
                limit: Some(limit.clamp(1, 50)),
                offset: Some(0),
            },
        )?;
        let (visible_activities, redacted_files, redacted_messages) =
            filter_activities_for_minion_with_conn(&conn, minion_id, page.items)?;

        Ok(json!({
            "deal": {
                "dealId": deal.id,
                "title": deal.title,
                "stageId": deal.stage_id,
                "stageName": deal.stage_name,
                "stageOutcome": deal.stage_outcome,
                "amountMinor": deal.amount_minor,
                "currency": deal.currency,
                "manualProbability": deal.manual_probability,
                "effectiveProbability": deal.effective_probability,
                "expectedCloseDate": deal.expected_close_date,
                "closedAt": deal.closed_at,
                "closeReason": deal.close_reason,
                "companyId": deal.company_id,
                "companyName": deal.company_name,
                "primaryContactId": deal.primary_contact_id,
                "primaryContactName": deal.primary_contact_name,
                "ownerMinionId": deal.owner_minion_id,
                "ownerMinionName": deal.owner_minion_name,
                "ownerMinionRoleName": deal.owner_minion_role_name,
                "ownerMinionArchived": deal.owner_minion_archived,
                "nextStep": deal.next_step,
                "summary": deal.summary,
            },
            "activities": visible_activities,
            "redactedRestrictedFiles": redacted_files,
            "redactedUnpermittedMessages": redacted_messages,
        }))
    }
}

fn filter_activities_for_minion_with_conn(
    conn: &Connection,
    minion_id: &str,
    activities: Vec<CrmActivity>,
) -> Result<(Vec<JsonValue>, usize, usize), String> {
    let mut perm_stmt = conn
        .prepare(
            "SELECT p.app_id FROM minion_app_permissions p
             JOIN connected_apps ca ON ca.id = p.app_id
             WHERE p.minion_id = ?1
               AND ca.status = 'connected'
               AND p.access_mode IN ('read_only', 'ask_to_act')",
        )
        .map_err(|e| format!("Failed to check bot app permissions: {e}"))?;
    let permitted_app_ids: HashSet<String> = perm_stmt
        .query_map(params![minion_id], |r| r.get::<_, String>(0))
        .map_err(|e| format!("Failed to read bot app permissions: {e}"))?
        .collect::<Result<_, _>>()
        .map_err(|e| e.to_string())?;

    let mut visible_activities: Vec<JsonValue> = Vec::new();
    let mut redacted_files = 0usize;
    let mut redacted_messages = 0usize;

    for act in activities {
        if act.kind == "file" {
            if let Some(ref item_id) = act.library_item_id {
                let decision = check_library_access_for_minion_with_conn(
                    conn, minion_id, item_id, "read", None, None, None, false,
                )?;
                if !decision.permitted {
                    redacted_files += 1;
                    continue;
                }
            }
        } else if act.kind == "message" {
            let allowed = act
                .app_id
                .as_deref()
                .is_some_and(|aid| permitted_app_ids.contains(aid));
            if !allowed {
                redacted_messages += 1;
                continue;
            }
        }

        visible_activities.push(json!({
            "activityId": act.id,
            "dealId": act.deal_id,
            "kind": act.kind,
            "direction": act.direction,
            "title": act.title,
            "body": act.body,
            "authorName": act.author_name,
            "appName": act.app_name_snapshot,
            "libraryItemId": act.library_item_id,
            "libraryVersion": act.library_version_number,
            "threadId": act.thread_id,
            "channelId": act.channel_id,
            "occurredAt": act.occurred_at,
        }));
    }

    Ok((visible_activities, redacted_files, redacted_messages))
}

fn list_crm_stages_with_conn(conn: &Connection) -> Result<Vec<CrmStage>, String> {
    let sql = format!("{STAGE_SELECT_SQL} ORDER BY s.sort_order ASC, s.created_at ASC");
    let mut stmt = conn
        .prepare(&sql)
        .map_err(|e| format!("Failed to prepare pipeline stages query: {e}"))?;
    let rows = stmt
        .query_map([], map_stage_row)
        .map_err(|e| format!("Failed to list pipeline stages: {e}"))?
        .collect::<Result<Vec<_>, _>>()
        .map_err(|e| format!("Failed to read pipeline stage row: {e}"))?;
    Ok(rows)
}

fn next_stage_position_with_conn(conn: &Connection, stage_id: &str) -> Result<i64, String> {
    let max_pos: i64 = conn
        .query_row(
            "SELECT COALESCE(MAX(stage_position), -10) FROM crm_deals WHERE stage_id = ?1 AND archived = 0",
            params![stage_id],
            |r| r.get(0),
        )
        .map_err(|e| format!("Failed to calculate deal position: {e}"))?;
    Ok(max_pos + 10)
}

#[allow(clippy::too_many_arguments)]
fn record_stage_change_activity(
    conn: &Connection,
    deal_id: &str,
    company_id: Option<&str>,
    contact_id: Option<&str>,
    from_stage: &str,
    to_stage: &str,
    close_reason: &str,
    now: i64,
) -> Result<(), String> {
    let id = generate_id();
    let title = format!("Moved from {from_stage} to {to_stage}");
    let body = if close_reason.trim().is_empty() {
        String::new()
    } else {
        format!("Reason: {}", close_reason.trim())
    };
    conn.execute(
        "INSERT INTO crm_activities (
            id, company_id, contact_id, deal_id, kind, direction, title, body,
            author_kind, author_name, occurred_at, created_at, updated_at
         ) VALUES (?1, ?2, ?3, ?4, 'stage_change', 'internal', ?5, ?6, 'owner', 'Owner', ?7, ?7, ?7)",
        params![id, company_id, contact_id, deal_id, title, body, now],
    )
    .map_err(|e| format!("Failed to log deal stage change: {e}"))?;
    Ok(())
}

fn list_crm_deals_with_conn(
    conn: &Connection,
    query: &CrmDealQuery,
) -> Result<CrmListPage<CrmDeal>, String> {
    let limit = query.limit.unwrap_or(100).clamp(1, 300);
    let offset = query.offset.unwrap_or(0).max(0);
    let include_archived = query.include_archived.unwrap_or(false);
    let search = query
        .search
        .as_deref()
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .map(|s| format!("%{}%", s.to_lowercase()));

    let mut where_parts: Vec<String> = Vec::new();
    let mut bind: Vec<Value> = Vec::new();
    if !include_archived {
        where_parts.push("d.archived = 0".into());
    }
    if let Some(sid) = query.stage_id.as_deref().map(str::trim).filter(|s| !s.is_empty()) {
        let p = bind.len() + 1;
        where_parts.push(format!("d.stage_id = ?{p}"));
        bind.push(Value::Text(sid.to_string()));
    }
    if let Some(outcome) = query.outcome.as_deref().map(str::trim).filter(|s| !s.is_empty()) {
        if VALID_STAGE_OUTCOMES.contains(&outcome) {
            let p = bind.len() + 1;
            where_parts.push(format!("s.outcome = ?{p}"));
            bind.push(Value::Text(outcome.to_string()));
        }
    }
    if query.unassigned_only.unwrap_or(false) {
        where_parts.push("d.owner_minion_id IS NULL".into());
    } else if let Some(mid) = query
        .owner_minion_id
        .as_deref()
        .map(str::trim)
        .filter(|s| !s.is_empty())
    {
        let p = bind.len() + 1;
        where_parts.push(format!("d.owner_minion_id = ?{p}"));
        bind.push(Value::Text(mid.to_string()));
    }
    if let Some(co_id) = query.company_id.as_deref().map(str::trim).filter(|s| !s.is_empty()) {
        let p = bind.len() + 1;
        where_parts.push(format!("d.company_id = ?{p}"));
        bind.push(Value::Text(co_id.to_string()));
    }
    if let Some(ct_id) = query.contact_id.as_deref().map(str::trim).filter(|s| !s.is_empty()) {
        let p = bind.len() + 1;
        where_parts.push(format!("d.primary_contact_id = ?{p}"));
        bind.push(Value::Text(ct_id.to_string()));
    }
    if let Some(cur) = query.currency.as_deref().map(str::trim).filter(|s| !s.is_empty()) {
        let p = bind.len() + 1;
        where_parts.push(format!("UPPER(d.currency) = ?{p}"));
        bind.push(Value::Text(cur.to_ascii_uppercase()));
    }
    if let Some(pat) = search {
        let p = bind.len() + 1;
        where_parts.push(format!(
            "(LOWER(d.title) LIKE ?{p} OR LOWER(COALESCE(co.name, '')) LIKE ?{p} OR LOWER(COALESCE(ct.full_name, '')) LIKE ?{p} OR LOWER(COALESCE(m.name, d.owner_minion_name_snapshot, '')) LIKE ?{p} OR LOWER(d.next_step) LIKE ?{p} OR LOWER(d.summary) LIKE ?{p})"
        ));
        bind.push(Value::Text(pat));
    }

    let where_sql = if where_parts.is_empty() {
        String::new()
    } else {
        format!("WHERE {}", where_parts.join(" AND "))
    };

    let count_sql = format!(
        "SELECT COUNT(*) FROM crm_deals d
         JOIN crm_stages s ON s.id = d.stage_id
         LEFT JOIN crm_companies co ON co.id = d.company_id
         LEFT JOIN crm_contacts ct ON ct.id = d.primary_contact_id
         LEFT JOIN minions m ON m.id = d.owner_minion_id
         {where_sql}"
    );
    let total: i64 = conn
        .query_row(&count_sql, rusqlite::params_from_iter(bind.iter()), |r| r.get(0))
        .map_err(|e| format!("Failed to count deals: {e}"))?;

    let dir = match query.sort_dir.as_deref().map(str::trim) {
        Some("asc") => "ASC",
        _ => "DESC",
    };
    let order_sql = match query.sort_by.as_deref().map(str::trim) {
        Some("amount_minor") => format!("d.amount_minor {dir}, d.updated_at DESC"),
        Some("expected_close_date") => format!(
            "CASE WHEN d.expected_close_date IS NULL THEN 1 ELSE 0 END ASC, d.expected_close_date {dir}, d.updated_at DESC"
        ),
        Some("title") => format!("LOWER(d.title) {dir}, d.updated_at DESC"),
        Some("stage") => format!("s.sort_order {dir}, d.stage_position ASC, d.updated_at DESC"),
        Some("updated_at") => format!("d.updated_at {dir}, LOWER(d.title) ASC"),
        _ => "s.sort_order ASC, d.stage_position ASC, d.updated_at DESC".to_string(),
    };

    let lim_idx = bind.len() + 1;
    let off_idx = bind.len() + 2;
    bind.push(Value::Integer(limit));
    bind.push(Value::Integer(offset));

    let sql = format!(
        "{DEAL_SELECT_SQL} {where_sql} ORDER BY {order_sql} LIMIT ?{lim_idx} OFFSET ?{off_idx}"
    );
    let mut stmt = conn
        .prepare(&sql)
        .map_err(|e| format!("Failed to prepare deals query: {e}"))?;
    let items: Vec<CrmDeal> = stmt
        .query_map(rusqlite::params_from_iter(bind.iter()), map_deal_row)
        .map_err(|e| format!("Failed to list deals: {e}"))?
        .collect::<Result<_, _>>()
        .map_err(|e| format!("Failed to read deal row: {e}"))?;

    let has_more = offset + (items.len() as i64) < total;
    Ok(CrmListPage {
        items,
        total,
        has_more,
    })
}

fn list_crm_activities_with_conn(
    conn: &Connection,
    query: &CrmActivityQuery,
) -> Result<CrmListPage<CrmActivity>, String> {
    let limit = query.limit.unwrap_or(50).clamp(1, 200);
    let offset = query.offset.unwrap_or(0).max(0);
    let mut where_parts: Vec<String> = Vec::new();
    let mut bind: Vec<Value> = Vec::new();

    if let Some(deal_id) = query
        .deal_id
        .as_deref()
        .map(str::trim)
        .filter(|s| !s.is_empty())
    {
        let p = bind.len() + 1;
        where_parts.push(format!("a.deal_id = ?{p}"));
        bind.push(Value::Text(deal_id.to_string()));
    } else if let Some(contact_id) = query
        .contact_id
        .as_deref()
        .map(str::trim)
        .filter(|s| !s.is_empty())
    {
        let p = bind.len() + 1;
        where_parts.push(format!("a.contact_id = ?{p}"));
        bind.push(Value::Text(contact_id.to_string()));
    } else if let Some(company_id) = query
        .company_id
        .as_deref()
        .map(str::trim)
        .filter(|s| !s.is_empty())
    {
        let p = bind.len() + 1;
        where_parts.push(format!("a.company_id = ?{p}"));
        bind.push(Value::Text(company_id.to_string()));
    }

    if let Some(kind) = query.kind.as_deref().map(str::trim).filter(|s| !s.is_empty()) {
        if VALID_ACTIVITY_KINDS.contains(&kind) {
            let p = bind.len() + 1;
            where_parts.push(format!("a.kind = ?{p}"));
            bind.push(Value::Text(kind.to_string()));
        }
    }

    let where_sql = if where_parts.is_empty() {
        String::new()
    } else {
        format!("WHERE {}", where_parts.join(" AND "))
    };

    let count_sql = format!("SELECT COUNT(*) FROM crm_activities a {where_sql}");
    let total: i64 = conn
        .query_row(&count_sql, rusqlite::params_from_iter(bind.iter()), |r| r.get(0))
        .map_err(|e| format!("Failed to count CRM activities: {e}"))?;

    let lim_idx = bind.len() + 1;
    let off_idx = bind.len() + 2;
    bind.push(Value::Integer(limit));
    bind.push(Value::Integer(offset));

    let sql = format!(
        "{ACTIVITY_SELECT_SQL} {where_sql} ORDER BY a.occurred_at DESC, a.created_at DESC LIMIT ?{lim_idx} OFFSET ?{off_idx}"
    );
    let mut stmt = conn
        .prepare(&sql)
        .map_err(|e| format!("Failed to prepare CRM activities query: {e}"))?;
    let items: Vec<CrmActivity> = stmt
        .query_map(rusqlite::params_from_iter(bind.iter()), map_activity_row)
        .map_err(|e| format!("Failed to list CRM activities: {e}"))?
        .collect::<Result<_, _>>()
        .map_err(|e| format!("Failed to read CRM activity row: {e}"))?;

    let has_more = offset + (items.len() as i64) < total;
    Ok(CrmListPage {
        items,
        total,
        has_more,
    })
}

fn touch_targets(
    conn: &Connection,
    company_id: Option<&str>,
    contact_id: Option<&str>,
    deal_id: Option<&str>,
    now: i64,
) {
    if let Some(did) = deal_id {
        let _ = conn.execute(
            "UPDATE crm_deals SET updated_at = ?1 WHERE id = ?2",
            params![now, did],
        );
    }
    if let Some(cid) = contact_id {
        let _ = conn.execute(
            "UPDATE crm_contacts SET updated_at = ?1 WHERE id = ?2",
            params![now, cid],
        );
    }
    if let Some(co_id) = company_id {
        let _ = conn.execute(
            "UPDATE crm_companies SET updated_at = ?1 WHERE id = ?2",
            params![now, co_id],
        );
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::library::{upload_library_file_impl, SetLibraryAccessInput, UploadLibraryFileInput};
    use crate::workspace::WorkspaceRoot;

    #[test]
    fn b12_company_with_two_contacts_isolates_history_deduplicates_merges_and_enforces_acls() {
        let dir = tempfile::tempdir().unwrap();
        let db = Database::open(&dir.path().join("mbots.db")).unwrap();
        let ws = WorkspaceRoot::new(dir.path().join("ws")).unwrap();

        let sales_bot = db
            .hire_transaction(|tx| {
                tx.insert_minion("Bramble", "sales", "bramble", "sky", "bramble", 1, None, None, None)
            })
            .unwrap();
        let cfo_bot = db
            .hire_transaction(|tx| {
                tx.insert_minion("Mochi", "cfo", "mochi", "lilac", "mochi", 1, None, None, None)
            })
            .unwrap();
        let sales_thread = db.list_threads(&sales_bot.id).unwrap().remove(0);

        // Connected Gmail app (permitted for Sales bot only, NOT CFO bot)
        let gmail = db
            .create_connected_app(
                "composio",
                "gmail",
                "Gmail",
                "email",
                "gmail",
                "connected",
                "{}",
                &[],
                None,
                None,
            )
            .unwrap();
        db.set_minion_app_permission(&sales_bot.id, &gmail.id, "read_only")
            .unwrap();

        // Restricted Library file (Sales role only -> CFO denied under B.10 ACL!)
        let price_item = upload_library_file_impl(
            &db,
            &ws,
            UploadLibraryFileInput {
                filename: "price-sheet.csv".into(),
                title: Some("Northstar Price Sheet".into()),
                folder_id: None,
                source_path: None,
                content_base64: Some(crate::cdp::base64_encode(b"Tier,Price\nEnterprise,$1200/mo\n")),
            },
        )
        .unwrap();
        db.set_library_item_access(&SetLibraryAccessInput {
            item_id: price_item.id.clone(),
            knowledge_scope: "selected".into(),
            role_ids: vec!["sales".into()],
            minion_ids: vec![],
            requires_isolation: Some(true),
        })
        .unwrap();

        // 1. Create Company + Two Contacts (Sarah Chen & Marcus Rivera)
        let co = db
            .save_crm_company(&SaveCrmCompanyInput {
                id: None,
                name: "Northstar Robotics Inc.".into(),
                domain: Some("https://www.Northstar.io/about".into()),
                industry: Some("Robotics".into()),
                website: Some("https://northstar.io".into()),
                phone: Some("+1 (415) 555-0100".into()),
                location: Some("San Francisco, CA".into()),
                summary: Some("Enterprise automation prospect".into()),
                owner_minion_id: Some(sales_bot.id.clone()),
                allow_duplicate: None,
            })
            .unwrap();
        assert_eq!(co.domain.as_deref(), Some("northstar.io"));

        let sarah = db
            .save_crm_contact(&SaveCrmContactInput {
                id: None,
                company_id: Some(co.id.clone()),
                full_name: "Sarah Chen".into(),
                job_title: Some("VP Operations".into()),
                email: Some("Sarah@Northstar.io".into()),
                phone: Some("+1 415-555-0191".into()),
                preferred_channel: Some("email".into()),
                consent_status: Some("opted_in".into()),
                notes_summary: Some("Primary renewal decision maker".into()),
                owner_minion_id: Some(sales_bot.id.clone()),
            })
            .unwrap();

        let marcus = db
            .save_crm_contact(&SaveCrmContactInput {
                id: None,
                company_id: Some(co.id.clone()),
                full_name: "Marcus Rivera".into(),
                job_title: Some("Procurement Lead".into()),
                email: Some("marcus@northstar.io".into()),
                phone: Some("+1 415-555-0192".into()),
                preferred_channel: Some("phone".into()),
                consent_status: Some("unknown".into()),
                notes_summary: Some("Handles security & billing review".into()),
                owner_minion_id: None,
            })
            .unwrap();

        // 2. Link note, permitted Gmail message, Library file, and chat thread specifically to Sarah,
        //    and a separate note specifically to Marcus.
        db.add_crm_note(&AddCrmNoteInput {
            company_id: Some(co.id.clone()),
            contact_id: Some(sarah.id.clone()),
            deal_id: None,
            kind: Some("call".into()),
            title: "Q1 Expansion Call".into(),
            body: "Sarah requested 50-seat pricing by Friday.".into(),
            occurred_at: Some(1_797_000_000_000),
        })
        .unwrap();

        let msg1 = db
            .link_crm_permitted_message(&LinkCrmMessageInput {
                company_id: Some(co.id.clone()),
                contact_id: Some(sarah.id.clone()),
                deal_id: None,
                app_id: gmail.id.clone(),
                external_message_id: "gmail-msg-9001".into(),
                external_thread_ref: Some("gmail-th-10".into()),
                direction: Some("inbound".into()),
                subject: "Re: Q1 Expansion Quote".into(),
                snippet: "Please send the updated enterprise tier sheet.".into(),
                sender_ref: Some("sarah@northstar.io".into()),
                recipient_ref: Some("owner@company.com".into()),
                occurred_at: Some(1_797_000_100_000),
            })
            .unwrap();
        // Linking the same external message a second time is strictly idempotent (zero duplicate!)
        let msg1_dup = db
            .link_crm_permitted_message(&LinkCrmMessageInput {
                company_id: Some(co.id.clone()),
                contact_id: Some(sarah.id.clone()),
                deal_id: None,
                app_id: gmail.id.clone(),
                external_message_id: "gmail-msg-9001".into(),
                external_thread_ref: Some("gmail-th-10".into()),
                direction: Some("inbound".into()),
                subject: "Re: Q1 Expansion Quote".into(),
                snippet: "Please send the updated enterprise tier sheet.".into(),
                sender_ref: Some("sarah@northstar.io".into()),
                recipient_ref: Some("owner@company.com".into()),
                occurred_at: Some(1_797_000_100_000),
            })
            .unwrap();
        assert_eq!(msg1.id, msg1_dup.id);

        db.link_crm_file(&LinkCrmFileInput {
            company_id: Some(co.id.clone()),
            contact_id: Some(sarah.id.clone()),
            deal_id: None,
            library_item_id: price_item.id.clone(),
            note: Some("Shared pricing sheet for Sarah's review".into()),
        })
        .unwrap();

        db.link_crm_conversation(&LinkCrmConversationInput {
            company_id: Some(co.id.clone()),
            contact_id: Some(sarah.id.clone()),
            deal_id: None,
            thread_id: Some(sales_thread.id.clone()),
            channel_id: None,
            note: Some("Drafted proposal talking points with Bramble".into()),
        })
        .unwrap();

        db.add_crm_note(&AddCrmNoteInput {
            company_id: Some(co.id.clone()),
            contact_id: Some(marcus.id.clone()),
            deal_id: None,
            kind: Some("note".into()),
            title: "SOC2 Questionnaire Sent".into(),
            body: "Marcus confirmed legal review starts Monday.".into(),
            occurred_at: Some(1_797_000_200_000),
        })
        .unwrap();

        // Verify strict person-level separation + rolled-up company history!
        let sarah_detail = db.get_crm_contact_detail(&sarah.id).unwrap();
        assert_eq!(sarah_detail.total_activities, 4);
        assert!(sarah_detail.activities.iter().all(|a| a.contact_id.as_deref() == Some(sarah.id.as_str())));

        let marcus_detail = db.get_crm_contact_detail(&marcus.id).unwrap();
        assert_eq!(marcus_detail.total_activities, 1);
        assert_eq!(marcus_detail.activities[0].title, "SOC2 Questionnaire Sent");

        let co_detail = db.get_crm_company_detail(&co.id).unwrap();
        assert_eq!(co_detail.contacts.len(), 2);
        assert_eq!(co_detail.total_activities, 5);

        // 3. Duplicate handling: exact email conflict blocked; duplicate check detects domain & email!
        let dup_email_err = db
            .save_crm_contact(&SaveCrmContactInput {
                id: None,
                company_id: Some(co.id.clone()),
                full_name: "Sarah C.".into(),
                job_title: None,
                email: Some("SARAH@northstar.io".into()),
                phone: None,
                preferred_channel: None,
                consent_status: None,
                notes_summary: None,
                owner_minion_id: None,
            })
            .unwrap_err();
        assert!(dup_email_err.starts_with("DUPLICATE_CONTACT:"));

        let dup_domain_err = db
            .save_crm_company(&SaveCrmCompanyInput {
                id: None,
                name: "Northstar".into(),
                domain: Some("northstar.io".into()),
                industry: None,
                website: None,
                phone: None,
                location: None,
                summary: None,
                owner_minion_id: None,
                allow_duplicate: None,
            })
            .unwrap_err();
        assert!(dup_domain_err.starts_with("DUPLICATE_COMPANY:"));

        // Create a soft-duplicate contact (no email, same name + opted_out) and merge into Sarah
        let sarah_dup = db
            .save_crm_contact(&SaveCrmContactInput {
                id: None,
                company_id: Some(co.id.clone()),
                full_name: "Sarah Chen".into(),
                job_title: None,
                email: None,
                phone: None,
                preferred_channel: None,
                consent_status: Some("opted_out".into()),
                notes_summary: Some("Asked to pause cold emails.".into()),
                owner_minion_id: None,
            })
            .unwrap();
        db.add_crm_note(&AddCrmNoteInput {
            company_id: Some(co.id.clone()),
            contact_id: Some(sarah_dup.id.clone()),
            deal_id: None,
            kind: Some("note".into()),
            title: "Duplicate Entry Note".into(),
            body: "Preserved during merge.".into(),
            occurred_at: Some(1_797_000_300_000),
        })
        .unwrap();

        let merged = db.merge_crm_contacts(&sarah_dup.id, &sarah.id).unwrap();
        assert_eq!(merged.id, sarah.id);
        assert_eq!(merged.consent_status, "opted_out"); // strictest opt-out preserved!
        assert_eq!(merged.activity_count, 5);

        // 4. Bot ACL enforcement: Sales bot sees permitted Gmail message & Sales-restricted Library file;
        //    CFO bot gets BOTH redacted with zero leak!
        let sales_view = db
            .get_contact_history_for_minion(&sales_bot.id, &sarah.id, 50)
            .unwrap();
        assert_eq!(sales_view["redactedRestrictedFiles"], 0);
        assert_eq!(sales_view["redactedUnpermittedMessages"], 0);
        assert_eq!(sales_view["activities"].as_array().unwrap().len(), 5);

        let cfo_view = db
            .get_contact_history_for_minion(&cfo_bot.id, &sarah.id, 50)
            .unwrap();
        assert_eq!(cfo_view["redactedRestrictedFiles"], 1);
        assert_eq!(cfo_view["redactedUnpermittedMessages"], 1);
        let cfo_acts = cfo_view["activities"].as_array().unwrap();
        assert_eq!(cfo_acts.len(), 3); // only notes & conversation, zero restricted file or unpermitted Gmail msg!
        let cfo_json = cfo_view.to_string();
        assert!(!cfo_json.contains("Northstar Price Sheet"));
        assert!(!cfo_json.contains("Q1 Expansion Quote"));

        // Disabling Gmail blocks linking new Gmail messages cleanly
        db.update_connected_app(
            &gmail.id,
            "Gmail",
            "email",
            "gmail",
            "disabled",
            "{}",
            &[],
            None,
            None,
        )
        .unwrap();
        let disabled_err = db
            .link_crm_permitted_message(&LinkCrmMessageInput {
                company_id: Some(co.id.clone()),
                contact_id: Some(sarah.id.clone()),
                deal_id: None,
                app_id: gmail.id.clone(),
                external_message_id: "gmail-msg-9999".into(),
                external_thread_ref: None,
                direction: Some("inbound".into()),
                subject: "Blocked message".into(),
                snippet: "Should fail because Gmail is disabled.".into(),
                sender_ref: Some("sarah@northstar.io".into()),
                recipient_ref: None,
                occurred_at: None,
            })
            .unwrap_err();
        assert!(disabled_err.contains("disabled"));

        // 5. History survives full database restart!
        drop(db);
        let reopened = Database::open(&dir.path().join("mbots.db")).unwrap();
        let reopened_co = reopened.get_crm_company_detail(&co.id).unwrap();
        assert_eq!(reopened_co.contacts.len(), 2);
        assert_eq!(reopened_co.total_activities, 6);
    }

    #[test]
    fn b13_deals_pipeline_ownership_stage_moves_merge_archive_and_acls() {
        let dir = tempfile::tempdir().unwrap();
        let db = Database::open(&dir.path().join("mbots.db")).unwrap();
        let ws = WorkspaceRoot::new(dir.path().join("ws")).unwrap();

        let sales_bot = db
            .hire_transaction(|tx| {
                tx.insert_minion("Bramble", "sales", "bramble", "sky", "bramble", 1, None, None, None)
            })
            .unwrap();
        let cfo_bot = db
            .hire_transaction(|tx| {
                tx.insert_minion("Mochi", "cfo", "mochi", "lilac", "mochi", 1, None, None, None)
            })
            .unwrap();

        // Connected Gmail permitted for Sales only + Sales-only Library price sheet
        let gmail = db
            .create_connected_app(
                "composio",
                "gmail",
                "Gmail",
                "email",
                "gmail",
                "connected",
                "{}",
                &[],
                None,
                None,
            )
            .unwrap();
        db.set_minion_app_permission(&sales_bot.id, &gmail.id, "read_only")
            .unwrap();
        let price_item = upload_library_file_impl(
            &db,
            &ws,
            UploadLibraryFileInput {
                filename: "pricing-2027.csv".into(),
                title: Some("2027 Enterprise Pricing".into()),
                folder_id: None,
                source_path: None,
                content_base64: Some(crate::cdp::base64_encode(b"Plan,USD\nEnterprise,48000\n")),
            },
        )
        .unwrap();
        db.set_library_item_access(&SetLibraryAccessInput {
            item_id: price_item.id.clone(),
            knowledge_scope: "selected".into(),
            role_ids: vec!["sales".into()],
            minion_ids: vec![],
            requires_isolation: Some(true),
        })
        .unwrap();

        let co = db
            .save_crm_company(&SaveCrmCompanyInput {
                id: None,
                name: "Northstar Robotics".into(),
                domain: Some("northstar.io".into()),
                industry: Some("Robotics".into()),
                website: None,
                phone: None,
                location: None,
                summary: None,
                owner_minion_id: Some(sales_bot.id.clone()),
                allow_duplicate: None,
            })
            .unwrap();
        let sarah = db
            .save_crm_contact(&SaveCrmContactInput {
                id: None,
                company_id: Some(co.id.clone()),
                full_name: "Sarah Chen".into(),
                job_title: Some("VP Operations".into()),
                email: Some("sarah@northstar.io".into()),
                phone: None,
                preferred_channel: Some("email".into()),
                consent_status: Some("opted_in".into()),
                notes_summary: None,
                owner_minion_id: Some(sales_bot.id.clone()),
            })
            .unwrap();

        // 1. Default 6 stages exist cleanly; custom stage can be added and deleted with reassignment
        let stages = db.list_crm_stages().unwrap();
        assert_eq!(stages.len(), 6);
        let custom = db
            .save_crm_stage(&SaveCrmStageInput {
                id: None,
                name: "Security Review".into(),
                default_probability: 65,
                outcome: "open".into(),
            })
            .unwrap();
        assert_eq!(custom.default_probability, 65);

        // 2. Create deal, assign Sales bot (Bramble), set initial value & close date
        let deal = db
            .save_crm_deal(&SaveCrmDealInput {
                id: None,
                title: "Northstar 50-Seat Expansion".into(),
                company_id: Some(co.id.clone()),
                primary_contact_id: Some(sarah.id.clone()),
                stage_id: Some("stage-lead".into()),
                amount_minor: Some(2_400_000), // $24,000.00
                currency: Some("USD".into()),
                manual_probability: None,
                clear_manual_probability: false,
                expected_close_date: Some("2027-02-15".into()),
                close_reason: None,
                owner_minion_id: Some(sales_bot.id.clone()),
                next_step: Some("Send enterprise tier comparison".into()),
                summary: Some("Expanding from 10 pilot seats to 50.".into()),
            })
            .unwrap();
        assert_eq!(deal.stage_id, "stage-lead");
        assert_eq!(deal.effective_probability, 10);
        assert_eq!(deal.owner_minion_name.as_deref(), Some("Bramble"));
        assert_eq!(deal.owner_minion_role_name.as_deref(), Some("Sales Executive"));
        assert!(!deal.owner_minion_archived);

        // 3. Move deal across stages (Lead -> Proposal -> Security Review -> Won -> reopen to Negotiation)
        let moved1 = db
            .move_crm_deal_stage(&MoveCrmDealStageInput {
                deal_id: deal.id.clone(),
                stage_id: "stage-proposal".into(),
                target_position: Some(0),
                close_reason: None,
            })
            .unwrap();
        assert_eq!(moved1.stage_id, "stage-proposal");
        assert_eq!(moved1.effective_probability, 50);
        assert!(moved1.closed_at.is_none());

        let moved_custom = db
            .move_crm_deal_stage(&MoveCrmDealStageInput {
                deal_id: deal.id.clone(),
                stage_id: custom.id.clone(),
                target_position: Some(0),
                close_reason: None,
            })
            .unwrap();
        assert_eq!(moved_custom.stage_name, "Security Review");

        // Deleting non-empty stage without reassignment fails cleanly; deleting WITH reassignment moves deal!
        assert!(db.delete_crm_stage(&custom.id, None).is_err());
        db.delete_crm_stage(&custom.id, Some("stage-negotiation"))
            .unwrap();
        let after_del = db.get_crm_deal_detail(&deal.id).unwrap();
        assert_eq!(after_del.deal.stage_id, "stage-negotiation");

        // Moving to Won sets closed_at; reopening clears closed_at & close_reason
        let won = db
            .move_crm_deal_stage(&MoveCrmDealStageInput {
                deal_id: deal.id.clone(),
                stage_id: "stage-won".into(),
                target_position: None,
                close_reason: Some("Signed annual order form".into()),
            })
            .unwrap();
        assert!(won.closed_at.is_some());
        assert_eq!(won.close_reason, "Signed annual order form");

        let reopened_deal = db
            .move_crm_deal_stage(&MoveCrmDealStageInput {
                deal_id: deal.id.clone(),
                stage_id: "stage-proposal".into(),
                target_position: None,
                close_reason: None,
            })
            .unwrap();
        assert!(reopened_deal.closed_at.is_none());
        assert_eq!(reopened_deal.close_reason, "");

        // 4. Edit deal value, currency, close date, and manual probability override (kept separate from stage default)
        let edited = db
            .save_crm_deal(&SaveCrmDealInput {
                id: Some(deal.id.clone()),
                title: "Northstar 50-Seat Expansion".into(),
                company_id: Some(co.id.clone()),
                primary_contact_id: Some(sarah.id.clone()),
                stage_id: Some("stage-proposal".into()),
                amount_minor: Some(3_650_000), // $36,500.00
                currency: Some("USD".into()),
                manual_probability: Some(65),
                clear_manual_probability: false,
                expected_close_date: Some("2027-03-31".into()),
                close_reason: None,
                owner_minion_id: Some(sales_bot.id.clone()),
                next_step: Some("Final legal redlines".into()),
                summary: Some("Updated value after security review.".into()),
            })
            .unwrap();
        assert_eq!(edited.amount_minor, 3_650_000);
        assert_eq!(edited.expected_close_date.as_deref(), Some("2027-03-31"));
        assert_eq!(edited.manual_probability, Some(65));
        assert_eq!(edited.stage_default_probability, 50);
        assert_eq!(edited.effective_probability, 65);

        // Invalid close date rejected
        assert!(validate_expected_close_date(Some("2027-02-30")).is_err());

        // 5. Link note, restricted Library file, and permitted Gmail message to the deal & verify B.04/B.10 ACLs!
        db.add_crm_note(&AddCrmNoteInput {
            company_id: None,
            contact_id: None,
            deal_id: Some(deal.id.clone()),
            kind: Some("call".into()),
            title: "Pricing Alignment Call".into(),
            body: "Agreed on annual billing.".into(),
            occurred_at: None,
        })
        .unwrap();
        db.link_crm_file(&LinkCrmFileInput {
            company_id: None,
            contact_id: None,
            deal_id: Some(deal.id.clone()),
            library_item_id: price_item.id.clone(),
            note: Some("Attached 2027 pricing".into()),
        })
        .unwrap();
        db.link_crm_permitted_message(&LinkCrmMessageInput {
            company_id: None,
            contact_id: None,
            deal_id: Some(deal.id.clone()),
            app_id: gmail.id.clone(),
            external_message_id: "gmail-deal-1".into(),
            external_thread_ref: None,
            direction: Some("inbound".into()),
            subject: "Re: Revised 50-Seat Quote".into(),
            snippet: "Looks good for March close.".into(),
            sender_ref: Some("sarah@northstar.io".into()),
            recipient_ref: None,
            occurred_at: None,
        })
        .unwrap();

        let sales_deal_view = db.get_deal_for_minion(&sales_bot.id, &deal.id, 40).unwrap();
        assert_eq!(sales_deal_view["redactedRestrictedFiles"], 0);
        assert_eq!(sales_deal_view["redactedUnpermittedMessages"], 0);
        assert!(sales_deal_view.to_string().contains("2027 Enterprise Pricing"));
        assert!(sales_deal_view.to_string().contains("Revised 50-Seat Quote"));

        let cfo_deal_view = db.get_deal_for_minion(&cfo_bot.id, &deal.id, 40).unwrap();
        assert_eq!(cfo_deal_view["redactedRestrictedFiles"], 1);
        assert_eq!(cfo_deal_view["redactedUnpermittedMessages"], 1);
        assert!(!cfo_deal_view.to_string().contains("2027 Enterprise Pricing"));
        assert!(!cfo_deal_view.to_string().contains("Revised 50-Seat Quote"));

        // 6. Merging duplicate contact reparents the deal onto the surviving contact without loss
        let sarah_other = db
            .save_crm_contact(&SaveCrmContactInput {
                id: None,
                company_id: Some(co.id.clone()),
                full_name: "Sarah Chen (Primary)".into(),
                job_title: None,
                email: None,
                phone: None,
                preferred_channel: None,
                consent_status: None,
                notes_summary: None,
                owner_minion_id: None,
            })
            .unwrap();
        db.merge_crm_contacts(&sarah.id, &sarah_other.id).unwrap();
        let after_merge = db.get_crm_deal_detail(&deal.id).unwrap();
        assert_eq!(
            after_merge.deal.primary_contact_id.as_deref(),
            Some(sarah_other.id.as_str())
        );

        // 7. Letting go the assigned Sales bot preserves name/role snapshot cleanly with archived flag!
        db.delete_minion_and_archive_library(&sales_bot.id, "bramble", None)
            .unwrap();
        let after_let_go = db.get_crm_deal_detail(&deal.id).unwrap();
        assert!(after_let_go.deal.owner_minion_id.is_none());
        assert_eq!(after_let_go.deal.owner_minion_name.as_deref(), Some("Bramble"));
        assert_eq!(after_let_go.deal.owner_minion_role_name.as_deref(), Some("Sales Executive"));
        assert!(after_let_go.deal.owner_minion_archived);

        // 8. Reopen database and verify full persistence (stage, value, close date, probability, activities)
        drop(db);
        let reopened_db = Database::open(&dir.path().join("mbots.db")).unwrap();
        let listed = reopened_db
            .list_crm_deals(&CrmDealQuery {
                sort_by: Some("amount_minor".into()),
                sort_dir: Some("desc".into()),
                ..Default::default()
            })
            .unwrap();
        assert_eq!(listed.total, 1);
        assert_eq!(listed.items[0].stage_id, "stage-proposal");
        assert_eq!(listed.items[0].amount_minor, 3_650_000);
        assert_eq!(listed.items[0].expected_close_date.as_deref(), Some("2027-03-31"));
        assert_eq!(listed.items[0].effective_probability, 65);
        assert!(reopened_db.get_crm_deal_detail(&deal.id).unwrap().total_activities >= 6);
    }
}
