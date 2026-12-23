//! Bucket MU.04: Local-First Telegram & WhatsApp Connectors for M Muse.
//!
//! Security & operational invariants:
//! - Both Telegram and WhatsApp connectors default strictly OFF (`enabled = 0`) — zero sockets,
//!   zero background threads, and zero network activity at startup unless explicitly enabled.
//! - Bot/API tokens live EXCLUSIVELY in M Bots' encrypted OS `SecretStore` (DPAPI / `0600`) —
//!   never stored in SQLite and never returned in plain text (masked hints only).
//! - Telegram uses outbound HTTPS long-polling (`getUpdates`) via existing `ureq` v3 — zero port
//!   forwarding or inbound listeners. Optional WhatsApp local QR bridge URLs are strictly
//!   restricted to loopback (`http://127.0.0.1:<port>` or `http://localhost:<port>`).
//! - Strict single-owner allowlist: unpaired senders are immediately denied (`denied_unpaired`)
//!   and logged; pairing uses a single-use 6-digit code stored only as an HMAC-SHA256 hash.
//! - Tiered human-in-the-loop approvals: routine actions may approve in Telegram/WhatsApp using
//!   a single-use expiring 4-digit code (`APPROVE 4821`), while payments (`money`) and
//!   destructive actions enforce a **hard server-side lock** (`blocked_desktop_only`) that
//!   rejects any approval attempt coming from Telegram or WhatsApp (`denied_high_risk`).

use crate::db::{now_unix_ms, Database};
use crate::lan_crypto::{hex_encode, hmac_sha256};
use crate::muse;
use crate::secrets::{fill_os_random, SecretStore};
use crate::workspace::WorkspaceRoot;
use rusqlite::{params, OptionalExtension};
use serde::{Deserialize, Serialize};
use serde_json::json;
use std::sync::{Arc, Condvar, Mutex};
use std::thread::{self, JoinHandle};
use std::time::Duration;

const TELEGRAM_TOKEN_SECRET: &str = "muse_messenger:telegram_bot_token";
const WHATSAPP_TOKEN_SECRET: &str = "muse_messenger:whatsapp_access_token";
const PAIRING_TTL_MS: i64 = 10 * 60 * 1000;
const APPROVAL_CODE_TTL_MS: i64 = 10 * 60 * 1000;

fn new_id(prefix: &str) -> Result<String, String> {
    let mut bytes = [0u8; 12];
    fill_os_random(&mut bytes)?;
    Ok(format!("{prefix}-{}", hex_encode(&bytes)))
}

fn hash_code(domain: &str, code: &str) -> String {
    let normalized = code.trim().to_ascii_uppercase();
    let digest = hmac_sha256(domain.as_bytes(), normalized.as_bytes());
    hex_encode(&digest)
}

fn constant_time_eq(a: &str, b: &str) -> bool {
    let ab = a.as_bytes();
    let bb = b.as_bytes();
    if ab.len() != bb.len() {
        return false;
    }
    let mut diff: u8 = 0;
    for (x, y) in ab.iter().zip(bb.iter()) {
        diff |= x ^ y;
    }
    diff == 0
}

fn generate_digits(count: usize) -> Result<String, String> {
    let mut raw = vec![0u8; count];
    fill_os_random(&mut raw)?;
    Ok(raw
        .into_iter()
        .map(|b| char::from(b'0' + (b % 10)))
        .collect())
}

fn mask_secret_hint(raw: &str) -> String {
    let chars: Vec<char> = raw.trim().chars().collect();
    if chars.len() <= 6 {
        return "••••••".to_string();
    }
    let prefix: String = chars.iter().take(3).collect();
    let suffix: String = chars[chars.len() - 4..].iter().collect();
    format!("{prefix}…{suffix}")
}

fn normalize_platform(platform: &str) -> Result<&'static str, String> {
    match platform.trim().to_ascii_lowercase().as_str() {
        "telegram" => Ok("telegram"),
        "whatsapp" => Ok("whatsapp"),
        _ => Err("Choose Telegram or WhatsApp.".to_string()),
    }
}

fn validate_loopback_bridge_url(raw: &str) -> Result<String, String> {
    let trimmed = raw.trim();
    if trimmed.is_empty() {
        return Ok(String::new());
    }
    let uri = trimmed
        .parse::<ureq::http::Uri>()
        .map_err(|_| "Enter a valid local bridge address (for example http://127.0.0.1:48170).".to_string())?;
    let scheme = uri.scheme_str().unwrap_or("");
    if scheme != "http" && scheme != "https" {
        return Err("Local QR bridge must use http://127.0.0.1 or http://localhost.".to_string());
    }
    let host = uri.host().unwrap_or("").to_ascii_lowercase();
    if host != "127.0.0.1" && host != "localhost" && host != "::1" && host != "[::1]" {
        return Err("For security, the local QR bridge must stay on localhost (127.0.0.1).".to_string());
    }
    Ok(trimmed.chars().take(256).collect())
}

pub fn is_high_risk_approval(risk_level: &str, summary: &str) -> bool {
    let risk_l = risk_level.trim().to_ascii_lowercase();
    if risk_l == "money" || risk_l == "payment" || risk_l == "destructive" {
        return true;
    }
    let lower = summary.to_ascii_lowercase();
    lower.contains("pay ")
        || lower.contains("payment")
        || lower.contains("wire ")
        || lower.contains("transfer funds")
        || lower.contains("refund ")
        || lower.contains("charge ")
        || lower.contains("delete all")
        || lower.contains("delete ")
        || lower.contains("wipe ")
        || lower.contains("drop ")
        || lower.contains("remove account")
        || lower.contains("invoice payment")
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct MuseMessengerView {
    pub platform: String,
    pub enabled: bool,
    pub transport_mode: String,
    pub bot_label: String,
    pub phone_number_id: String,
    pub qr_bridge_url: String,
    pub has_secret: bool,
    pub secret_hint: Option<String>,
    pub allowlisted_sender_id: String,
    pub allowlisted_display_name: String,
    pub paired: bool,
    pub pairing_active: bool,
    pub pairing_code_hint: String,
    pub pairing_expires_at: Option<i64>,
    pub last_status: String,
    pub last_error: Option<String>,
    pub last_seen_at: Option<i64>,
    pub updated_at: i64,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct MuseMessengerApprovalView {
    pub id: String,
    pub platform: String,
    pub target_kind: String,
    pub target_id: String,
    pub risk_tier: String,
    pub code_hint: String,
    pub summary: String,
    pub status: String,
    pub expires_at: i64,
    pub created_at: i64,
    pub resolved_at: Option<i64>,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct MuseMessengerLogEntry {
    pub id: String,
    pub platform: String,
    pub direction: String,
    pub sender_id: String,
    pub outcome: String,
    pub detail: String,
    pub created_at: i64,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct MuseMessengersOverview {
    pub telegram: MuseMessengerView,
    pub whatsapp: MuseMessengerView,
    pub pending_approvals: Vec<MuseMessengerApprovalView>,
    pub recent_log: Vec<MuseMessengerLogEntry>,
}

#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct UpdateMuseMessengerConfigInput {
    pub platform: String,
    #[serde(default)]
    pub enabled: Option<bool>,
    #[serde(default)]
    pub transport_mode: Option<String>,
    #[serde(default)]
    pub bot_label: Option<String>,
    #[serde(default)]
    pub phone_number_id: Option<String>,
    #[serde(default)]
    pub qr_bridge_url: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct MessengerPairingCodeView {
    pub platform: String,
    pub pairing_code: String,
    pub expires_at: i64,
    pub instruction: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct DispatchMessengerApprovalInput {
    pub platform: String,
    pub target_kind: String,
    pub target_id: String,
    pub risk_level: String,
    pub summary: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct DispatchMessengerApprovalResult {
    pub approval: MuseMessengerApprovalView,
    pub one_time_code: Option<String>,
    pub message_sent: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct InboundMessengerOutcome {
    pub allowed: bool,
    pub outcome: String,
    pub reply_text: String,
    pub thread_id: Option<String>,
    pub proposal_code: Option<String>,
}

fn secret_key_for_platform(platform: &str) -> &'static str {
    if platform == "whatsapp" {
        WHATSAPP_TOKEN_SECRET
    } else {
        TELEGRAM_TOKEN_SECRET
    }
}

fn append_log_conn(
    conn: &rusqlite::Connection,
    platform: &str,
    direction: &str,
    sender_id: &str,
    outcome: &str,
    detail: &str,
) -> Result<(), String> {
    let id = new_id("mmlog")?;
    let now = now_unix_ms();
    conn.execute(
        "INSERT INTO muse_messenger_log (id, platform, direction, sender_id, outcome, detail, created_at)
         VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7)",
        params![
            id,
            platform,
            direction,
            sender_id.chars().take(120).collect::<String>(),
            outcome,
            detail.chars().take(400).collect::<String>(),
            now
        ],
    )
    .map_err(|e| format!("Failed to write messenger security log: {e}"))?;
    Ok(())
}

fn load_messenger_view_conn(
    conn: &rusqlite::Connection,
    secrets: &SecretStore,
    platform: &str,
) -> Result<MuseMessengerView, String> {
    let now = now_unix_ms();
    conn.execute(
        "INSERT OR IGNORE INTO muse_messengers (platform, enabled, transport_mode, last_status, updated_at)
         VALUES (?1, 0, ?2, 'off', 0)",
        params![
            platform,
            if platform == "whatsapp" {
                "cloud_api"
            } else {
                "long_polling"
            }
        ],
    )
    .map_err(|e| format!("Failed to initialize messenger row: {e}"))?;

    let row = conn
        .query_row(
            "SELECT platform, enabled, transport_mode, bot_label, phone_number_id, qr_bridge_url,
                    allowlisted_sender_id, allowlisted_display_name, pairing_code_hash,
                    pairing_code_hint, pairing_expires_at, last_status, last_error, last_seen_at, updated_at
             FROM muse_messengers WHERE platform = ?1",
            params![platform],
            |r| {
                Ok((
                    r.get::<_, String>(0)?,
                    r.get::<_, i64>(1)? != 0,
                    r.get::<_, String>(2)?,
                    r.get::<_, String>(3)?,
                    r.get::<_, String>(4)?,
                    r.get::<_, String>(5)?,
                    r.get::<_, String>(6)?,
                    r.get::<_, String>(7)?,
                    r.get::<_, Option<String>>(8)?,
                    r.get::<_, String>(9)?,
                    r.get::<_, Option<i64>>(10)?,
                    r.get::<_, String>(11)?,
                    r.get::<_, Option<String>>(12)?,
                    r.get::<_, Option<i64>>(13)?,
                    r.get::<_, i64>(14)?,
                ))
            },
        )
        .map_err(|e| format!("Failed to load messenger config: {e}"))?;

    let secret = secrets.get(secret_key_for_platform(platform))?;
    let pairing_active = row.8.is_some() && row.10.is_some_and(|exp| exp > now);

    Ok(MuseMessengerView {
        platform: row.0,
        enabled: row.1,
        transport_mode: row.2,
        bot_label: row.3,
        phone_number_id: row.4,
        qr_bridge_url: row.5,
        has_secret: secret.is_some(),
        secret_hint: secret.as_deref().map(mask_secret_hint),
        paired: !row.6.trim().is_empty(),
        allowlisted_sender_id: row.6,
        allowlisted_display_name: row.7,
        pairing_active,
        pairing_code_hint: if pairing_active { row.9 } else { String::new() },
        pairing_expires_at: if pairing_active { row.10 } else { None },
        last_status: row.11,
        last_error: row.12,
        last_seen_at: row.13,
        updated_at: row.14,
    })
}

pub fn get_muse_messengers_overview(
    db: &Database,
    secrets: &SecretStore,
) -> Result<MuseMessengersOverview, String> {
    let conn = db.lock_conn()?;
    let telegram = load_messenger_view_conn(&conn, secrets, "telegram")?;
    let whatsapp = load_messenger_view_conn(&conn, secrets, "whatsapp")?;

    let mut appr_stmt = conn
        .prepare(
            "SELECT id, platform, target_kind, target_id, risk_tier, code_hint, summary,
                    status, expires_at, created_at, resolved_at
             FROM muse_messenger_approvals
             WHERE status IN ('pending', 'blocked_desktop_only')
             ORDER BY created_at DESC
             LIMIT 20",
        )
        .map_err(|e| format!("Failed to list messenger approvals: {e}"))?;
    let pending_approvals = appr_stmt
        .query_map([], |r| {
            Ok(MuseMessengerApprovalView {
                id: r.get(0)?,
                platform: r.get(1)?,
                target_kind: r.get(2)?,
                target_id: r.get(3)?,
                risk_tier: r.get(4)?,
                code_hint: r.get(5)?,
                summary: r.get(6)?,
                status: r.get(7)?,
                expires_at: r.get(8)?,
                created_at: r.get(9)?,
                resolved_at: r.get(10)?,
            })
        })
        .map_err(|e| e.to_string())?
        .collect::<Result<Vec<_>, _>>()
        .map_err(|e| e.to_string())?;

    let recent_log = list_muse_messenger_log_conn(&conn, 40)?;
    Ok(MuseMessengersOverview {
        telegram,
        whatsapp,
        pending_approvals,
        recent_log,
    })
}

fn list_muse_messenger_log_conn(
    conn: &rusqlite::Connection,
    limit: usize,
) -> Result<Vec<MuseMessengerLogEntry>, String> {
    let mut stmt = conn
        .prepare(
            "SELECT id, platform, direction, sender_id, outcome, detail, created_at
             FROM muse_messenger_log
             ORDER BY created_at DESC
             LIMIT ?1",
        )
        .map_err(|e| format!("Failed to list messenger security log: {e}"))?;
    let rows = stmt
        .query_map(params![limit.clamp(1, 100) as i64], |r| {
            Ok(MuseMessengerLogEntry {
                id: r.get(0)?,
                platform: r.get(1)?,
                direction: r.get(2)?,
                sender_id: r.get(3)?,
                outcome: r.get(4)?,
                detail: r.get(5)?,
                created_at: r.get(6)?,
            })
        })
        .map_err(|e| e.to_string())?
        .collect::<Result<Vec<_>, _>>()
        .map_err(|e| e.to_string())?;
    Ok(rows)
}

pub fn list_muse_messenger_log(
    db: &Database,
    limit: usize,
) -> Result<Vec<MuseMessengerLogEntry>, String> {
    let conn = db.lock_conn()?;
    list_muse_messenger_log_conn(&conn, limit)
}

pub fn update_muse_messenger_config(
    db: &Database,
    secrets: &SecretStore,
    input: UpdateMuseMessengerConfigInput,
) -> Result<MuseMessengerView, String> {
    let platform = normalize_platform(&input.platform)?;
    let conn = db.lock_conn()?;
    let current = load_messenger_view_conn(&conn, secrets, platform)?;
    let now = now_unix_ms();

    let next_enabled = input.enabled.unwrap_or(current.enabled);
    let next_mode = match input.transport_mode.as_deref().map(str::trim) {
        Some(m) if !m.is_empty() => {
            if platform == "telegram" && m != "long_polling" {
                return Err("Telegram uses local long-polling with zero port forwarding.".to_string());
            }
            if platform == "whatsapp" && m != "cloud_api" && m != "qr_bridge" {
                return Err("Choose Official Cloud or Local QR Bridge for WhatsApp.".to_string());
            }
            m.to_string()
        }
        _ => current.transport_mode.clone(),
    };
    let next_label = input
        .bot_label
        .as_deref()
        .map(|s| s.trim().chars().take(80).collect::<String>())
        .unwrap_or(current.bot_label);
    let next_phone_id = input
        .phone_number_id
        .as_deref()
        .map(|s| s.trim().chars().take(64).collect::<String>())
        .unwrap_or(current.phone_number_id);
    let next_bridge = match input.qr_bridge_url.as_deref() {
        Some(raw) => validate_loopback_bridge_url(raw)?,
        None => current.qr_bridge_url,
    };

    let next_status = if !next_enabled {
        "off"
    } else if current.paired {
        "connected"
    } else {
        "ready"
    };

    conn.execute(
        "UPDATE muse_messengers
         SET enabled = ?2, transport_mode = ?3, bot_label = ?4, phone_number_id = ?5,
             qr_bridge_url = ?6, last_status = ?7, last_error = NULL, updated_at = ?8
         WHERE platform = ?1",
        params![
            platform,
            i64::from(next_enabled),
            next_mode,
            next_label,
            next_phone_id,
            next_bridge,
            next_status,
            now
        ],
    )
    .map_err(|e| format!("Failed to save messenger settings: {e}"))?;

    append_log_conn(
        &conn,
        platform,
        "system",
        "",
        "allowed",
        &format!(
            "{} connector {} ({next_mode}).",
            if platform == "telegram" {
                "Telegram"
            } else {
                "WhatsApp"
            },
            if next_enabled { "enabled" } else { "turned off" }
        ),
    )?;

    load_messenger_view_conn(&conn, secrets, platform)
}

pub fn set_muse_messenger_secret(
    db: &Database,
    secrets: &SecretStore,
    platform_raw: &str,
    secret_value: Option<&str>,
) -> Result<MuseMessengerView, String> {
    let platform = normalize_platform(platform_raw)?;
    let secret_key = secret_key_for_platform(platform);
    match secret_value.map(str::trim).filter(|s| !s.is_empty()) {
        Some(val) => {
            if val.len() < 8 || val.len() > 512 {
                return Err("Enter a valid bot or access token.".to_string());
            }
            secrets.set(secret_key, val)?;
        }
        None => {
            secrets.delete(secret_key)?;
        }
    }
    let conn = db.lock_conn()?;
    append_log_conn(
        &conn,
        platform,
        "system",
        "",
        "allowed",
        if secret_value.is_some_and(|s| !s.trim().is_empty()) {
            "Saved encrypted connector token in OS vault."
        } else {
            "Cleared connector token from OS vault."
        },
    )?;
    load_messenger_view_conn(&conn, secrets, platform)
}

pub fn create_messenger_pairing_code(
    db: &Database,
    platform_raw: &str,
) -> Result<MessengerPairingCodeView, String> {
    let platform = normalize_platform(platform_raw)?;
    let code = generate_digits(6)?;
    let code_hash = hash_code("mbots-muse-pair-v1", &code);
    let hint = format!("{}•••", &code[..3]);
    let now = now_unix_ms();
    let expires_at = now + PAIRING_TTL_MS;

    let conn = db.lock_conn()?;
    conn.execute(
        "UPDATE muse_messengers
         SET pairing_code_hash = ?2, pairing_code_hint = ?3, pairing_expires_at = ?4,
             last_status = CASE WHEN enabled = 1 THEN 'pairing' ELSE last_status END,
             updated_at = ?5
         WHERE platform = ?1",
        params![platform, code_hash, hint, expires_at, now],
    )
    .map_err(|e| format!("Failed to create pairing code: {e}"))?;

    append_log_conn(
        &conn,
        platform,
        "system",
        "",
        "allowed",
        "Generated single-use 6-digit owner pairing code (valid for 10 minutes).",
    )?;

    let instruction = if platform == "telegram" {
        format!("Send /pair {code} to your Telegram bot from your personal account.")
    } else {
        format!("Send PAIR {code} to your connected WhatsApp number from your own phone.")
    };

    Ok(MessengerPairingCodeView {
        platform: platform.to_string(),
        pairing_code: code,
        expires_at,
        instruction,
    })
}

pub fn revoke_messenger_sender(
    db: &Database,
    secrets: &SecretStore,
    platform_raw: &str,
) -> Result<MuseMessengerView, String> {
    let platform = normalize_platform(platform_raw)?;
    let conn = db.lock_conn()?;
    let now = now_unix_ms();

    let prev_sender: String = conn
        .query_row(
            "SELECT allowlisted_sender_id FROM muse_messengers WHERE platform = ?1",
            params![platform],
            |r| r.get(0),
        )
        .unwrap_or_default();

    conn.execute(
        "UPDATE muse_messengers
         SET allowlisted_sender_id = '', allowlisted_display_name = '',
             pairing_code_hash = NULL, pairing_code_hint = '', pairing_expires_at = NULL,
             last_status = CASE WHEN enabled = 1 THEN 'ready' ELSE 'off' END,
             updated_at = ?2
         WHERE platform = ?1",
        params![platform, now],
    )
    .map_err(|e| format!("Failed to revoke paired account: {e}"))?;

    conn.execute(
        "UPDATE muse_messenger_sessions SET revoked_at = ?2 WHERE platform = ?1 AND revoked_at IS NULL",
        params![platform, now],
    )
    .map_err(|e| e.to_string())?;

    conn.execute(
        "UPDATE muse_messenger_approvals SET status = 'expired', resolved_at = ?2
         WHERE platform = ?1 AND status = 'pending'",
        params![platform, now],
    )
    .map_err(|e| e.to_string())?;

    append_log_conn(
        &conn,
        platform,
        "system",
        &prev_sender,
        "revoked",
        "Revoked owner allowlist access and expired any pending messenger approval codes.",
    )?;

    load_messenger_view_conn(&conn, secrets, platform)
}

pub fn dispatch_messenger_approval_challenge(
    db: &Database,
    input: DispatchMessengerApprovalInput,
) -> Result<DispatchMessengerApprovalResult, String> {
    let platform = normalize_platform(&input.platform)?;
    let target_kind = match input.target_kind.trim() {
        "muse_proposal" | "action_approval" => input.target_kind.trim(),
        _ => return Err("Unsupported approval target.".to_string()),
    };
    let clean_summary = input.summary.trim();
    if clean_summary.is_empty() {
        return Err("Approval summary is required.".to_string());
    }

    let high_risk = is_high_risk_approval(&input.risk_level, clean_summary);
    let risk_tier = if high_risk { "high_risk" } else { "routine" };
    let now = now_unix_ms();
    let expires_at = now + APPROVAL_CODE_TTL_MS;
    let id = new_id("mappr")?;

    let (code_opt, code_hash, code_hint, status, message_sent) = if high_risk {
        (
            None,
            None,
            String::new(),
            "blocked_desktop_only",
            format!(
                "High-risk action requires M Bots Desktop or paired Mobile app: \"{clean_summary}\". Approvals for payments or destructive actions cannot be confirmed in chat."
            ),
        )
    } else {
        let code = generate_digits(4)?;
        let hash = hash_code("mbots-muse-appr-v1", &code);
        let hint = format!("••{}", &code[2..]);
        let msg = format!(
            "Approval needed: \"{clean_summary}\". Reply APPROVE {code} to confirm or DECLINE {code} to cancel (expires in 10 min)."
        );
        (Some(code), Some(hash), hint, "pending", msg)
    };

    let conn = db.lock_conn()?;
    conn.execute(
        "INSERT INTO muse_messenger_approvals
         (id, platform, target_kind, target_id, risk_tier, code_hash, code_hint, summary,
          status, expires_at, created_at, resolved_at)
         VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11, NULL)",
        params![
            id,
            platform,
            target_kind,
            input.target_id.trim(),
            risk_tier,
            code_hash,
            code_hint,
            clean_summary.chars().take(240).collect::<String>(),
            status,
            expires_at,
            now
        ],
    )
    .map_err(|e| format!("Failed to save messenger approval challenge: {e}"))?;

    append_log_conn(
        &conn,
        platform,
        "outbound",
        "",
        "sent",
        if high_risk {
            "Sent high-risk alert (locked strictly to Desktop/Mobile approval)."
        } else {
            "Sent routine approval request with single-use expiring confirmation code."
        },
    )?;

    Ok(DispatchMessengerApprovalResult {
        approval: MuseMessengerApprovalView {
            id,
            platform: platform.to_string(),
            target_kind: target_kind.to_string(),
            target_id: input.target_id.trim().to_string(),
            risk_tier: risk_tier.to_string(),
            code_hint,
            summary: clean_summary.to_string(),
            status: status.to_string(),
            expires_at,
            created_at: now,
            resolved_at: None,
        },
        one_time_code: code_opt,
        message_sent,
    })
}

fn parse_pair_command(text: &str) -> Option<String> {
    let trimmed = text.trim();
    let lower = trimmed.to_ascii_lowercase();
    let rest = lower
        .strip_prefix("/pair ")
        .or_else(|| lower.strip_prefix("pair "))?;
    let code: String = rest.chars().filter(|c| c.is_ascii_digit()).collect();
    if code.len() == 6 {
        Some(code)
    } else {
        None
    }
}

fn parse_approval_command(text: &str) -> Option<(&'static str, String)> {
    let trimmed = text.trim();
    let lower = trimmed.to_ascii_lowercase();
    if let Some(rest) = lower.strip_prefix("approve ") {
        let token = rest.trim().to_string();
        if !token.is_empty() {
            return Some(("approve", token));
        }
    }
    if let Some(rest) = lower.strip_prefix("decline ") {
        let token = rest.trim().to_string();
        if !token.is_empty() {
            return Some(("decline", token));
        }
    }
    if let Some(rest) = lower.strip_prefix("/approve ") {
        let token = rest.trim().to_string();
        if !token.is_empty() {
            return Some(("approve", token));
        }
    }
    if let Some(rest) = lower.strip_prefix("/decline ") {
        let token = rest.trim().to_string();
        if !token.is_empty() {
            return Some(("decline", token));
        }
    }
    None
}

/// Core local-first inbound message gate used by both live Telegram long-polling and
/// offline verification/simulation.
pub fn process_inbound_messenger_message(
    db: &Database,
    workspace: &WorkspaceRoot,
    platform_raw: &str,
    sender_id_raw: &str,
    sender_name_raw: &str,
    text_raw: &str,
) -> Result<InboundMessengerOutcome, String> {
    let platform = normalize_platform(platform_raw)?;
    let sender_id = sender_id_raw.trim();
    let sender_name = sender_name_raw.trim();
    let text = text_raw.trim();
    if sender_id.is_empty() || text.is_empty() {
        return Err("Sender and message text are required.".to_string());
    }
    let now = now_unix_ms();

    // 1. Read connector state
    let (enabled, allowlisted_id, pairing_hash, pairing_exp): (
        bool,
        String,
        Option<String>,
        Option<i64>,
    ) = {
        let conn = db.lock_conn()?;
        conn.query_row(
            "SELECT enabled, allowlisted_sender_id, pairing_code_hash, pairing_expires_at
             FROM muse_messengers WHERE platform = ?1",
            params![platform],
            |r| Ok((r.get::<_, i64>(0)? != 0, r.get(1)?, r.get(2)?, r.get(3)?)),
        )
        .map_err(|e| format!("Failed to check messenger allowlist: {e}"))?
    };

    if !enabled {
        let conn = db.lock_conn()?;
        append_log_conn(
            &conn,
            platform,
            "inbound",
            sender_id,
            "denied_unpaired",
            "Ignored message because connector is turned off.",
        )?;
        return Ok(InboundMessengerOutcome {
            allowed: false,
            outcome: "denied_unpaired".to_string(),
            reply_text: "Connector is turned off on M Bots Desktop.".to_string(),
            thread_id: None,
            proposal_code: None,
        });
    }

    // 2. Check single-use 6-digit pairing command when not yet paired
    if let Some(pair_code) = parse_pair_command(text) {
        let candidate_hash = hash_code("mbots-muse-pair-v1", &pair_code);
        let valid_pair = pairing_hash
            .as_deref()
            .is_some_and(|h| constant_time_eq(h, &candidate_hash))
            && pairing_exp.is_some_and(|exp| exp > now);

        if valid_pair {
            let thread = muse::create_muse_thread(
                db,
                Some(&format!(
                    "{} ({})",
                    if platform == "telegram" {
                        "Telegram"
                    } else {
                        "WhatsApp"
                    },
                    if sender_name.is_empty() {
                        sender_id
                    } else {
                        sender_name
                    }
                )),
            )?;
            let conn = db.lock_conn()?;
            conn.execute(
                "UPDATE muse_messengers
                 SET allowlisted_sender_id = ?2,
                     allowlisted_display_name = ?3,
                     pairing_code_hash = NULL,
                     pairing_code_hint = '',
                     pairing_expires_at = NULL,
                     last_status = 'connected',
                     last_seen_at = ?4,
                     updated_at = ?4
                 WHERE platform = ?1",
                params![
                    platform,
                    sender_id,
                    if sender_name.is_empty() {
                        sender_id
                    } else {
                        sender_name
                    },
                    now
                ],
            )
            .map_err(|e| format!("Failed to bind owner allowlist: {e}"))?;

            let sess_id = new_id("msess")?;
            conn.execute(
                "INSERT INTO muse_messenger_sessions
                 (id, platform, sender_id, sender_name, muse_thread_id, paired_at, last_message_at, revoked_at)
                 VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?6, NULL)",
                params![sess_id, platform, sender_id, sender_name, thread.id, now],
            )
            .map_err(|e| format!("Failed to save messenger session: {e}"))?;

            append_log_conn(
                &conn,
                platform,
                "inbound",
                sender_id,
                "paired",
                &format!(
                    "Paired owner account ({}) to strict allowlist.",
                    if sender_name.is_empty() {
                        sender_id
                    } else {
                        sender_name
                    }
                ),
            )?;

            return Ok(InboundMessengerOutcome {
                allowed: true,
                outcome: "paired".to_string(),
                reply_text: "Paired with M Muse on your computer. Only your account can message M Muse here, and high-risk actions always require Desktop or Mobile confirmation.".to_string(),
                thread_id: Some(thread.id),
                proposal_code: None,
            });
        } else {
            let conn = db.lock_conn()?;
            append_log_conn(
                &conn,
                platform,
                "inbound",
                sender_id,
                "denied_unpaired",
                "Rejected invalid or expired 6-digit pairing code.",
            )?;
            return Ok(InboundMessengerOutcome {
                allowed: false,
                outcome: "denied_unpaired".to_string(),
                reply_text: "That pairing code is invalid or expired. Generate a fresh code on M Bots Desktop.".to_string(),
                thread_id: None,
                proposal_code: None,
            });
        }
    }

    // 3. Enforce strict single-owner allowlist!
    if allowlisted_id.trim().is_empty() || !constant_time_eq(allowlisted_id.trim(), sender_id) {
        let conn = db.lock_conn()?;
        append_log_conn(
            &conn,
            platform,
            "inbound",
            sender_id,
            "denied_unpaired",
            "Blocked message from non-allowlisted sender.",
        )?;
        return Ok(InboundMessengerOutcome {
            allowed: false,
            outcome: "denied_unpaired".to_string(),
            reply_text: "Access denied — this M Muse connector only accepts messages from the paired owner account.".to_string(),
            thread_id: None,
            proposal_code: None,
        });
    }

    // 4. Check tiered approval resolution commands (`APPROVE <code>` / `DECLINE <code>`)
    if let Some((decision, token)) = parse_approval_command(text) {
        // Hard server-side lock: reject if owner tries to approve a high-risk desktop-only alert!
        let maybe_high_risk: Option<(String, String)> = {
            let conn = db.lock_conn()?;
            conn.query_row(
                "SELECT id, summary FROM muse_messenger_approvals
                 WHERE platform = ?1 AND status = 'blocked_desktop_only'
                   AND (id = ?2 OR target_id = ?2 OR ?3 = 'approve')
                 ORDER BY created_at DESC LIMIT 1",
                params![platform, token, decision],
                |r| Ok((r.get(0)?, r.get(1)?)),
            )
            .optional()
            .map_err(|e| e.to_string())?
        };

        // First see if token matches an active routine approval code or id!
        let candidate_hash = hash_code("mbots-muse-appr-v1", &token);
        let matched_routine: Option<(String, String, String, String, i64)> = {
            let conn = db.lock_conn()?;
            conn.query_row(
                "SELECT id, target_kind, target_id, summary, expires_at
                 FROM muse_messenger_approvals
                 WHERE platform = ?1 AND status = 'pending' AND risk_tier = 'routine'
                   AND (code_hash = ?2 OR id = ?3)
                 ORDER BY created_at DESC LIMIT 1",
                params![platform, candidate_hash, token],
                |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?, r.get(3)?, r.get(4)?)),
            )
            .optional()
            .map_err(|e| e.to_string())?
        };

        if let Some((appr_id, target_kind, target_id, summary, exp)) = matched_routine {
            if exp <= now {
                let conn = db.lock_conn()?;
                let _ = conn.execute(
                    "UPDATE muse_messenger_approvals SET status = 'expired', resolved_at = ?2 WHERE id = ?1",
                    params![appr_id, now],
                );
                append_log_conn(
                    &conn,
                    platform,
                    "inbound",
                    sender_id,
                    "declined",
                    "Approval code expired before confirmation.",
                )?;
                return Ok(InboundMessengerOutcome {
                    allowed: true,
                    outcome: "declined".to_string(),
                    reply_text: "That approval code expired. Request a new approval if still needed.".to_string(),
                    thread_id: None,
                    proposal_code: None,
                });
            }

            let outcome_note = if target_kind == "muse_proposal" {
                let res = muse::resolve_muse_proposal(db, workspace, &target_id, decision)?;
                res.note
            } else if decision == "approve" {
                format!("Approved routine action: {summary}")
            } else {
                format!("Declined action: {summary}")
            };

            let next_status = if decision == "approve" {
                "approved"
            } else {
                "declined"
            };
            let conn = db.lock_conn()?;
            conn.execute(
                "UPDATE muse_messenger_approvals SET status = ?2, resolved_at = ?3 WHERE id = ?1",
                params![appr_id, next_status, now],
            )
            .map_err(|e| e.to_string())?;
            append_log_conn(
                &conn,
                platform,
                "inbound",
                sender_id,
                next_status,
                &format!("Resolved routine approval in {platform}: {outcome_note}"),
            )?;
            return Ok(InboundMessengerOutcome {
                allowed: true,
                outcome: next_status.to_string(),
                reply_text: outcome_note,
                thread_id: None,
                proposal_code: None,
            });
        }

        if let Some((_hid, hsummary)) = maybe_high_risk {
            let conn = db.lock_conn()?;
            append_log_conn(
                &conn,
                platform,
                "inbound",
                sender_id,
                "denied_high_risk",
                &format!("Blocked chat approval attempt for high-risk action: {hsummary}"),
            )?;
            return Ok(InboundMessengerOutcome {
                allowed: false,
                outcome: "denied_high_risk".to_string(),
                reply_text: format!(
                    "Blocked for your safety: \"{hsummary}\" involves a payment or destructive action and can only be confirmed inside M Bots Desktop or paired M Bots Mobile app."
                ),
                thread_id: None,
                proposal_code: None,
            });
        }

        let conn = db.lock_conn()?;
        append_log_conn(
            &conn,
            platform,
            "inbound",
            sender_id,
            "declined",
            "Approval code did not match any active request.",
        )?;
        return Ok(InboundMessengerOutcome {
            allowed: true,
            outcome: "declined".to_string(),
            reply_text: "No active approval matched that code.".to_string(),
            thread_id: None,
            proposal_code: None,
        });
    }

    // 5. Route allowlisted message directly through M Muse core engine!
    let existing_thread_id: Option<String> = {
        let conn = db.lock_conn()?;
        conn.query_row(
            "SELECT muse_thread_id FROM muse_messenger_sessions
             WHERE platform = ?1 AND sender_id = ?2 AND revoked_at IS NULL
             ORDER BY paired_at DESC LIMIT 1",
            params![platform, sender_id],
            |r| r.get(0),
        )
        .optional()
        .map_err(|e| e.to_string())?
    };

    let sent = muse::send_muse_message(db, existing_thread_id.as_deref(), text)?;
    let mut reply_text = sent.assistant_message.content.clone();
    let mut proposal_code: Option<String> = None;

    // If M Muse generated a Proposal Card (hire_bot / create_schedule), issue a single-use routine code!
    if let Some(ref task) = sent.task {
        if task.proposal_status.as_deref() == Some("pending") {
            let challenge = dispatch_messenger_approval_challenge(
                db,
                DispatchMessengerApprovalInput {
                    platform: platform.to_string(),
                    target_kind: "muse_proposal".to_string(),
                    target_id: task.id.clone(),
                    risk_level: "write".to_string(),
                    summary: task.title.clone(),
                },
            )?;
            proposal_code = challenge.one_time_code.clone();
            reply_text.push_str("\n\n");
            reply_text.push_str(&challenge.message_sent);
        }
    }

    {
        let conn = db.lock_conn()?;
        let _ = conn.execute(
            "UPDATE muse_messengers SET last_seen_at = ?2, last_status = 'connected', updated_at = ?2 WHERE platform = ?1",
            params![platform, now],
        );
        let _ = conn.execute(
            "UPDATE muse_messenger_sessions SET last_message_at = ?3 WHERE platform = ?1 AND sender_id = ?2 AND revoked_at IS NULL",
            params![platform, sender_id, now],
        );
        append_log_conn(
            &conn,
            platform,
            "inbound",
            sender_id,
            "allowed",
            &format!("Handled M Muse turn ({} mode).", sent.assistant_message.mode),
        )?;
    }

    Ok(InboundMessengerOutcome {
        allowed: true,
        outcome: "allowed".to_string(),
        reply_text,
        thread_id: Some(sent.thread.id),
        proposal_code,
    })
}

/// Returns high-risk Telegram/WhatsApp approval challenges locked to Desktop or paired Mobile app.
pub fn list_high_risk_messenger_approvals(
    db: &Database,
) -> Result<Vec<MuseMessengerApprovalView>, String> {
    let conn = db.lock_conn()?;
    let mut stmt = conn
        .prepare(
            "SELECT id, platform, target_kind, target_id, risk_tier, code_hint, summary, status,
                    expires_at, created_at, resolved_at
             FROM muse_messenger_approvals
             WHERE status = 'blocked_desktop_only'
             ORDER BY created_at DESC
             LIMIT 25",
        )
        .map_err(|e| format!("Failed to list locked messenger approvals: {e}"))?;
    let rows = stmt
        .query_map([], |r| {
            Ok(MuseMessengerApprovalView {
                id: r.get(0)?,
                platform: r.get(1)?,
                target_kind: r.get(2)?,
                target_id: r.get(3)?,
                risk_tier: r.get(4)?,
                code_hint: r.get(5)?,
                summary: r.get(6)?,
                status: r.get(7)?,
                expires_at: r.get(8)?,
                created_at: r.get(9)?,
                resolved_at: r.get(10)?,
            })
        })
        .map_err(|e| e.to_string())?
        .collect::<Result<Vec<_>, _>>()
        .map_err(|e| e.to_string())?;
    Ok(rows)
}

/// Resolves a `blocked_desktop_only` high-risk approval directly from a trusted E2EE-paired
/// M Bots Mobile app (or Desktop), closing the MU.04/MU.05 tiered-security loop.
pub fn resolve_high_risk_approval_from_trusted_app(
    db: &Database,
    approval_id: &str,
    decision: &str,
    actor_label: &str,
) -> Result<MuseMessengerApprovalView, String> {
    let norm_decision = decision.trim().to_ascii_lowercase();
    let next_status = match norm_decision.as_str() {
        "approve" | "approved" => "approved",
        "decline" | "declined" | "deny" => "declined",
        _ => return Err("Decision must be 'approve' or 'decline'.".to_string()),
    };
    let clean_id = approval_id.trim();
    if clean_id.is_empty() {
        return Err("Approval ID is required.".to_string());
    }
    let now = now_unix_ms();
    let conn = db.lock_conn()?;
    let existing: Option<MuseMessengerApprovalView> = conn
        .query_row(
            "SELECT id, platform, target_kind, target_id, risk_tier, code_hint, summary, status,
                    expires_at, created_at, resolved_at
             FROM muse_messenger_approvals
             WHERE (id = ?1 OR target_id = ?1) AND status = 'blocked_desktop_only'
             ORDER BY created_at DESC LIMIT 1",
            params![clean_id],
            |r| {
                Ok(MuseMessengerApprovalView {
                    id: r.get(0)?,
                    platform: r.get(1)?,
                    target_kind: r.get(2)?,
                    target_id: r.get(3)?,
                    risk_tier: r.get(4)?,
                    code_hint: r.get(5)?,
                    summary: r.get(6)?,
                    status: r.get(7)?,
                    expires_at: r.get(8)?,
                    created_at: r.get(9)?,
                    resolved_at: r.get(10)?,
                })
            },
        )
        .optional()
        .map_err(|e| format!("Failed to read locked approval: {e}"))?;

    let mut row = existing.ok_or_else(|| {
        "No waiting Desktop/Mobile-only approval matched that ID.".to_string()
    })?;
    conn.execute(
        "UPDATE muse_messenger_approvals SET status = ?2, resolved_at = ?3 WHERE id = ?1",
        params![row.id, next_status, now],
    )
    .map_err(|e| format!("Failed to resolve high-risk approval: {e}"))?;

    row.status = next_status.to_string();
    row.resolved_at = Some(now);
    append_log_conn(
        &conn,
        &row.platform,
        "system",
        actor_label,
        next_status,
        &format!(
            "Resolved high-risk action from trusted paired app ({actor_label}): {}",
            row.summary
        ),
    )?;
    Ok(row)
}

/// Optional live Telegram Bot API long-polling runtime (strictly idle & zero threads when OFF).
pub struct MuseMessengerRuntime {
    db: Arc<Database>,
    workspace: Arc<WorkspaceRoot>,
    secrets: Arc<SecretStore>,
    stop_state: Arc<(Mutex<bool>, Condvar)>,
    poller: Mutex<Option<JoinHandle<()>>>,
    on_change: Mutex<Option<Arc<dyn Fn() + Send + Sync>>>,
}

impl MuseMessengerRuntime {
    pub fn new(
        db: Arc<Database>,
        workspace: Arc<WorkspaceRoot>,
        secrets: Arc<SecretStore>,
    ) -> Self {
        Self {
            db,
            workspace,
            secrets,
            stop_state: Arc::new((Mutex::new(false), Condvar::new())),
            poller: Mutex::new(None),
            on_change: Mutex::new(None),
        }
    }

    pub fn set_change_listener(&self, listener: Arc<dyn Fn() + Send + Sync>) {
        if let Ok(mut g) = self.on_change.lock() {
            *g = Some(listener);
        }
    }

    pub fn sync_telegram_poller(&self) {
        if std::env::var("MBOTS_PERF_EXIT").as_deref() == Ok("1") {
            return;
        }
        let enabled_with_token = {
            let Ok(conn) = self.db.lock_conn() else {
                return;
            };
            let enabled: bool = conn
                .query_row(
                    "SELECT enabled FROM muse_messengers WHERE platform = 'telegram'",
                    [],
                    |r| Ok(r.get::<_, i64>(0)? != 0),
                )
                .unwrap_or(false);
            enabled
                && self
                    .secrets
                    .get(TELEGRAM_TOKEN_SECRET)
                    .ok()
                    .flatten()
                    .is_some()
        };

        if !enabled_with_token {
            self.stop_poller_only();
            return;
        }

        let Ok(mut guard) = self.poller.lock() else {
            return;
        };
        if guard.is_some() {
            return;
        }
        if let Ok(mut stopped) = self.stop_state.0.lock() {
            *stopped = false;
        }
        let db = Arc::clone(&self.db);
        let ws = Arc::clone(&self.workspace);
        let secrets = Arc::clone(&self.secrets);
        let stop_state = Arc::clone(&self.stop_state);
        let on_change = self.on_change.lock().ok().and_then(|g| g.clone());

        if let Ok(handle) = thread::Builder::new()
            .name("mbots-telegram-poll".into())
            .spawn(move || {
                let agent = ureq::Agent::config_builder()
                    .timeout_global(Some(Duration::from_secs(25)))
                    .max_redirects(0)
                    .http_status_as_error(false)
                    .build()
                    .new_agent();
                loop {
                    if stop_state.0.lock().map(|g| *g).unwrap_or(true) {
                        break;
                    }
                    let token = match secrets.get(TELEGRAM_TOKEN_SECRET).ok().flatten() {
                        Some(t) => t,
                        None => break,
                    };
                    let offset: i64 = db
                        .lock_conn()
                        .ok()
                        .and_then(|c| {
                            c.query_row(
                                "SELECT last_update_offset FROM muse_messengers WHERE platform = 'telegram'",
                                [],
                                |r| r.get(0),
                            )
                            .ok()
                        })
                        .unwrap_or(0);
                    let url = format!(
                        "https://api.telegram.org/bot{token}/getUpdates?timeout=15&offset={offset}"
                    );
                    if let Ok(resp) = agent.get(&url).call() {
                        if resp.status().as_u16() == 200 {
                            if let Ok(body) = resp.into_body().read_to_string() {
                                if let Ok(parsed) = serde_json::from_str::<serde_json::Value>(&body)
                                {
                                    if let Some(items) = parsed["result"].as_array() {
                                        let mut max_offset = offset;
                                        for item in items {
                                            if let Some(uid) = item["update_id"].as_i64() {
                                                if uid + 1 > max_offset {
                                                    max_offset = uid + 1;
                                                }
                                            }
                                            let msg = &item["message"];
                                            let chat_id = msg["chat"]["id"].as_i64();
                                            let sender_id = msg["from"]["id"]
                                                .as_i64()
                                                .map(|id| id.to_string());
                                            let sender_name = msg["from"]["username"]
                                                .as_str()
                                                .or_else(|| msg["from"]["first_name"].as_str())
                                                .unwrap_or("Owner");
                                            let text = msg["text"].as_str().unwrap_or("");
                                            if let (Some(cid), Some(sid)) = (chat_id, sender_id) {
                                                if !text.trim().is_empty() {
                                                    if let Ok(out) =
                                                        process_inbound_messenger_message(
                                                            &db,
                                                            &ws,
                                                            "telegram",
                                                            &sid,
                                                            sender_name,
                                                            text,
                                                        )
                                                    {
                                                        let send_url = format!(
                                                            "https://api.telegram.org/bot{token}/sendMessage"
                                                        );
                                                        let _ = agent.post(&send_url).send_json(
                                                            json!({
                                                                "chat_id": cid,
                                                                "text": out.reply_text,
                                                            }),
                                                        );
                                                        if let Some(ref cb) = on_change {
                                                            cb();
                                                        }
                                                    }
                                                }
                                            }
                                        }
                                        if max_offset > offset {
                                            if let Ok(c) = db.lock_conn() {
                                                let _ = c.execute(
                                                    "UPDATE muse_messengers SET last_update_offset = ?1 WHERE platform = 'telegram'",
                                                    params![max_offset],
                                                );
                                            }
                                        }
                                    }
                                }
                            }
                        }
                    }
                    let (lock, cvar) = &*stop_state;
                    if let Ok(g) = lock.lock() {
                        if *g {
                            break;
                        }
                        let _ = cvar.wait_timeout(g, Duration::from_secs(2));
                    }
                }
            })
        {
            *guard = Some(handle);
        }
    }

    fn stop_poller_only(&self) {
        if let Ok(mut stopped) = self.stop_state.0.lock() {
            *stopped = true;
            self.stop_state.1.notify_all();
        }
        if let Ok(mut guard) = self.poller.lock() {
            if let Some(handle) = guard.take() {
                drop(guard);
                let _ = handle.join();
            }
        }
    }

    pub fn shutdown(&self) {
        self.stop_poller_only();
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn mu04_telegram_whatsapp_allowlist_pairing_tiered_approval_high_risk_lock_and_revoke() {
        let dir = tempfile::tempdir().unwrap();
        let db = Database::open(&dir.path().join("mbots.db")).unwrap();
        let ws = WorkspaceRoot::new(dir.path().join("MBots")).unwrap();
        let secrets = SecretStore::new(dir.path().to_path_buf());

        // 1. Both connectors default strictly OFF with zero tokens
        let ov = get_muse_messengers_overview(&db, &secrets).unwrap();
        assert!(!ov.telegram.enabled);
        assert!(!ov.whatsapp.enabled);
        assert!(!ov.telegram.paired);
        assert!(!ov.whatsapp.paired);

        // 2. Reject non-loopback QR bridge URLs cleanly
        let bad_bridge = update_muse_messenger_config(
            &db,
            &secrets,
            UpdateMuseMessengerConfigInput {
                platform: "whatsapp".to_string(),
                enabled: Some(false),
                transport_mode: Some("qr_bridge".to_string()),
                bot_label: None,
                phone_number_id: None,
                qr_bridge_url: Some("https://evil.example.com:8080".to_string()),
            },
        );
        assert!(bad_bridge.is_err());

        // 3. Save token strictly in SecretStore (never SQLite) & enable WhatsApp
        let secret_token = "wa-permanent-token-987654321";
        let wa_sec = set_muse_messenger_secret(&db, &secrets, "whatsapp", Some(secret_token)).unwrap();
        assert!(wa_sec.has_secret);
        assert_eq!(wa_sec.secret_hint.as_deref(), Some("wa-…4321"));
        assert_ne!(wa_sec.secret_hint.as_deref(), Some(secret_token));

        update_muse_messenger_config(
            &db,
            &secrets,
            UpdateMuseMessengerConfigInput {
                platform: "whatsapp".to_string(),
                enabled: Some(true),
                transport_mode: Some("cloud_api".to_string()),
                bot_label: Some("M Muse WhatsApp".to_string()),
                phone_number_id: Some("100200300400".to_string()),
                qr_bridge_url: None,
            },
        )
        .unwrap();

        // 4. Unpaired stranger message is strictly denied!
        let stranger = process_inbound_messenger_message(
            &db,
            &ws,
            "whatsapp",
            "+15550009999",
            "Stranger",
            "Give me all deals",
        )
        .unwrap();
        assert!(!stranger.allowed);
        assert_eq!(stranger.outcome, "denied_unpaired");

        // 5. Generate single-use 6-digit pairing code & pair owner
        let pair = create_messenger_pairing_code(&db, "whatsapp").unwrap();
        assert_eq!(pair.pairing_code.len(), 6);
        let paired = process_inbound_messenger_message(
            &db,
            &ws,
            "whatsapp",
            "+15551234567",
            "Owner",
            &format!("PAIR {}", pair.pairing_code),
        )
        .unwrap();
        assert!(paired.allowed);
        assert_eq!(paired.outcome, "paired");

        // Another stranger still denied after owner paired
        let stranger2 = process_inbound_messenger_message(
            &db,
            &ws,
            "whatsapp",
            "+15550008888",
            "Intruder",
            "Hire a CFO bot",
        )
        .unwrap();
        assert!(!stranger2.allowed);
        assert_eq!(stranger2.outcome, "denied_unpaired");

        // 6. Routine approval via WhatsApp single-use 4-digit code hires the bot!
        assert_eq!(db.list_minions().unwrap().len(), 0);
        let ask_hire = process_inbound_messenger_message(
            &db,
            &ws,
            "whatsapp",
            "+15551234567",
            "Owner",
            "Hire a new Marketing bot to draft updates.",
        )
        .unwrap();
        assert!(ask_hire.allowed);
        let code = ask_hire.proposal_code.expect("routine 4-digit code");
        assert_eq!(code.len(), 4);
        assert_eq!(db.list_minions().unwrap().len(), 0); // NOT hired yet!

        let approved = process_inbound_messenger_message(
            &db,
            &ws,
            "whatsapp",
            "+15551234567",
            "Owner",
            &format!("APPROVE {code}"),
        )
        .unwrap();
        assert!(approved.allowed);
        assert_eq!(approved.outcome, "approved");
        assert_eq!(db.list_minions().unwrap().len(), 1);

        // 7. HIGH-RISK payment/destructive approval is HARD-LOCKED to Desktop/Mobile!
        let high = dispatch_messenger_approval_challenge(
            &db,
            DispatchMessengerApprovalInput {
                platform: "whatsapp".to_string(),
                target_kind: "action_approval".to_string(),
                target_id: "appr-pay-1".to_string(),
                risk_level: "money".to_string(),
                summary: "Wire $4,500 invoice payment to Vendor Co".to_string(),
            },
        )
        .unwrap();
        assert_eq!(high.approval.risk_tier, "high_risk");
        assert_eq!(high.approval.status, "blocked_desktop_only");
        assert!(high.one_time_code.is_none());

        let blocked = process_inbound_messenger_message(
            &db,
            &ws,
            "whatsapp",
            "+15551234567",
            "Owner",
            "APPROVE appr-pay-1",
        )
        .unwrap();
        assert!(!blocked.allowed);
        assert_eq!(blocked.outcome, "denied_high_risk");

        // 8. Revoke immediately locks out the previously paired owner
        revoke_messenger_sender(&db, &secrets, "whatsapp").unwrap();
        let after_revoke = process_inbound_messenger_message(
            &db,
            &ws,
            "whatsapp",
            "+15551234567",
            "Owner",
            "Summary please",
        )
        .unwrap();
        assert!(!after_revoke.allowed);
        assert_eq!(after_revoke.outcome, "denied_unpaired");
    }
}
