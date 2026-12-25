//! Bucket B9 M.01: Pure-Rust E2EE WebSocket + HTTP Phone Access Gateway (`mbots-mobile-v1`).
//!
//! Security & startup invariants (D-M2, D-M5, D-M7):
//! - Phone Access starts strictly OFF (`enabled = 0`) and binds ZERO sockets at startup unless
//!   explicitly enabled by the owner.
//! - Reuses M Bots' existing RFC-verified X25519 + HKDF-SHA256 + ChaCha20-HMAC-SHA256
//!   (`lan_crypto.rs`) with explicit domain separation (`mbots-mobile-v1`).
//! - Pairing codes never cross the wire in plaintext (HMAC-SHA256 proof bound to ephemeral key
//!   + nonce + route), expire in 10 minutes, are single-use, and lock out after 5 failed tries.
//! - Long-lived device tokens are minted strictly inside the established E2EE channel
//!   (`pair.complete`) and deleted immediately upon revocation.
//! - AI provider credentials, Connected App OAuth secrets, and browser cookies NEVER leave the
//!   desktop host and are never serialized on any mobile endpoint.

use crate::ApprovalBroker;
use crate::browser::{validate_owner_start_url, BrowserManager};
use crate::crm;
use crate::crm_followups;
use crate::db::{ConnectedApp, Database, Minion, ModelSelectionMode, NewQuotaSnapshot, NewUsageRecord};
use crate::lan_crypto::{
    base64url_decode, base64url_encode, format_device_fingerprint, hex_encode, hmac_sha256,
    x25519_keypair, x25519_shared_secret, SessionCipher, SessionRole, MAX_FRAME_PLAINTEXT_BYTES,
};
use crate::lan_service::{current_platform_str, detect_lan_ipv4};
use crate::muse;
use crate::muse_messengers;
use crate::muse_spaces;
use crate::scheduler;
use crate::secrets::{constant_time_eq, fill_os_random, generate_random_token, SecretStore};
use crate::service;
use crate::usage::{now_ms, sha256_bytes, sha256_hex};
use crate::usage_dashboard::{resolve_usage_window, BudgetInput, DashboardFilters, DashboardQuery};
use crate::workspace::WorkspaceRoot;
use rusqlite::{params, OptionalExtension};
use serde::{Deserialize, Serialize};
use serde_json::{json, Value as JsonValue};
use std::collections::{HashMap, HashSet};
use std::io::{BufRead, BufReader, Read, Write};
use std::net::{Shutdown, SocketAddr, TcpListener, TcpStream};
use std::sync::atomic::{AtomicBool, AtomicU16, AtomicUsize, Ordering};
use std::sync::{Arc, Mutex};
use std::thread;
use std::time::Duration;

pub const MOBILE_PROTOCOL_VERSION: &str = "mbots-mobile-v1";
pub const MUSE_MOBILE_NAMESPACE_VERSION: &str = "muse-v1";
pub const MUSE_MOBILE_RPC_METHODS: &[&str] = &[
    "muse.overview",
    "muse.threads.list",
    "muse.messages.list",
    "muse.tasks.list",
    "muse.spaces.list",
    "muse.heartbeats.list",
    "muse.approvals.list",
    "muse.send",
    "muse.tasks.stop",
    "muse.proposals.resolve",
    "muse.spaces.create",
    "muse.spaces.toggle_checklist",
    "muse.heartbeats.acknowledge",
    "muse.approvals.resolve",
];
pub const MUSE_MOBILE_EVENTS: &[&str] = &[
    "muse.delta",
    "muse.task.updated",
    "muse.heartbeat",
    "muse.approval.requested",
];
pub const MOBILE_EVENT_NAME: &str = "mobile-gateway:changed";
pub const DEFAULT_MOBILE_GATEWAY_PORT: u16 = 48164;
const MOBILE_HKDF_INFO: &[u8] = b"mbots-mobile-v1-session-keys";
const MOBILE_FRAME_DOMAIN: &[u8] = b"mbots-mobile-v1";
const WS_GUID: &str = "258EAFA5-E914-47DA-95CA-C5AB0DC85B11";
const MAX_HTTP_HEADER_BYTES: usize = 16 * 1024;
const MAX_WS_PAYLOAD_BYTES: usize = MAX_FRAME_PLAINTEXT_BYTES + 256;
const MAX_CONCURRENT_PHONES: usize = 16;
const MAX_INVITE_FAILED_ATTEMPTS: i64 = 5;
const INVITE_TTL_MS: i64 = 10 * 60 * 1000;
const MAX_MOBILE_ACTIVITY_ROWS: i64 = 2000;
const SOCKET_HANDSHAKE_TIMEOUT: Duration = Duration::from_secs(10);
const SOCKET_POLL_TIMEOUT: Duration = Duration::from_millis(200);
const SOCKET_WRITE_TIMEOUT: Duration = Duration::from_secs(10);
const RELAY_HOST_TOKEN_SECRET_KEY: &str = "mobile_relay_host_token";
const RELAY_PULL_WAIT_MS: u64 = 3000;
const RELAY_PULL_TIMEOUT: Duration = Duration::from_secs(6);
const RELAY_PUSH_TIMEOUT: Duration = Duration::from_secs(5);

fn invite_secret_key(invite_id: &str) -> String {
    format!("mobile_invite_code:{invite_id}")
}

fn phone_token_secret_key(phone_id: &str) -> String {
    format!("mobile_phone_token:{phone_id}")
}

pub fn is_valid_mobile_route(route: &str) -> bool {
    matches!(route, "lan" | "tailscale" | "cloudflare" | "relay")
}

pub fn is_valid_mobile_scope(scope: &str) -> bool {
    matches!(scope, "read_only" | "full_control")
}

pub fn is_valid_mobile_platform(platform: &str) -> bool {
    matches!(platform, "android" | "ios")
}

pub fn normalize_pairing_code(raw: &str) -> String {
    raw.chars()
        .filter(|c| c.is_ascii_alphanumeric())
        .map(|c| c.to_ascii_uppercase())
        .collect()
}

pub fn format_pairing_code(raw: &str) -> String {
    let clean = normalize_pairing_code(raw);
    if clean.len() <= 4 {
        clean
    } else {
        format!("{}-{}", &clean[..4], &clean[4..clean.len().min(8)])
    }
}

fn generate_human_pairing_code() -> Result<String, String> {
    const ALPHABET: &[u8] = b"ABCDEFGHJKLMNPQRSTUVWXYZ23456789";
    let mut rnd = [0u8; 8];
    fill_os_random(&mut rnd)?;
    let mut out = String::with_capacity(8);
    for b in rnd {
        out.push(ALPHABET[(b as usize) % ALPHABET.len()] as char);
    }
    Ok(out)
}

fn new_id(prefix: &str) -> Result<String, String> {
    let mut bytes = [0u8; 16];
    fill_os_random(&mut bytes)?;
    Ok(format!("{prefix}-{}", hex_encode(&bytes)))
}

fn url_encode_component(input: &str) -> String {
    let mut out = String::with_capacity(input.len());
    for b in input.bytes() {
        match b {
            b'A'..=b'Z' | b'a'..=b'z' | b'0'..=b'9' | b'-' | b'_' | b'.' | b'~' => {
                out.push(b as char);
            }
            _ => {
                out.push_str(&format!("%{b:02X}"));
            }
        }
    }
    out
}

fn is_loopback_relay_host(host: &str) -> bool {
    let lower = host.trim().to_ascii_lowercase();
    matches!(lower.as_str(), "127.0.0.1" | "localhost" | "::1" | "[::1]" | "10.0.2.2")
}

/// Validates and normalizes a self-hosted Relay URL into `(http_base, phone_ws_url)`.
/// Public relays require TLS (`https://` or `wss://`); plaintext `http://`/`ws://` is allowed
/// strictly for loopback hosts (`127.0.0.1`, `localhost`, `[::1]`, `10.0.2.2`).
pub fn normalize_relay_urls(raw: &str, host_device_id: &str) -> Result<(String, String), String> {
    let trimmed = raw.trim();
    if trimmed.is_empty() {
        return Err("Relay URL is empty.".into());
    }
    if trimmed.chars().any(|c| c.is_whitespace() || c.is_control()) {
        return Err("Relay URL cannot contain spaces or control characters.".into());
    }

    let (is_tls, rest) = if let Some(r) = trimmed.strip_prefix("https://") {
        (true, r)
    } else if let Some(r) = trimmed.strip_prefix("wss://") {
        (true, r)
    } else if let Some(r) = trimmed.strip_prefix("http://") {
        (false, r)
    } else if let Some(r) = trimmed.strip_prefix("ws://") {
        (false, r)
    } else {
        return Err("Relay URL must start with https:// or wss://.".into());
    };

    let without_frag = rest.split('#').next().unwrap_or("");
    let without_query = without_frag.split('?').next().unwrap_or("");
    let (authority, raw_path) = match without_query.find('/') {
        Some(idx) => (&without_query[..idx], &without_query[idx..]),
        None => (without_query, ""),
    };
    if authority.is_empty() || authority.contains('@') {
        return Err("Enter a valid Relay host (for example https://relay.yourdomain.com).".into());
    }

    let host_only = if let Some(after_bracket) = authority.strip_prefix('[') {
        let Some(end_idx) = after_bracket.find(']') else {
            return Err("Invalid IPv6 host in Relay URL.".into());
        };
        &authority[..=end_idx + 1]
    } else {
        authority.split(':').next().unwrap_or("")
    };
    if host_only.is_empty() {
        return Err("Enter a valid Relay host.".into());
    }
    if !is_tls && !is_loopback_relay_host(host_only) {
        return Err(
            "Public Relay URLs must start with https:// or wss://. Local http:// is only allowed for localhost/127.0.0.1."
                .into(),
        );
    }

    let mut clean_path = raw_path.trim_end_matches('/');
    for suffix in ["/ws/mobile", "/relay/host/pull", "/relay/host/push", "/relay", "/health"] {
        if let Some(stripped) = clean_path.strip_suffix(suffix) {
            clean_path = stripped.trim_end_matches('/');
        }
    }

    let http_scheme = if is_tls { "https" } else { "http" };
    let ws_scheme = if is_tls { "wss" } else { "ws" };
    let http_base = format!("{http_scheme}://{authority}{clean_path}");
    let phone_ws_url = format!(
        "{ws_scheme}://{authority}{clean_path}/ws/mobile?host={}",
        url_encode_component(host_device_id)
    );
    Ok((http_base, phone_ws_url))
}

fn encode_standard_base64(input: &[u8]) -> String {
    const TABLE: &[u8; 64] = b"ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/";
    let mut out = String::with_capacity(input.len().div_ceil(3) * 4);
    for chunk in input.chunks(3) {
        let b0 = chunk[0] as u32;
        let b1 = if chunk.len() > 1 { chunk[1] as u32 } else { 0 };
        let b2 = if chunk.len() > 2 { chunk[2] as u32 } else { 0 };
        let triple = (b0 << 16) | (b1 << 8) | b2;
        out.push(TABLE[((triple >> 18) & 0x3f) as usize] as char);
        out.push(TABLE[((triple >> 12) & 0x3f) as usize] as char);
        if chunk.len() > 1 {
            out.push(TABLE[((triple >> 6) & 0x3f) as usize] as char);
        } else {
            out.push('=');
        }
        if chunk.len() > 2 {
            out.push(TABLE[(triple & 0x3f) as usize] as char);
        } else {
            out.push('=');
        }
    }
    out
}

pub fn build_mobile_pairing_uri(
    host_device_id: &str,
    host_fingerprint_prefix: &str,
    pairing_code: &str,
    route_kind: &str,
    ws_url: &str,
    host_display_name: &str,
) -> String {
    let formatted_code = format_pairing_code(pairing_code);
    let encoded_url = base64url_encode(ws_url.as_bytes());
    let mut uri = format!(
        "mbots-mobile://1?h={}&f={}&c={}&r={}&u={}",
        url_encode_component(host_device_id),
        url_encode_component(host_fingerprint_prefix),
        url_encode_component(&formatted_code),
        url_encode_component(route_kind),
        url_encode_component(&encoded_url),
    );
    let trimmed_name = host_display_name.trim();
    if !trimmed_name.is_empty() {
        let short_name: String = trimmed_name.chars().take(48).collect();
        uri.push_str("&n=");
        uri.push_str(&url_encode_component(&short_name));
    }
    uri
}

// ---- Public Serializable Views ----

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct MobileGatewayConfigView {
    pub enabled: bool,
    pub port: u16,
    pub active_route_kind: String,
    pub relay_url: String,
    pub updated_at: i64,
}

#[derive(Debug, Clone, Default, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct UpdateMobileGatewayConfigInput {
    pub enabled: Option<bool>,
    pub port: Option<u16>,
    pub active_route_kind: Option<String>,
    pub relay_url: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct MobileRouteEndpointInfo {
    pub route_kind: String,
    pub ready: bool,
    pub ws_url: String,
    pub detail: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct MobilePairingInviteView {
    pub id: String,
    pub code_hint: String,
    pub route_kind: String,
    pub scope: String,
    pub label: String,
    pub pairing_code: Option<String>,
    pub pairing_uri: Option<String>,
    pub ws_url: Option<String>,
    pub created_at: i64,
    pub expires_at: i64,
    pub consumed_at: Option<i64>,
    pub revoked_at: Option<i64>,
    pub failed_attempts: i64,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct PairedPhoneView {
    pub phone_id: String,
    pub display_name: String,
    pub platform: String,
    pub os_version: String,
    pub app_version: String,
    pub device_fingerprint: String,
    pub scope: String,
    pub last_route_kind: String,
    pub last_endpoint: String,
    pub status: String,
    pub online: bool,
    pub paired_at: i64,
    pub last_seen_at: Option<i64>,
    pub revoked_at: Option<i64>,
    pub revoked_reason: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct MobileActivityEntry {
    pub id: String,
    pub event_kind: String,
    pub phone_id: Option<String>,
    pub phone_name: String,
    pub route_kind: String,
    pub remote_addr: String,
    pub outcome: String,
    pub detail: String,
    pub created_at: i64,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct MobileGatewayOverview {
    pub protocol_version: String,
    pub muse_namespace_version: String,
    pub muse_rpc_methods: Vec<String>,
    pub muse_events: Vec<String>,
    pub config: MobileGatewayConfigView,
    pub running: bool,
    pub bound_port: Option<u16>,
    pub host_device_id: String,
    pub host_display_name: String,
    pub host_fingerprint: String,
    pub local_lan_ip: String,
    pub routes: Vec<MobileRouteEndpointInfo>,
    pub active_invites: Vec<MobilePairingInviteView>,
    pub paired_phones: Vec<PairedPhoneView>,
    pub recent_activity: Vec<MobileActivityEntry>,
}

// ---- Wire Handshake & Envelope Structs (`mbots-mobile-v1`) ----

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct MobileClientHello {
    #[serde(rename = "type")]
    pub msg_type: String,
    pub protocol: String,
    pub mode: String, // "pair" | "session"
    pub client_ephemeral_pub: String,
    pub client_nonce: String,
    pub phone_id: String,
    pub display_name: String,
    pub platform: String,
    #[serde(default)]
    pub os_version: String,
    #[serde(default)]
    pub app_version: String,
    pub route_kind: String,
    #[serde(default)]
    pub invite_id: Option<String>,
    pub auth_proof: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct MobileServerHello {
    #[serde(rename = "type")]
    pub msg_type: String,
    pub protocol: String,
    pub host_device_id: String,
    pub host_display_name: String,
    pub host_fingerprint: String,
    pub server_ephemeral_pub: String,
    pub server_nonce: String,
    pub server_proof: String,
    pub scope: String,
    pub route_kind: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
struct MobileHandshakeError {
    #[serde(rename = "type")]
    msg_type: String,
    code: String,
    message: String,
}

#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
struct MobileRpcRequest {
    kind: String,
    id: String,
    method: String,
    #[serde(default)]
    params: JsonValue,
}

// ---- Database Helpers for Schema 25 Mobile Tables ----

impl Database {
    pub fn ensure_mobile_gateway_config(&self) -> Result<MobileGatewayConfigView, String> {
        let now = now_ms();
        let conn = self.lock_conn()?;
        if let Some(cfg) = conn
            .query_row(
                "SELECT enabled, port, active_route_kind, relay_url, updated_at
                 FROM mobile_gateway_config WHERE id = 1",
                [],
                |row| {
                    Ok(MobileGatewayConfigView {
                        enabled: row.get::<_, i64>(0)? != 0,
                        port: row.get::<_, i64>(1)? as u16,
                        active_route_kind: row.get(2)?,
                        relay_url: row.get(3)?,
                        updated_at: row.get(4)?,
                    })
                },
            )
            .optional()
            .map_err(|e| format!("Failed to read mobile gateway config: {e}"))?
        {
            return Ok(cfg);
        }

        conn.execute(
            "INSERT INTO mobile_gateway_config (id, enabled, port, active_route_kind, relay_url, updated_at)
             VALUES (1, 0, ?1, 'lan', '', ?2)",
            params![DEFAULT_MOBILE_GATEWAY_PORT as i64, now],
        )
        .map_err(|e| format!("Failed to initialize mobile gateway config: {e}"))?;

        Ok(MobileGatewayConfigView {
            enabled: false,
            port: DEFAULT_MOBILE_GATEWAY_PORT,
            active_route_kind: "lan".into(),
            relay_url: String::new(),
            updated_at: now,
        })
    }

    pub fn update_mobile_gateway_config(
        &self,
        input: UpdateMobileGatewayConfigInput,
    ) -> Result<MobileGatewayConfigView, String> {
        let mut cfg = self.ensure_mobile_gateway_config()?;
        if let Some(enabled) = input.enabled {
            cfg.enabled = enabled;
        }
        if let Some(port) = input.port {
            if port > 0 && port < 1024 {
                return Err("Choose port 0 (auto) or a port between 1024 and 65535.".into());
            }
            cfg.port = port;
        }
        if let Some(route) = input.active_route_kind {
            let trimmed = route.trim().to_ascii_lowercase();
            if !is_valid_mobile_route(&trimmed) {
                return Err("Invalid phone access route. Use lan, tailscale, cloudflare, or relay.".into());
            }
            cfg.active_route_kind = trimmed;
        }
        if let Some(relay) = input.relay_url {
            let trimmed = relay.trim();
            if trimmed.is_empty() {
                cfg.relay_url = String::new();
            } else {
                let (http_base, _) = normalize_relay_urls(trimmed, "validate-host")?;
                cfg.relay_url = http_base.chars().take(256).collect();
            }
        }
        cfg.updated_at = now_ms();
        let conn = self.lock_conn()?;
        conn.execute(
            "UPDATE mobile_gateway_config
             SET enabled = ?1, port = ?2, active_route_kind = ?3, relay_url = ?4, updated_at = ?5
             WHERE id = 1",
            params![
                if cfg.enabled { 1i64 } else { 0i64 },
                cfg.port as i64,
                cfg.active_route_kind,
                cfg.relay_url,
                cfg.updated_at,
            ],
        )
        .map_err(|e| format!("Failed to save mobile gateway config: {e}"))?;
        Ok(cfg)
    }

    #[allow(clippy::too_many_arguments)]
    pub fn log_mobile_activity(
        &self,
        event_kind: &str,
        phone_id: Option<&str>,
        phone_name: &str,
        route_kind: &str,
        remote_addr: &str,
        outcome: &str,
        detail: &str,
    ) -> Result<(), String> {
        let id = new_id("mact")?;
        let now = now_ms();
        let safe_route = if is_valid_mobile_route(route_kind) {
            route_kind
        } else {
            "lan"
        };
        let conn = self.lock_conn()?;
        conn.execute(
            "INSERT INTO mobile_activity_log
             (id, event_kind, phone_id, phone_name, route_kind, remote_addr, outcome, detail, created_at)
             VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9)",
            params![
                id,
                event_kind,
                phone_id,
                phone_name.chars().take(64).collect::<String>(),
                safe_route,
                remote_addr.chars().take(128).collect::<String>(),
                outcome,
                detail.chars().take(320).collect::<String>(),
                now,
            ],
        )
        .map_err(|e| format!("Failed to record mobile activity: {e}"))?;

        let _ = conn.execute(
            "DELETE FROM mobile_activity_log
             WHERE id NOT IN (
                 SELECT id FROM mobile_activity_log ORDER BY created_at DESC LIMIT ?1
             )",
            params![MAX_MOBILE_ACTIVITY_ROWS],
        );
        Ok(())
    }

    pub fn list_mobile_activity_log(&self, limit: usize) -> Result<Vec<MobileActivityEntry>, String> {
        let capped = limit.clamp(1, 500) as i64;
        let conn = self.lock_conn()?;
        let mut stmt = conn
            .prepare(
                "SELECT id, event_kind, phone_id, phone_name, route_kind, remote_addr, outcome, detail, created_at
                 FROM mobile_activity_log
                 ORDER BY created_at DESC
                 LIMIT ?1",
            )
            .map_err(|e| format!("Failed to prepare mobile activity query: {e}"))?;
        let rows = stmt
            .query_map(params![capped], |row| {
                Ok(MobileActivityEntry {
                    id: row.get(0)?,
                    event_kind: row.get(1)?,
                    phone_id: row.get(2)?,
                    phone_name: row.get(3)?,
                    route_kind: row.get(4)?,
                    remote_addr: row.get(5)?,
                    outcome: row.get(6)?,
                    detail: row.get(7)?,
                    created_at: row.get(8)?,
                })
            })
            .map_err(|e| format!("Failed to read mobile activity log: {e}"))?;
        let mut out = Vec::new();
        for row in rows {
            out.push(row.map_err(|e| format!("Failed to map mobile activity row: {e}"))?);
        }
        Ok(out)
    }

    pub fn list_active_mobile_invites(&self) -> Result<Vec<MobilePairingInviteView>, String> {
        let now = now_ms();
        let conn = self.lock_conn()?;
        let mut stmt = conn
            .prepare(
                "SELECT id, code_hint, route_kind, scope, label, created_at, expires_at,
                        consumed_at, revoked_at, failed_attempts
                 FROM mobile_pairing_invites
                 WHERE consumed_at IS NULL AND revoked_at IS NULL AND expires_at > ?1
                   AND failed_attempts < ?2
                 ORDER BY created_at DESC
                 LIMIT 20",
            )
            .map_err(|e| format!("Failed to query mobile invites: {e}"))?;
        let rows = stmt
            .query_map(params![now, MAX_INVITE_FAILED_ATTEMPTS], |row| {
                Ok(MobilePairingInviteView {
                    id: row.get(0)?,
                    code_hint: row.get(1)?,
                    route_kind: row.get(2)?,
                    scope: row.get(3)?,
                    label: row.get(4)?,
                    pairing_code: None,
                    pairing_uri: None,
                    ws_url: None,
                    created_at: row.get(5)?,
                    expires_at: row.get(6)?,
                    consumed_at: row.get(7)?,
                    revoked_at: row.get(8)?,
                    failed_attempts: row.get(9)?,
                })
            })
            .map_err(|e| format!("Failed to read mobile invites: {e}"))?;
        let mut out = Vec::new();
        for row in rows {
            out.push(row.map_err(|e| format!("Failed to map mobile invite: {e}"))?);
        }
        Ok(out)
    }

    pub fn list_paired_phones_raw(&self) -> Result<Vec<PairedPhoneView>, String> {
        let conn = self.lock_conn()?;
        let mut stmt = conn
            .prepare(
                "SELECT phone_id, display_name, platform, os_version, app_version,
                        device_fingerprint, scope, last_route_kind, last_endpoint,
                        status, paired_at, last_seen_at, revoked_at, revoked_reason
                 FROM paired_phones
                 ORDER BY CASE WHEN status = 'paired' THEN 0 ELSE 1 END,
                          COALESCE(last_seen_at, paired_at) DESC",
            )
            .map_err(|e| format!("Failed to query paired phones: {e}"))?;
        let rows = stmt
            .query_map([], |row| {
                Ok(PairedPhoneView {
                    phone_id: row.get(0)?,
                    display_name: row.get(1)?,
                    platform: row.get(2)?,
                    os_version: row.get(3)?,
                    app_version: row.get(4)?,
                    device_fingerprint: row.get(5)?,
                    scope: row.get(6)?,
                    last_route_kind: row.get(7)?,
                    last_endpoint: row.get(8)?,
                    status: row.get(9)?,
                    online: false,
                    paired_at: row.get(10)?,
                    last_seen_at: row.get(11)?,
                    revoked_at: row.get(12)?,
                    revoked_reason: row.get(13)?,
                })
            })
            .map_err(|e| format!("Failed to read paired phones: {e}"))?;
        let mut out = Vec::new();
        for row in rows {
            out.push(row.map_err(|e| format!("Failed to map paired phone: {e}"))?);
        }
        Ok(out)
    }
}

// ---- Active Live Session Registry (Unified Direct TCP + Zero-Knowledge E2EE Relay) ----

fn is_loopback_http_url(http_base: &str) -> bool {
    let rest = http_base
        .strip_prefix("http://")
        .or_else(|| http_base.strip_prefix("https://"))
        .unwrap_or(http_base);
    let authority = rest.split('/').next().unwrap_or("");
    let host = if let Some(after) = authority.strip_prefix('[') {
        after
            .find(']')
            .map(|end| &authority[..=end + 1])
            .unwrap_or(authority)
    } else {
        authority.split(':').next().unwrap_or("")
    };
    is_loopback_relay_host(host)
}

fn build_relay_http_agent(timeout: Duration, is_loopback: bool) -> ureq::Agent {
    let mut builder = ureq::Agent::config_builder()
        .timeout_global(Some(timeout))
        .max_redirects(0)
        .http_status_as_error(false);
    if is_loopback {
        builder = builder.proxy(None);
    }
    builder.build().new_agent()
}

fn relay_push_frames(
    relay_http_base: &str,
    host_id: &str,
    host_token: &str,
    is_loopback: bool,
    frames: Vec<JsonValue>,
) -> bool {
    let url = format!("{}/relay/host/push", relay_http_base.trim_end_matches('/'));
    let agent = build_relay_http_agent(RELAY_PUSH_TIMEOUT, is_loopback);
    match agent
        .post(&url)
        .header("X-Mbots-Host-Id", host_id)
        .header("X-Mbots-Host-Token", host_token)
        .send_json(json!({ "frames": frames }))
    {
        Ok(resp) => resp.status().as_u16() == 200,
        Err(_) => false,
    }
}

fn relay_notify_host_close(
    relay_http_base: &str,
    host_id: &str,
    host_token: &str,
    is_loopback: bool,
) {
    let url = format!("{}/relay/host/close", relay_http_base.trim_end_matches('/'));
    let agent = build_relay_http_agent(Duration::from_secs(2), is_loopback);
    let _ = agent
        .post(&url)
        .header("X-Mbots-Host-Id", host_id)
        .header("X-Mbots-Host-Token", host_token)
        .send_json(json!({}));
}

#[derive(Clone)]
enum PhoneFrameSink {
    Direct(Arc<Mutex<TcpStream>>),
    Relay {
        conn_id: String,
        relay_http_base: String,
        host_id: String,
        host_token: String,
        is_loopback: bool,
        push_lock: Arc<Mutex<()>>,
    },
}

impl PhoneFrameSink {
    fn is_direct(&self) -> bool {
        matches!(self, Self::Direct(_))
    }

    fn send_text(&self, text: &str) -> bool {
        match self {
            Self::Direct(writer) => {
                let Ok(mut w) = writer.lock() else {
                    return false;
                };
                write_ws_frame(&mut w, 0x1, text.as_bytes(), false).is_ok()
            }
            Self::Relay {
                conn_id,
                relay_http_base,
                host_id,
                host_token,
                is_loopback,
                push_lock,
            } => {
                let Ok(_guard) = push_lock.lock() else {
                    return false;
                };
                relay_push_frames(
                    relay_http_base,
                    host_id,
                    host_token,
                    *is_loopback,
                    vec![json!({
                        "connId": conn_id,
                        "kind": "text",
                        "text": text,
                    })],
                )
            }
        }
    }

    fn send_binary(&self, bytes: &[u8]) -> bool {
        match self {
            Self::Direct(writer) => {
                let Ok(mut w) = writer.lock() else {
                    return false;
                };
                write_ws_frame(&mut w, 0x2, bytes, false).is_ok()
            }
            Self::Relay {
                conn_id,
                relay_http_base,
                host_id,
                host_token,
                is_loopback,
                push_lock,
            } => {
                let Ok(_guard) = push_lock.lock() else {
                    return false;
                };
                relay_push_frames(
                    relay_http_base,
                    host_id,
                    host_token,
                    *is_loopback,
                    vec![json!({
                        "connId": conn_id,
                        "kind": "binary",
                        "payloadBase64": encode_standard_base64(bytes),
                    })],
                )
            }
        }
    }

    fn send_close(&self, code: u16, reason: &str) {
        match self {
            Self::Direct(writer) => {
                if let Ok(mut w) = writer.lock() {
                    let _ = write_ws_close_frame(&mut w, code, reason);
                    let _ = w.shutdown(Shutdown::Both);
                }
            }
            Self::Relay {
                conn_id,
                relay_http_base,
                host_id,
                host_token,
                is_loopback,
                push_lock,
            } => {
                if let Ok(_guard) = push_lock.lock() {
                    let _ = relay_push_frames(
                        relay_http_base,
                        host_id,
                        host_token,
                        *is_loopback,
                        vec![json!({
                            "connId": conn_id,
                            "kind": "close",
                            "code": code,
                            "reason": reason,
                        })],
                    );
                }
            }
        }
    }
}

struct ActivePhoneSession {
    session_id: String,
    sink: PhoneFrameSink,
    cipher: Arc<Mutex<SessionCipher>>,
    revoked: Arc<AtomicBool>,
    pair_completed: Arc<AtomicBool>,
}

/// Encrypts and writes an E2EE binary frame atomically under a fixed `(cipher -> sink)` lock
/// order so concurrent `broadcast_event` pushes and RPC replies can never invert monotonic E2EE
/// sequence numbers on either direct TCP or relayed connections.
fn send_encrypted_frame(
    cipher: &Mutex<SessionCipher>,
    sink: &PhoneFrameSink,
    plaintext: &[u8],
) -> bool {
    let Ok(mut c) = cipher.lock() else {
        return false;
    };
    let Ok(enc_body) = c.encrypt_frame_body(plaintext) else {
        return false;
    };
    sink.send_binary(&enc_body)
}

struct ServerHandle {
    stop_flag: Arc<AtomicBool>,
    bound_addr: SocketAddr,
    thread_handle: Option<thread::JoinHandle<()>>,
}

struct RelayTunnelHandle {
    relay_http_base: String,
    host_id: String,
    host_token: String,
    is_loopback: bool,
    stop_flag: Arc<AtomicBool>,
    thread_handle: Option<thread::JoinHandle<()>>,
}

// ---- Bucket B9 M.08: Remote Browser Live View (#11) Registry & Pure-Rust Mock PNG Renderer ----

const MOCK_BROWSER_WIDTH: u32 = 180;
const MOCK_BROWSER_HEIGHT: u32 = 270;

struct MockRemoteBrowserSession {
    history: Vec<(String, String)>,
    history_index: usize,
    cta_confirmed: bool,
    tap_count: u32,
    last_tap_x: f64,
    last_tap_y: f64,
    scroll_y: i32,
    typed_text: String,
}

impl MockRemoteBrowserSession {
    fn new(start_url: Option<&str>) -> Self {
        let initial_url = start_url
            .map(str::trim)
            .filter(|s| !s.is_empty())
            .unwrap_or("https://portal.northstar.io/deals/enterprise-45k")
            .to_string();
        let initial_title = title_for_mock_url(&initial_url);
        Self {
            history: vec![(initial_url, initial_title)],
            history_index: 0,
            cta_confirmed: false,
            tap_count: 0,
            last_tap_x: 0.5,
            last_tap_y: 0.5,
            scroll_y: 0,
            typed_text: String::new(),
        }
    }

    fn current_url(&self) -> &str {
        self.history
            .get(self.history_index)
            .map(|(u, _)| u.as_str())
            .unwrap_or("https://portal.northstar.io")
    }

    fn current_title(&self) -> &str {
        self.history
            .get(self.history_index)
            .map(|(_, t)| t.as_str())
            .unwrap_or("Northstar Portal")
    }

    fn can_go_back(&self) -> bool {
        self.history_index > 0
    }

    fn can_go_forward(&self) -> bool {
        self.history_index + 1 < self.history.len()
    }

    fn navigate(&mut self, clean_url: String) {
        self.history.truncate(self.history_index + 1);
        let title = title_for_mock_url(&clean_url);
        self.history.push((clean_url, title));
        self.history_index = self.history.len() - 1;
        self.scroll_y = 0;
    }

    fn render_frame_base64(&self, controlled: bool) -> String {
        let png = render_mock_browser_png(self, controlled);
        encode_standard_base64(&png)
    }
}

fn title_for_mock_url(url: &str) -> String {
    let lower = url.to_ascii_lowercase();
    if lower.contains("northstar") {
        "Northstar Enterprise Portal".into()
    } else if lower.contains("stripe") {
        "Stripe Billing Dashboard".into()
    } else if lower.contains("example.com") {
        "Example Domain".into()
    } else {
        let host = url
            .trim_start_matches("https://")
            .trim_start_matches("http://")
            .split('/')
            .next()
            .unwrap_or("Web Page");
        format!("{host} — Live View")
    }
}

fn crc32_ieee(data: &[u8]) -> u32 {
    let mut crc = 0xFFFF_FFFFu32;
    for &b in data {
        crc ^= b as u32;
        for _ in 0..8 {
            let mask = (crc & 1).wrapping_neg();
            crc = (crc >> 1) ^ (0xEDB8_8320 & mask);
        }
    }
    !crc
}

fn adler32(data: &[u8]) -> u32 {
    let mut s1: u32 = 1;
    let mut s2: u32 = 0;
    for &b in data {
        s1 = (s1 + b as u32) % 65521;
        s2 = (s2 + s1) % 65521;
    }
    (s2 << 16) | s1
}

fn write_png_chunk(out: &mut Vec<u8>, chunk_type: &[u8; 4], data: &[u8]) {
    out.extend_from_slice(&(data.len() as u32).to_be_bytes());
    out.extend_from_slice(chunk_type);
    out.extend_from_slice(data);
    let mut crc_input = Vec::with_capacity(4 + data.len());
    crc_input.extend_from_slice(chunk_type);
    crc_input.extend_from_slice(data);
    out.extend_from_slice(&crc32_ieee(&crc_input).to_be_bytes());
}

fn encode_rgb_png(width: u32, height: u32, rgb: &[u8]) -> Vec<u8> {
    let stride = (width as usize) * 3;
    let mut raw = Vec::with_capacity((stride + 1) * (height as usize));
    for y in 0..(height as usize) {
        raw.push(0u8); // filter type 0 (None)
        raw.extend_from_slice(&rgb[y * stride..(y + 1) * stride]);
    }

    // RFC 1950 zlib stream with uncompressed stored DEFLATE blocks (zero extra crates!).
    let mut zlib = Vec::with_capacity(raw.len() + 64);
    zlib.push(0x78);
    zlib.push(0x01);
    let chunks: Vec<&[u8]> = raw.chunks(65_535).collect();
    for (idx, chunk) in chunks.iter().enumerate() {
        let is_last = idx + 1 == chunks.len();
        zlib.push(if is_last { 0x01 } else { 0x00 });
        let len = chunk.len() as u16;
        zlib.extend_from_slice(&len.to_le_bytes());
        zlib.extend_from_slice(&(!len).to_le_bytes());
        zlib.extend_from_slice(chunk);
    }
    zlib.extend_from_slice(&adler32(&raw).to_be_bytes());

    let mut png = Vec::with_capacity(zlib.len() + 128);
    png.extend_from_slice(b"\x89PNG\r\n\x1a\n");
    let mut ihdr = Vec::with_capacity(13);
    ihdr.extend_from_slice(&width.to_be_bytes());
    ihdr.extend_from_slice(&height.to_be_bytes());
    ihdr.push(8); // bit depth
    ihdr.push(2); // color type RGB
    ihdr.push(0); // compression
    ihdr.push(0); // filter
    ihdr.push(0); // interlace
    write_png_chunk(&mut png, b"IHDR", &ihdr);
    write_png_chunk(&mut png, b"IDAT", &zlib);
    write_png_chunk(&mut png, b"IEND", &[]);
    png
}

fn glyph_3x5(ch: char) -> [u8; 5] {
    match ch.to_ascii_uppercase() {
        'A' => [0b010, 0b101, 0b111, 0b101, 0b101],
        'B' => [0b110, 0b101, 0b110, 0b101, 0b110],
        'C' => [0b011, 0b100, 0b100, 0b100, 0b011],
        'D' => [0b110, 0b101, 0b101, 0b101, 0b110],
        'E' => [0b111, 0b100, 0b110, 0b100, 0b111],
        'F' => [0b111, 0b100, 0b110, 0b100, 0b100],
        'G' => [0b011, 0b100, 0b101, 0b101, 0b011],
        'H' => [0b101, 0b101, 0b111, 0b101, 0b101],
        'I' => [0b111, 0b010, 0b010, 0b010, 0b111],
        'J' => [0b001, 0b001, 0b001, 0b101, 0b010],
        'K' => [0b101, 0b101, 0b110, 0b101, 0b101],
        'L' => [0b100, 0b100, 0b100, 0b100, 0b111],
        'M' => [0b101, 0b111, 0b111, 0b101, 0b101],
        'N' => [0b110, 0b101, 0b101, 0b101, 0b101],
        'O' => [0b010, 0b101, 0b101, 0b101, 0b010],
        'P' => [0b110, 0b101, 0b110, 0b100, 0b100],
        'Q' => [0b010, 0b101, 0b101, 0b111, 0b011],
        'R' => [0b110, 0b101, 0b110, 0b101, 0b101],
        'S' => [0b011, 0b100, 0b010, 0b001, 0b110],
        'T' => [0b111, 0b010, 0b010, 0b010, 0b010],
        'U' => [0b101, 0b101, 0b101, 0b101, 0b111],
        'V' => [0b101, 0b101, 0b101, 0b101, 0b010],
        'W' => [0b101, 0b101, 0b111, 0b111, 0b101],
        'X' => [0b101, 0b101, 0b010, 0b101, 0b101],
        'Y' => [0b101, 0b101, 0b010, 0b010, 0b010],
        'Z' => [0b111, 0b001, 0b010, 0b100, 0b111],
        '0' => [0b111, 0b101, 0b101, 0b101, 0b111],
        '1' => [0b010, 0b110, 0b010, 0b010, 0b111],
        '2' => [0b110, 0b001, 0b010, 0b100, 0b111],
        '3' => [0b110, 0b001, 0b010, 0b001, 0b110],
        '4' => [0b101, 0b101, 0b111, 0b001, 0b001],
        '5' => [0b111, 0b100, 0b110, 0b001, 0b110],
        '6' => [0b011, 0b100, 0b111, 0b101, 0b111],
        '7' => [0b111, 0b001, 0b010, 0b010, 0b010],
        '8' => [0b111, 0b101, 0b111, 0b101, 0b111],
        '9' => [0b111, 0b101, 0b111, 0b001, 0b110],
        '.' => [0b000, 0b000, 0b000, 0b000, 0b010],
        ':' => [0b000, 0b010, 0b000, 0b010, 0b000],
        '-' => [0b000, 0b000, 0b111, 0b000, 0b000],
        '/' => [0b001, 0b001, 0b010, 0b100, 0b100],
        '$' => [0b011, 0b110, 0b010, 0b011, 0b110],
        '!' => [0b010, 0b010, 0b010, 0b000, 0b010],
        _ => [0b000, 0b000, 0b000, 0b000, 0b000],
    }
}

#[allow(clippy::too_many_arguments)]
fn fill_rect(buf: &mut [u8], w: u32, h: u32, x0: u32, y0: u32, rw: u32, rh: u32, color: [u8; 3]) {
    let x1 = (x0 + rw).min(w);
    let y1 = (y0 + rh).min(h);
    for y in y0.min(h)..y1 {
        for x in x0.min(w)..x1 {
            let idx = ((y * w + x) * 3) as usize;
            buf[idx] = color[0];
            buf[idx + 1] = color[1];
            buf[idx + 2] = color[2];
        }
    }
}

#[allow(clippy::too_many_arguments)]
fn draw_text(buf: &mut [u8], w: u32, h: u32, mut x: u32, y: u32, scale: u32, text: &str, color: [u8; 3]) {
    for ch in text.chars() {
        let rows = glyph_3x5(ch);
        for (ry, &bits) in rows.iter().enumerate() {
            for rx in 0..3u32 {
                if ((bits >> (2 - rx)) & 1) != 0 {
                    fill_rect(
                        buf,
                        w,
                        h,
                        x + rx * scale,
                        y + (ry as u32) * scale,
                        scale,
                        scale,
                        color,
                    );
                }
            }
        }
        x += 4 * scale;
        if x + 4 * scale >= w {
            break;
        }
    }
}

fn render_mock_browser_png(session: &MockRemoteBrowserSession, controlled: bool) -> Vec<u8> {
    let w = MOCK_BROWSER_WIDTH;
    let h = MOCK_BROWSER_HEIGHT;
    let mut buf = vec![0u8; (w * h * 3) as usize];

    // Dark webpage background
    fill_rect(&mut buf, w, h, 0, 0, w, h, [14, 15, 18]);
    // Top browser banner
    let banner_col = if controlled { [215, 25, 33] } else { [34, 37, 44] };
    fill_rect(&mut buf, w, h, 0, 0, w, 24, banner_col);
    draw_text(
        &mut buf,
        w,
        h,
        8,
        7,
        2,
        if controlled { "REMOTE CONTROL" } else { "LIVE CDP VIEW" },
        [250, 250, 250],
    );

    // URL strip
    fill_rect(&mut buf, w, h, 8, 32, w - 16, 18, [26, 28, 34]);
    let short_url: String = session
        .current_url()
        .trim_start_matches("https://")
        .trim_start_matches("http://")
        .chars()
        .take(36)
        .collect();
    draw_text(&mut buf, w, h, 12, 38, 1, &short_url, [185, 190, 200]);

    // Main summary card
    fill_rect(&mut buf, w, h, 8, 58, w - 16, 52, [24, 26, 32]);
    let short_title: String = session.current_title().chars().take(20).collect();
    draw_text(&mut buf, w, h, 14, 66, 2, &short_title, [245, 245, 245]);
    let status_text = if session.cta_confirmed {
        "STATUS: CONFIRMED"
    } else {
        "STATUS: PENDING"
    };
    let status_col = if session.cta_confirmed {
        [68, 214, 130]
    } else {
        [240, 185, 66]
    };
    draw_text(&mut buf, w, h, 14, 88, 2, status_text, status_col);

    // Interactive CTA button (yNorm ~ 0.44 .. 0.58)
    let btn_col = if session.cta_confirmed {
        [34, 140, 86]
    } else {
        [215, 25, 33]
    };
    fill_rect(&mut buf, w, h, 20, 120, w - 40, 34, btn_col);
    draw_text(
        &mut buf,
        w,
        h,
        34,
        132,
        2,
        if session.cta_confirmed { "QUOTE APPROVED" } else { "APPROVE QUOTE" },
        [255, 255, 255],
    );

    // Input preview box
    fill_rect(&mut buf, w, h, 8, 168, w - 16, 36, [24, 26, 32]);
    draw_text(&mut buf, w, h, 14, 174, 1, "INPUT FIELD:", [140, 146, 158]);
    let typed_preview: String = if session.typed_text.is_empty() {
        "TAP KEYBOARD TO TYPE".into()
    } else {
        session.typed_text.chars().take(26).collect()
    };
    draw_text(&mut buf, w, h, 14, 188, 1, &typed_preview, [235, 238, 245]);

    // Footer telemetry strip (scroll & tap count)
    fill_rect(&mut buf, w, h, 8, 216, w - 16, 42, [20, 22, 27]);
    let metrics = format!("TAPS:{}  SCR:{}PX", session.tap_count, session.scroll_y);
    draw_text(&mut buf, w, h, 14, 226, 2, &metrics, [195, 200, 212]);
    let hist_text = format!(
        "PAGE {}/{}",
        session.history_index + 1,
        session.history.len().max(1)
    );
    draw_text(&mut buf, w, h, 14, 244, 1, &hist_text, [130, 136, 148]);

    // Draw small crosshair marker where the last tap occurred
    if session.tap_count > 0 {
        let tx = (session.last_tap_x.clamp(0.05, 0.95) * (w as f64)) as u32;
        let ty = (session.last_tap_y.clamp(0.05, 0.95) * (h as f64)) as u32;
        fill_rect(&mut buf, w, h, tx.saturating_sub(3), ty.saturating_sub(3), 7, 7, [255, 255, 255]);
        fill_rect(&mut buf, w, h, tx.saturating_sub(1), ty.saturating_sub(1), 3, 3, [215, 25, 33]);
    }

    encode_rgb_png(w, h, &buf)
}

#[derive(Default)]
struct RemoteBrowserEntry {
    control_owner_phone_id: Option<String>,
    streaming_phones: HashSet<String>,
    frame_seq: u64,
    mock: Option<MockRemoteBrowserSession>,
}

#[derive(Default)]
struct RemoteBrowserRegistry {
    entries: HashMap<String, RemoteBrowserEntry>,
}

fn broadcast_event_to_sessions(
    active_sessions: &Mutex<HashMap<String, ActivePhoneSession>>,
    event_name: &str,
    payload: JsonValue,
) {
    let envelope = json!({
        "kind": "event",
        "event": event_name,
        "payload": payload,
    });
    let Ok(bytes) = serde_json::to_vec(&envelope) else {
        return;
    };
    type SessionPushTarget = (PhoneFrameSink, Arc<Mutex<SessionCipher>>);
    let targets: Vec<SessionPushTarget> = {
        let Ok(map) = active_sessions.lock() else {
            return;
        };
        map.values()
            .filter(|s| {
                !s.revoked.load(Ordering::Acquire) && s.pair_completed.load(Ordering::Acquire)
            })
            .map(|s| (s.sink.clone(), Arc::clone(&s.cipher)))
            .collect()
    };
    for (sink, cipher) in targets {
        let _ = send_encrypted_frame(&cipher, &sink, &bytes);
    }
}

fn release_phone_remote_browsers(
    remote_browsers: &Mutex<RemoteBrowserRegistry>,
    browser_manager: &Mutex<Option<Arc<BrowserManager>>>,
    phone_id: &str,
) {
    let mut stop_minions = Vec::new();
    if let Ok(mut reg) = remote_browsers.lock() {
        for (minion_id, entry) in reg.entries.iter_mut() {
            if entry.control_owner_phone_id.as_deref() == Some(phone_id) {
                entry.control_owner_phone_id = None;
            }
            if entry.streaming_phones.remove(phone_id) && entry.streaming_phones.is_empty() {
                stop_minions.push(minion_id.clone());
            }
        }
    }
    if !stop_minions.is_empty() {
        if let Some(bm) = browser_manager.lock().ok().and_then(|g| g.clone()) {
            for mid in stop_minions {
                bm.stop_remote_screencast(&mid);
            }
        }
    }
}

fn build_remote_browser_status_json(
    minion_id: &str,
    bm_opt: Option<&Arc<BrowserManager>>,
    entry: Option<&RemoteBrowserEntry>,
) -> JsonValue {
    let control_owner = entry.and_then(|e| e.control_owner_phone_id.clone());
    let streaming = entry.is_some_and(|e| !e.streaming_phones.is_empty());
    let frame_seq = entry.map(|e| e.frame_seq).unwrap_or(0);

    if let Some(bm) = bm_opt {
        let st = bm.get_status(minion_id).ok();
        let running = st.as_ref().is_some_and(|s| s.running);
        let nav = if running {
            bm.remote_nav_info(minion_id).ok()
        } else {
            None
        };
        json!({
            "minionId": minion_id,
            "running": running,
            "headless": st.as_ref().is_some_and(|s| s.headless),
            "streaming": running && streaming,
            "currentUrl": nav
                .as_ref()
                .map(|n| n.current_url.clone())
                .or_else(|| st.as_ref().map(|s| s.current_url.clone()))
                .unwrap_or_default(),
            "currentTitle": nav
                .as_ref()
                .map(|n| n.current_title.clone())
                .or_else(|| st.as_ref().map(|s| s.current_title.clone()))
                .unwrap_or_default(),
            "viewportWidth": nav.as_ref().map(|n| n.viewport_width).unwrap_or(1280),
            "viewportHeight": nav.as_ref().map(|n| n.viewport_height).unwrap_or(800),
            "controlOwnerPhoneId": control_owner,
            "profileExists": st.as_ref().is_some_and(|s| s.profile_exists),
            "canGoBack": nav.as_ref().is_some_and(|n| n.can_go_back),
            "canGoForward": nav.as_ref().is_some_and(|n| n.can_go_forward),
            "frameSeq": frame_seq,
        })
    } else if let Some(mock) = entry.and_then(|e| e.mock.as_ref()) {
        json!({
            "minionId": minion_id,
            "running": true,
            "headless": true,
            "streaming": streaming,
            "currentUrl": mock.current_url(),
            "currentTitle": mock.current_title(),
            "viewportWidth": MOCK_BROWSER_WIDTH,
            "viewportHeight": MOCK_BROWSER_HEIGHT,
            "controlOwnerPhoneId": control_owner,
            "profileExists": true,
            "canGoBack": mock.can_go_back(),
            "canGoForward": mock.can_go_forward(),
            "frameSeq": frame_seq,
        })
    } else {
        json!({
            "minionId": minion_id,
            "running": false,
            "headless": true,
            "streaming": false,
            "currentUrl": "",
            "currentTitle": "",
            "viewportWidth": MOCK_BROWSER_WIDTH,
            "viewportHeight": MOCK_BROWSER_HEIGHT,
            "controlOwnerPhoneId": null,
            "profileExists": true,
            "canGoBack": false,
            "canGoForward": false,
            "frameSeq": frame_seq,
        })
    }
}

pub struct MobileChatBridge {
    pub send_chat: Arc<dyn Fn(String, String) -> Result<JsonValue, String> + Send + Sync>,
    pub stop_chat: Arc<dyn Fn(String) -> Result<bool, String> + Send + Sync>,
    pub send_channel: Arc<dyn Fn(String, String) -> Result<JsonValue, String> + Send + Sync>,
    pub stop_channel: Arc<dyn Fn(String) -> Result<bool, String> + Send + Sync>,
}

const MAX_IDEMPOTENCY_ENTRIES: usize = 500;
const MAX_MOBILE_ATTACHMENTS: usize = 3;
const MAX_MOBILE_ATTACHMENT_BYTES: usize = 1536 * 1024; // 1.5 MiB decoded per file

fn decode_standard_base64(input: &str) -> Result<Vec<u8>, String> {
    let clean: Vec<u8> = input
        .bytes()
        .filter(|b| !b.is_ascii_whitespace())
        .collect();
    if clean.is_empty() {
        return Ok(Vec::new());
    }
    let trimmed_len = clean
        .iter()
        .rev()
        .take_while(|&&b| b == b'=')
        .count();
    let body = &clean[..clean.len().saturating_sub(trimmed_len)];
    let mut vals = Vec::with_capacity(body.len());
    for &b in body {
        let v = match b {
            b'A'..=b'Z' => b - b'A',
            b'a'..=b'z' => b - b'a' + 26,
            b'0'..=b'9' => b - b'0' + 52,
            b'+' | b'-' => 62,
            b'/' | b'_' => 63,
            _ => return Err("Invalid base64 attachment data.".into()),
        };
        vals.push(v);
    }
    if vals.len() % 4 == 1 {
        return Err("Invalid base64 attachment length.".into());
    }
    let mut out = Vec::with_capacity((vals.len() * 3) / 4);
    for chunk in vals.chunks(4) {
        let n0 = chunk[0] as u32;
        let n1 = chunk[1] as u32;
        out.push(((n0 << 2) | (n1 >> 4)) as u8);
        if chunk.len() > 2 {
            let n2 = chunk[2] as u32;
            out.push((((n1 & 0x0f) << 4) | (n2 >> 2)) as u8);
            if chunk.len() > 3 {
                let n3 = chunk[3] as u32;
                out.push((((n2 & 0x03) << 6) | n3) as u8);
            }
        }
    }
    Ok(out)
}

fn sanitize_attachment_filename(raw: &str) -> String {
    let base = raw
        .rsplit(['/', '\\'])
        .next()
        .unwrap_or("file")
        .trim();
    let cleaned: String = base
        .chars()
        .map(|c| {
            if c.is_ascii_alphanumeric() || matches!(c, '.' | '-' | '_') {
                c
            } else {
                '_'
            }
        })
        .collect();
    let trimmed = cleaned.trim_matches('.');
    if trimmed.is_empty() {
        "attachment.bin".into()
    } else {
        trimmed.chars().take(72).collect()
    }
}

fn save_mobile_attachments(
    workspace: &WorkspaceRoot,
    folder_segment: &str,
    attachments_val: Option<&JsonValue>,
) -> Result<String, String> {
    let Some(items) = attachments_val.and_then(JsonValue::as_array) else {
        return Ok(String::new());
    };
    if items.is_empty() {
        return Ok(String::new());
    }
    if items.len() > MAX_MOBILE_ATTACHMENTS {
        return Err(format!(
            "Attach at most {MAX_MOBILE_ATTACHMENTS} files per message."
        ));
    }
    let safe_folder = sanitize_attachment_filename(folder_segment);
    let attach_dir = workspace
        .canonical_root()?
        .join(&safe_folder)
        .join("attachments");
    std::fs::create_dir_all(&attach_dir)
        .map_err(|e| format!("Could not prepare attachments folder: {e}"))?;

    let ts = now_ms();
    let mut notes = Vec::new();
    for (idx, item) in items.iter().enumerate() {
        let name = sanitize_attachment_filename(
            item.get("name").and_then(JsonValue::as_str).unwrap_or("attachment"),
        );
        let mime = item
            .get("mimeType")
            .and_then(JsonValue::as_str)
            .unwrap_or("application/octet-stream");
        let b64 = item
            .get("dataBase64")
            .and_then(JsonValue::as_str)
            .unwrap_or("");
        let bytes = decode_standard_base64(b64)?;
        if bytes.len() > MAX_MOBILE_ATTACHMENT_BYTES {
            return Err(format!("Attachment '{name}' exceeds 1.5 MB limit."));
        }
        let dest = attach_dir.join(format!("mobile-{ts}-{idx}-{name}"));
        std::fs::write(&dest, &bytes)
            .map_err(|e| format!("Could not save attachment '{name}': {e}"))?;
        notes.push(format!(
            "[Attached from phone: {name} ({mime}, {} bytes) saved at {}]",
            bytes.len(),
            dest.to_string_lossy()
        ));
    }
    Ok(notes.join("\n"))
}

pub struct MobileGatewayRuntime {
    db: Arc<Database>,
    workspace: Arc<WorkspaceRoot>,
    broker: Arc<ApprovalBroker>,
    secrets: Arc<SecretStore>,
    server: Mutex<Option<ServerHandle>>,
    relay_tunnel: Mutex<Option<RelayTunnelHandle>>,
    shared_bound_port: Arc<AtomicU16>,
    active_sessions: Arc<Mutex<HashMap<String, ActivePhoneSession>>>,
    active_connections: Arc<AtomicUsize>,
    on_change: Mutex<Option<Arc<dyn Fn() + Send + Sync>>>,
    chat_bridge: Arc<Mutex<Option<MobileChatBridge>>>,
    browser_manager: Arc<Mutex<Option<Arc<BrowserManager>>>>,
    remote_browsers: Arc<Mutex<RemoteBrowserRegistry>>,
    idempotency_cache: Arc<Mutex<HashMap<String, JsonValue>>>,
    /// Optional bind host override for isolated loopback tests (`127.0.0.1` vs `0.0.0.0`).
    bind_host_override: Option<String>,
}

impl MobileGatewayRuntime {
    pub fn new(
        db: Arc<Database>,
        workspace: Arc<WorkspaceRoot>,
        broker: Arc<ApprovalBroker>,
        secrets: Arc<SecretStore>,
    ) -> Self {
        Self {
            db,
            workspace,
            broker,
            secrets,
            server: Mutex::new(None),
            relay_tunnel: Mutex::new(None),
            shared_bound_port: Arc::new(AtomicU16::new(DEFAULT_MOBILE_GATEWAY_PORT)),
            active_sessions: Arc::new(Mutex::new(HashMap::new())),
            active_connections: Arc::new(AtomicUsize::new(0)),
            on_change: Mutex::new(None),
            chat_bridge: Arc::new(Mutex::new(None)),
            browser_manager: Arc::new(Mutex::new(None)),
            remote_browsers: Arc::new(Mutex::new(RemoteBrowserRegistry::default())),
            idempotency_cache: Arc::new(Mutex::new(HashMap::new())),
            bind_host_override: None,
        }
    }

    pub fn set_browser_manager(&self, manager: Arc<BrowserManager>) {
        if let Ok(mut guard) = self.browser_manager.lock() {
            *guard = Some(manager);
        }
    }

    pub fn set_chat_bridge(&self, bridge: MobileChatBridge) {
        if let Ok(mut guard) = self.chat_bridge.lock() {
            *guard = Some(bridge);
        }
    }

    #[cfg(test)]
    fn new_loopback_for_test_with_workspace(
        db: Arc<Database>,
        workspace: Arc<WorkspaceRoot>,
        secrets: Arc<SecretStore>,
    ) -> Self {
        Self {
            db,
            workspace,
            broker: Arc::new(ApprovalBroker::new()),
            secrets,
            server: Mutex::new(None),
            relay_tunnel: Mutex::new(None),
            shared_bound_port: Arc::new(AtomicU16::new(DEFAULT_MOBILE_GATEWAY_PORT)),
            active_sessions: Arc::new(Mutex::new(HashMap::new())),
            active_connections: Arc::new(AtomicUsize::new(0)),
            on_change: Mutex::new(None),
            chat_bridge: Arc::new(Mutex::new(None)),
            browser_manager: Arc::new(Mutex::new(None)),
            remote_browsers: Arc::new(Mutex::new(RemoteBrowserRegistry::default())),
            idempotency_cache: Arc::new(Mutex::new(HashMap::new())),
            bind_host_override: Some("127.0.0.1".into()),
        }
    }

    #[cfg(test)]
    fn new_loopback_for_test(db: Arc<Database>, secrets: Arc<SecretStore>) -> Self {
        let ws_dir = std::env::temp_dir().join(format!(
            "mbots-mobile-test-ws-{}",
            new_id("ws").unwrap_or_else(|_| now_ms().to_string())
        ));
        let workspace = Arc::new(WorkspaceRoot::new(ws_dir).expect("test workspace root"));
        Self::new_loopback_for_test_with_workspace(db, workspace, secrets)
    }

    /// Broadcasts an encrypted `kind: "event"` frame over every active, paired, non-revoked phone
    /// WebSocket channel (`muse.delta`, `muse.task.updated`, `muse.heartbeat`, `muse.approval.requested`).
    /// No-op when Phone Access is OFF or no paired phone is connected.
    pub fn broadcast_event(&self, event_name: &str, payload: JsonValue) {
        let envelope = json!({
            "kind": "event",
            "event": event_name,
            "payload": payload,
        });
        let Ok(bytes) = serde_json::to_vec(&envelope) else {
            return;
        };
        type SessionPushTarget = (PhoneFrameSink, Arc<Mutex<SessionCipher>>);
        let targets: Vec<SessionPushTarget> = {
            let Ok(map) = self.active_sessions.lock() else {
                return;
            };
            map.values()
                .filter(|s| {
                    !s.revoked.load(Ordering::Acquire)
                        && s.pair_completed.load(Ordering::Acquire)
                })
                .map(|s| (s.sink.clone(), Arc::clone(&s.cipher)))
                .collect()
        };
        for (sink, cipher) in targets {
            let _ = send_encrypted_frame(&cipher, &sink, &bytes);
        }
    }

    pub fn set_change_listener(&self, listener: Arc<dyn Fn() + Send + Sync>) {
        if let Ok(mut guard) = self.on_change.lock() {
            *guard = Some(listener);
        }
    }

    fn notify_changed(&self) {
        if let Ok(guard) = self.on_change.lock() {
            if let Some(cb) = guard.as_ref() {
                cb();
            }
        }
    }

    /// Starts the gateway ONLY if the owner previously enabled Phone Access (`enabled = 1`).
    /// When OFF (default), does nothing and binds zero sockets.
    pub fn start_if_enabled(&self) -> Result<(), String> {
        let cfg = self.db.ensure_mobile_gateway_config()?;
        if cfg.enabled {
            self.start_listener(cfg.port)?;
            self.sync_relay_tunnel(true, &cfg.relay_url);
        }
        Ok(())
    }

    pub fn bound_port(&self) -> Option<u16> {
        self.server
            .lock()
            .ok()
            .and_then(|g| g.as_ref().map(|h| h.bound_addr.port()))
    }

    pub fn is_running(&self) -> bool {
        self.server
            .lock()
            .ok()
            .map(|g| g.is_some())
            .unwrap_or(false)
    }

    fn start_listener(&self, port: u16) -> Result<u16, String> {
        let mut guard = self
            .server
            .lock()
            .map_err(|_| "Mobile gateway lock poisoned.")?;
        if let Some(existing) = guard.as_ref() {
            if port == 0 || existing.bound_addr.port() == port {
                return Ok(existing.bound_addr.port());
            }
            // Port changed: stop existing listener cleanly first.
            if let Some(mut old) = guard.take() {
                old.stop_flag.store(true, Ordering::Release);
                let _ = TcpStream::connect_timeout(
                    &SocketAddr::from(([127, 0, 0, 1], old.bound_addr.port())),
                    Duration::from_millis(80),
                );
                if let Some(handle) = old.thread_handle.take() {
                    let _ = handle.join();
                }
            }
        }

        let bind_host = self
            .bind_host_override
            .as_deref()
            .unwrap_or("0.0.0.0");
        let listener = TcpListener::bind((bind_host, port))
            .map_err(|e| format!("Could not start Phone Access listener on port {port}: {e}"))?;
        let bound_addr = listener
            .local_addr()
            .map_err(|e| format!("Failed to read Phone Access listener address: {e}"))?;
        listener
            .set_nonblocking(true)
            .map_err(|e| format!("Failed to configure Phone Access listener: {e}"))?;

        let stop_flag = Arc::new(AtomicBool::new(false));
        let t_stop = Arc::clone(&stop_flag);
        let t_db = Arc::clone(&self.db);
        let t_workspace = Arc::clone(&self.workspace);
        let t_broker = Arc::clone(&self.broker);
        let t_secrets = Arc::clone(&self.secrets);
        let t_sessions = Arc::clone(&self.active_sessions);
        let t_conn_count = Arc::clone(&self.active_connections);
        let t_chat_bridge = Arc::clone(&self.chat_bridge);
        let t_browser_mgr = Arc::clone(&self.browser_manager);
        let t_remote_browsers = Arc::clone(&self.remote_browsers);
        let t_idempotency = Arc::clone(&self.idempotency_cache);
        let t_on_change = self
            .on_change
            .lock()
            .ok()
            .and_then(|g| g.clone());

        let handle = thread::Builder::new()
            .name("mbots-mobile-gateway".into())
            .spawn(move || {
                while !t_stop.load(Ordering::Acquire) {
                    match listener.accept() {
                        Ok((stream, peer_addr)) => {
                            if t_stop.load(Ordering::Acquire) {
                                let _ = stream.shutdown(Shutdown::Both);
                                break;
                            }
                            if t_conn_count.load(Ordering::Acquire) >= MAX_CONCURRENT_PHONES {
                                let _ = stream.shutdown(Shutdown::Both);
                                continue;
                            }
                            let c_db = Arc::clone(&t_db);
                            let c_workspace = Arc::clone(&t_workspace);
                            let c_broker = Arc::clone(&t_broker);
                            let c_secrets = Arc::clone(&t_secrets);
                            let c_sessions = Arc::clone(&t_sessions);
                            let c_count = Arc::clone(&t_conn_count);
                            let c_stop = Arc::clone(&t_stop);
                            let c_bridge = Arc::clone(&t_chat_bridge);
                            let c_bmgr = Arc::clone(&t_browser_mgr);
                            let c_rbrowsers = Arc::clone(&t_remote_browsers);
                            let c_idem = Arc::clone(&t_idempotency);
                            let c_cb = t_on_change.clone();
                            c_count.fetch_add(1, Ordering::AcqRel);
                            let _ = thread::Builder::new()
                                .name("mbots-mobile-conn".into())
                                .spawn(move || {
                                    handle_connection(
                                        stream,
                                        peer_addr,
                                        c_db,
                                        c_workspace,
                                        c_broker,
                                        c_secrets,
                                        c_sessions,
                                        c_stop,
                                        c_bridge,
                                        c_bmgr,
                                        c_rbrowsers,
                                        c_idem,
                                        c_cb,
                                    );
                                    c_count.fetch_sub(1, Ordering::AcqRel);
                                });
                        }
                        Err(e) if e.kind() == std::io::ErrorKind::WouldBlock => {
                            thread::sleep(Duration::from_millis(35));
                        }
                        Err(_) => {
                            thread::sleep(Duration::from_millis(80));
                        }
                    }
                }
            })
            .map_err(|e| format!("Failed to spawn Phone Access listener thread: {e}"))?;

        self.shared_bound_port
            .store(bound_addr.port(), Ordering::Release);
        *guard = Some(ServerHandle {
            stop_flag,
            bound_addr,
            thread_handle: Some(handle),
        });
        Ok(bound_addr.port())
    }

    fn ensure_relay_host_token(&self) -> Result<String, String> {
        if let Some(existing) = self.secrets.get(RELAY_HOST_TOKEN_SECRET_KEY)? {
            if existing.len() >= 32 {
                return Ok(existing);
            }
        }
        let fresh = generate_random_token()?;
        self.secrets.set(RELAY_HOST_TOKEN_SECRET_KEY, &fresh)?;
        Ok(fresh)
    }

    fn stop_relay_tunnel(&self) {
        let old_handle = self.relay_tunnel.lock().ok().and_then(|mut g| g.take());
        if let Some(mut handle) = old_handle {
            handle.stop_flag.store(true, Ordering::Release);
            // Notify relay first so any standing long-poll `/relay/host/pull` wakes immediately.
            relay_notify_host_close(
                &handle.relay_http_base,
                &handle.host_id,
                &handle.host_token,
                handle.is_loopback,
            );
            if let Some(jh) = handle.thread_handle.take() {
                let _ = jh.join();
            }
        }
        if let Ok(mut map) = self.active_sessions.lock() {
            let relay_keys: Vec<String> = map
                .iter()
                .filter(|(_, s)| !s.sink.is_direct())
                .map(|(k, _)| k.clone())
                .collect();
            for key in relay_keys {
                if let Some(sess) = map.remove(&key) {
                    sess.revoked.store(true, Ordering::Release);
                }
            }
        }
    }

    /// Starts, stops, or re-targets the outbound Zero-Knowledge E2EE Relay worker thread.
    /// Zero-cloud default (D-M2, D-M5): does nothing when `enabled == false` or `relay_url` is empty.
    fn sync_relay_tunnel(&self, enabled: bool, raw_relay_url: &str) {
        let local = match self.db.ensure_local_device_identity(&self.secrets) {
            Ok(l) => l,
            Err(_) => {
                self.stop_relay_tunnel();
                return;
            }
        };
        let desired_base = if enabled && !raw_relay_url.trim().is_empty() {
            normalize_relay_urls(raw_relay_url, &local.device_id)
                .ok()
                .map(|(http_base, _)| http_base)
        } else {
            None
        };

        // Fast path: already connected to the exact desired Relay URL.
        if let Some(ref target_base) = desired_base {
            if let Ok(guard) = self.relay_tunnel.lock() {
                if let Some(existing) = guard.as_ref() {
                    if existing.relay_http_base == *target_base
                        && !existing.stop_flag.load(Ordering::Acquire)
                    {
                        return;
                    }
                }
            }
        }

        // Stop any existing relay worker cleanly before starting a new one.
        self.stop_relay_tunnel();

        let Some(http_base) = desired_base else {
            return;
        };
        let Ok(host_token) = self.ensure_relay_host_token() else {
            return;
        };

        let is_loopback = is_loopback_http_url(&http_base);
        let stop_flag = Arc::new(AtomicBool::new(false));
        let t_stop = Arc::clone(&stop_flag);
        let t_base = http_base.clone();
        let t_host_id = local.device_id.clone();
        let t_host_token = host_token.clone();
        let t_db = Arc::clone(&self.db);
        let t_workspace = Arc::clone(&self.workspace);
        let t_broker = Arc::clone(&self.broker);
        let t_secrets = Arc::clone(&self.secrets);
        let t_sessions = Arc::clone(&self.active_sessions);
        let t_conn_count = Arc::clone(&self.active_connections);
        let t_bound_port = Arc::clone(&self.shared_bound_port);
        let t_chat_bridge = Arc::clone(&self.chat_bridge);
        let t_browser_mgr = Arc::clone(&self.browser_manager);
        let t_remote_browsers = Arc::clone(&self.remote_browsers);
        let t_idempotency = Arc::clone(&self.idempotency_cache);
        let t_on_change = self.on_change.lock().ok().and_then(|g| g.clone());

        if let Ok(jh) = thread::Builder::new()
            .name("mbots-mobile-relay".into())
            .spawn(move || {
                run_relay_host_loop(
                    t_base,
                    t_host_id,
                    t_host_token,
                    is_loopback,
                    t_stop,
                    t_db,
                    t_workspace,
                    t_broker,
                    t_secrets,
                    t_sessions,
                    t_conn_count,
                    t_bound_port,
                    t_chat_bridge,
                    t_browser_mgr,
                    t_remote_browsers,
                    t_idempotency,
                    t_on_change,
                );
            })
        {
            if let Ok(mut guard) = self.relay_tunnel.lock() {
                *guard = Some(RelayTunnelHandle {
                    relay_http_base: http_base,
                    host_id: local.device_id,
                    host_token,
                    is_loopback,
                    stop_flag,
                    thread_handle: Some(jh),
                });
            }
        }
    }

    fn stop_direct_listener_only(&self) {
        if let Ok(mut map) = self.active_sessions.lock() {
            let direct_keys: Vec<String> = map
                .iter()
                .filter(|(_, s)| s.sink.is_direct())
                .map(|(k, _)| k.clone())
                .collect();
            for key in direct_keys {
                if let Some(sess) = map.remove(&key) {
                    sess.revoked.store(true, Ordering::Release);
                    sess.sink.send_close(1001, "LAN listener paused");
                }
            }
        }
        if let Ok(mut guard) = self.server.lock() {
            if let Some(mut handle) = guard.take() {
                handle.stop_flag.store(true, Ordering::Release);
                let _ = TcpStream::connect_timeout(
                    &SocketAddr::from(([127, 0, 0, 1], handle.bound_addr.port())),
                    Duration::from_millis(80),
                );
                if let Some(jh) = handle.thread_handle.take() {
                    let _ = jh.join();
                }
            }
        }
    }

    fn stop_listener(&self) {
        // Close all active phone sessions (both direct and relayed) first.
        if let Ok(mut map) = self.active_sessions.lock() {
            for (_, sess) in map.drain() {
                sess.revoked.store(true, Ordering::Release);
                sess.sink.send_close(1001, "Gateway turned off");
            }
        }
        if let Ok(mut guard) = self.server.lock() {
            if let Some(mut handle) = guard.take() {
                handle.stop_flag.store(true, Ordering::Release);
                let _ = TcpStream::connect_timeout(
                    &SocketAddr::from(([127, 0, 0, 1], handle.bound_addr.port())),
                    Duration::from_millis(80),
                );
                if let Some(jh) = handle.thread_handle.take() {
                    let _ = jh.join();
                }
            }
        }
    }

    pub fn shutdown(&self) {
        if let Ok(mut reg) = self.remote_browsers.lock() {
            let minions: Vec<String> = reg.entries.keys().cloned().collect();
            for entry in reg.entries.values_mut() {
                entry.control_owner_phone_id = None;
                entry.streaming_phones.clear();
            }
            drop(reg);
            if let Some(bm) = self.browser_manager.lock().ok().and_then(|g| g.clone()) {
                for mid in minions {
                    bm.stop_remote_screencast(&mid);
                }
            }
        }
        self.stop_relay_tunnel();
        self.stop_listener();
    }

    fn resolve_routes(&self, port: u16, cfg: &MobileGatewayConfigView) -> Vec<MobileRouteEndpointInfo> {
        let lan_ip = detect_lan_ipv4();
        let effective_port = self.bound_port().unwrap_or(if port == 0 {
            DEFAULT_MOBILE_GATEWAY_PORT
        } else {
            port
        });

        let remote_cfgs = self.db.ensure_remote_route_configs().unwrap_or_default();
        let ts_cfg = remote_cfgs.iter().find(|r| r.route_kind == "tailscale");
        let cf_cfg = remote_cfgs.iter().find(|r| r.route_kind == "cloudflare");

        let lan_info = MobileRouteEndpointInfo {
            route_kind: "lan".into(),
            ready: true,
            ws_url: format!("ws://{lan_ip}:{effective_port}/ws/mobile"),
            detail: format!("Same Wi-Fi / local network ({lan_ip}:{effective_port})"),
        };

        let ts_info = if let Some(ts) = ts_cfg.filter(|r| !r.endpoint_host.trim().is_empty()) {
            MobileRouteEndpointInfo {
                route_kind: "tailscale".into(),
                ready: ts.enabled,
                ws_url: format!("ws://{}:{effective_port}/ws/mobile", ts.endpoint_host.trim()),
                detail: if ts.enabled {
                    format!("Tailscale tailnet ({})", ts.endpoint_host.trim())
                } else {
                    "Configured in Paired Computers — enable Tailscale there to pair over Tailscale."
                        .into()
                },
            }
        } else {
            MobileRouteEndpointInfo {
                route_kind: "tailscale".into(),
                ready: false,
                ws_url: String::new(),
                detail: "Configure Tailscale in Settings -> Paired Computers to pair over your tailnet."
                    .into(),
            }
        };

        let cf_info = if let Some(cf) = cf_cfg.filter(|r| !r.endpoint_host.trim().is_empty()) {
            MobileRouteEndpointInfo {
                route_kind: "cloudflare".into(),
                ready: cf.enabled && cf.access_policy_confirmed,
                ws_url: format!("wss://{}/ws/mobile", cf.endpoint_host.trim()),
                detail: if cf.enabled && cf.access_policy_confirmed {
                    format!("Cloudflare Tunnel (https://{})", cf.endpoint_host.trim())
                } else {
                    "Enable Cloudflare Tunnel + Access in Paired Computers to pair remotely.".into()
                },
            }
        } else {
            MobileRouteEndpointInfo {
                route_kind: "cloudflare".into(),
                ready: false,
                ws_url: String::new(),
                detail:
                    "Configure Cloudflare Tunnel + Access in Paired Computers for HTTPS remote access."
                        .into(),
            }
        };

        let local_device_id = self
            .db
            .ensure_local_device_identity(&self.secrets)
            .map(|l| l.device_id)
            .unwrap_or_default();
        let relay_info = if let Ok((http_base, phone_ws_url)) =
            normalize_relay_urls(&cfg.relay_url, &local_device_id)
        {
            MobileRouteEndpointInfo {
                route_kind: "relay".into(),
                ready: true,
                ws_url: phone_ws_url,
                detail: format!("Self-hosted zero-knowledge E2EE Relay ({http_base})"),
            }
        } else {
            MobileRouteEndpointInfo {
                route_kind: "relay".into(),
                ready: false,
                ws_url: String::new(),
                detail: "Enter a self-hosted E2EE Relay URL (Cloudflare Worker or Docker) to connect over cellular."
                    .into(),
            }
        };

        vec![lan_info, ts_info, cf_info, relay_info]
    }

    pub fn get_overview(&self) -> Result<MobileGatewayOverview, String> {
        let local = self.db.ensure_local_device_identity(&self.secrets)?;
        let cfg = self.db.ensure_mobile_gateway_config()?;
        let running = self.is_running();
        let bound_port = self.bound_port();
        let lan_ip = detect_lan_ipv4();
        let routes = self.resolve_routes(cfg.port, &cfg);
        let active_invites = self.db.list_active_mobile_invites()?;
        let mut phones = self.db.list_paired_phones_raw()?;
        if let Ok(map) = self.active_sessions.lock() {
            for p in &mut phones {
                p.online = p.status == "paired" && map.contains_key(&p.phone_id);
            }
        }
        let recent_activity = self.db.list_mobile_activity_log(50)?;

        Ok(MobileGatewayOverview {
            protocol_version: MOBILE_PROTOCOL_VERSION.into(),
            muse_namespace_version: MUSE_MOBILE_NAMESPACE_VERSION.into(),
            muse_rpc_methods: MUSE_MOBILE_RPC_METHODS
                .iter()
                .map(|m| (*m).to_string())
                .collect(),
            muse_events: MUSE_MOBILE_EVENTS
                .iter()
                .map(|e| (*e).to_string())
                .collect(),
            config: cfg,
            running,
            bound_port,
            host_device_id: local.device_id,
            host_display_name: local.display_name,
            host_fingerprint: local.fingerprint,
            local_lan_ip: lan_ip,
            routes,
            active_invites,
            paired_phones: phones,
            recent_activity,
        })
    }

    pub fn update_config(
        &self,
        input: UpdateMobileGatewayConfigInput,
    ) -> Result<MobileGatewayOverview, String> {
        let prev = self.db.ensure_mobile_gateway_config()?;
        let next = self.db.update_mobile_gateway_config(input)?;

        if next.enabled {
            let bound = self.start_listener(next.port)?;
            self.sync_relay_tunnel(true, &next.relay_url);
            if !prev.enabled {
                let _ = self.db.log_mobile_activity(
                    "gateway_enabled",
                    None,
                    "",
                    &next.active_route_kind,
                    &format!("port:{bound}"),
                    "recorded",
                    "Phone Access turned on.",
                );
            }
        } else {
            self.stop_relay_tunnel();
            self.stop_listener();
            if prev.enabled {
                let _ = self.db.log_mobile_activity(
                    "gateway_disabled",
                    None,
                    "",
                    &next.active_route_kind,
                    "",
                    "recorded",
                    "Phone Access turned off and active phone sessions disconnected.",
                );
            }
        }

        self.notify_changed();
        self.get_overview()
    }

    pub fn create_pairing_invite(
        &self,
        route_kind: Option<String>,
        scope: Option<String>,
        label: Option<String>,
    ) -> Result<MobilePairingInviteView, String> {
        let mut cfg = self.db.ensure_mobile_gateway_config()?;
        let route = route_kind
            .map(|r| r.trim().to_ascii_lowercase())
            .filter(|r| !r.is_empty())
            .unwrap_or_else(|| cfg.active_route_kind.clone());
        if !is_valid_mobile_route(&route) {
            return Err("Invalid phone access route.".into());
        }
        let scope_val = scope
            .map(|s| s.trim().to_string())
            .filter(|s| !s.is_empty())
            .unwrap_or_else(|| "full_control".into());
        if !is_valid_mobile_scope(&scope_val) {
            return Err("Invalid phone access scope. Use full_control or read_only.".into());
        }

        if !cfg.enabled {
            cfg = self.db.update_mobile_gateway_config(UpdateMobileGatewayConfigInput {
                enabled: Some(true),
                port: None,
                active_route_kind: Some(route.clone()),
                relay_url: None,
            })?;
        }
        let bound_port = self.start_listener(cfg.port)?;
        self.sync_relay_tunnel(true, &cfg.relay_url);

        let routes = self.resolve_routes(bound_port, &cfg);
        let target_route = routes
            .iter()
            .find(|r| r.route_kind == route)
            .ok_or_else(|| "Unknown mobile route.".to_string())?;
        if !target_route.ready || target_route.ws_url.is_empty() {
            return Err(target_route.detail.clone());
        }

        let local = self.db.ensure_local_device_identity(&self.secrets)?;
        let raw_code = generate_human_pairing_code()?;
        let code_hash = sha256_hex(raw_code.as_bytes());
        let code_hint = format!("{}••••", &raw_code[..4]);
        let invite_id = new_id("minv")?;
        let now = now_ms();
        let expires_at = now + INVITE_TTL_MS;
        let clean_label: String = label.unwrap_or_default().trim().chars().take(64).collect();

        // Store the active invite secret strictly in OS-encrypted SecretStore (deleted on use/cancel).
        self.secrets.set(&invite_secret_key(&invite_id), &raw_code)?;

        {
            let conn = self.db.lock_conn()?;
            conn.execute(
                "INSERT INTO mobile_pairing_invites
                 (id, code_hash, code_hint, route_kind, scope, label, created_at, expires_at, failed_attempts)
                 VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, 0)",
                params![
                    invite_id,
                    code_hash,
                    code_hint,
                    route,
                    scope_val,
                    clean_label,
                    now,
                    expires_at,
                ],
            )
            .map_err(|e| format!("Failed to save mobile pairing invite: {e}"))?;
        }

        let fp_prefix: String = local.fingerprint.chars().take(9).collect();
        let formatted_code = format_pairing_code(&raw_code);
        let pairing_uri = build_mobile_pairing_uri(
            &local.device_id,
            &fp_prefix,
            &raw_code,
            &route,
            &target_route.ws_url,
            &local.display_name,
        );

        let _ = self.db.log_mobile_activity(
            "invite_created",
            None,
            "",
            &route,
            &target_route.ws_url,
            "recorded",
            "Created 10-minute single-use phone pairing code.",
        );
        self.notify_changed();

        Ok(MobilePairingInviteView {
            id: invite_id,
            code_hint,
            route_kind: route,
            scope: scope_val,
            label: clean_label,
            pairing_code: Some(formatted_code),
            pairing_uri: Some(pairing_uri),
            ws_url: Some(target_route.ws_url.clone()),
            created_at: now,
            expires_at,
            consumed_at: None,
            revoked_at: None,
            failed_attempts: 0,
        })
    }

    pub fn cancel_pairing_invite(&self, invite_id: &str) -> Result<(), String> {
        let now = now_ms();
        let _ = self.secrets.delete(&invite_secret_key(invite_id));
        let conn = self.db.lock_conn()?;
        conn.execute(
            "UPDATE mobile_pairing_invites SET revoked_at = ?1 WHERE id = ?2 AND consumed_at IS NULL",
            params![now, invite_id],
        )
        .map_err(|e| format!("Failed to cancel mobile pairing invite: {e}"))?;
        drop(conn);
        let _ = self.db.log_mobile_activity(
            "invite_cancelled",
            None,
            "",
            "lan",
            "",
            "recorded",
            "Cancelled unused phone pairing code.",
        );
        self.notify_changed();
        Ok(())
    }

    pub fn revoke_paired_phone(
        &self,
        phone_id: &str,
        reason: Option<String>,
    ) -> Result<MobileGatewayOverview, String> {
        let now = now_ms();
        let clean_reason: String = reason
            .unwrap_or_else(|| "Revoked by owner from desktop".into())
            .trim()
            .chars()
            .take(160)
            .collect();

        // 1. Delete stored device token from OS-encrypted SecretStore immediately.
        let _ = self.secrets.delete(&phone_token_secret_key(phone_id));

        // 2. Mark revoked in SQLite.
        let (phone_name, route_kind): (String, String) = {
            let conn = self.db.lock_conn()?;
            let row: Option<(String, String)> = conn
                .query_row(
                    "SELECT display_name, last_route_kind FROM paired_phones WHERE phone_id = ?1",
                    params![phone_id],
                    |r| Ok((r.get(0)?, r.get(1)?)),
                )
                .optional()
                .map_err(|e| format!("Failed to find paired phone: {e}"))?;
            let Some((name, rk)) = row else {
                return Err("Paired phone not found.".into());
            };
            conn.execute(
                "UPDATE paired_phones
                 SET status = 'revoked', revoked_at = ?1, revoked_reason = ?2, auth_token_hash = ''
                 WHERE phone_id = ?3",
                params![now, clean_reason, phone_id],
            )
            .map_err(|e| format!("Failed to revoke paired phone: {e}"))?;
            (name, rk)
        };

        // 3. Immediately release any remote browser control/screencast held by this phone,
        //    push encrypted `session.revoked` event, and drop active session (direct or relayed).
        release_phone_remote_browsers(&self.remote_browsers, &self.browser_manager, phone_id);
        if let Ok(mut map) = self.active_sessions.lock() {
            if let Some(sess) = map.remove(phone_id) {
                sess.revoked.store(true, Ordering::Release);
                let event_payload = json!({
                    "kind": "event",
                    "event": "session.revoked",
                    "payload": {
                        "phoneId": phone_id,
                        "reason": clean_reason,
                        "revokedAt": now,
                    }
                });
                if let Ok(bytes) = serde_json::to_vec(&event_payload) {
                    let _ = send_encrypted_frame(&sess.cipher, &sess.sink, &bytes);
                }
                sess.sink.send_close(1008, "Access revoked");
            }
        }

        let _ = self.db.log_mobile_activity(
            "phone_revoked",
            Some(phone_id),
            &phone_name,
            &route_kind,
            "",
            "revoked",
            &clean_reason,
        );
        self.notify_changed();
        self.get_overview()
    }
}

/// Ephemeral loopback harness used strictly by `examples/mobile_gateway_harness.rs` to verify
/// cross-language TypeScript (`mobile/`) <-> Rust (`mobile_gateway.rs`) E2EE interoperability.
#[doc(hidden)]
pub fn run_mobile_gateway_test_harness() -> Result<(), String> {
    use std::io::BufRead;

    let temp_root = std::env::temp_dir().join(format!(
        "mbots-mobile-e2ee-harness-{}",
        new_id("h").unwrap_or_else(|_| now_ms().to_string())
    ));
    std::fs::create_dir_all(&temp_root).map_err(|e| format!("Failed creating temp dir: {e}"))?;

    let db = Arc::new(Database::open(&temp_root.join("mbots.db"))?);
    let workspace = Arc::new(WorkspaceRoot::new(temp_root.join("MBots"))?);
    let broker = Arc::new(ApprovalBroker::new());
    let secrets = Arc::new(SecretStore::new(temp_root.clone()));

    // Seed canary secrets that MUST NEVER appear in any mobile wire payload.
    secrets.set("composio_api_key", "sk-CANARY-M02-COMPOSIO-998877")?;
    secrets.set("muse_messenger:telegram_bot_token", "777:CANARY-M02-TG-TOKEN")?;
    secrets.set("muse_voice:openai_realtime_api_key", "sk-CANARY-M02-VOICE-5544")?;

    // Seed realistic minions, a CRM deal, and a pinned Space.
    let now = now_ms();
    {
        let conn = db.lock_conn()?;
        conn.execute(
            "INSERT INTO minions
             (id, name, role_id, character_id, palette_id, folder, permission_level, pinned_at, created_at, updated_at)
             VALUES
             ('bot-sales', 'Bramble', 'sales', 'bramble', 'sky', 'bramble', 'ask', ?1, ?1, ?1),
             ('bot-cfo', 'Penny', 'cfo', 'kip', 'mint', 'penny', 'ask', ?1, ?1, ?1),
             ('bot-ops', 'Mochi', 'ops', 'mochi', 'lilac', 'mochi', 'autonomous', NULL, ?1, ?1)",
            params![now],
        )
        .map_err(|e| e.to_string())?;
        conn.execute(
            "INSERT INTO crm_stages
             (id, name, normalized_name, sort_order, default_probability, outcome, is_default, created_at, updated_at)
             VALUES
             ('stg-h0', 'Qualified', 'qualified', 0, 25, 'open', 0, ?1, ?1),
             ('stg-h1', 'Proposal', 'proposal', 1, 60, 'open', 1, ?1, ?1),
             ('stg-h2', 'Negotiation', 'negotiation', 2, 80, 'open', 0, ?1, ?1),
             ('stg-h3', 'Closed Won', 'closed won', 3, 100, 'won', 0, ?1, ?1),
             ('stg-h4', 'Closed Lost', 'closed lost', 4, 0, 'lost', 0, ?1, ?1)",
            params![now],
        )
        .map_err(|e| e.to_string())?;
        conn.execute(
            "INSERT INTO crm_companies
             (id, name, normalized_name, domain, industry, location, summary, owner_minion_id, archived, created_at, updated_at)
             VALUES
             ('comp-h1', 'Northstar Systems', 'northstar systems', 'northstar.io', 'Enterprise SaaS', 'Austin, TX',
              'Annual AI operations expansion candidate.', 'bot-sales', 0, ?1, ?1),
             ('comp-h2', 'Acme Logistics', 'acme logistics', 'acmelogistics.com', 'Supply Chain', 'Chicago, IL',
              'Regional dispatch automation prospect.', 'bot-cfo', 0, ?1, ?1)",
            params![now],
        )
        .map_err(|e| e.to_string())?;
        conn.execute(
            "INSERT INTO crm_contacts
             (id, company_id, full_name, normalized_name, job_title, email, normalized_email, phone, preferred_channel,
              consent_status, notes_summary, owner_minion_id, archived, created_at, updated_at)
             VALUES
             ('cont-h1', 'comp-h1', 'Elena Vance', 'elena vance', 'VP Operations', 'elena@northstar.io', 'elena@northstar.io',
              '+1-512-555-0194', 'email', 'opted_in', 'Prefers concise Friday pricing recaps and Net-30 terms.',
              'bot-sales', 0, ?1, ?1),
             ('cont-h2', 'comp-h2', 'Marcus Chen', 'marcus chen', 'Director of Finance', 'marcus@acmelogistics.com', 'marcus@acmelogistics.com',
              '+1-312-555-0142', 'email', 'opted_in', 'Evaluating invoice automation ROI.',
              'bot-cfo', 0, ?1, ?1)",
            params![now],
        )
        .map_err(|e| e.to_string())?;
        conn.execute(
            "INSERT INTO crm_deals
             (id, title, normalized_title, company_id, primary_contact_id, stage_id, amount_minor, currency,
              stage_position, owner_minion_id, next_step, summary, archived, created_at, updated_at)
             VALUES
             ('deal-h1', 'Northstar Enterprise', 'northstar enterprise', 'comp-h1', 'cont-h1', 'stg-h1', 4500000, 'USD',
              0, 'bot-sales', 'Send final annual pricing recap to Elena Vance', 'Enterprise rollout for 40 seats.', 0, ?1, ?1),
             ('deal-h2', 'Acme Logistics Pilot', 'acme logistics pilot', 'comp-h2', 'cont-h2', 'stg-h0', 1800000, 'USD',
              0, 'bot-cfo', 'Review dispatch automation ROI model', '3-warehouse invoice & dispatch pilot.', 0, ?1, ?1)",
            params![now],
        )
        .map_err(|e| e.to_string())?;
    }
    let _ = db.add_crm_note(&crm::AddCrmNoteInput {
        company_id: Some("comp-h1".into()),
        contact_id: Some("cont-h1".into()),
        deal_id: Some("deal-h1".into()),
        kind: Some("call".into()),
        title: "Pricing discovery call with Elena".into(),
        body: "Elena confirmed budget approval for $45,000 annual seat bundle pending legal review.".into(),
        occurred_at: Some(now - 3_600_000),
    });
    let seeded_followup = db.save_crm_followup(&crm_followups::SaveCrmFollowupInput {
        id: None,
        deal_id: Some("deal-h1".into()),
        company_id: Some("comp-h1".into()),
        contact_id: Some("cont-h1".into()),
        minion_id: Some("bot-sales".into()),
        due_at: now + 3_600_000,
        channel_kind: Some("test_inbox".into()),
        app_id: None,
        recipient_name: Some("Elena Vance".into()),
        recipient_email: "elena@northstar.io".into(),
        subject: "Northstar Enterprise — Final Annual Pricing Recap".into(),
        body: "Hi Elena,\n\nAttached is the finalized $45,000 annual rollout summary with Net-30 terms as discussed. Let me know if you'd like to lock the Monday kickoff.\n\nBest,\nBramble".into(),
        attachment_item_ids: Vec::new(),
        mark_ready_for_review: true,
    })?;
    let _ = muse_spaces::create_muse_space_from_prompt(&db, "Track open sales deals")?;

    // Seed Bramble's main thread + starter message & "Executive Room" Group Channel for M.03 testing.
    let bramble_thread = db.create_thread("bot-sales", "Q4 Pipeline")?;
    {
        let (_, starter_a) = db.begin_turn(
            &bramble_thread.id,
            "Give me a quick pulse on our active deals.",
            "claude",
            Some("claude-sonnet-4"),
        )?;
        let _ = db.finalize_message_with_routing(
            &starter_a.id,
            "Northstar Enterprise ($45,000) is in Proposal stage. Ready whenever you want me to send the revised pricing deck.",
            None,
            &[],
            "completed",
            Some("claude"),
            Some("claude-sonnet-4"),
            None,
            None,
        )?;
    }
    let exec_channel = db.create_channel(
        "Executive Room",
        "Sales, Finance, and Operations leadership sync",
        &[
            "bot-sales".to_string(),
            "bot-cfo".to_string(),
            "bot-ops".to_string(),
        ],
    )?;
    if let Ok(bramble) = db.get_minion("bot-sales") {
        if let Ok(cmsg) = db.begin_channel_minion_message(
            &exec_channel.id,
            &bramble,
            "Sales Lead",
            None,
            Some("claude"),
            Some("claude-sonnet-4"),
        ) {
            let _ = db.finalize_channel_message_with_routing(
                &cmsg.id,
                "Morning team — Northstar Enterprise is ready for final pricing sign-off. Tag @Penny or @Mochi if you need finance or ops numbers.",
                None,
                &[],
                "completed",
                Some("claude"),
                Some("claude-sonnet-4"),
                None,
                None,
            );
        }
    }

    // Seed Bucket M.04 realistic Inbox items: Connected App Stripe approval, Telegram high-risk lock,
    // Morning Briefing run, and an unread M Muse Heartbeat run.
    let seeded_stripe_approval_id = "appr-harness-stripe";
    {
        let conn = db.lock_conn()?;
        conn.execute(
            "INSERT INTO action_approvals
             (id, minion_id, minion_name, minion_role_name, minion_character_id, minion_palette_id,
              app_id, app_name, app_icon_key, tool_name, action_title, risk_level,
              summary_fields_json, arguments_json, status, created_at)
             VALUES
             (?1, 'bot-cfo', 'Penny', 'CFO', 'kip', 'mint',
              NULL, 'Stripe', 'credit-card', 'create_vendor_payout', 'Wire $2,400 vendor invoice',
              'money', ?2, '{}', 'pending', ?3)",
            params![
                seeded_stripe_approval_id,
                json!([
                    { "label": "Recipient", "value": "Northstar Logistics LLC" },
                    { "label": "Amount", "value": "$2,400.00 USD" },
                    { "label": "Invoice", "value": "INV-2026-409" },
                    { "label": "Source", "value": "Operating Checking" }
                ])
                .to_string(),
                now,
            ],
        )
        .map_err(|e| e.to_string())?;
        conn.execute(
            "INSERT INTO automation_runs
             (id, automation_id, minion_id, minion_name, minion_role_name, minion_character_id, minion_palette_id,
              automation_name, trigger_kind, status, provider_id, model_id, used_backup_model,
              summary_markdown, started_at, completed_at)
             VALUES
             ('run-harness-brief-1', NULL, 'bot-sales', 'Bramble', 'Sales Lead', 'bramble', 'sky',
              'Morning Executive Briefing', 'briefing', 'completed', 'claude', 'claude-sonnet-4', 0,
              'Northstar Enterprise ($45,000) is ready for final pricing sign-off. Penny flagged 1 Stripe invoice ($2,400) waiting for your approval.',
              ?1, ?1),
             ('run-harness-auto-1', NULL, 'bot-ops', 'Mochi', 'Operations', 'mochi', 'lilac',
              'Overnight Pipeline Hygiene', 'scheduled', 'completed', 'claude', 'claude-sonnet-4', 0,
              'Synced 12 CRM touchpoints and verified zero overdue deliverables.',
              ?1, ?1)",
            params![now - 60_000],
        )
        .map_err(|e| e.to_string())?;
    }
    let seeded_messenger_lock = muse_messengers::dispatch_messenger_approval_challenge(
        &db,
        muse_messengers::DispatchMessengerApprovalInput {
            platform: "telegram".into(),
            target_kind: "action_approval".into(),
            target_id: "appr-tg-delete-1".into(),
            risk_level: "destructive".into(),
            summary: "Delete archived Q3 pricing deck from shared Drive".into(),
        },
    )?;
    // Seed default M Muse Heartbeats (via get_muse_overview) and insert an unread Heartbeat alert.
    let _ = muse::get_muse_overview(&db);
    let hb_list = muse_spaces::list_muse_heartbeats(&db).unwrap_or_default();
    let hb_target = if let Some(first_hb) = hb_list.first() {
        Some((first_hb.id.clone(), first_hb.name.clone()))
    } else {
        muse_spaces::save_muse_heartbeat(
            &db,
            muse_spaces::SaveMuseHeartbeatInput {
                id: None,
                name: "Sales Pipeline Watch".into(),
                kind: "stale_deals".into(),
                description: Some("Watch active deals needing follow-up".into()),
                interval_minutes: Some(60),
                quiet_when_calm: Some(true),
                enabled: Some(true),
            },
        )
        .ok()
        .map(|h| (h.id, h.name))
    };
    if let Some((hb_id, hb_name)) = hb_target {
        let conn = db.lock_conn()?;
        conn.execute(
            "INSERT INTO muse_heartbeat_runs
             (id, heartbeat_id, heartbeat_name_snapshot, status, headline, detail, action_prompt, target_kind, unread, created_at)
             VALUES
             ('mhr-harness-1', ?1, ?2, 'attention', 'Northstar Enterprise follow-up due today',
              'Bramble drafted the revised pricing deck and is waiting for sign-off before 5 PM.',
              'Review Northstar Enterprise follow-up with Bramble', 'crm', 1, ?3)",
            params![hb_id, hb_name, now - 30_000],
        )
        .map_err(|e| e.to_string())?;
    }

    // Seed Bucket M.05 realistic Connected Apps (#4) + permissions + bot instructions/memory.
    // Deliberately embeds a secret canary inside `config_json` to prove mobile NEVER leaks it!
    {
        let conn = db.lock_conn()?;
        conn.execute(
            "INSERT INTO connected_apps
             (id, kind, slug, name, category, icon_key, status, config_json, tools_cache_json, last_tested_at, last_error, created_at, updated_at)
             VALUES
             ('app-gmail', 'composio', 'gmail', 'Gmail', 'email', 'mail', 'connected',
              '{\"oauth_secret\":\"sk-CANARY-M05-APP-CONFIG-SECRET\"}',
              '[{\"name\":\"list_messages\",\"title\":\"List Messages\",\"description\":\"Read inbox threads\",\"riskLevel\":\"read\"},{\"name\":\"send_email\",\"title\":\"Send Email\",\"description\":\"Send an outbound email\",\"riskLevel\":\"send\"},{\"name\":\"create_draft\",\"title\":\"Create Draft\",\"description\":\"Save an email draft\",\"riskLevel\":\"write\"}]',
              ?1, NULL, ?1, ?1),
             ('app-stripe', 'composio', 'stripe', 'Stripe', 'finance', 'credit-card', 'connected',
              '{\"api_key\":\"sk-CANARY-M05-STRIPE-SECRET\"}',
              '[{\"name\":\"list_invoices\",\"title\":\"List Invoices\",\"description\":\"Inspect Stripe invoices\",\"riskLevel\":\"read\"},{\"name\":\"create_payout\",\"title\":\"Create Payout\",\"description\":\"Transfer funds\",\"riskLevel\":\"money\"}]',
              ?1, NULL, ?1, ?1),
             ('app-slack', 'mcp_http', 'slack', 'Slack', 'messaging', 'message-square', 'needs_auth',
              '{\"token\":\"xoxb-CANARY-M05-SLACK-SECRET\"}',
              '[{\"name\":\"post_message\",\"title\":\"Post Message\",\"description\":\"Send a Slack channel message\",\"riskLevel\":\"send\"}]',
              NULL, 'Reconnect OAuth on desktop to refresh Slack access.', ?1, ?1)",
            params![now],
        )
        .map_err(|e| e.to_string())?;
    }
    let _ = db.set_minion_app_permission("bot-sales", "app-gmail", "ask_to_act");
    let _ = db.set_minion_app_permission("bot-cfo", "app-stripe", "ask_to_act");
    let _ = db.set_minion_app_permission("bot-cfo", "app-gmail", "read_only");
    let _ = service::set_minion_instructions_impl(
        &db,
        &workspace,
        "bot-sales",
        "Focus on high-intent enterprise deals like Northstar ($45k). Always draft clear pricing summaries before asking to send.",
    );
    let _ = service::set_minion_memory_impl(
        &db,
        &workspace,
        "bot-sales",
        "- Northstar Enterprise prefers net-30 billing.\n- Primary contact: Elena Vance (elena@northstar.io).",
    );

    // Seed Bucket M.06 realistic Usage records, collapsed shared subscription quota & active Budget warning alert.
    let accounts = db.list_provider_accounts(None).unwrap_or_default();
    let claude_acc_id = accounts
        .iter()
        .find(|a| a.provider_id == "claude")
        .map(|a| a.id.clone());
    let codex_acc_id = accounts
        .iter()
        .find(|a| a.provider_id == "codex")
        .map(|a| a.id.clone());
    let gemini_acc_id = accounts
        .iter()
        .find(|a| a.provider_id == "gemini")
        .map(|a| a.id.clone());
    let second_claude_id = {
        let conn = db.lock_conn()?;
        let id = "acc-claude-shared-2".to_string();
        let _ = conn.execute(
            "INSERT OR IGNORE INTO provider_accounts
             (id, computer_id, provider_id, name, profile_kind, profile_slug, enabled, auto_eligible, created_at, updated_at)
             VALUES (?1, 'local', 'claude', 'Claude Work Backup', 'isolated', 'work-backup', 1, 1, ?2, ?2)",
            params![id, now],
        );
        id
    };
    let seeded_usage_rows = [
        (
            "bot-sales",
            "Bramble",
            "claude",
            claude_acc_id.clone(),
            "Claude Code (System)",
            Some("claude-sonnet-4"),
            18_400i64,
            6_200i64,
            3_900i64,
            "measured",
            Some(0.42f64),
            Some(0.42f64),
            now - 1_200_000,
        ),
        (
            "bot-cfo",
            "Penny",
            "codex",
            codex_acc_id.clone(),
            "Codex (System)",
            Some("gpt-5.3-codex"),
            14_200i64,
            2_100i64,
            2_800i64,
            "measured",
            Some(0.31f64),
            None,
            now - 3_600_000,
        ),
        (
            "bot-ops",
            "Mochi",
            "gemini",
            gemini_acc_id.clone(),
            "Gemini CLI (System)",
            Some("gemini-2.5-pro"),
            11_500i64,
            0i64,
            2_400i64,
            "measured",
            Some(0.24f64),
            Some(0.22f64),
            now - 86_400_000,
        ),
        (
            "bot-sales",
            "Bramble",
            "claude",
            claude_acc_id.clone(),
            "Claude Code (System)",
            Some("claude-sonnet-4"),
            9_100i64,
            4_500i64,
            1_950i64,
            "measured",
            Some(0.29f64),
            Some(0.29f64),
            now - 172_800_000,
        ),
    ];
    for (idx, row) in seeded_usage_rows.iter().enumerate() {
        let _ = db.insert_usage_record(&NewUsageRecord {
            source: "mbots".into(),
            dedup_key: Some(format!("harness-usage-{idx}")),
            computer_id: "local".into(),
            provider_id: row.2.into(),
            account_id: row.3.clone(),
            account_name_snapshot: row.4.into(),
            model_id: row.5.map(str::to_string),
            attempt_kind: "chat".into(),
            attempt_number: 1,
            status: "completed".into(),
            minion_id: Some(row.0.into()),
            minion_name_snapshot: Some(row.1.into()),
            thread_id: None,
            channel_id: None,
            automation_run_id: None,
            external_session_id: None,
            uncached_input_tokens: Some(row.6),
            cache_read_tokens: Some(row.7),
            cache_write_tokens: Some(0),
            output_tokens: Some(row.8),
            reasoning_tokens: None,
            usage_coverage: row.9.into(),
            estimated_cost_usd: row.10,
            estimated_cache_savings_usd: Some(0.06),
            reported_cost_usd: row.11,
            pricing_version: Some("v2026.1".into()),
            started_at: row.12,
            completed_at: Some(row.12 + 2_200),
            duration_ms: Some(2_200),
            selection_mode: Some("auto".into()),
            selection_reason: None,
            fallback_state: None,
        });
    }
    // Shared subscription quota across 2 Claude accounts with identical verified SHA-256 fingerprint -> collapsed!
    let shared_fp = Some(format!("sha256:{}", sha256_hex(b"shared-claude-max-team")));
    let quota_snap = NewQuotaSnapshot {
        vendor_account_fingerprint: shared_fp,
        plan_label: Some("Claude Max Team".into()),
        window_label: "5-hour rolling".into(),
        used_percent: Some(62.0),
        resets_at: Some(now + 7_200_000),
        status: "available".into(),
        note: None,
        captured_at: now - 30_000,
    };
    if let Some(ref cid) = claude_acc_id {
        let _ = db.replace_provider_quota_snapshots(cid, std::slice::from_ref(&quota_snap));
    }
    let _ = db.replace_provider_quota_snapshots(&second_claude_id, &[quota_snap]);
    if let Some(ref codex_id) = codex_acc_id {
        let _ = db.replace_provider_quota_snapshots(
            codex_id,
            &[NewQuotaSnapshot {
                vendor_account_fingerprint: Some(format!(
                    "sha256:{}",
                    sha256_hex(b"codex-plus-solo")
                )),
                plan_label: Some("ChatGPT Pro".into()),
                window_label: "Weekly limit".into(),
                used_percent: Some(34.0),
                resets_at: Some(now + 259_200_000),
                status: "available".into(),
                note: None,
                captured_at: now - 45_000,
            }],
        );
    }
    // Create a workspace daily budget ($0.80 limit, 70% warning) so today's $0.73 triggers a real Budget Alert!
    let _ = db.create_usage_budget_now(&BudgetInput {
        scope_kind: "workspace".into(),
        scope_id: String::new(),
        source_mode: "mbots".into(),
        metric: "estimated_usd".into(),
        period: "day".into(),
        limit_units: 800_000, // $0.80 in micros
        warning_percent: 70,
        enabled: true,
    });
    let _ = db.evaluate_usage_budgets_now();
    let seeded_budget_alert_id = db
        .list_usage_budget_alerts_now()
        .unwrap_or_default()
        .first()
        .map(|a| a.id.clone());

    let mut rt_raw = MobileGatewayRuntime::new(
        Arc::clone(&db),
        Arc::clone(&workspace),
        Arc::clone(&broker),
        Arc::clone(&secrets),
    );
    rt_raw.bind_host_override = Some("127.0.0.1".into());
    let rt = Arc::new(rt_raw);

    // Deterministic streaming bridge for cross-language TS <-> Rust & live Android emulator tests.
    {
        let cancelled_runs: Arc<Mutex<std::collections::HashSet<String>>> =
            Arc::new(Mutex::new(std::collections::HashSet::new()));
        let db_c = Arc::clone(&db);
        let rt_c = Arc::clone(&rt);
        let cancel_c = Arc::clone(&cancelled_runs);

        let cancel_stop = Arc::clone(&cancelled_runs);

        let db_ch = Arc::clone(&db);
        let rt_ch = Arc::clone(&rt);
        let cancel_ch = Arc::clone(&cancelled_runs);

        let cancel_ch_stop = Arc::clone(&cancelled_runs);

        rt.set_chat_bridge(MobileChatBridge {
            send_chat: Arc::new(move |thread_id, content| {
                if let Ok(mut set) = cancel_c.lock() {
                    set.remove(&thread_id);
                }
                let thread_rec = db_c.get_thread(&thread_id)?;
                let minion = db_c.get_minion(&thread_rec.minion_id)?;
                let (user_message, assistant_message) = db_c.begin_turn(
                    &thread_id,
                    &content,
                    "claude",
                    Some("claude-sonnet-4"),
                )?;
                let ack = json!({
                    "userMessage": user_message,
                    "assistantMessage": assistant_message,
                    "providerId": "claude",
                    "modelId": "claude-sonnet-4",
                });

                let db_bg = Arc::clone(&db_c);
                let rt_bg = Arc::clone(&rt_c);
                let cancel_bg = Arc::clone(&cancel_c);
                let aid = assistant_message.id.clone();
                let mid = minion.id.clone();
                let mname = minion.name.clone();
                let tid = thread_id.clone();
                let prompt = content.clone();

                thread::spawn(move || {
                    rt_bg.broadcast_event(
                        "chat.status",
                        json!({
                            "threadId": tid,
                            "minionId": mid,
                            "messageId": aid,
                            "expression": "thinking",
                        }),
                    );
                    thread::sleep(Duration::from_millis(45));
                    let snippet: String = prompt.chars().take(80).collect();
                    let chunks = [
                        format!("{mname} received your note: \"{snippet}\". "),
                        "I checked the live workspace and queued the follow-up. ".to_string(),
                        "All metrics are on track.".to_string(),
                    ];
                    let mut full = String::new();
                    for chunk in &chunks {
                        if cancel_bg.lock().ok().is_some_and(|s| s.contains(&tid)) {
                            let finalized = db_bg
                                .finalize_message_with_routing(
                                    &aid,
                                    &full,
                                    None,
                                    &[],
                                    "stopped",
                                    Some("claude"),
                                    Some("claude-sonnet-4"),
                                    None,
                                    None,
                                )
                                .ok();
                            rt_bg.broadcast_event(
                                "chat.done",
                                json!({
                                    "threadId": tid,
                                    "minionId": mid,
                                    "messageId": aid,
                                    "expression": "idle",
                                    "message": finalized,
                                }),
                            );
                            return;
                        }
                        full.push_str(chunk);
                        rt_bg.broadcast_event(
                            "chat.delta",
                            json!({
                                "threadId": tid,
                                "minionId": mid,
                                "messageId": aid,
                                "delta": chunk,
                                "expression": "working",
                            }),
                        );
                        thread::sleep(Duration::from_millis(35));
                    }
                    let finalized = db_bg
                        .finalize_message_with_routing(
                            &aid,
                            &full,
                            None,
                            &[],
                            "completed",
                            Some("claude"),
                            Some("claude-sonnet-4"),
                            None,
                            None,
                        )
                        .ok();
                    rt_bg.broadcast_event(
                        "chat.done",
                        json!({
                            "threadId": tid,
                            "minionId": mid,
                            "messageId": aid,
                            "expression": "idle",
                            "message": finalized,
                        }),
                    );
                });

                Ok(ack)
            }),
            stop_chat: Arc::new(move |thread_id| {
                if let Ok(mut set) = cancel_stop.lock() {
                    set.insert(thread_id);
                }
                Ok(true)
            }),
            send_channel: Arc::new(move |channel_id, content| {
                let key = format!("channel:{channel_id}");
                if let Ok(mut set) = cancel_ch.lock() {
                    set.remove(&key);
                }
                let channel = db_ch.get_channel(&channel_id)?;
                let all_minions = db_ch.list_minions()?;
                let members: Vec<crate::db::Minion> = channel
                    .member_ids
                    .iter()
                    .filter_map(|id| all_minions.iter().find(|m| &m.id == id).cloned())
                    .collect();
                if members.is_empty() {
                    return Err("Channel has no members.".into());
                }
                let lower = content.to_ascii_lowercase();
                let mut targets: Vec<crate::db::Minion> = members
                    .iter()
                    .filter(|m| lower.contains(&format!("@{}", m.name.to_ascii_lowercase())))
                    .cloned()
                    .collect();
                if targets.is_empty() {
                    targets.push(members[0].clone());
                    if members.len() > 1 {
                        targets.push(members[1].clone());
                    }
                }
                let target_ids: Vec<String> = targets.iter().map(|m| m.id.clone()).collect();
                let user_message = db_ch.insert_channel_user_message(&channel_id, &content)?;
                let ack = json!({
                    "userMessage": user_message,
                    "targetMinionIds": target_ids,
                });

                let db_bg = Arc::clone(&db_ch);
                let rt_bg = Arc::clone(&rt_ch);
                let cancel_bg = Arc::clone(&cancel_ch);
                let cid = channel_id.clone();
                let turn_id = new_id("turn").unwrap_or_else(|_| now_ms().to_string());

                thread::spawn(move || {
                    let mut prev_sender: Option<(String, String)> = None;
                    for (idx, bot) in targets.iter().enumerate() {
                        if cancel_bg.lock().ok().is_some_and(|s| s.contains(&key)) {
                            return;
                        }
                        let handoff_pair = if idx > 0 {
                            prev_sender
                                .as_ref()
                                .map(|(id, name)| (id.as_str(), name.as_str()))
                        } else {
                            None
                        };
                        let role_label = match bot.role_id.as_str() {
                            "sales" => "Sales Lead",
                            "cfo" => "Finance",
                            "ops" => "Operations",
                            other => other,
                        };
                        let Ok(started) = db_bg.begin_channel_minion_message(
                            &cid,
                            bot,
                            role_label,
                            handoff_pair,
                            Some("claude"),
                            Some("claude-sonnet-4"),
                        ) else {
                            continue;
                        };
                        if let Some((_, from_name)) = handoff_pair {
                            rt_bg.broadcast_event(
                                "channel.handoff",
                                json!({
                                    "channelId": cid,
                                    "turnId": turn_id,
                                    "messageId": started.id,
                                    "minionId": bot.id,
                                    "minionName": bot.name,
                                    "handoffFromName": from_name,
                                    "message": started,
                                }),
                            );
                        }
                        rt_bg.broadcast_event(
                            "chat.status",
                            json!({
                                "threadId": format!("channel:{cid}"),
                                "minionId": bot.id,
                                "messageId": started.id,
                                "expression": "working",
                            }),
                        );
                        thread::sleep(Duration::from_millis(35));
                        let reply = if idx == 0 {
                            format!(
                                "{} ({}) here — confirmed on \"{}\".",
                                bot.name,
                                role_label,
                                content.chars().take(60).collect::<String>()
                            )
                        } else {
                            format!(
                                "{} ({}) picking up the handoff — numbers verified and ready for your approval.",
                                bot.name, role_label
                            )
                        };
                        rt_bg.broadcast_event(
                            "channel.delta",
                            json!({
                                "channelId": cid,
                                "turnId": turn_id,
                                "messageId": started.id,
                                "minionId": bot.id,
                                "minionName": bot.name,
                                "delta": reply,
                            }),
                        );
                        thread::sleep(Duration::from_millis(35));
                        let finalized = db_bg
                            .finalize_channel_message_with_routing(
                                &started.id,
                                &reply,
                                None,
                                &[],
                                "completed",
                                Some("claude"),
                                Some("claude-sonnet-4"),
                                None,
                                None,
                            )
                            .ok();
                        rt_bg.broadcast_event(
                            "channel.done",
                            json!({
                                "channelId": cid,
                                "turnId": turn_id,
                                "messageId": started.id,
                                "minionId": bot.id,
                                "minionName": bot.name,
                                "message": finalized,
                            }),
                        );
                        rt_bg.broadcast_event(
                            "chat.status",
                            json!({
                                "threadId": format!("channel:{cid}"),
                                "minionId": bot.id,
                                "messageId": started.id,
                                "expression": "idle",
                            }),
                        );
                        prev_sender = Some((bot.id.clone(), bot.name.clone()));
                    }
                });

                Ok(ack)
            }),
            stop_channel: Arc::new(move |channel_id| {
                let key = format!("channel:{channel_id}");
                if let Ok(mut set) = cancel_ch_stop.lock() {
                    set.insert(key);
                }
                Ok(true)
            }),
        });
    }

    let initial_relay_url = std::env::var("MBOTS_HARNESS_RELAY_URL")
        .ok()
        .map(|s| s.trim().to_string())
        .filter(|s| !s.is_empty());
    let ov = rt.update_config(UpdateMobileGatewayConfigInput {
        enabled: Some(true),
        port: Some(0),
        active_route_kind: Some("lan".into()),
        relay_url: initial_relay_url.clone(),
    })?;
    let port = ov
        .bound_port
        .ok_or_else(|| "Harness gateway failed to bind port.".to_string())?;
    let invite_route = std::env::var("MBOTS_HARNESS_INVITE_ROUTE")
        .ok()
        .map(|s| s.trim().to_ascii_lowercase())
        .filter(|s| is_valid_mobile_route(s))
        .unwrap_or_else(|| "lan".into());
    let inv = rt.create_pairing_invite(Some(invite_route), Some("full_control".into()), None)?;
    let local = db.ensure_local_device_identity(&secrets)?;
    let relay_ws_url = initial_relay_url
        .as_deref()
        .and_then(|u| normalize_relay_urls(u, &local.device_id).ok())
        .map(|(_, ws)| ws);

    let ready_line = json!({
        "port": port,
        "wsUrl": format!("ws://127.0.0.1:{port}/ws/mobile"),
        "relayWsUrl": relay_ws_url,
        "pairingCode": inv.pairing_code,
        "pairingUri": inv.pairing_uri,
        "inviteId": inv.id,
        "hostDeviceId": local.device_id,
        "hostDisplayName": local.display_name,
        "hostFingerprint": local.fingerprint,
        "seededThreadId": bramble_thread.id,
        "seededChannelId": exec_channel.id,
        "seededApprovalId": seeded_stripe_approval_id,
        "seededMessengerApprovalId": seeded_messenger_lock.approval.id,
        "seededDealId": "deal-h1",
        "seededContactId": "cont-h1",
        "seededFollowupId": seeded_followup.followup.id,
        "seededBudgetAlertId": seeded_budget_alert_id,
    });
    println!("{ready_line}");
    let _ = std::io::stdout().flush();

    let stdin = std::io::stdin();
    for line in stdin.lock().lines().map_while(Result::ok) {
        let trimmed = line.trim();
        if trimmed == "quit" {
            break;
        } else if trimmed == "broadcast" {
            rt.broadcast_event(
                "muse.heartbeat",
                json!({ "heartbeatId": "hb-live-1", "headline": "Northstar Enterprise ready for follow-up" }),
            );
            println!("{{\"ack\":\"broadcast\"}}");
            let _ = std::io::stdout().flush();
        } else if trimmed == "push_approval" {
            let aid = new_id("appr").unwrap_or_else(|_| format!("appr-{}", now_ms()));
            let ts = now_ms();
            if let Ok(conn) = db.lock_conn() {
                let _ = conn.execute(
                    "INSERT INTO action_approvals
                     (id, minion_id, minion_name, minion_role_name, minion_character_id, minion_palette_id,
                      app_id, app_name, app_icon_key, tool_name, action_title, risk_level,
                      summary_fields_json, arguments_json, status, created_at)
                     VALUES
                     (?1, 'bot-sales', 'Bramble', 'Sales Lead', 'bramble', 'sky',
                      NULL, 'Gmail', 'mail', 'send_email', 'Send Q4 proposal to Northstar CEO',
                      'send', ?2, '{}', 'pending', ?3)",
                    params![
                        aid,
                        json!([
                            { "label": "To", "value": "elena@northstar.io" },
                            { "label": "Subject", "value": "Updated Q4 Enterprise Proposal ($45k)" }
                        ])
                        .to_string(),
                        ts,
                    ],
                );
            }
            if let Ok(card) = db.get_action_approval(&aid) {
                rt.broadcast_event(
                    "approval.requested",
                    json!({
                        "kind": "requested",
                        "approval": card,
                        "summary": card.action_title,
                    }),
                );
            }
            println!("{}", json!({ "ack": "push_approval", "approvalId": aid }));
            let _ = std::io::stdout().flush();
        } else if trimmed == "push_briefing" {
            rt.broadcast_event(
                "briefing.updated",
                json!({ "kind": "briefing_updated" }),
            );
            println!("{{\"ack\":\"push_briefing\"}}");
            let _ = std::io::stdout().flush();
        } else if let Some(relay_arg) = trimmed.strip_prefix("set_relay ") {
            let url = relay_arg.trim().to_string();
            let res = rt.update_config(UpdateMobileGatewayConfigInput {
                enabled: Some(true),
                port: None,
                active_route_kind: None,
                relay_url: Some(url.clone()),
            });
            let relay_ws = res.ok().and_then(|o| {
                o.routes
                    .into_iter()
                    .find(|r| r.route_kind == "relay" && r.ready)
                    .map(|r| r.ws_url)
            });
            println!("{}", json!({ "ack": "set_relay", "relayWsUrl": relay_ws }));
            let _ = std::io::stdout().flush();
        } else if trimmed == "clear_relay" {
            let _ = rt.update_config(UpdateMobileGatewayConfigInput {
                enabled: Some(true),
                port: None,
                active_route_kind: None,
                relay_url: Some(String::new()),
            });
            println!("{{\"ack\":\"clear_relay\"}}");
            let _ = std::io::stdout().flush();
        } else if let Some(route_arg) = trimmed.strip_prefix("create_invite ") {
            let rk = route_arg.trim().to_string();
            match rt.create_pairing_invite(Some(rk), Some("full_control".into()), None) {
                Ok(new_inv) => {
                    println!(
                        "{}",
                        json!({
                            "ack": "create_invite",
                            "ok": true,
                            "inviteId": new_inv.id,
                            "pairingCode": new_inv.pairing_code,
                            "pairingUri": new_inv.pairing_uri,
                            "wsUrl": new_inv.ws_url,
                        })
                    );
                }
                Err(e) => {
                    println!("{}", json!({ "ack": "create_invite", "ok": false, "error": e }));
                }
            }
            let _ = std::io::stdout().flush();
        } else if trimmed == "stop_lan" {
            rt.stop_direct_listener_only();
            println!("{{\"ack\":\"stop_lan\"}}");
            let _ = std::io::stdout().flush();
        } else if trimmed == "start_lan" {
            let restarted = rt.start_listener(port).ok();
            println!("{}", json!({ "ack": "start_lan", "port": restarted }));
            let _ = std::io::stdout().flush();
        } else if trimmed == "revoke_all" {
            let mut revoked_ids = Vec::new();
            if let Ok(phones) = db.list_paired_phones_raw() {
                for p in phones {
                    if p.status == "paired"
                        && rt
                            .revoke_paired_phone(
                                &p.phone_id,
                                Some("Revoked by owner from desktop".into()),
                            )
                            .is_ok()
                    {
                        revoked_ids.push(p.phone_id);
                    }
                }
            }
            println!("{}", json!({ "ack": "revoke_all", "revoked": revoked_ids }));
            let _ = std::io::stdout().flush();
        } else if let Some(phone_id) = trimmed.strip_prefix("revoke ") {
            let res = rt.revoke_paired_phone(phone_id.trim(), Some("Owner revoked from desktop test".into()));
            println!("{}", json!({ "ack": "revoke", "ok": res.is_ok() }));
            let _ = std::io::stdout().flush();
        }
    }

    rt.shutdown();
    let _ = std::fs::remove_dir_all(&temp_root);
    Ok(())
}

// ---- Connection Handling, E2EE Handshake & Encrypted RPC Dispatch ----

fn compute_client_pair_proof(
    normalized_code: &str,
    client_eph_pub: &str,
    client_nonce: &str,
    phone_id: &str,
    route_kind: &str,
) -> String {
    let msg = format!("pair|{client_eph_pub}|{client_nonce}|{phone_id}|{route_kind}");
    hex_encode(&hmac_sha256(normalized_code.as_bytes(), msg.as_bytes()))
}

fn compute_client_session_proof(
    device_token: &str,
    client_eph_pub: &str,
    client_nonce: &str,
    phone_id: &str,
) -> String {
    let msg = format!("session|{client_eph_pub}|{client_nonce}|{phone_id}");
    hex_encode(&hmac_sha256(device_token.as_bytes(), msg.as_bytes()))
}

#[allow(clippy::too_many_arguments)]
fn compute_handshake_transcript_hash(
    mode: &str,
    phone_id: &str,
    route_kind: &str,
    client_eph_pub: &str,
    client_nonce: &str,
    host_device_id: &str,
    host_fingerprint: &str,
    server_eph_pub: &str,
    server_nonce: &str,
) -> [u8; 32] {
    let transcript = format!(
        "{MOBILE_PROTOCOL_VERSION}|{mode}|{phone_id}|{route_kind}|{client_eph_pub}|{client_nonce}|{host_device_id}|{host_fingerprint}|{server_eph_pub}|{server_nonce}"
    );
    sha256_bytes(transcript.as_bytes())
}

fn compute_server_proof(auth_secret: &str, transcript_hash: &[u8; 32]) -> String {
    let mut msg = Vec::with_capacity(7 + 32);
    msg.extend_from_slice(b"server|");
    msg.extend_from_slice(transcript_hash);
    hex_encode(&hmac_sha256(auth_secret.as_bytes(), &msg))
}

struct VerifiedHandshakeAuth {
    mode: String,
    scope: String,
    auth_secret: String,
    invite_id: Option<String>,
}

fn verify_client_hello_auth(
    db: &Database,
    secrets: &SecretStore,
    hello: &MobileClientHello,
    remote_addr: &str,
) -> Result<VerifiedHandshakeAuth, (String, String)> {
    let now = now_ms();

    if hello.mode == "pair" {
        let conn = db
            .lock_conn()
            .map_err(|e| ("invalid_request".into(), e))?;
        let mut stmt = conn
            .prepare(
                "SELECT id, code_hash, route_kind, scope, expires_at, consumed_at, revoked_at, failed_attempts
                 FROM mobile_pairing_invites
                 ORDER BY created_at DESC
                 LIMIT 25",
            )
            .map_err(|e| ("invalid_request".into(), format!("DB error: {e}")))?;

        struct InviteRow {
            id: String,
            code_hash: String,
            route_kind: String,
            scope: String,
            expires_at: i64,
            consumed_at: Option<i64>,
            revoked_at: Option<i64>,
            failed_attempts: i64,
        }
        let rows: Vec<InviteRow> = stmt
            .query_map([], |r| {
                Ok(InviteRow {
                    id: r.get(0)?,
                    code_hash: r.get(1)?,
                    route_kind: r.get(2)?,
                    scope: r.get(3)?,
                    expires_at: r.get(4)?,
                    consumed_at: r.get(5)?,
                    revoked_at: r.get(6)?,
                    failed_attempts: r.get(7)?,
                })
            })
            .map_err(|e| ("invalid_request".into(), format!("DB query error: {e}")))?
            .filter_map(Result::ok)
            .collect();
        drop(stmt);
        drop(conn);

        let candidates: Vec<&InviteRow> = if let Some(req_id) = hello.invite_id.as_deref() {
            rows.iter().filter(|r| r.id == req_id).collect()
        } else {
            rows.iter()
                .filter(|r| r.consumed_at.is_none() && r.revoked_at.is_none())
                .collect()
        };

        if candidates.is_empty() {
            let _ = db.log_mobile_activity(
                "pairing_denied",
                Some(&hello.phone_id),
                &hello.display_name,
                &hello.route_kind,
                remote_addr,
                "denied",
                "No active phone pairing code found.",
            );
            return Err((
                "invalid_code".into(),
                "No active pairing code was found. Generate a fresh code on desktop.".into(),
            ));
        }

        let mut saw_expired = false;
        let mut saw_locked = false;
        let mut saw_route_mismatch = false;

        for inv in &candidates {
            if inv.consumed_at.is_some() || inv.revoked_at.is_some() {
                continue;
            }
            if inv.failed_attempts >= MAX_INVITE_FAILED_ATTEMPTS {
                saw_locked = true;
                continue;
            }
            if now > inv.expires_at {
                saw_expired = true;
                let _ = secrets.delete(&invite_secret_key(&inv.id));
                continue;
            }

            let Some(raw_code) = secrets
                .get(&invite_secret_key(&inv.id))
                .ok()
                .flatten()
            else {
                continue;
            };
            if !constant_time_eq(sha256_hex(raw_code.as_bytes()).as_bytes(), inv.code_hash.as_bytes()) {
                continue;
            }

            // First check proof under the invite's own route to detect cross-route replay explicitly.
            let expected_same_route = compute_client_pair_proof(
                &raw_code,
                &hello.client_ephemeral_pub,
                &hello.client_nonce,
                &hello.phone_id,
                &hello.route_kind,
            );
            if constant_time_eq(
                hello.auth_proof.to_ascii_lowercase().as_bytes(),
                expected_same_route.as_bytes(),
            ) {
                if inv.route_kind != hello.route_kind {
                    saw_route_mismatch = true;
                    let _ = db.log_mobile_activity(
                        "pairing_denied",
                        Some(&hello.phone_id),
                        &hello.display_name,
                        &hello.route_kind,
                        remote_addr,
                        "denied",
                        &format!(
                            "Pairing code was created for {} route, not {}.",
                            inv.route_kind, hello.route_kind
                        ),
                    );
                    continue;
                }

                // Atomically consume the single-use invite and delete its secret!
                let conn = db
                    .lock_conn()
                    .map_err(|e| ("invalid_request".into(), e))?;
                let updated = conn
                    .execute(
                        "UPDATE mobile_pairing_invites
                         SET consumed_at = ?1, consumed_by_phone_id = ?2
                         WHERE id = ?3 AND consumed_at IS NULL AND revoked_at IS NULL
                           AND expires_at >= ?1 AND failed_attempts < ?4",
                        params![now, hello.phone_id, inv.id, MAX_INVITE_FAILED_ATTEMPTS],
                    )
                    .map_err(|e| ("invalid_request".into(), format!("DB update error: {e}")))?;
                drop(conn);
                let _ = secrets.delete(&invite_secret_key(&inv.id));
                if updated == 0 {
                    return Err((
                        "invite_expired".into(),
                        "That pairing code was already used or expired.".into(),
                    ));
                }

                return Ok(VerifiedHandshakeAuth {
                    mode: "pair".into(),
                    scope: inv.scope.clone(),
                    auth_secret: raw_code,
                    invite_id: Some(inv.id.clone()),
                });
            }
        }

        if saw_route_mismatch {
            return Err((
                "route_mismatch".into(),
                "This pairing code was generated for a different connection route.".into(),
            ));
        }
        if saw_locked {
            let _ = db.log_mobile_activity(
                "pairing_denied",
                Some(&hello.phone_id),
                &hello.display_name,
                &hello.route_kind,
                remote_addr,
                "denied",
                "Pairing code locked after 5 failed attempts.",
            );
            return Err((
                "invite_locked".into(),
                "Pairing code locked after too many incorrect attempts. Generate a new code on desktop."
                    .into(),
            ));
        }
        if saw_expired {
            let _ = db.log_mobile_activity(
                "pairing_denied",
                Some(&hello.phone_id),
                &hello.display_name,
                &hello.route_kind,
                remote_addr,
                "denied",
                "Rejected expired phone pairing code.",
            );
            return Err((
                "invite_expired".into(),
                "That pairing code expired. Generate a fresh code on desktop.".into(),
            ));
        }

        // Increment failed_attempts on all currently active unconsumed invites.
        {
            let conn = db
                .lock_conn()
                .map_err(|e| ("invalid_request".into(), e))?;
            for inv in &candidates {
                if inv.consumed_at.is_none()
                    && inv.revoked_at.is_none()
                    && now <= inv.expires_at
                    && inv.failed_attempts < MAX_INVITE_FAILED_ATTEMPTS
                {
                    let new_attempts = inv.failed_attempts + 1;
                    let _ = conn.execute(
                        "UPDATE mobile_pairing_invites SET failed_attempts = ?1 WHERE id = ?2",
                        params![new_attempts, inv.id],
                    );
                    if new_attempts >= MAX_INVITE_FAILED_ATTEMPTS {
                        let _ = secrets.delete(&invite_secret_key(&inv.id));
                    }
                }
            }
        }
        let _ = db.log_mobile_activity(
            "pairing_denied",
            Some(&hello.phone_id),
            &hello.display_name,
            &hello.route_kind,
            remote_addr,
            "denied",
            "Rejected invalid phone pairing code.",
        );
        return Err((
            "invalid_code".into(),
            "Invalid pairing code. Check the code shown on desktop and try again.".into(),
        ));
    }

    if hello.mode == "session" {
        let row: Option<(String, String, String, String)> = {
            let conn = db
                .lock_conn()
                .map_err(|e| ("invalid_request".into(), e))?;
            conn.query_row(
                "SELECT display_name, status, scope, auth_token_hash
                 FROM paired_phones WHERE phone_id = ?1",
                params![hello.phone_id],
                |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?, r.get(3)?)),
            )
            .optional()
            .map_err(|e| ("invalid_request".into(), format!("DB read error: {e}")))?
        };

        let Some((stored_name, status, scope, stored_hash)) = row else {
            let _ = db.log_mobile_activity(
                "unpaired_denied",
                Some(&hello.phone_id),
                &hello.display_name,
                &hello.route_kind,
                remote_addr,
                "denied",
                "Blocked connection attempt from an unpaired phone.",
            );
            return Err((
                "unpaired".into(),
                "This phone is not paired with this computer.".into(),
            ));
        };

        if status != "paired" {
            let _ = db.log_mobile_activity(
                "revoked_denied",
                Some(&hello.phone_id),
                &stored_name,
                &hello.route_kind,
                remote_addr,
                "denied",
                "Blocked reconnect attempt from a revoked phone.",
            );
            return Err((
                "revoked".into(),
                "Access for this phone was revoked. Pair again with a new code from desktop."
                    .into(),
            ));
        }

        let Some(token) = secrets
            .get(&phone_token_secret_key(&hello.phone_id))
            .ok()
            .flatten()
        else {
            return Err((
                "auth_failed".into(),
                "Stored device session credential is unavailable. Pair this phone again.".into(),
            ));
        };

        if !constant_time_eq(sha256_hex(token.as_bytes()).as_bytes(), stored_hash.as_bytes()) {
            return Err(("auth_failed".into(), "Device session token mismatch.".into()));
        }

        let expected_proof = compute_client_session_proof(
            &token,
            &hello.client_ephemeral_pub,
            &hello.client_nonce,
            &hello.phone_id,
        );
        if !constant_time_eq(
            hello.auth_proof.to_ascii_lowercase().as_bytes(),
            expected_proof.as_bytes(),
        ) {
            let _ = db.log_mobile_activity(
                "auth_denied",
                Some(&hello.phone_id),
                &stored_name,
                &hello.route_kind,
                remote_addr,
                "denied",
                "Rejected invalid device authentication proof.",
            );
            return Err(("auth_failed".into(), "Phone authentication failed.".into()));
        }

        return Ok(VerifiedHandshakeAuth {
            mode: "session".into(),
            scope,
            auth_secret: token,
            invite_id: None,
        });
    }

    Err((
        "invalid_request".into(),
        "Unsupported handshake mode. Expected 'pair' or 'session'.".into(),
    ))
}

#[allow(clippy::too_many_arguments)]
fn handle_connection(
    stream: TcpStream,
    peer_addr: SocketAddr,
    db: Arc<Database>,
    workspace: Arc<WorkspaceRoot>,
    broker: Arc<ApprovalBroker>,
    secrets: Arc<SecretStore>,
    active_sessions: Arc<Mutex<HashMap<String, ActivePhoneSession>>>,
    stop_flag: Arc<AtomicBool>,
    chat_bridge: Arc<Mutex<Option<MobileChatBridge>>>,
    browser_manager: Arc<Mutex<Option<Arc<BrowserManager>>>>,
    remote_browsers: Arc<Mutex<RemoteBrowserRegistry>>,
    idempotency_cache: Arc<Mutex<HashMap<String, JsonValue>>>,
    on_change: Option<Arc<dyn Fn() + Send + Sync>>,
) {
    let remote_addr = peer_addr.to_string();
    let local_bound_port = stream
        .local_addr()
        .map(|a| a.port())
        .unwrap_or(DEFAULT_MOBILE_GATEWAY_PORT);
    let _ = stream.set_nonblocking(false);
    let _ = stream.set_nodelay(true);
    let _ = stream.set_read_timeout(Some(SOCKET_HANDSHAKE_TIMEOUT));
    let _ = stream.set_write_timeout(Some(SOCKET_WRITE_TIMEOUT));

    let Ok(mut write_stream) = stream.try_clone() else {
        return;
    };
    let mut reader = BufReader::new(stream);

    // 1. Parse HTTP/1.1 request line + headers.
    let Ok((method, path, headers)) = read_http_request(&mut reader) else {
        let _ = write_http_response(&mut write_stream, "400 Bad Request", "application/json", r#"{"error":"Malformed request"}"#);
        return;
    };

    if method != "GET" {
        let _ = write_http_response(&mut write_stream, "405 Method Not Allowed", "application/json", r#"{"error":"Method not allowed"}"#);
        return;
    }

    // 2. Unauthenticated `/health` endpoint — returns ONLY safe identity metadata, ZERO user data.
    if path == "/health" || path.starts_with("/health?") {
        let body = match (
            db.ensure_local_device_identity(&secrets),
            db.ensure_mobile_gateway_config(),
        ) {
            (Ok(local), Ok(cfg)) => {
                let fp_prefix: String = local.fingerprint.chars().take(9).collect();
                json!({
                    "protocol": MOBILE_PROTOCOL_VERSION,
                    "status": "ok",
                    "hostDeviceId": local.device_id,
                    "hostDisplayName": local.display_name,
                    "fingerprintPrefix": fp_prefix,
                    "routeKind": cfg.active_route_kind,
                })
                .to_string()
            }
            _ => r#"{"protocol":"mbots-mobile-v1","status":"error"}"#.to_string(),
        };
        let _ = write_http_response(&mut write_stream, "200 OK", "application/json", &body);
        return;
    }

    if path != "/ws/mobile" && !path.starts_with("/ws/mobile?") {
        let _ = write_http_response(&mut write_stream, "404 Not Found", "application/json", r#"{"error":"Not found"}"#);
        return;
    }

    // 3. Validate RFC 6455 WebSocket upgrade headers.
    let upgrade_ok = headers
        .get("upgrade")
        .is_some_and(|v| v.eq_ignore_ascii_case("websocket"));
    let conn_ok = headers.get("connection").is_some_and(|v| {
        v.split(',')
            .any(|tok| tok.trim().eq_ignore_ascii_case("upgrade"))
    });
    let version_ok = headers.get("sec-websocket-version").map(|s| s.as_str()) == Some("13");
    let Some(ws_key) = headers.get("sec-websocket-key").filter(|k| !k.is_empty()) else {
        let _ = write_http_response(&mut write_stream, "400 Bad Request", "application/json", r#"{"error":"Missing Sec-WebSocket-Key"}"#);
        return;
    };
    if !upgrade_ok || !conn_ok || !version_ok {
        let _ = write_http_response(&mut write_stream, "400 Bad Request", "application/json", r#"{"error":"Invalid WebSocket upgrade headers"}"#);
        return;
    }

    let accept_val = compute_ws_accept(ws_key);
    let upgrade_resp = format!(
        "HTTP/1.1 101 Switching Protocols\r\n\
         Upgrade: websocket\r\n\
         Connection: Upgrade\r\n\
         Sec-WebSocket-Accept: {accept_val}\r\n\r\n"
    );
    if write_stream.write_all(upgrade_resp.as_bytes()).is_err() || write_stream.flush().is_err() {
        return;
    }

    // 4. Read ClientHello (JSON text frame).
    let Ok(Some((opcode, hello_bytes))) = read_ws_frame(&mut reader, true) else {
        return;
    };
    if opcode != 0x1 {
        send_handshake_error(&mut write_stream, "invalid_request", "Expected ClientHello text frame.");
        return;
    }
    let Ok(hello) = serde_json::from_slice::<MobileClientHello>(&hello_bytes) else {
        send_handshake_error(&mut write_stream, "invalid_request", "Invalid ClientHello JSON payload.");
        return;
    };
    if hello.msg_type != "client_hello" {
        send_handshake_error(&mut write_stream, "invalid_request", "Expected client_hello message.");
        return;
    }
    if hello.protocol != MOBILE_PROTOCOL_VERSION {
        send_handshake_error(
            &mut write_stream,
            "unsupported_protocol",
            "Incompatible mobile protocol version. Update M Bots Desktop or Mobile.",
        );
        return;
    }
    if hello.phone_id.trim().is_empty()
        || hello.phone_id.len() > 96
        || !is_valid_mobile_platform(&hello.platform)
        || !is_valid_mobile_route(&hello.route_kind)
    {
        send_handshake_error(&mut write_stream, "invalid_request", "Invalid phone metadata.");
        return;
    }

    let Ok(client_pub_vec) = base64url_decode(&hello.client_ephemeral_pub) else {
        send_handshake_error(&mut write_stream, "invalid_request", "Invalid client ephemeral public key.");
        return;
    };
    let Ok(client_nonce_vec) = base64url_decode(&hello.client_nonce) else {
        send_handshake_error(&mut write_stream, "invalid_request", "Invalid client nonce.");
        return;
    };
    if client_pub_vec.len() != 32 || client_nonce_vec.len() != 16 {
        send_handshake_error(&mut write_stream, "invalid_request", "Invalid ephemeral key or nonce length.");
        return;
    }
    let mut client_pub = [0u8; 32];
    client_pub.copy_from_slice(&client_pub_vec);

    // 5. Authenticate pairing code or stored session token.
    let auth = match verify_client_hello_auth(&db, &secrets, &hello, &remote_addr) {
        Ok(v) => v,
        Err((code, msg)) => {
            send_handshake_error(&mut write_stream, &code, &msg);
            if let Some(cb) = on_change.as_ref() {
                cb();
            }
            return;
        }
    };

    // 6. Compute ephemeral X25519 shared secret + transcript-bound ServerHello + SessionCipher.
    let Ok(local) = db.ensure_local_device_identity(&secrets) else {
        send_handshake_error(&mut write_stream, "invalid_request", "Host identity unavailable.");
        return;
    };
    let Ok((server_priv, server_pub)) = x25519_keypair() else {
        send_handshake_error(&mut write_stream, "invalid_request", "Key generation failed.");
        return;
    };
    let Ok(shared_secret) = x25519_shared_secret(&server_priv, &client_pub) else {
        send_handshake_error(&mut write_stream, "invalid_request", "Rejected invalid peer key.");
        return;
    };
    let mut server_nonce_bytes = [0u8; 16];
    if fill_os_random(&mut server_nonce_bytes).is_err() {
        return;
    }
    let server_pub_b64 = base64url_encode(&server_pub);
    let server_nonce_b64 = base64url_encode(&server_nonce_bytes);
    let transcript_hash = compute_handshake_transcript_hash(
        &auth.mode,
        &hello.phone_id,
        &hello.route_kind,
        &hello.client_ephemeral_pub,
        &hello.client_nonce,
        &local.device_id,
        &local.fingerprint,
        &server_pub_b64,
        &server_nonce_b64,
    );
    let server_proof = compute_server_proof(&auth.auth_secret, &transcript_hash);

    let server_hello = MobileServerHello {
        msg_type: "server_hello".into(),
        protocol: MOBILE_PROTOCOL_VERSION.into(),
        host_device_id: local.device_id.clone(),
        host_display_name: local.display_name.clone(),
        host_fingerprint: local.fingerprint.clone(),
        server_ephemeral_pub: server_pub_b64,
        server_nonce: server_nonce_b64,
        server_proof,
        scope: auth.scope.clone(),
        route_kind: hello.route_kind.clone(),
    };
    let Ok(sh_bytes) = serde_json::to_vec(&server_hello) else {
        return;
    };
    if write_ws_frame(&mut write_stream, 0x1, &sh_bytes, false).is_err() {
        return;
    }

    let cipher = Arc::new(Mutex::new(SessionCipher::derive_with_domain(
        SessionRole::Server,
        &shared_secret,
        &transcript_hash,
        MOBILE_HKDF_INFO,
        MOBILE_FRAME_DOMAIN,
    )));
    let writer_arc = Arc::new(Mutex::new(write_stream));
    let sink = PhoneFrameSink::Direct(Arc::clone(&writer_arc));
    let revoked_flag = Arc::new(AtomicBool::new(false));
    let pair_completed_flag = Arc::new(AtomicBool::new(auth.mode == "session"));
    let session_id = new_id("msess").unwrap_or_else(|_| format!("msess-{}", now_ms()));

    // Register active session (replacing any older live socket for this phone_id).
    if let Ok(mut map) = active_sessions.lock() {
        if let Some(prev) = map.insert(
            hello.phone_id.clone(),
            ActivePhoneSession {
                session_id: session_id.clone(),
                sink: sink.clone(),
                cipher: Arc::clone(&cipher),
                revoked: Arc::clone(&revoked_flag),
                pair_completed: Arc::clone(&pair_completed_flag),
            },
        ) {
            prev.revoked.store(true, Ordering::Release);
            prev.sink.send_close(1000, "Replaced by newer connection");
        }
    }

    // Update last_seen_at for reconnected sessions.
    if auth.mode == "session" {
        let now = now_ms();
        if let Ok(conn) = db.lock_conn() {
            let _ = conn.execute(
                "UPDATE paired_phones
                 SET last_seen_at = ?1, last_route_kind = ?2, last_endpoint = ?3,
                     os_version = CASE WHEN ?4 <> '' THEN ?4 ELSE os_version END,
                     app_version = CASE WHEN ?5 <> '' THEN ?5 ELSE app_version END
                 WHERE phone_id = ?6 AND status = 'paired'",
                params![
                    now,
                    hello.route_kind,
                    remote_addr,
                    hello.os_version,
                    hello.app_version,
                    hello.phone_id,
                ],
            );
        }
        let _ = db.log_mobile_activity(
            "session_reconnected",
            Some(&hello.phone_id),
            &hello.display_name,
            &hello.route_kind,
            &remote_addr,
            "reconnected",
            "Paired phone reconnected over E2EE WebSocket.",
        );
    }

    if let Some(cb) = on_change.as_ref() {
        cb();
    }

    // 7. Encrypted RPC Loop (switch socket to short poll timeout for clean shutdown).
    let _ = reader.get_ref().set_read_timeout(Some(SOCKET_POLL_TIMEOUT));
    let mut pair_completed = auth.mode == "session";

    while !stop_flag.load(Ordering::Acquire) && !revoked_flag.load(Ordering::Acquire) {
        match read_ws_frame(&mut reader, true) {
            Ok(Some((0x2, enc_body))) => {
                let plaintext = {
                    let Ok(mut c) = cipher.lock() else {
                        break;
                    };
                    match c.decrypt_frame_body(&enc_body) {
                        Ok(pt) => pt,
                        Err(err) => {
                            let _ = db.log_mobile_activity(
                                "frame_rejected",
                                Some(&hello.phone_id),
                                &hello.display_name,
                                &hello.route_kind,
                                &remote_addr,
                                "denied",
                                &err,
                            );
                            if let Ok(mut w) = writer_arc.lock() {
                                let _ = write_ws_close_frame(&mut w, 1002, "Encrypted frame error");
                            }
                            break;
                        }
                    }
                };

                let (response_json, push_events) =
                    match serde_json::from_slice::<MobileRpcRequest>(&plaintext) {
                        Ok(req) if req.kind == "rpc_request" => dispatch_encrypted_rpc(
                            &req,
                            &hello,
                            &auth,
                            &mut pair_completed,
                            &remote_addr,
                            local_bound_port,
                            &db,
                            &workspace,
                            &broker,
                            &secrets,
                            &active_sessions,
                            &chat_bridge,
                            &browser_manager,
                            &remote_browsers,
                            &idempotency_cache,
                            on_change.as_ref(),
                        ),
                        _ => (
                            json!({
                                "kind": "rpc_response",
                                "id": "",
                                "ok": false,
                                "error": { "code": "invalid_request", "message": "Malformed encrypted RPC envelope." }
                            }),
                            Vec::new(),
                        ),
                    };

                if let Ok(resp_bytes) = serde_json::to_vec(&response_json) {
                    if !send_encrypted_frame(&cipher, &sink, &resp_bytes) {
                        break;
                    }
                }
                if pair_completed && !pair_completed_flag.load(Ordering::Acquire) {
                    pair_completed_flag.store(true, Ordering::Release);
                }

                // Emit any encrypted push events generated by this RPC (muse.delta, muse.task.updated, muse.approval.requested).
                for (event_name, event_payload) in push_events {
                    let envelope = json!({
                        "kind": "event",
                        "event": event_name,
                        "payload": event_payload,
                    });
                    let Ok(ev_bytes) = serde_json::to_vec(&envelope) else {
                        continue;
                    };
                    if !send_encrypted_frame(&cipher, &sink, &ev_bytes) {
                        break;
                    }
                }
            }
            Ok(Some((0x9, ping_payload))) => {
                // RFC 6455 Ping -> Pong
                if let Ok(mut w) = writer_arc.lock() {
                    let _ = write_ws_frame(&mut w, 0xA, &ping_payload, false);
                }
            }
            Ok(Some((0xA, _))) => {
                // Pong ignored
            }
            Ok(Some((0x8, _))) => {
                // Clean WebSocket close
                if let Ok(mut w) = writer_arc.lock() {
                    let _ = write_ws_close_frame(&mut w, 1000, "Closed");
                }
                break;
            }
            Ok(Some((0x1, _))) => {
                // Reject unencrypted text frames once E2EE session is active!
                let _ = db.log_mobile_activity(
                    "plaintext_rejected",
                    Some(&hello.phone_id),
                    &hello.display_name,
                    &hello.route_kind,
                    &remote_addr,
                    "denied",
                    "Rejected unencrypted text frame on active E2EE session.",
                );
                if let Ok(mut w) = writer_arc.lock() {
                    let _ = write_ws_close_frame(&mut w, 1002, "E2EE binary frames required");
                }
                break;
            }
            Ok(None) => {
                // Poll timeout: re-check stop/revoked flags.
                continue;
            }
            Ok(Some(_)) | Err(_) => {
                break;
            }
        }
    }

    // Remove session from registry only if it is still THIS session_id, and release remote browser locks.
    let was_revoked = revoked_flag.load(Ordering::Acquire);
    let mut removed_current = false;
    if let Ok(mut map) = active_sessions.lock() {
        if map
            .get(&hello.phone_id)
            .is_some_and(|s| s.session_id == session_id)
        {
            map.remove(&hello.phone_id);
            removed_current = true;
        }
    }
    if removed_current || was_revoked {
        release_phone_remote_browsers(&remote_browsers, &browser_manager, &hello.phone_id);
    }
    if !was_revoked && pair_completed {
        let _ = db.log_mobile_activity(
            "session_disconnected",
            Some(&hello.phone_id),
            &hello.display_name,
            &hello.route_kind,
            &remote_addr,
            "disconnected",
            "Phone disconnected cleanly.",
        );
    }
    if let Some(cb) = on_change.as_ref() {
        cb();
    }
}

// ---- Outbound Zero-Knowledge E2EE Relay Worker (`mbots-relay-v1` over `ureq` TLS/HTTP) ----

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
struct RelayPullResponse {
    ok: bool,
    #[serde(default)]
    frames: Vec<RelayInboundFrame>,
}

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
struct RelayInboundFrame {
    conn_id: String,
    kind: String,
    #[serde(default)]
    remote_hint: Option<String>,
    #[serde(default)]
    text: Option<String>,
    #[serde(default)]
    payload_base64: Option<String>,
}

struct RelayedActiveSession {
    session_id: String,
    hello: MobileClientHello,
    auth: VerifiedHandshakeAuth,
    pair_completed: bool,
    pair_completed_flag: Arc<AtomicBool>,
    revoked_flag: Arc<AtomicBool>,
    cipher: Arc<Mutex<SessionCipher>>,
    sink: PhoneFrameSink,
    remote_addr: String,
}

enum RelayedConnState {
    AwaitingHello {
        remote_addr: String,
        sink: PhoneFrameSink,
    },
    Active(Box<RelayedActiveSession>),
}

fn send_relayed_handshake_error(sink: &PhoneFrameSink, code: &str, message: &str) {
    let payload = MobileHandshakeError {
        msg_type: "error".into(),
        code: code.into(),
        message: message.into(),
    };
    if let Ok(text) = serde_json::to_string(&payload) {
        let _ = sink.send_text(&text);
    }
    sink.send_close(1008, message);
}

#[allow(clippy::too_many_arguments)]
fn run_relay_host_loop(
    relay_http_base: String,
    host_id: String,
    host_token: String,
    is_loopback: bool,
    stop_flag: Arc<AtomicBool>,
    db: Arc<Database>,
    workspace: Arc<WorkspaceRoot>,
    broker: Arc<ApprovalBroker>,
    secrets: Arc<SecretStore>,
    active_sessions: Arc<Mutex<HashMap<String, ActivePhoneSession>>>,
    active_connections: Arc<AtomicUsize>,
    shared_bound_port: Arc<AtomicU16>,
    chat_bridge: Arc<Mutex<Option<MobileChatBridge>>>,
    browser_manager: Arc<Mutex<Option<Arc<BrowserManager>>>>,
    remote_browsers: Arc<Mutex<RemoteBrowserRegistry>>,
    idempotency_cache: Arc<Mutex<HashMap<String, JsonValue>>>,
    on_change: Option<Arc<dyn Fn() + Send + Sync>>,
) {
    let pull_url = format!("{}/relay/host/pull", relay_http_base.trim_end_matches('/'));
    let pull_agent = build_relay_http_agent(RELAY_PULL_TIMEOUT, is_loopback);
    let mut conns: HashMap<String, RelayedConnState> = HashMap::new();
    let mut backoff_ms: u64 = 250;

    while !stop_flag.load(Ordering::Acquire) {
        let resp = pull_agent
            .post(&pull_url)
            .header("X-Mbots-Host-Id", &host_id)
            .header("X-Mbots-Host-Token", &host_token)
            .send_json(json!({ "waitMs": RELAY_PULL_WAIT_MS }));

        let frames = match resp {
            Ok(r) if r.status().as_u16() == 200 => {
                backoff_ms = 250;
                match r.into_body().read_to_string() {
                    Ok(body) => match serde_json::from_str::<RelayPullResponse>(&body) {
                        Ok(parsed) if parsed.ok => parsed.frames,
                        _ => Vec::new(),
                    },
                    Err(_) => Vec::new(),
                }
            }
            _ => {
                let mut slept = 0u64;
                while slept < backoff_ms && !stop_flag.load(Ordering::Acquire) {
                    thread::sleep(Duration::from_millis(80));
                    slept += 80;
                }
                backoff_ms = (backoff_ms * 2).min(2000);
                continue;
            }
        };

        for frame in frames {
            if stop_flag.load(Ordering::Acquire) {
                break;
            }
            let conn_id = frame.conn_id;
            match frame.kind.as_str() {
                "open" => {
                    if active_connections.load(Ordering::Acquire) >= MAX_CONCURRENT_PHONES {
                        let sink = PhoneFrameSink::Relay {
                            conn_id: conn_id.clone(),
                            relay_http_base: relay_http_base.clone(),
                            host_id: host_id.clone(),
                            host_token: host_token.clone(),
                            is_loopback,
                            push_lock: Arc::new(Mutex::new(())),
                        };
                        sink.send_close(1013, "Too many concurrent mobile sessions");
                        continue;
                    }
                    let remote_addr = format!(
                        "relay:{}",
                        frame.remote_hint.as_deref().unwrap_or("tunnel")
                    );
                    let sink = PhoneFrameSink::Relay {
                        conn_id: conn_id.clone(),
                        relay_http_base: relay_http_base.clone(),
                        host_id: host_id.clone(),
                        host_token: host_token.clone(),
                        is_loopback,
                        push_lock: Arc::new(Mutex::new(())),
                    };
                    if conns
                        .insert(conn_id, RelayedConnState::AwaitingHello { remote_addr, sink })
                        .is_none()
                    {
                        active_connections.fetch_add(1, Ordering::AcqRel);
                    }
                }
                "text" => {
                    let Some(state) = conns.remove(&conn_id) else {
                        continue;
                    };
                    match state {
                        RelayedConnState::AwaitingHello { remote_addr, sink } => {
                            let text = frame.text.unwrap_or_default();
                            let Ok(hello) = serde_json::from_str::<MobileClientHello>(&text) else {
                                send_relayed_handshake_error(
                                    &sink,
                                    "invalid_request",
                                    "Invalid ClientHello JSON payload.",
                                );
                                active_connections.fetch_sub(1, Ordering::AcqRel);
                                continue;
                            };
                            if hello.msg_type != "client_hello" {
                                send_relayed_handshake_error(
                                    &sink,
                                    "invalid_request",
                                    "Expected client_hello message.",
                                );
                                active_connections.fetch_sub(1, Ordering::AcqRel);
                                continue;
                            }
                            if hello.protocol != MOBILE_PROTOCOL_VERSION {
                                send_relayed_handshake_error(
                                    &sink,
                                    "unsupported_protocol",
                                    "Incompatible mobile protocol version. Update M Bots Desktop or Mobile.",
                                );
                                active_connections.fetch_sub(1, Ordering::AcqRel);
                                continue;
                            }
                            if hello.phone_id.trim().is_empty()
                                || hello.phone_id.len() > 96
                                || !is_valid_mobile_platform(&hello.platform)
                                || !is_valid_mobile_route(&hello.route_kind)
                            {
                                send_relayed_handshake_error(
                                    &sink,
                                    "invalid_request",
                                    "Invalid phone metadata.",
                                );
                                active_connections.fetch_sub(1, Ordering::AcqRel);
                                continue;
                            }
                            let Ok(client_pub_vec) = base64url_decode(&hello.client_ephemeral_pub)
                            else {
                                send_relayed_handshake_error(
                                    &sink,
                                    "invalid_request",
                                    "Invalid client ephemeral public key.",
                                );
                                active_connections.fetch_sub(1, Ordering::AcqRel);
                                continue;
                            };
                            let Ok(client_nonce_vec) = base64url_decode(&hello.client_nonce)
                            else {
                                send_relayed_handshake_error(
                                    &sink,
                                    "invalid_request",
                                    "Invalid client nonce.",
                                );
                                active_connections.fetch_sub(1, Ordering::AcqRel);
                                continue;
                            };
                            if client_pub_vec.len() != 32 || client_nonce_vec.len() != 16 {
                                send_relayed_handshake_error(
                                    &sink,
                                    "invalid_request",
                                    "Invalid ephemeral key or nonce length.",
                                );
                                active_connections.fetch_sub(1, Ordering::AcqRel);
                                continue;
                            }
                            let mut client_pub = [0u8; 32];
                            client_pub.copy_from_slice(&client_pub_vec);

                            let auth = match verify_client_hello_auth(
                                &db,
                                &secrets,
                                &hello,
                                &remote_addr,
                            ) {
                                Ok(v) => v,
                                Err((code, msg)) => {
                                    send_relayed_handshake_error(&sink, &code, &msg);
                                    if let Some(cb) = on_change.as_ref() {
                                        cb();
                                    }
                                    active_connections.fetch_sub(1, Ordering::AcqRel);
                                    continue;
                                }
                            };

                            let Ok(local) = db.ensure_local_device_identity(&secrets) else {
                                send_relayed_handshake_error(
                                    &sink,
                                    "invalid_request",
                                    "Host identity unavailable.",
                                );
                                active_connections.fetch_sub(1, Ordering::AcqRel);
                                continue;
                            };
                            let Ok((server_priv, server_pub)) = x25519_keypair() else {
                                send_relayed_handshake_error(
                                    &sink,
                                    "invalid_request",
                                    "Key generation failed.",
                                );
                                active_connections.fetch_sub(1, Ordering::AcqRel);
                                continue;
                            };
                            let Ok(shared_secret) =
                                x25519_shared_secret(&server_priv, &client_pub)
                            else {
                                send_relayed_handshake_error(
                                    &sink,
                                    "invalid_request",
                                    "Rejected invalid peer key.",
                                );
                                active_connections.fetch_sub(1, Ordering::AcqRel);
                                continue;
                            };
                            let mut server_nonce_bytes = [0u8; 16];
                            if fill_os_random(&mut server_nonce_bytes).is_err() {
                                active_connections.fetch_sub(1, Ordering::AcqRel);
                                continue;
                            }
                            let server_pub_b64 = base64url_encode(&server_pub);
                            let server_nonce_b64 = base64url_encode(&server_nonce_bytes);
                            let transcript_hash = compute_handshake_transcript_hash(
                                &auth.mode,
                                &hello.phone_id,
                                &hello.route_kind,
                                &hello.client_ephemeral_pub,
                                &hello.client_nonce,
                                &local.device_id,
                                &local.fingerprint,
                                &server_pub_b64,
                                &server_nonce_b64,
                            );
                            let server_proof =
                                compute_server_proof(&auth.auth_secret, &transcript_hash);
                            let server_hello = MobileServerHello {
                                msg_type: "server_hello".into(),
                                protocol: MOBILE_PROTOCOL_VERSION.into(),
                                host_device_id: local.device_id.clone(),
                                host_display_name: local.display_name.clone(),
                                host_fingerprint: local.fingerprint.clone(),
                                server_ephemeral_pub: server_pub_b64,
                                server_nonce: server_nonce_b64,
                                server_proof,
                                scope: auth.scope.clone(),
                                route_kind: hello.route_kind.clone(),
                            };
                            let Ok(sh_text) = serde_json::to_string(&server_hello) else {
                                active_connections.fetch_sub(1, Ordering::AcqRel);
                                continue;
                            };
                            if !sink.send_text(&sh_text) {
                                active_connections.fetch_sub(1, Ordering::AcqRel);
                                continue;
                            }

                            let cipher = Arc::new(Mutex::new(SessionCipher::derive_with_domain(
                                SessionRole::Server,
                                &shared_secret,
                                &transcript_hash,
                                MOBILE_HKDF_INFO,
                                MOBILE_FRAME_DOMAIN,
                            )));
                            let revoked_flag = Arc::new(AtomicBool::new(false));
                            let pair_completed = auth.mode == "session";
                            let pair_completed_flag = Arc::new(AtomicBool::new(pair_completed));
                            let session_id = new_id("msess")
                                .unwrap_or_else(|_| format!("msess-{}", now_ms()));

                            if let Ok(mut map) = active_sessions.lock() {
                                if let Some(prev) = map.insert(
                                    hello.phone_id.clone(),
                                    ActivePhoneSession {
                                        session_id: session_id.clone(),
                                        sink: sink.clone(),
                                        cipher: Arc::clone(&cipher),
                                        revoked: Arc::clone(&revoked_flag),
                                        pair_completed: Arc::clone(&pair_completed_flag),
                                    },
                                ) {
                                    prev.revoked.store(true, Ordering::Release);
                                    prev.sink.send_close(1000, "Replaced by newer connection");
                                }
                            }

                            if auth.mode == "session" {
                                let now = now_ms();
                                if let Ok(conn) = db.lock_conn() {
                                    let _ = conn.execute(
                                        "UPDATE paired_phones
                                         SET last_seen_at = ?1, last_route_kind = ?2, last_endpoint = ?3,
                                             os_version = CASE WHEN ?4 <> '' THEN ?4 ELSE os_version END,
                                             app_version = CASE WHEN ?5 <> '' THEN ?5 ELSE app_version END
                                         WHERE phone_id = ?6 AND status = 'paired'",
                                        params![
                                            now,
                                            hello.route_kind,
                                            remote_addr,
                                            hello.os_version,
                                            hello.app_version,
                                            hello.phone_id,
                                        ],
                                    );
                                }
                                let _ = db.log_mobile_activity(
                                    "session_reconnected",
                                    Some(&hello.phone_id),
                                    &hello.display_name,
                                    &hello.route_kind,
                                    &remote_addr,
                                    "reconnected",
                                    "Paired phone reconnected over zero-knowledge E2EE Relay.",
                                );
                            }
                            if let Some(cb) = on_change.as_ref() {
                                cb();
                            }

                            conns.insert(
                                conn_id,
                                RelayedConnState::Active(Box::new(RelayedActiveSession {
                                    session_id,
                                    hello,
                                    auth,
                                    pair_completed,
                                    pair_completed_flag,
                                    revoked_flag,
                                    cipher,
                                    sink,
                                    remote_addr,
                                })),
                            );
                        }
                        RelayedConnState::Active(active) => {
                            let RelayedActiveSession {
                                session_id,
                                hello,
                                sink,
                                remote_addr,
                                ..
                            } = *active;
                            let _ = db.log_mobile_activity(
                                "plaintext_rejected",
                                Some(&hello.phone_id),
                                &hello.display_name,
                                &hello.route_kind,
                                &remote_addr,
                                "denied",
                                "Rejected unencrypted text frame on active relayed E2EE session.",
                            );
                            sink.send_close(1002, "E2EE binary frames required");
                            if let Ok(mut map) = active_sessions.lock() {
                                if map
                                    .get(&hello.phone_id)
                                    .is_some_and(|s| s.session_id == session_id)
                                {
                                    map.remove(&hello.phone_id);
                                }
                            }
                            active_connections.fetch_sub(1, Ordering::AcqRel);
                        }
                    }
                }
                "binary" => {
                    let Some(RelayedConnState::Active(active)) = conns.remove(&conn_id) else {
                        continue;
                    };
                    let RelayedActiveSession {
                        session_id,
                        hello,
                        auth,
                        mut pair_completed,
                        pair_completed_flag,
                        revoked_flag,
                        cipher,
                        sink,
                        remote_addr,
                    } = *active;

                    if revoked_flag.load(Ordering::Acquire) {
                        active_connections.fetch_sub(1, Ordering::AcqRel);
                        continue;
                    }

                    let enc_body = match decode_standard_base64(
                        frame.payload_base64.as_deref().unwrap_or(""),
                    ) {
                        Ok(b) => b,
                        Err(_) => {
                            sink.send_close(1002, "Invalid relayed frame encoding");
                            if let Ok(mut map) = active_sessions.lock() {
                                if map
                                    .get(&hello.phone_id)
                                    .is_some_and(|s| s.session_id == session_id)
                                {
                                    map.remove(&hello.phone_id);
                                }
                            }
                            active_connections.fetch_sub(1, Ordering::AcqRel);
                            continue;
                        }
                    };

                    let plaintext = {
                        let Ok(mut c) = cipher.lock() else {
                            active_connections.fetch_sub(1, Ordering::AcqRel);
                            continue;
                        };
                        match c.decrypt_frame_body(&enc_body) {
                            Ok(pt) => pt,
                            Err(err) => {
                                let _ = db.log_mobile_activity(
                                    "frame_rejected",
                                    Some(&hello.phone_id),
                                    &hello.display_name,
                                    &hello.route_kind,
                                    &remote_addr,
                                    "denied",
                                    &err,
                                );
                                sink.send_close(1002, "Encrypted frame error");
                                if let Ok(mut map) = active_sessions.lock() {
                                    if map
                                        .get(&hello.phone_id)
                                        .is_some_and(|s| s.session_id == session_id)
                                    {
                                        map.remove(&hello.phone_id);
                                    }
                                }
                                active_connections.fetch_sub(1, Ordering::AcqRel);
                                continue;
                            }
                        }
                    };

                    let local_port = shared_bound_port.load(Ordering::Acquire);
                    let (response_json, push_events) =
                        match serde_json::from_slice::<MobileRpcRequest>(&plaintext) {
                            Ok(req) if req.kind == "rpc_request" => dispatch_encrypted_rpc(
                                &req,
                                &hello,
                                &auth,
                                &mut pair_completed,
                                &remote_addr,
                                local_port,
                                &db,
                                &workspace,
                                &broker,
                                &secrets,
                                &active_sessions,
                                &chat_bridge,
                                &browser_manager,
                                &remote_browsers,
                                &idempotency_cache,
                                on_change.as_ref(),
                            ),
                            _ => (
                                json!({
                                    "kind": "rpc_response",
                                    "id": "",
                                    "ok": false,
                                    "error": { "code": "invalid_request", "message": "Malformed encrypted RPC envelope." }
                                }),
                                Vec::new(),
                            ),
                        };

                    let mut keep_alive = true;
                    if let Ok(resp_bytes) = serde_json::to_vec(&response_json) {
                        if !send_encrypted_frame(&cipher, &sink, &resp_bytes) {
                            keep_alive = false;
                        }
                    }
                    if pair_completed && !pair_completed_flag.load(Ordering::Acquire) {
                        pair_completed_flag.store(true, Ordering::Release);
                    }
                    if keep_alive {
                        for (event_name, event_payload) in push_events {
                            let envelope = json!({
                                "kind": "event",
                                "event": event_name,
                                "payload": event_payload,
                            });
                            if let Ok(ev_bytes) = serde_json::to_vec(&envelope) {
                                if !send_encrypted_frame(&cipher, &sink, &ev_bytes) {
                                    keep_alive = false;
                                    break;
                                }
                            }
                        }
                    }

                    if keep_alive && !revoked_flag.load(Ordering::Acquire) {
                        conns.insert(
                            conn_id,
                            RelayedConnState::Active(Box::new(RelayedActiveSession {
                                session_id,
                                hello,
                                auth,
                                pair_completed,
                                pair_completed_flag,
                                revoked_flag,
                                cipher,
                                sink,
                                remote_addr,
                            })),
                        );
                    } else {
                        if let Ok(mut map) = active_sessions.lock() {
                            if map
                                .get(&hello.phone_id)
                                .is_some_and(|s| s.session_id == session_id)
                            {
                                map.remove(&hello.phone_id);
                            }
                        }
                        active_connections.fetch_sub(1, Ordering::AcqRel);
                    }
                }
                "close" => {
                    if let Some(state) = conns.remove(&conn_id) {
                        active_connections.fetch_sub(1, Ordering::AcqRel);
                        if let RelayedConnState::Active(active) = state {
                            let RelayedActiveSession {
                                session_id,
                                hello,
                                pair_completed,
                                revoked_flag,
                                remote_addr,
                                ..
                            } = *active;
                            let was_revoked = revoked_flag.load(Ordering::Acquire);
                            let mut removed_current = false;
                            if let Ok(mut map) = active_sessions.lock() {
                                if map
                                    .get(&hello.phone_id)
                                    .is_some_and(|s| s.session_id == session_id)
                                {
                                    map.remove(&hello.phone_id);
                                    removed_current = true;
                                }
                            }
                            if removed_current || was_revoked {
                                release_phone_remote_browsers(
                                    &remote_browsers,
                                    &browser_manager,
                                    &hello.phone_id,
                                );
                            }
                            if !was_revoked && pair_completed {
                                let _ = db.log_mobile_activity(
                                    "session_disconnected",
                                    Some(&hello.phone_id),
                                    &hello.display_name,
                                    &hello.route_kind,
                                    &remote_addr,
                                    "disconnected",
                                    "Phone disconnected cleanly from Relay.",
                                );
                            }
                            if let Some(cb) = on_change.as_ref() {
                                cb();
                            }
                        }
                    }
                }
                _ => {}
            }
        }
    }

    // Cleanup any remaining relayed sessions on stop.
    for (_, state) in conns.drain() {
        active_connections.fetch_sub(1, Ordering::AcqRel);
        if let RelayedConnState::Active(active) = state {
            let RelayedActiveSession {
                session_id, hello, ..
            } = *active;
            if let Ok(mut map) = active_sessions.lock() {
                if map
                    .get(&hello.phone_id)
                    .is_some_and(|s| s.session_id == session_id)
                {
                    map.remove(&hello.phone_id);
                }
            }
            release_phone_remote_browsers(&remote_browsers, &browser_manager, &hello.phone_id);
        }
    }
}

fn safe_connected_app_json(app: &ConnectedApp) -> JsonValue {
    // Strictly omit `config_json` so OAuth tokens, Composio keys, and MCP headers NEVER leave desktop.
    json!({
        "id": app.id,
        "kind": app.kind,
        "slug": app.slug,
        "name": app.name,
        "category": app.category,
        "iconKey": app.icon_key,
        "status": app.status,
        "toolCount": app.tools.len(),
        "lastTestedAt": app.last_tested_at,
        "lastError": app.last_error,
    })
}

fn safe_minion_detail_json(m: &Minion) -> JsonValue {
    json!({
        "id": m.id,
        "name": m.name,
        "roleId": m.role_id,
        "characterId": m.character_id,
        "paletteId": m.palette_id,
        "pinned": m.pinned_at.is_some(),
        "permissionLevel": m.permission_level,
        "modelSelectionMode": m.model_selection_mode.as_str(),
        "providerId": m.provider_id,
        "providerAccountId": m.provider_account_id,
        "modelId": m.model_id,
        "assignedComputerId": m.assigned_computer_id,
        "computerAssignmentMode": m.computer_assignment_mode,
        "createdAt": m.created_at,
        "updatedAt": m.updated_at,
    })
}

fn safe_provider_accounts_json(db: &Database) -> Vec<JsonValue> {
    db.list_provider_accounts(None)
        .unwrap_or_default()
        .into_iter()
        .map(|a| {
            json!({
                "id": a.id,
                "providerId": a.provider_id,
                "name": a.name,
                "enabled": a.enabled,
                "isDefault": a.profile_kind == "system",
                "autoEligible": a.auto_eligible,
            })
        })
        .collect()
}

fn safe_computers_options_json(db: &Database, secrets: &SecretStore) -> Vec<JsonValue> {
    let mut out = Vec::new();
    let local_name = db
        .ensure_local_device_identity(secrets)
        .map(|l| l.display_name)
        .unwrap_or_else(|_| "Host PC".into());
    out.push(json!({
        "id": "local",
        "name": local_name,
        "platform": current_platform_str(),
        "isLocal": true,
    }));
    if let Ok(peers) = db.list_paired_computers_raw() {
        for p in peers {
            if p.status == "paired" {
                out.push(json!({
                    "id": p.device_id,
                    "name": p.display_name,
                    "platform": p.platform,
                    "isLocal": false,
                }));
            }
        }
    }
    out
}

#[allow(clippy::too_many_arguments)]
fn dispatch_encrypted_rpc(
    req: &MobileRpcRequest,
    hello: &MobileClientHello,
    auth: &VerifiedHandshakeAuth,
    pair_completed: &mut bool,
    remote_addr: &str,
    local_bound_port: u16,
    db: &Database,
    workspace: &WorkspaceRoot,
    broker: &ApprovalBroker,
    secrets: &SecretStore,
    active_sessions: &Arc<Mutex<HashMap<String, ActivePhoneSession>>>,
    chat_bridge: &Mutex<Option<MobileChatBridge>>,
    browser_manager: &Arc<Mutex<Option<Arc<BrowserManager>>>>,
    remote_browsers: &Arc<Mutex<RemoteBrowserRegistry>>,
    idempotency_cache: &Mutex<HashMap<String, JsonValue>>,
    on_change: Option<&Arc<dyn Fn() + Send + Sync>>,
) -> (JsonValue, Vec<(String, JsonValue)>) {
    let ok = |result: JsonValue| -> (JsonValue, Vec<(String, JsonValue)>) {
        (
            json!({
                "kind": "rpc_response",
                "id": req.id,
                "ok": true,
                "result": result,
            }),
            Vec::new(),
        )
    };
    let ok_with_events = |result: JsonValue,
                          events: Vec<(String, JsonValue)>|
     -> (JsonValue, Vec<(String, JsonValue)>) {
        (
            json!({
                "kind": "rpc_response",
                "id": req.id,
                "ok": true,
                "result": result,
            }),
            events,
        )
    };
    let err = |code: &str, msg: &str| -> (JsonValue, Vec<(String, JsonValue)>) {
        (
            json!({
                "kind": "rpc_response",
                "id": req.id,
                "ok": false,
                "error": { "code": code, "message": msg },
            }),
            Vec::new(),
        )
    };
    let require_full_control = |method_name: &str| -> Option<(JsonValue, Vec<(String, JsonValue)>)> {
        if auth.scope == "full_control" {
            return None;
        }
        let _ = db.log_mobile_activity(
            "scope_denied",
            Some(&hello.phone_id),
            &hello.display_name,
            &hello.route_kind,
            remote_addr,
            "denied",
            &format!("Blocked {method_name} for read-only paired phone."),
        );
        Some(err(
            "scope_denied",
            "This phone is paired in Read only mode. Re-pair with Full control to send messages or confirm actions.",
        ))
    };

    // Enforce that pairing sessions MUST call `pair.complete` before other RPCs.
    if !*pair_completed && req.method != "pair.complete" {
        return err(
            "pairing_incomplete",
            "Complete pairing via pair.complete before calling workspace RPCs.",
        );
    }

    match req.method.as_str() {
        "pair.complete" => {
            if auth.mode != "pair" {
                return err("invalid_state", "pair.complete is only valid during initial pairing.");
            }
            if *pair_completed {
                return err("already_paired", "Pairing has already completed for this session.");
            }
            let Ok(local) = db.ensure_local_device_identity(secrets) else {
                return err("internal_error", "Host identity unavailable.");
            };
            let Ok(device_token) = generate_random_token() else {
                return err("internal_error", "Failed to generate device token.");
            };
            let token_hash = sha256_hex(device_token.as_bytes());
            let device_fp = format_device_fingerprint(&sha256_bytes(
                format!("mbots-phone|{}|{}", hello.phone_id, hello.platform).as_bytes(),
            ));
            let now = now_ms();
            let clean_name: String = if hello.display_name.trim().is_empty() {
                if hello.platform == "ios" {
                    "iPhone".into()
                } else {
                    "Android Phone".into()
                }
            } else {
                hello.display_name.trim().chars().take(64).collect()
            };

            if let Err(e) = secrets.set(&phone_token_secret_key(&hello.phone_id), &device_token) {
                return err("internal_error", &e);
            }
            {
                let Ok(conn) = db.lock_conn() else {
                    return err("internal_error", "Database lock failed.");
                };
                if let Err(e) = conn.execute(
                    "INSERT INTO paired_phones
                     (phone_id, display_name, platform, os_version, app_version,
                      device_fingerprint, scope, last_route_kind, last_endpoint,
                      auth_token_hash, status, paired_at, last_seen_at, revoked_at, revoked_reason)
                     VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, 'paired', ?11, ?11, NULL, '')
                     ON CONFLICT(phone_id) DO UPDATE SET
                      display_name = excluded.display_name,
                      platform = excluded.platform,
                      os_version = excluded.os_version,
                      app_version = excluded.app_version,
                      device_fingerprint = excluded.device_fingerprint,
                      scope = excluded.scope,
                      last_route_kind = excluded.last_route_kind,
                      last_endpoint = excluded.last_endpoint,
                      auth_token_hash = excluded.auth_token_hash,
                      status = 'paired',
                      paired_at = excluded.paired_at,
                      last_seen_at = excluded.last_seen_at,
                      revoked_at = NULL,
                      revoked_reason = ''",
                    params![
                        hello.phone_id,
                        clean_name,
                        hello.platform,
                        hello.os_version.chars().take(48).collect::<String>(),
                        hello.app_version.chars().take(32).collect::<String>(),
                        device_fp,
                        auth.scope,
                        hello.route_kind,
                        remote_addr,
                        token_hash,
                        now,
                    ],
                ) {
                    let _ = secrets.delete(&phone_token_secret_key(&hello.phone_id));
                    return err("internal_error", &format!("Failed to persist paired phone: {e}"));
                }
            }

            *pair_completed = true;
            let _ = db.log_mobile_activity(
                "phone_paired",
                Some(&hello.phone_id),
                &clean_name,
                &hello.route_kind,
                remote_addr,
                "allowed",
                &format!(
                    "Paired {} via {} (invite {}).",
                    hello.platform,
                    hello.route_kind,
                    auth.invite_id.as_deref().unwrap_or("-")
                ),
            );
            if let Some(cb) = on_change {
                cb();
            }

            ok(json!({
                "phoneId": hello.phone_id,
                "deviceToken": device_token,
                "scope": auth.scope,
                "hostDeviceId": local.device_id,
                "hostDisplayName": local.display_name,
                "hostFingerprint": local.fingerprint,
                "pairedAt": now,
            }))
        }

        "ping" => {
            let host_id = db
                .ensure_local_device_identity(secrets)
                .map(|l| l.device_id)
                .unwrap_or_default();
            ok(json!({
                "serverTimeMs": now_ms(),
                "hostDeviceId": host_id,
                "routeKind": hello.route_kind,
                "protocol": MOBILE_PROTOCOL_VERSION,
            }))
        }

        "host.identity" => {
            let Ok(local) = db.ensure_local_device_identity(secrets) else {
                return err("internal_error", "Host identity unavailable.");
            };
            let cfg = db.ensure_mobile_gateway_config().unwrap_or(MobileGatewayConfigView {
                enabled: true,
                port: DEFAULT_MOBILE_GATEWAY_PORT,
                active_route_kind: "lan".into(),
                relay_url: String::new(),
                updated_at: now_ms(),
            });
            let remote_cfgs = db.ensure_remote_route_configs().unwrap_or_default();
            let paired_computers_count = db
                .list_paired_computers_raw()
                .map(|list| list.iter().filter(|c| c.status == "paired").count())
                .unwrap_or(0);
            let effective_port = if cfg.port == 0 {
                local_bound_port
            } else {
                cfg.port
            };
            let lan_ip = detect_lan_ipv4();
            let mut available_routes = vec![json!({
                "routeKind": "lan",
                "enabled": true,
                "endpoint": format!("ws://{lan_ip}:{effective_port}/ws/mobile"),
            })];
            for r in &remote_cfgs {
                if r.route_kind == "tailscale" {
                    available_routes.push(json!({
                        "routeKind": "tailscale",
                        "enabled": r.enabled && !r.endpoint_host.trim().is_empty(),
                        "endpoint": if r.endpoint_host.trim().is_empty() {
                            String::new()
                        } else {
                            format!("ws://{}:{effective_port}/ws/mobile", r.endpoint_host.trim())
                        },
                    }));
                } else if r.route_kind == "cloudflare" {
                    available_routes.push(json!({
                        "routeKind": "cloudflare",
                        "enabled": r.enabled && r.access_policy_confirmed && !r.endpoint_host.trim().is_empty(),
                        "endpoint": if r.endpoint_host.trim().is_empty() {
                            String::new()
                        } else {
                            format!("wss://{}/ws/mobile", r.endpoint_host.trim())
                        },
                    }));
                }
            }
            let (relay_enabled, relay_endpoint) =
                match normalize_relay_urls(&cfg.relay_url, &local.device_id) {
                    Ok((_, phone_ws_url)) => (true, phone_ws_url),
                    Err(_) => (false, String::new()),
                };
            available_routes.push(json!({
                "routeKind": "relay",
                "enabled": relay_enabled,
                "endpoint": relay_endpoint,
            }));

            ok(json!({
                "hostDeviceId": local.device_id,
                "hostDisplayName": local.display_name,
                "hostPlatform": current_platform_str(),
                "hostFingerprint": local.fingerprint,
                "role": local.role,
                "activeRouteKind": cfg.active_route_kind,
                "availableRoutes": available_routes,
                "pairedComputersCount": paired_computers_count,
                "museNamespaceVersion": MUSE_MOBILE_NAMESPACE_VERSION,
                "museRpcMethods": MUSE_MOBILE_RPC_METHODS,
                "museEvents": MUSE_MOBILE_EVENTS,
            }))
        }

        "workspace.summary" => {
            // Strictly safe summary: ZERO provider API keys, ZERO OAuth secrets, ZERO browser cookies!
            let Ok(local) = db.ensure_local_device_identity(secrets) else {
                return err("internal_error", "Host identity unavailable.");
            };
            let minions = db.list_minions().unwrap_or_default();
            let channels_count = db.list_channels().map(|c| c.len()).unwrap_or(0);
            let pending_approvals_count = db
                .list_pending_approvals()
                .map(|a| a.into_iter().filter(|x| x.status == "pending").count())
                .unwrap_or(0);
            let paired_computers_count = db
                .list_paired_computers_raw()
                .map(|list| list.iter().filter(|c| c.status == "paired").count())
                .unwrap_or(0);

            let safe_minions: Vec<JsonValue> = minions
                .iter()
                .map(|m| {
                    json!({
                        "id": m.id,
                        "name": m.name,
                        "roleId": m.role_id,
                        "characterId": m.character_id,
                        "paletteId": m.palette_id,
                        "pinned": m.pinned_at.is_some(),
                        "permissionLevel": m.permission_level,
                        "assignedComputerId": m.assigned_computer_id,
                        "computerAssignmentMode": m.computer_assignment_mode,
                    })
                })
                .collect();

            ok(json!({
                "hostDeviceId": local.device_id,
                "hostDisplayName": local.display_name,
                "generatedAt": now_ms(),
                "minions": safe_minions,
                "channelsCount": channels_count,
                "pendingApprovalsCount": pending_approvals_count,
                "pairedComputersCount": paired_computers_count,
                "museNamespaceVersion": MUSE_MOBILE_NAMESPACE_VERSION,
                "museRpcMethods": MUSE_MOBILE_RPC_METHODS,
                "museEvents": MUSE_MOBILE_EVENTS,
            }))
        }

        // ---- Bucket M.03: Team Chat & Group Channels E2EE RPCs (`chat.*` & `channels.*`) ----

        "chat.threads.list" => {
            let Some(minion_id) = req
                .params
                .get("minionId")
                .and_then(JsonValue::as_str)
                .map(str::trim)
                .filter(|s| !s.is_empty())
            else {
                return err("invalid_request", "minionId is required.");
            };
            match db.list_threads(minion_id) {
                Ok(mut threads) => {
                    if threads.is_empty() {
                        if let Ok(main_thread) = db.create_thread(minion_id, "Main") {
                            threads.push(main_thread);
                        }
                    }
                    ok(json!({ "minionId": minion_id, "threads": threads }))
                }
                Err(e) => err("internal_error", &e),
            }
        }

        "chat.threads.create" => {
            if let Some(denied) = require_full_control("chat.threads.create") {
                return denied;
            }
            let Some(minion_id) = req
                .params
                .get("minionId")
                .and_then(JsonValue::as_str)
                .map(str::trim)
                .filter(|s| !s.is_empty())
            else {
                return err("invalid_request", "minionId is required.");
            };
            let title = req
                .params
                .get("title")
                .and_then(JsonValue::as_str)
                .map(str::trim)
                .filter(|s| !s.is_empty())
                .unwrap_or("New conversation");
            match db.create_thread(minion_id, title) {
                Ok(thread) => ok(json!({ "thread": thread })),
                Err(e) => err("invalid_request", &e),
            }
        }

        "chat.messages.list" => {
            let Some(thread_id) = req
                .params
                .get("threadId")
                .and_then(JsonValue::as_str)
                .map(str::trim)
                .filter(|s| !s.is_empty())
            else {
                return err("invalid_request", "threadId is required.");
            };
            let limit = req
                .params
                .get("limit")
                .and_then(JsonValue::as_u64)
                .map(|n| (n as usize).clamp(1, 100))
                .unwrap_or(50);
            let before_id = req
                .params
                .get("beforeId")
                .and_then(JsonValue::as_str)
                .map(str::trim)
                .filter(|s| !s.is_empty());
            match db.list_messages(thread_id, limit, before_id) {
                Ok(page) => ok(json!(page)),
                Err(e) => err("internal_error", &e),
            }
        }

        "chat.send" => {
            if let Some(denied) = require_full_control("chat.send") {
                return denied;
            }
            let Some(thread_id) = req
                .params
                .get("threadId")
                .and_then(JsonValue::as_str)
                .map(str::trim)
                .filter(|s| !s.is_empty())
            else {
                return err("invalid_request", "threadId is required.");
            };
            let raw_content = req
                .params
                .get("content")
                .and_then(JsonValue::as_str)
                .map(str::trim)
                .unwrap_or("");
            let client_msg_id = req
                .params
                .get("clientMessageId")
                .and_then(JsonValue::as_str)
                .map(str::trim)
                .filter(|s| !s.is_empty());

            if let Some(cid) = client_msg_id {
                let key = format!("{}:chat.send:{cid}", hello.phone_id);
                if let Ok(guard) = idempotency_cache.lock() {
                    if let Some(cached) = guard.get(&key) {
                        let mut dup = cached.clone();
                        if let Some(obj) = dup.as_object_mut() {
                            obj.insert("deduplicated".into(), json!(true));
                        }
                        return ok(dup);
                    }
                }
            }

            let thread_rec = match db.get_thread(thread_id) {
                Ok(t) => t,
                Err(e) => return err("invalid_request", &e),
            };
            let minion_folder = db
                .get_minion(&thread_rec.minion_id)
                .map(|m| m.folder)
                .unwrap_or_else(|_| thread_rec.minion_id.clone());
            let attach_notes = match save_mobile_attachments(
                workspace,
                &minion_folder,
                req.params.get("attachments"),
            ) {
                Ok(n) => n,
                Err(e) => return err("invalid_request", &e),
            };
            let final_content = match (raw_content.is_empty(), attach_notes.is_empty()) {
                (true, true) => return err("invalid_request", "Message content is required."),
                (true, false) => attach_notes,
                (false, true) => raw_content.to_string(),
                (false, false) => format!("{raw_content}\n\n{attach_notes}"),
            };

            let send_fn = chat_bridge
                .lock()
                .ok()
                .and_then(|g| g.as_ref().map(|b| Arc::clone(&b.send_chat)));
            let Some(send_fn) = send_fn else {
                return err(
                    "invalid_state",
                    "Desktop chat engine is not ready yet. Reopen M Bots Desktop and try again.",
                );
            };
            match send_fn(thread_id.to_string(), final_content) {
                Ok(ack) => {
                    if let Some(cid) = client_msg_id {
                        let key = format!("{}:chat.send:{cid}", hello.phone_id);
                        if let Ok(mut guard) = idempotency_cache.lock() {
                            if guard.len() >= MAX_IDEMPOTENCY_ENTRIES {
                                guard.clear();
                            }
                            guard.insert(key, ack.clone());
                        }
                    }
                    let _ = db.log_mobile_activity(
                        "chat_send",
                        Some(&hello.phone_id),
                        &hello.display_name,
                        &hello.route_kind,
                        remote_addr,
                        "allowed",
                        "Sent 1-on-1 bot chat message from phone.",
                    );
                    if let Some(cb) = on_change {
                        cb();
                    }
                    ok(ack)
                }
                Err(e) => err("invalid_request", &e),
            }
        }

        "chat.stop" => {
            if let Some(denied) = require_full_control("chat.stop") {
                return denied;
            }
            let Some(thread_id) = req
                .params
                .get("threadId")
                .and_then(JsonValue::as_str)
                .map(str::trim)
                .filter(|s| !s.is_empty())
            else {
                return err("invalid_request", "threadId is required.");
            };
            let stop_fn = chat_bridge
                .lock()
                .ok()
                .and_then(|g| g.as_ref().map(|b| Arc::clone(&b.stop_chat)));
            let stopped = stop_fn
                .and_then(|f| f(thread_id.to_string()).ok())
                .unwrap_or(false);
            ok(json!({ "stopped": stopped, "threadId": thread_id }))
        }

        "channels.list" => {
            let channels = match db.list_channels() {
                Ok(c) => c,
                Err(e) => return err("internal_error", &e),
            };
            let minions = db.list_minions().unwrap_or_default();
            let enriched: Vec<JsonValue> = channels
                .into_iter()
                .map(|ch| {
                    let members: Vec<JsonValue> = ch
                        .member_ids
                        .iter()
                        .filter_map(|mid| minions.iter().find(|m| &m.id == mid))
                        .map(|m| {
                            json!({
                                "id": m.id,
                                "name": m.name,
                                "roleId": m.role_id,
                                "characterId": m.character_id,
                                "paletteId": m.palette_id,
                            })
                        })
                        .collect();
                    json!({
                        "id": ch.id,
                        "name": ch.name,
                        "description": ch.description,
                        "memberIds": ch.member_ids,
                        "members": members,
                        "lastMessagePreview": ch.last_message_preview,
                        "lastMessageAt": ch.last_message_at,
                        "createdAt": ch.created_at,
                        "updatedAt": ch.updated_at,
                    })
                })
                .collect();
            ok(json!({ "channels": enriched }))
        }

        "channels.messages.list" => {
            let Some(channel_id) = req
                .params
                .get("channelId")
                .and_then(JsonValue::as_str)
                .map(str::trim)
                .filter(|s| !s.is_empty())
            else {
                return err("invalid_request", "channelId is required.");
            };
            let limit = req
                .params
                .get("limit")
                .and_then(JsonValue::as_u64)
                .map(|n| (n as usize).clamp(1, 100))
                .unwrap_or(50);
            let before_id = req
                .params
                .get("beforeId")
                .and_then(JsonValue::as_str)
                .map(str::trim)
                .filter(|s| !s.is_empty());
            match db.list_channel_messages(channel_id, limit, before_id) {
                Ok(page) => ok(json!(page)),
                Err(e) => err("internal_error", &e),
            }
        }

        "channels.send" => {
            if let Some(denied) = require_full_control("channels.send") {
                return denied;
            }
            let Some(channel_id) = req
                .params
                .get("channelId")
                .and_then(JsonValue::as_str)
                .map(str::trim)
                .filter(|s| !s.is_empty())
            else {
                return err("invalid_request", "channelId is required.");
            };
            let raw_content = req
                .params
                .get("content")
                .and_then(JsonValue::as_str)
                .map(str::trim)
                .unwrap_or("");
            let client_msg_id = req
                .params
                .get("clientMessageId")
                .and_then(JsonValue::as_str)
                .map(str::trim)
                .filter(|s| !s.is_empty());

            if let Some(cid) = client_msg_id {
                let key = format!("{}:channels.send:{cid}", hello.phone_id);
                if let Ok(guard) = idempotency_cache.lock() {
                    if let Some(cached) = guard.get(&key) {
                        let mut dup = cached.clone();
                        if let Some(obj) = dup.as_object_mut() {
                            obj.insert("deduplicated".into(), json!(true));
                        }
                        return ok(dup);
                    }
                }
            }

            let attach_notes = match save_mobile_attachments(
                workspace,
                &format!("_channel_{channel_id}"),
                req.params.get("attachments"),
            ) {
                Ok(n) => n,
                Err(e) => return err("invalid_request", &e),
            };
            let final_content = match (raw_content.is_empty(), attach_notes.is_empty()) {
                (true, true) => return err("invalid_request", "Message content is required."),
                (true, false) => attach_notes,
                (false, true) => raw_content.to_string(),
                (false, false) => format!("{raw_content}\n\n{attach_notes}"),
            };

            let send_fn = chat_bridge
                .lock()
                .ok()
                .and_then(|g| g.as_ref().map(|b| Arc::clone(&b.send_channel)));
            let Some(send_fn) = send_fn else {
                return err(
                    "invalid_state",
                    "Desktop channel engine is not ready yet. Reopen M Bots Desktop and try again.",
                );
            };
            match send_fn(channel_id.to_string(), final_content) {
                Ok(ack) => {
                    if let Some(cid) = client_msg_id {
                        let key = format!("{}:channels.send:{cid}", hello.phone_id);
                        if let Ok(mut guard) = idempotency_cache.lock() {
                            if guard.len() >= MAX_IDEMPOTENCY_ENTRIES {
                                guard.clear();
                            }
                            guard.insert(key, ack.clone());
                        }
                    }
                    let _ = db.log_mobile_activity(
                        "channel_send",
                        Some(&hello.phone_id),
                        &hello.display_name,
                        &hello.route_kind,
                        remote_addr,
                        "allowed",
                        "Sent Group Channel message from phone.",
                    );
                    if let Some(cb) = on_change {
                        cb();
                    }
                    ok(ack)
                }
                Err(e) => err("invalid_request", &e),
            }
        }

        "channels.stop" => {
            if let Some(denied) = require_full_control("channels.stop") {
                return denied;
            }
            let Some(channel_id) = req
                .params
                .get("channelId")
                .and_then(JsonValue::as_str)
                .map(str::trim)
                .filter(|s| !s.is_empty())
            else {
                return err("invalid_request", "channelId is required.");
            };
            let stop_fn = chat_bridge
                .lock()
                .ok()
                .and_then(|g| g.as_ref().map(|b| Arc::clone(&b.stop_channel)));
            let stopped = stop_fn
                .and_then(|f| f(channel_id.to_string()).ok())
                .unwrap_or(false);
            ok(json!({ "stopped": stopped, "channelId": channel_id }))
        }

        // ---- Bucket MU.05: M Muse Companion API (`muse-v1` over `mbots-mobile-v1`) ----
        // Strictly ZERO provider keys, OAuth tokens, browser cookies, Telegram/WhatsApp tokens,
        // or Voice cloud keys are ever returned across any `muse.*` endpoint.

        "muse.overview" => match muse::get_muse_overview(db) {
            Ok(overview) => ok(json!({
                "namespace": MUSE_MOBILE_NAMESPACE_VERSION,
                "scope": auth.scope,
                "overview": overview,
            })),
            Err(e) => err("internal_error", &e),
        },

        "muse.threads.list" => match muse::get_muse_overview(db) {
            Ok(overview) => ok(json!({
                "threads": overview.threads,
            })),
            Err(e) => err("internal_error", &e),
        },

        "muse.messages.list" => {
            let Some(thread_id) = req
                .params
                .get("threadId")
                .and_then(JsonValue::as_str)
                .map(str::trim)
                .filter(|s| !s.is_empty())
            else {
                return err("invalid_request", "threadId is required.");
            };
            match muse::get_muse_messages(db, thread_id) {
                Ok(messages) => ok(json!({
                    "threadId": thread_id,
                    "messages": messages,
                })),
                Err(e) => err("internal_error", &e),
            }
        }

        "muse.tasks.list" => {
            let limit = req
                .params
                .get("limit")
                .and_then(JsonValue::as_u64)
                .map(|n| (n as usize).clamp(1, 50))
                .unwrap_or(25);
            match muse::get_muse_overview(db) {
                Ok(mut overview) => {
                    overview.recent_tasks.truncate(limit);
                    ok(json!({ "tasks": overview.recent_tasks }))
                }
                Err(e) => err("internal_error", &e),
            }
        }

        "muse.spaces.list" => match muse_spaces::list_muse_spaces(db) {
            Ok(spaces) => ok(json!({ "spaces": spaces })),
            Err(e) => err("internal_error", &e),
        },

        "muse.spaces.toggle_pin" => {
            if let Some(denied) = require_full_control("muse.spaces.toggle_pin") {
                return denied;
            }
            let Some(space_id) = req
                .params
                .get("spaceId")
                .and_then(JsonValue::as_str)
                .map(str::trim)
                .filter(|s| !s.is_empty())
            else {
                return err("invalid_request", "spaceId is required.");
            };
            match muse_spaces::toggle_muse_space_pin(db, space_id) {
                Ok(space) => {
                    if let Some(cb) = on_change {
                        cb();
                    }
                    ok(json!({ "space": space }))
                }
                Err(e) => err("invalid_request", &e),
            }
        }

        "muse.spaces.delete" => {
            if let Some(denied) = require_full_control("muse.spaces.delete") {
                return denied;
            }
            let Some(space_id) = req
                .params
                .get("spaceId")
                .and_then(JsonValue::as_str)
                .map(str::trim)
                .filter(|s| !s.is_empty())
            else {
                return err("invalid_request", "spaceId is required.");
            };
            match muse_spaces::delete_muse_space(db, space_id) {
                Ok(()) => {
                    if let Some(cb) = on_change {
                        cb();
                    }
                    ok(json!({ "deleted": true, "spaceId": space_id }))
                }
                Err(e) => err("invalid_request", &e),
            }
        }

        // ---- Bucket M.05: Hire / Create Bots, Bot Management & Connected Apps (#4) ----

        "roles.list" => match db.list_roles() {
            Ok(roles) => ok(json!({
                "roles": roles,
                "accounts": safe_provider_accounts_json(db),
                "computers": safe_computers_options_json(db, secrets),
            })),
            Err(e) => err("internal_error", &e),
        },

        "roles.create" => {
            if let Some(denied) = require_full_control("roles.create") {
                return denied;
            }
            let name = req
                .params
                .get("name")
                .and_then(JsonValue::as_str)
                .unwrap_or("");
            let purpose = req
                .params
                .get("purpose")
                .and_then(JsonValue::as_str)
                .unwrap_or("");
            let instructions = req
                .params
                .get("instructions")
                .and_then(JsonValue::as_str)
                .unwrap_or("");
            let tone = req
                .params
                .get("tone")
                .and_then(JsonValue::as_str)
                .unwrap_or("neutral");
            match db.create_role(name, purpose, instructions, tone) {
                Ok(role) => {
                    if let Some(cb) = on_change {
                        cb();
                    }
                    ok(json!({ "role": role }))
                }
                Err(e) => err("invalid_request", &e),
            }
        }

        "minions.create" => {
            if let Some(denied) = require_full_control("minions.create") {
                return denied;
            }
            let name = req
                .params
                .get("name")
                .and_then(JsonValue::as_str)
                .unwrap_or("");
            let role_id = req
                .params
                .get("roleId")
                .and_then(JsonValue::as_str)
                .unwrap_or("");
            let character_id = req
                .params
                .get("characterId")
                .and_then(JsonValue::as_str)
                .unwrap_or("bramble");
            let palette_id = req
                .params
                .get("paletteId")
                .and_then(JsonValue::as_str)
                .unwrap_or("sky");
            let instructions = req
                .params
                .get("instructions")
                .and_then(JsonValue::as_str)
                .map(str::trim)
                .filter(|s| !s.is_empty());

            let mut created = match service::create_minion_impl(
                db,
                workspace,
                name,
                role_id,
                character_id,
                palette_id,
                instructions,
            ) {
                Ok(m) => m,
                Err(e) => return err("invalid_request", &e),
            };

            if let Some(perm) = req
                .params
                .get("permissionLevel")
                .and_then(JsonValue::as_str)
                .map(str::trim)
                .filter(|s| !s.is_empty())
            {
                if let Ok(updated) = db.set_minion_permission(&created.id, perm) {
                    created = updated;
                }
            }
            if let Some(mode_str) = req
                .params
                .get("modelSelectionMode")
                .and_then(JsonValue::as_str)
            {
                if let Some(mode) = ModelSelectionMode::parse_str(mode_str) {
                    let acct = req
                        .params
                        .get("providerAccountId")
                        .and_then(JsonValue::as_str);
                    let model = req.params.get("modelId").and_then(JsonValue::as_str);
                    if let Ok(updated) =
                        db.set_minion_primary_choice(&created.id, mode, acct, model, None)
                    {
                        created = updated;
                    }
                }
            }
            if let Some(comp) = req
                .params
                .get("assignedComputerId")
                .and_then(JsonValue::as_str)
            {
                if let Ok(updated) = db.set_minion_assigned_computer(&created.id, Some(comp), None)
                {
                    created = updated;
                }
            }
            if req.params.get("pinned").and_then(JsonValue::as_bool) == Some(true) {
                if let Ok(updated) = db.set_minion_pinned(&created.id, true) {
                    created = updated;
                }
            }

            let _ = db.log_mobile_activity(
                "minion_hired",
                Some(&hello.phone_id),
                &hello.display_name,
                &hello.route_kind,
                remote_addr,
                "allowed",
                &format!("Hired bot '{}' ({}) from mobile.", created.name, created.role_id),
            );
            if let Some(cb) = on_change {
                cb();
            }
            ok(json!({ "minion": safe_minion_detail_json(&created) }))
        }

        "minions.profile.get" => {
            let Some(minion_id) = req
                .params
                .get("minionId")
                .and_then(JsonValue::as_str)
                .map(str::trim)
                .filter(|s| !s.is_empty())
            else {
                return err("invalid_request", "minionId is required.");
            };
            let minion = match db.get_minion(minion_id) {
                Ok(m) => m,
                Err(e) => return err("invalid_request", &e),
            };
            let instructions = service::get_minion_instructions_impl(db, workspace, minion_id)
                .map(|i| i.content)
                .unwrap_or_default();
            let memory = service::get_minion_memory_impl(db, workspace, minion_id)
                .unwrap_or_default();
            let run_log = service::get_minion_run_log_impl(db, workspace, minion_id)
                .unwrap_or_default();
            let roles = db.list_roles().unwrap_or_default();
            let apps: Vec<JsonValue> = db
                .list_connected_apps()
                .unwrap_or_default()
                .iter()
                .map(safe_connected_app_json)
                .collect();
            let app_permissions = db
                .list_minion_app_permissions(minion_id)
                .unwrap_or_default();
            ok(json!({
                "minion": safe_minion_detail_json(&minion),
                "instructions": instructions,
                "memory": memory,
                "runLog": run_log,
                "roles": roles,
                "accounts": safe_provider_accounts_json(db),
                "computers": safe_computers_options_json(db, secrets),
                "apps": apps,
                "appPermissions": app_permissions,
            }))
        }

        "minions.update" => {
            if let Some(denied) = require_full_control("minions.update") {
                return denied;
            }
            let Some(minion_id) = req
                .params
                .get("minionId")
                .and_then(JsonValue::as_str)
                .map(str::trim)
                .filter(|s| !s.is_empty())
            else {
                return err("invalid_request", "minionId is required.");
            };
            let mut current = match db.get_minion(minion_id) {
                Ok(m) => m,
                Err(e) => return err("invalid_request", &e),
            };

            let next_name = req
                .params
                .get("name")
                .and_then(JsonValue::as_str)
                .unwrap_or(&current.name);
            let next_role = req
                .params
                .get("roleId")
                .and_then(JsonValue::as_str)
                .unwrap_or(&current.role_id);
            let next_char = req
                .params
                .get("characterId")
                .and_then(JsonValue::as_str)
                .unwrap_or(&current.character_id);
            let next_pal = req
                .params
                .get("paletteId")
                .and_then(JsonValue::as_str)
                .unwrap_or(&current.palette_id);

            if next_name != current.name
                || next_role != current.role_id
                || next_char != current.character_id
                || next_pal != current.palette_id
            {
                current = match service::update_minion_impl(
                    db, workspace, minion_id, next_name, next_role, next_char, next_pal,
                ) {
                    Ok(m) => m,
                    Err(e) => return err("invalid_request", &e),
                };
            }

            if let Some(perm) = req
                .params
                .get("permissionLevel")
                .and_then(JsonValue::as_str)
                .map(str::trim)
                .filter(|s| !s.is_empty())
            {
                current = match db.set_minion_permission(minion_id, perm) {
                    Ok(m) => m,
                    Err(e) => return err("invalid_request", &e),
                };
            }
            if let Some(pin_val) = req.params.get("pinned").and_then(JsonValue::as_bool) {
                current = match db.set_minion_pinned(minion_id, pin_val) {
                    Ok(m) => m,
                    Err(e) => return err("invalid_request", &e),
                };
            }
            if let Some(mode_str) = req
                .params
                .get("modelSelectionMode")
                .and_then(JsonValue::as_str)
            {
                if let Some(mode) = ModelSelectionMode::parse_str(mode_str) {
                    let acct = req
                        .params
                        .get("providerAccountId")
                        .and_then(JsonValue::as_str);
                    let model = req.params.get("modelId").and_then(JsonValue::as_str);
                    current = match db.set_minion_primary_choice(
                        minion_id, mode, acct, model, None,
                    ) {
                        Ok(m) => m,
                        Err(e) => return err("invalid_request", &e),
                    };
                }
            }
            if let Some(comp) = req
                .params
                .get("assignedComputerId")
                .and_then(JsonValue::as_str)
            {
                current = match db.set_minion_assigned_computer(minion_id, Some(comp), None) {
                    Ok(m) => m,
                    Err(e) => return err("invalid_request", &e),
                };
            }

            if let Some(cb) = on_change {
                cb();
            }
            ok(json!({ "minion": safe_minion_detail_json(&current) }))
        }

        "minions.instructions.set" => {
            if let Some(denied) = require_full_control("minions.instructions.set") {
                return denied;
            }
            let Some(minion_id) = req
                .params
                .get("minionId")
                .and_then(JsonValue::as_str)
                .map(str::trim)
                .filter(|s| !s.is_empty())
            else {
                return err("invalid_request", "minionId is required.");
            };
            let content = req
                .params
                .get("content")
                .and_then(JsonValue::as_str)
                .unwrap_or("");
            match service::set_minion_instructions_impl(db, workspace, minion_id, content) {
                Ok(()) => {
                    if let Some(cb) = on_change {
                        cb();
                    }
                    ok(json!({ "saved": true, "minionId": minion_id }))
                }
                Err(e) => err("invalid_request", &e),
            }
        }

        "minions.memory.set" => {
            if let Some(denied) = require_full_control("minions.memory.set") {
                return denied;
            }
            let Some(minion_id) = req
                .params
                .get("minionId")
                .and_then(JsonValue::as_str)
                .map(str::trim)
                .filter(|s| !s.is_empty())
            else {
                return err("invalid_request", "minionId is required.");
            };
            let content = req
                .params
                .get("content")
                .and_then(JsonValue::as_str)
                .unwrap_or("");
            match service::set_minion_memory_impl(db, workspace, minion_id, content) {
                Ok(()) => {
                    if let Some(cb) = on_change {
                        cb();
                    }
                    ok(json!({ "saved": true, "minionId": minion_id }))
                }
                Err(e) => err("invalid_request", &e),
            }
        }

        "apps.list" => {
            let apps: Vec<JsonValue> = db
                .list_connected_apps()
                .unwrap_or_default()
                .iter()
                .map(safe_connected_app_json)
                .collect();
            let permissions = db.list_all_minion_app_permissions().unwrap_or_default();
            ok(json!({
                "apps": apps,
                "permissions": permissions,
            }))
        }

        "apps.permission.set" => {
            if let Some(denied) = require_full_control("apps.permission.set") {
                return denied;
            }
            let Some(minion_id) = req
                .params
                .get("minionId")
                .and_then(JsonValue::as_str)
                .map(str::trim)
                .filter(|s| !s.is_empty())
            else {
                return err("invalid_request", "minionId is required.");
            };
            let Some(app_id) = req
                .params
                .get("appId")
                .and_then(JsonValue::as_str)
                .map(str::trim)
                .filter(|s| !s.is_empty())
            else {
                return err("invalid_request", "appId is required.");
            };
            let access_mode = req
                .params
                .get("accessMode")
                .and_then(JsonValue::as_str)
                .map(str::trim)
                .unwrap_or("off");
            match db.set_minion_app_permission(minion_id, app_id, access_mode) {
                Ok(permission) => {
                    let _ = db.log_mobile_activity(
                        "app_permission_changed",
                        Some(&hello.phone_id),
                        &hello.display_name,
                        &hello.route_kind,
                        remote_addr,
                        "allowed",
                        &format!("Set app '{app_id}' access for '{minion_id}' to '{access_mode}'."),
                    );
                    if let Some(cb) = on_change {
                        cb();
                    }
                    ok(json!({
                        "minionId": minion_id,
                        "appId": app_id,
                        "accessMode": access_mode,
                        "permission": permission,
                    }))
                }
                Err(e) => err("invalid_request", &e),
            }
        }

        // ---- Bucket M.06: Usage Dashboard & Mobile CRM (#1) ----

        "usage.dashboard.get" => {
            let range = req
                .params
                .get("range")
                .and_then(JsonValue::as_str)
                .map(str::trim)
                .filter(|s| matches!(*s, "24h" | "7d" | "30d" | "90d"))
                .unwrap_or("7d")
                .to_string();
            let group_by = req
                .params
                .get("groupBy")
                .and_then(JsonValue::as_str)
                .map(str::trim)
                .filter(|s| matches!(*s, "bot" | "model" | "account" | "computer" | "day"))
                .unwrap_or("bot")
                .to_string();
            let query = DashboardQuery {
                range: range.clone(),
                filters: DashboardFilters::default(),
                facet_page: None,
                day: None,
                group_by: Some(group_by.clone()),
                group_offset: Some(0),
                cursor: None,
                page_size: Some(25),
                as_of_ms: None,
            };
            let resolved = match resolve_usage_window(&query, now_ms()) {
                Ok(r) => r,
                Err(e) => return err("invalid_request", &e),
            };
            let dashboard = match db.query_usage_dashboard(&resolved) {
                Ok(d) => d,
                Err(e) => return err("internal_error", &e),
            };
            let budgets = db.list_usage_budgets_now().unwrap_or_default();
            let alerts = db.list_usage_budget_alerts_now().unwrap_or_default();
            ok(json!({
                "range": range,
                "groupBy": group_by,
                "dashboard": dashboard,
                "budgets": budgets,
                "alerts": alerts,
            }))
        }

        "usage.alerts.acknowledge" => {
            if let Some(denied) = require_full_control("usage.alerts.acknowledge") {
                return denied;
            }
            let Some(alert_id) = req
                .params
                .get("alertId")
                .and_then(JsonValue::as_str)
                .map(str::trim)
                .filter(|s| !s.is_empty())
            else {
                return err("invalid_request", "alertId is required.");
            };
            match db.acknowledge_usage_budget_alert(alert_id, now_ms()) {
                Ok(acknowledged) => {
                    if let Some(cb) = on_change {
                        cb();
                    }
                    ok(json!({ "acknowledged": acknowledged, "alertId": alert_id }))
                }
                Err(e) => err("invalid_request", &e),
            }
        }

        "crm.overview.get" => {
            let stages = db.list_crm_stages().unwrap_or_default();
            let deals = db
                .list_crm_deals(&crm::CrmDealQuery {
                    limit: Some(100),
                    ..Default::default()
                })
                .map(|p| p.items)
                .unwrap_or_default();
            let companies = db
                .list_crm_companies(&crm::CrmListQuery {
                    limit: Some(100),
                    ..Default::default()
                })
                .map(|p| p.items)
                .unwrap_or_default();
            let contacts = db
                .list_crm_contacts(&crm::CrmListQuery {
                    limit: Some(100),
                    ..Default::default()
                })
                .map(|p| p.items)
                .unwrap_or_default();
            let followups = db
                .list_crm_followups(&crm_followups::CrmFollowupQuery {
                    include_terminal: Some(true),
                    limit: Some(80),
                    ..Default::default()
                })
                .map(|p| p.items)
                .unwrap_or_default();
            let open_deals: Vec<&crm::CrmDeal> = deals
                .iter()
                .filter(|d| d.stage_outcome == "open" && !d.archived)
                .collect();
            let open_pipeline_minor: i64 = open_deals.iter().map(|d| d.amount_minor).sum();
            let pending_followups_count = followups
                .iter()
                .filter(|f| f.status == "pending_approval" || f.status == "scheduled")
                .count();
            ok(json!({
                "stages": stages,
                "deals": deals,
                "companies": companies,
                "contacts": contacts,
                "followups": followups,
                "summary": {
                    "openDealsCount": open_deals.len(),
                    "openPipelineMinor": open_pipeline_minor,
                    "pendingFollowupsCount": pending_followups_count,
                    "contactsCount": contacts.len(),
                    "companiesCount": companies.len(),
                },
            }))
        }

        "crm.deal.get" => {
            let Some(deal_id) = req
                .params
                .get("dealId")
                .and_then(JsonValue::as_str)
                .map(str::trim)
                .filter(|s| !s.is_empty())
            else {
                return err("invalid_request", "dealId is required.");
            };
            match db.get_crm_deal_detail(deal_id) {
                Ok(detail) => {
                    let followups = db
                        .list_crm_followups(&crm_followups::CrmFollowupQuery {
                            deal_id: Some(deal_id.to_string()),
                            include_terminal: Some(true),
                            limit: Some(40),
                            ..Default::default()
                        })
                        .map(|p| p.items)
                        .unwrap_or_default();
                    ok(json!({
                        "deal": detail.deal,
                        "stage": detail.stage,
                        "company": detail.company,
                        "primaryContact": detail.primary_contact,
                        "activities": detail.activities,
                        "totalActivities": detail.total_activities,
                        "followups": followups,
                    }))
                }
                Err(e) => err("not_found", &e),
            }
        }

        "crm.contact.get" => {
            let Some(contact_id) = req
                .params
                .get("contactId")
                .and_then(JsonValue::as_str)
                .map(str::trim)
                .filter(|s| !s.is_empty())
            else {
                return err("invalid_request", "contactId is required.");
            };
            match db.get_crm_contact_detail(contact_id) {
                Ok(detail) => ok(json!(detail)),
                Err(e) => err("not_found", &e),
            }
        }

        "crm.deal.save" => {
            if let Some(denied) = require_full_control("crm.deal.save") {
                return denied;
            }
            let input: crm::SaveCrmDealInput = match serde_json::from_value(req.params.clone()) {
                Ok(v) => v,
                Err(e) => return err("invalid_request", &format!("Invalid deal payload: {e}")),
            };
            match db.save_crm_deal(&input) {
                Ok(deal) => {
                    let _ = db.log_mobile_activity(
                        "crm_deal_saved",
                        Some(&hello.phone_id),
                        &hello.display_name,
                        &hello.route_kind,
                        remote_addr,
                        "allowed",
                        &format!("Saved CRM deal '{}'", deal.title),
                    );
                    if let Some(cb) = on_change {
                        cb();
                    }
                    ok(json!({ "deal": deal }))
                }
                Err(e) => err("invalid_request", &e),
            }
        }

        "crm.deal.move_stage" => {
            if let Some(denied) = require_full_control("crm.deal.move_stage") {
                return denied;
            }
            let input: crm::MoveCrmDealStageInput = match serde_json::from_value(req.params.clone())
            {
                Ok(v) => v,
                Err(e) => return err("invalid_request", &format!("Invalid stage move: {e}")),
            };
            match db.move_crm_deal_stage(&input) {
                Ok(deal) => {
                    if let Some(cb) = on_change {
                        cb();
                    }
                    ok(json!({ "deal": deal }))
                }
                Err(e) => err("invalid_request", &e),
            }
        }

        "crm.note.add" => {
            if let Some(denied) = require_full_control("crm.note.add") {
                return denied;
            }
            let input: crm::AddCrmNoteInput = match serde_json::from_value(req.params.clone()) {
                Ok(v) => v,
                Err(e) => return err("invalid_request", &format!("Invalid note payload: {e}")),
            };
            match db.add_crm_note(&input) {
                Ok(activity) => {
                    if let Some(cb) = on_change {
                        cb();
                    }
                    ok(json!({ "activity": activity }))
                }
                Err(e) => err("invalid_request", &e),
            }
        }

        "crm.followup.revise" => {
            if let Some(denied) = require_full_control("crm.followup.revise") {
                return denied;
            }
            let Some(followup_id) = req
                .params
                .get("followupId")
                .and_then(JsonValue::as_str)
                .map(str::trim)
                .filter(|s| !s.is_empty())
            else {
                return err("invalid_request", "followupId is required.");
            };
            let existing = match db.get_crm_followup_detail(followup_id) {
                Ok(d) => d.followup,
                Err(e) => return err("not_found", &e),
            };
            let subject = req
                .params
                .get("subject")
                .and_then(JsonValue::as_str)
                .map(str::to_string)
                .unwrap_or_else(|| existing.subject.clone());
            let body = req
                .params
                .get("body")
                .and_then(JsonValue::as_str)
                .map(str::to_string)
                .unwrap_or_else(|| existing.body.clone());
            let due_at = req
                .params
                .get("dueAt")
                .and_then(JsonValue::as_i64)
                .unwrap_or(existing.due_at);
            let attachment_item_ids: Vec<String> = existing
                .attachments
                .iter()
                .map(|a| a.library_item_id.clone())
                .collect();
            let input = crm_followups::SaveCrmFollowupInput {
                id: Some(existing.id),
                deal_id: existing.deal_id,
                company_id: existing.company_id,
                contact_id: existing.contact_id,
                minion_id: existing.minion_id,
                due_at,
                channel_kind: Some(existing.channel_kind),
                app_id: existing.app_id,
                recipient_name: Some(existing.recipient_name),
                recipient_email: existing.recipient_email,
                subject,
                body,
                attachment_item_ids,
                mark_ready_for_review: true,
            };
            match db.save_crm_followup(&input) {
                Ok(detail) => {
                    if let Some(cb) = on_change {
                        cb();
                    }
                    ok(json!(detail))
                }
                Err(e) => err("invalid_request", &e),
            }
        }

        "crm.followup.decide" => {
            if let Some(denied) = require_full_control("crm.followup.decide") {
                return denied;
            }
            let Some(followup_id) = req
                .params
                .get("followupId")
                .and_then(JsonValue::as_str)
                .map(str::trim)
                .filter(|s| !s.is_empty())
            else {
                return err("invalid_request", "followupId is required.");
            };
            let action = req
                .params
                .get("action")
                .and_then(JsonValue::as_str)
                .map(str::trim)
                .unwrap_or("");
            let expected_revision = req
                .params
                .get("expectedDraftRevision")
                .and_then(JsonValue::as_i64);
            let expected_hash = req
                .params
                .get("expectedDraftHash")
                .and_then(JsonValue::as_str)
                .map(str::trim)
                .filter(|s| !s.is_empty())
                .map(str::to_string);
            let note = req
                .params
                .get("note")
                .and_then(JsonValue::as_str)
                .map(str::to_string);

            // Strict version-pinning check on both revision number and SHA-256 hash before approving!
            if matches!(action, "approve" | "approve_and_send") {
                if let Some(exp_rev) = expected_revision {
                    if let Ok(cur) = db.get_crm_followup_detail(followup_id) {
                        if cur.followup.draft_revision != exp_rev {
                            return err(
                                "stale_draft",
                                "Follow-up draft changed since you loaded it. Refresh and inspect the latest version first.",
                            );
                        }
                    }
                }
            }

            let input = crm_followups::DecideCrmFollowupInput {
                followup_id: followup_id.to_string(),
                action: action.to_string(),
                expected_draft_hash: expected_hash,
                note,
            };
            match db.decide_crm_followup(&input) {
                Ok(detail) => {
                    let _ = db.log_mobile_activity(
                        "crm_followup_decided",
                        Some(&hello.phone_id),
                        &hello.display_name,
                        &hello.route_kind,
                        remote_addr,
                        "allowed",
                        &format!("CRM follow-up '{followup_id}' -> '{action}'"),
                    );
                    if let Some(cb) = on_change {
                        cb();
                    }
                    ok(json!(detail))
                }
                Err(e) => {
                    let code = if e.to_ascii_lowercase().contains("changed")
                        || e.to_ascii_lowercase().contains("hash")
                        || e.to_ascii_lowercase().contains("stale")
                    {
                        "stale_draft"
                    } else {
                        "invalid_request"
                    };
                    err(code, &e)
                }
            }
        }

        "crm.followup.stop" => {
            if let Some(denied) = require_full_control("crm.followup.stop") {
                return denied;
            }
            let Some(followup_id) = req
                .params
                .get("followupId")
                .and_then(JsonValue::as_str)
                .map(str::trim)
                .filter(|s| !s.is_empty())
            else {
                return err("invalid_request", "followupId is required.");
            };
            let reason = req
                .params
                .get("reason")
                .and_then(JsonValue::as_str)
                .map(str::trim)
                .filter(|s| !s.is_empty());
            match db.stop_crm_followup(followup_id, reason) {
                Ok(detail) => {
                    if let Some(cb) = on_change {
                        cb();
                    }
                    ok(json!(detail))
                }
                Err(e) => err("invalid_request", &e),
            }
        }

        "muse.heartbeats.list" => {
            let heartbeats = match muse_spaces::list_muse_heartbeats(db) {
                Ok(h) => h,
                Err(e) => return err("internal_error", &e),
            };
            let unread_runs = match muse_spaces::get_muse_heartbeat_runs(db, 25) {
                Ok(r) => r,
                Err(e) => return err("internal_error", &e),
            };
            ok(json!({
                "heartbeats": heartbeats,
                "unreadRuns": unread_runs,
            }))
        }

        // ---- Bucket M.04: Briefing & Unified Approvals Inbox (`briefing.*`, `approvals.*`) ----

        "briefing.get" => {
            let hours_back = req
                .params
                .get("hoursBack")
                .and_then(JsonValue::as_i64)
                .unwrap_or(24)
                .clamp(1, 168);
            match scheduler::build_morning_briefing(db, hours_back) {
                Ok(snapshot) => ok(json!({ "briefing": snapshot })),
                Err(e) => err("internal_error", &e),
            }
        }

        "briefing.acknowledge" => {
            if let Some(denied) = require_full_control("briefing.acknowledge") {
                return denied;
            }
            let run_ids: Option<Vec<String>> = req
                .params
                .get("runIds")
                .and_then(JsonValue::as_array)
                .map(|arr| {
                    arr.iter()
                        .filter_map(JsonValue::as_str)
                        .map(str::to_string)
                        .collect()
                });
            match db.acknowledge_briefing_runs(run_ids.as_deref()) {
                Ok(count) => {
                    if let Some(cb) = on_change {
                        cb();
                    }
                    ok(json!({ "acknowledgedCount": count }))
                }
                Err(e) => err("internal_error", &e),
            }
        }

        "approvals.list" | "muse.approvals.list" => {
            let action_approvals: Vec<_> = db
                .list_pending_approvals()
                .unwrap_or_default()
                .into_iter()
                .filter(|a| a.status == "pending")
                .collect();
            let pending_proposals: Vec<muse::MuseTask> = muse::get_muse_overview(db)
                .map(|ov| {
                    ov.recent_tasks
                        .into_iter()
                        .filter(|t| t.proposal_status.as_deref() == Some("pending"))
                        .collect()
                })
                .unwrap_or_default();
            let high_risk_messenger_locks =
                muse_messengers::list_high_risk_messenger_approvals(db).unwrap_or_default();
            ok(json!({
                "actionApprovals": action_approvals,
                "pendingProposals": pending_proposals,
                "highRiskMessengerLocks": high_risk_messenger_locks,
            }))
        }

        "muse.send" => {
            if let Some(denied) = require_full_control("muse.send") {
                return denied;
            }
            let thread_id = req
                .params
                .get("threadId")
                .and_then(JsonValue::as_str)
                .map(str::trim)
                .filter(|s| !s.is_empty());
            let client_msg_id = req
                .params
                .get("clientMessageId")
                .and_then(JsonValue::as_str)
                .map(str::trim)
                .filter(|s| !s.is_empty());
            if let Some(cid) = client_msg_id {
                let key = format!("{}:muse.send:{cid}", hello.phone_id);
                if let Ok(guard) = idempotency_cache.lock() {
                    if let Some(cached) = guard.get(&key) {
                        let mut dup = cached.clone();
                        if let Some(obj) = dup.as_object_mut() {
                            obj.insert("deduplicated".into(), json!(true));
                        }
                        return ok(dup);
                    }
                }
            }
            let Some(content) = req
                .params
                .get("content")
                .and_then(JsonValue::as_str)
                .map(str::trim)
                .filter(|s| !s.is_empty())
            else {
                return err("invalid_request", "Message content is required.");
            };
            match muse::send_muse_message(db, thread_id, content) {
                Ok(sent) => {
                    let result_val = json!(sent);
                    if let Some(cid) = client_msg_id {
                        let key = format!("{}:muse.send:{cid}", hello.phone_id);
                        if let Ok(mut guard) = idempotency_cache.lock() {
                            if guard.len() >= MAX_IDEMPOTENCY_ENTRIES {
                                guard.clear();
                            }
                            guard.insert(key, result_val.clone());
                        }
                    }
                    let mut events = vec![(
                        "muse.delta".to_string(),
                        json!({
                            "threadId": sent.thread.id,
                            "messageId": sent.assistant_message.id,
                            "delta": sent.assistant_message.content,
                            "done": true,
                            "taskId": sent.assistant_message.task_id,
                        }),
                    )];
                    if let Some(ref task) = sent.task {
                        events.push(("muse.task.updated".to_string(), json!({ "task": task })));
                        if task.proposal_status.as_deref() == Some("pending") {
                            events.push((
                                "muse.approval.requested".to_string(),
                                json!({
                                    "targetKind": "muse_proposal",
                                    "targetId": task.id,
                                    "riskTier": "routine",
                                    "summary": task.title,
                                }),
                            ));
                        }
                    }
                    let _ = db.log_mobile_activity(
                        "muse_send",
                        Some(&hello.phone_id),
                        &hello.display_name,
                        &hello.route_kind,
                        remote_addr,
                        "allowed",
                        &format!("Sent M Muse message ({} mode).", sent.assistant_message.mode),
                    );
                    if let Some(cb) = on_change {
                        cb();
                    }
                    ok_with_events(result_val, events)
                }
                Err(e) => err("invalid_request", &e),
            }
        }

        "muse.tasks.stop" => {
            if let Some(denied) = require_full_control("muse.tasks.stop") {
                return denied;
            }
            let Some(task_id) = req
                .params
                .get("taskId")
                .and_then(JsonValue::as_str)
                .map(str::trim)
                .filter(|s| !s.is_empty())
            else {
                return err("invalid_request", "taskId is required.");
            };
            match muse::stop_muse_task(db, task_id) {
                Ok(task) => {
                    if let Some(cb) = on_change {
                        cb();
                    }
                    let ev = vec![("muse.task.updated".to_string(), json!({ "task": task }))];
                    ok_with_events(json!({ "task": task }), ev)
                }
                Err(e) => err("invalid_request", &e),
            }
        }

        "muse.proposals.resolve" => {
            if let Some(denied) = require_full_control("muse.proposals.resolve") {
                return denied;
            }
            let Some(task_id) = req
                .params
                .get("taskId")
                .and_then(JsonValue::as_str)
                .map(str::trim)
                .filter(|s| !s.is_empty())
            else {
                return err("invalid_request", "taskId is required.");
            };
            let Some(decision) = req
                .params
                .get("decision")
                .and_then(JsonValue::as_str)
                .map(str::trim)
                .filter(|s| !s.is_empty())
            else {
                return err("invalid_request", "decision ('approve' or 'decline') is required.");
            };
            match muse::resolve_muse_proposal(db, workspace, task_id, decision) {
                Ok(res) => {
                    let _ = db.log_mobile_activity(
                        "muse_proposal_resolved",
                        Some(&hello.phone_id),
                        &hello.display_name,
                        &hello.route_kind,
                        remote_addr,
                        "allowed",
                        &res.note,
                    );
                    if let Some(cb) = on_change {
                        cb();
                    }
                    let ev = vec![("muse.task.updated".to_string(), json!({ "task": res.task }))];
                    ok_with_events(json!(res), ev)
                }
                Err(e) => err("invalid_request", &e),
            }
        }

        "muse.spaces.create" => {
            if let Some(denied) = require_full_control("muse.spaces.create") {
                return denied;
            }
            let Some(prompt) = req
                .params
                .get("prompt")
                .and_then(JsonValue::as_str)
                .map(str::trim)
                .filter(|s| !s.is_empty())
            else {
                return err("invalid_request", "prompt is required.");
            };
            match muse_spaces::create_muse_space_from_prompt(db, prompt) {
                Ok(space) => {
                    if let Some(cb) = on_change {
                        cb();
                    }
                    ok(json!({ "space": space }))
                }
                Err(e) => err("invalid_request", &e),
            }
        }

        "muse.spaces.toggle_checklist" => {
            if let Some(denied) = require_full_control("muse.spaces.toggle_checklist") {
                return denied;
            }
            let Some(widget_id) = req
                .params
                .get("widgetId")
                .and_then(JsonValue::as_str)
                .map(str::trim)
                .filter(|s| !s.is_empty())
            else {
                return err("invalid_request", "widgetId is required.");
            };
            let Some(item_id) = req
                .params
                .get("itemId")
                .and_then(JsonValue::as_str)
                .map(str::trim)
                .filter(|s| !s.is_empty())
            else {
                return err("invalid_request", "itemId is required.");
            };
            match muse_spaces::toggle_muse_checklist_item(db, widget_id, item_id) {
                Ok(space) => {
                    if let Some(cb) = on_change {
                        cb();
                    }
                    ok(json!({ "space": space }))
                }
                Err(e) => err("invalid_request", &e),
            }
        }

        "muse.heartbeats.acknowledge" => {
            if let Some(denied) = require_full_control("muse.heartbeats.acknowledge") {
                return denied;
            }
            let Some(run_id) = req
                .params
                .get("runId")
                .and_then(JsonValue::as_str)
                .map(str::trim)
                .filter(|s| !s.is_empty())
            else {
                return err("invalid_request", "runId is required.");
            };
            match muse_spaces::acknowledge_muse_heartbeat_run(db, run_id) {
                Ok(()) => {
                    if let Some(cb) = on_change {
                        cb();
                    }
                    ok(json!({ "acknowledged": true, "runId": run_id }))
                }
                Err(e) => err("invalid_request", &e),
            }
        }

        "approvals.decide" | "muse.approvals.resolve" => {
            if let Some(denied) = require_full_control(&req.method) {
                return denied;
            }
            let target_kind = req
                .params
                .get("targetKind")
                .and_then(JsonValue::as_str)
                .map(str::trim)
                .unwrap_or("");
            let target_id = req
                .params
                .get("targetId")
                .and_then(JsonValue::as_str)
                .map(str::trim)
                .unwrap_or("");
            let decision = req
                .params
                .get("decision")
                .and_then(JsonValue::as_str)
                .map(str::trim)
                .unwrap_or("");
            let note = req
                .params
                .get("note")
                .and_then(JsonValue::as_str)
                .map(str::to_string);

            if target_id.is_empty() || decision.is_empty() {
                return err(
                    "invalid_request",
                    "targetKind, targetId, and decision ('approve' or 'decline') are required.",
                );
            }

            match target_kind {
                "muse_proposal" => match muse::resolve_muse_proposal(db, workspace, target_id, decision) {
                    Ok(res) => {
                        let _ = db.log_mobile_activity(
                            "muse_approval_resolved",
                            Some(&hello.phone_id),
                            &hello.display_name,
                            &hello.route_kind,
                            remote_addr,
                            "allowed",
                            &res.note,
                        );
                        if let Some(cb) = on_change {
                            cb();
                        }
                        let ev = vec![("muse.task.updated".to_string(), json!({ "task": res.task }))];
                        ok_with_events(
                            json!({
                                "targetKind": "muse_proposal",
                                "targetId": target_id,
                                "result": res,
                            }),
                            ev,
                        )
                    }
                    Err(e) => err("invalid_request", &e),
                },
                "messenger_high_risk" => {
                    match muse_messengers::resolve_high_risk_approval_from_trusted_app(
                        db,
                        target_id,
                        decision,
                        &format!("mobile:{}", hello.phone_id),
                    ) {
                        Ok(appr) => {
                            let approved = appr.status == "approved";
                            let mut underlying_result: Option<JsonValue> = None;
                            let mut push_events: Vec<(String, JsonValue)> = Vec::new();

                            // Execute or resolve the real underlying target so approving a high-risk
                            // messenger alert from M Bots Mobile actually releases/declines the action.
                            if appr.target_kind == "muse_proposal" {
                                if let Ok(prop_res) = muse::resolve_muse_proposal(
                                    db,
                                    workspace,
                                    &appr.target_id,
                                    decision,
                                ) {
                                    push_events.push((
                                        "muse.task.updated".to_string(),
                                        json!({ "task": prop_res.task }),
                                    ));
                                    underlying_result = Some(json!(prop_res));
                                }
                            } else if appr.target_kind == "action_approval" {
                                let delivered = broker
                                    .decide(&appr.target_id, approved, note.clone())
                                    .unwrap_or(false);
                                if let Ok(card) = db.get_action_approval(&appr.target_id) {
                                    if !delivered && card.status == "pending" {
                                        let next_status = if approved { "approved" } else { "declined" };
                                        let _ = db.update_action_approval_status(
                                            &appr.target_id,
                                            next_status,
                                            if approved { None } else { note.as_deref() },
                                            None,
                                            true,
                                            !approved,
                                        );
                                    }
                                    if let Ok(updated_card) = db.get_action_approval(&appr.target_id) {
                                        underlying_result = Some(json!(updated_card));
                                    }
                                }
                            }

                            let _ = db.log_mobile_activity(
                                "high_risk_approval_resolved",
                                Some(&hello.phone_id),
                                &hello.display_name,
                                &hello.route_kind,
                                remote_addr,
                                "allowed",
                                &format!("{} high-risk action: {}", appr.status, appr.summary),
                            );
                            if let Some(cb) = on_change {
                                cb();
                            }
                            let mut res_body = json!({
                                "targetKind": "messenger_high_risk",
                                "targetId": appr.id,
                                "approval": appr,
                            });
                            if let Some(u) = underlying_result {
                                res_body["result"] = u;
                            }
                            if push_events.is_empty() {
                                ok(res_body)
                            } else {
                                ok_with_events(res_body, push_events)
                            }
                        }
                        Err(e) => err("invalid_request", &e),
                    }
                }
                "action_approval" => {
                    let approved = matches!(
                        decision.to_ascii_lowercase().as_str(),
                        "approve" | "approved"
                    );
                    let delivered = match broker.decide(target_id, approved, note.clone()) {
                        Ok(d) => d,
                        Err(e) => return err("invalid_request", &e),
                    };
                    match db.get_action_approval(target_id) {
                        Ok(mut card) => {
                            if !delivered && card.status == "pending" {
                                let next_status = if approved { "approved" } else { "declined" };
                                let _ = db.update_action_approval_status(
                                    target_id,
                                    next_status,
                                    if approved { None } else { note.as_deref() },
                                    Some(if approved {
                                        "Approved from M Bots Mobile."
                                    } else {
                                        "Declined from M Bots Mobile."
                                    }),
                                    true,
                                    true,
                                );
                                if let Ok(updated) = db.get_action_approval(target_id) {
                                    card = updated;
                                }
                            }
                            let _ = db.log_mobile_activity(
                                "action_approval_resolved",
                                Some(&hello.phone_id),
                                &hello.display_name,
                                &hello.route_kind,
                                remote_addr,
                                "allowed",
                                &format!("Action approval {}: {}", card.status, card.action_title),
                            );
                            if let Some(cb) = on_change {
                                cb();
                            }
                            let ev = vec![(
                                "approval.resolved".to_string(),
                                json!({
                                    "kind": "resolved",
                                    "targetKind": "action_approval",
                                    "targetId": card.id,
                                    "status": card.status,
                                    "approval": card,
                                }),
                            )];
                            ok_with_events(
                                json!({
                                    "targetKind": "action_approval",
                                    "targetId": card.id,
                                    "approval": card,
                                }),
                                ev,
                            )
                        }
                        Err(e) => err("invalid_request", &e),
                    }
                }
                _ => err(
                    "invalid_request",
                    "targetKind must be 'muse_proposal', 'action_approval', or 'messenger_high_risk'.",
                ),
            }
        }

        // ---- Bucket M.08: Pure-Rust CDP Remote Browser Live View (#11) ----

        "browser.status" => {
            let Some(minion_id) = req
                .params
                .get("minionId")
                .and_then(JsonValue::as_str)
                .map(str::trim)
                .filter(|s| !s.is_empty())
            else {
                return err("invalid_request", "minionId is required.");
            };
            if db.get_minion(minion_id).is_err() {
                return err("not_found", "Bot not found.");
            }
            let bm_opt = browser_manager.lock().ok().and_then(|g| g.clone());
            let status_json = {
                let Ok(reg) = remote_browsers.lock() else {
                    return err("internal_error", "Remote browser state unavailable.");
                };
                build_remote_browser_status_json(minion_id, bm_opt.as_ref(), reg.entries.get(minion_id))
            };
            ok(json!({ "status": status_json }))
        }

        "browser.open" => {
            if let Some(denied) = require_full_control("browser.open") {
                return denied;
            }
            let Some(minion_id) = req
                .params
                .get("minionId")
                .and_then(JsonValue::as_str)
                .map(str::trim)
                .filter(|s| !s.is_empty())
            else {
                return err("invalid_request", "minionId is required.");
            };
            if db.get_minion(minion_id).is_err() {
                return err("not_found", "Bot not found.");
            }
            let raw_start_url = req
                .params
                .get("startUrl")
                .and_then(JsonValue::as_str)
                .map(str::trim)
                .filter(|s| !s.is_empty());
            let validated_url = match raw_start_url {
                Some(u) => match validate_owner_start_url(u) {
                    Ok(clean) => Some(clean),
                    Err(e) => return err("invalid_url", &e),
                },
                None => None,
            };

            let bm_opt = browser_manager.lock().ok().and_then(|g| g.clone());
            if let Some(bm) = bm_opt {
                let custom_path = db.get_setting("custom_browser_path").ok().flatten();
                let headless = req
                    .params
                    .get("headless")
                    .and_then(JsonValue::as_bool)
                    .unwrap_or(false);
                if let Err(e) = bm.open_for_owner(
                    minion_id,
                    validated_url.as_deref(),
                    custom_path.as_deref(),
                    headless,
                ) {
                    return err("browser_error", &e);
                }

                let sessions_cb = Arc::clone(active_sessions);
                let rb_cb = Arc::clone(remote_browsers);
                let initial_frame = match bm.start_remote_screencast(
                    minion_id,
                    Arc::new(move |frame| {
                        let seq = {
                            if let Ok(mut reg) = rb_cb.lock() {
                                let entry = reg.entries.entry(frame.minion_id.clone()).or_default();
                                if entry.streaming_phones.is_empty() {
                                    return;
                                }
                                entry.frame_seq += 1;
                                entry.frame_seq
                            } else {
                                return;
                            }
                        };
                        broadcast_event_to_sessions(
                            &sessions_cb,
                            "browser.frame",
                            json!({
                                "minionId": frame.minion_id,
                                "seq": seq,
                                "mimeType": frame.mime_type,
                                "dataBase64": frame.data_base64,
                                "viewportWidth": frame.viewport_width,
                                "viewportHeight": frame.viewport_height,
                                "currentUrl": frame.current_url,
                                "currentTitle": frame.current_title,
                                "capturedAt": frame.captured_at,
                            }),
                        );
                    }),
                ) {
                    Ok(f) => f,
                    Err(e) => return err("browser_error", &e),
                };

                let (status_json, seq) = {
                    let Ok(mut reg) = remote_browsers.lock() else {
                        return err("internal_error", "Remote browser state unavailable.");
                    };
                    let entry = reg.entries.entry(minion_id.to_string()).or_default();
                    entry.streaming_phones.insert(hello.phone_id.clone());
                    entry.frame_seq += 1;
                    let s = entry.frame_seq;
                    let st = build_remote_browser_status_json(minion_id, Some(&bm), Some(entry));
                    (st, s)
                };
                let frame_json = json!({
                    "minionId": initial_frame.minion_id,
                    "seq": seq,
                    "mimeType": initial_frame.mime_type,
                    "dataBase64": initial_frame.data_base64,
                    "viewportWidth": initial_frame.viewport_width,
                    "viewportHeight": initial_frame.viewport_height,
                    "currentUrl": initial_frame.current_url,
                    "currentTitle": initial_frame.current_title,
                    "capturedAt": initial_frame.captured_at,
                });
                let _ = db.log_mobile_activity(
                    "browser_open",
                    Some(&hello.phone_id),
                    &hello.display_name,
                    &hello.route_kind,
                    remote_addr,
                    "allowed",
                    &format!("Opened Remote Browser Live View for bot {minion_id}."),
                );
                ok_with_events(
                    json!({ "status": status_json.clone(), "frame": frame_json.clone() }),
                    vec![
                        ("browser.status".into(), status_json),
                        ("browser.frame".into(), frame_json),
                    ],
                )
            } else {
                // Deterministic pure-Rust mock remote browser for headless harness & unit tests.
                let (status_json, frame_json) = {
                    let Ok(mut reg) = remote_browsers.lock() else {
                        return err("internal_error", "Remote browser state unavailable.");
                    };
                    let entry = reg.entries.entry(minion_id.to_string()).or_default();
                    if entry.mock.is_none() {
                        entry.mock = Some(MockRemoteBrowserSession::new(validated_url.as_deref()));
                    } else if let Some(url) = validated_url {
                        if let Some(m) = entry.mock.as_mut() {
                            m.navigate(url);
                        }
                    }
                    entry.streaming_phones.insert(hello.phone_id.clone());
                    entry.frame_seq += 1;
                    let controlled = entry.control_owner_phone_id.is_some();
                    let mock = entry.mock.as_ref().unwrap();
                    let f = json!({
                        "minionId": minion_id,
                        "seq": entry.frame_seq,
                        "mimeType": "image/png",
                        "dataBase64": mock.render_frame_base64(controlled),
                        "viewportWidth": MOCK_BROWSER_WIDTH,
                        "viewportHeight": MOCK_BROWSER_HEIGHT,
                        "currentUrl": mock.current_url(),
                        "currentTitle": mock.current_title(),
                        "capturedAt": now_ms(),
                    });
                    let st = build_remote_browser_status_json(minion_id, None, Some(entry));
                    (st, f)
                };
                let _ = db.log_mobile_activity(
                    "browser_open",
                    Some(&hello.phone_id),
                    &hello.display_name,
                    &hello.route_kind,
                    remote_addr,
                    "allowed",
                    &format!("Opened Remote Browser Live View for bot {minion_id}."),
                );
                ok_with_events(
                    json!({ "status": status_json.clone(), "frame": frame_json.clone() }),
                    vec![
                        ("browser.status".into(), status_json),
                        ("browser.frame".into(), frame_json),
                    ],
                )
            }
        }

        "browser.control" => {
            if let Some(denied) = require_full_control("browser.control") {
                return denied;
            }
            let Some(minion_id) = req
                .params
                .get("minionId")
                .and_then(JsonValue::as_str)
                .map(str::trim)
                .filter(|s| !s.is_empty())
            else {
                return err("invalid_request", "minionId is required.");
            };
            let action = req
                .params
                .get("action")
                .and_then(JsonValue::as_str)
                .unwrap_or("")
                .trim()
                .to_ascii_lowercase();
            if action != "take" && action != "release" {
                return err("invalid_request", "action must be 'take' or 'release'.");
            }
            let bm_opt = browser_manager.lock().ok().and_then(|g| g.clone());
            let (status_json, frame_opt) = {
                let Ok(mut reg) = remote_browsers.lock() else {
                    return err("internal_error", "Remote browser state unavailable.");
                };
                let entry = reg.entries.entry(minion_id.to_string()).or_default();
                if action == "take" {
                    if let Some(existing) = entry.control_owner_phone_id.as_deref() {
                        if existing != hello.phone_id {
                            return err(
                                "control_locked",
                                "Another paired phone currently has control of this browser.",
                            );
                        }
                    }
                    entry.control_owner_phone_id = Some(hello.phone_id.clone());
                    entry.streaming_phones.insert(hello.phone_id.clone());
                } else if entry.control_owner_phone_id.as_deref() == Some(&hello.phone_id) {
                    entry.control_owner_phone_id = None;
                }
                let f = if bm_opt.is_none() {
                    if let Some(mock) = entry.mock.as_ref() {
                        entry.frame_seq += 1;
                        Some(json!({
                            "minionId": minion_id,
                            "seq": entry.frame_seq,
                            "mimeType": "image/png",
                            "dataBase64": mock.render_frame_base64(entry.control_owner_phone_id.is_some()),
                            "viewportWidth": MOCK_BROWSER_WIDTH,
                            "viewportHeight": MOCK_BROWSER_HEIGHT,
                            "currentUrl": mock.current_url(),
                            "currentTitle": mock.current_title(),
                            "capturedAt": now_ms(),
                        }))
                    } else {
                        None
                    }
                } else {
                    None
                };
                let st = build_remote_browser_status_json(minion_id, bm_opt.as_ref(), Some(entry));
                (st, f)
            };
            let _ = db.log_mobile_activity(
                "browser_control",
                Some(&hello.phone_id),
                &hello.display_name,
                &hello.route_kind,
                remote_addr,
                "allowed",
                &format!("Remote browser control {action} for bot {minion_id}."),
            );
            let mut events = vec![("browser.status".into(), status_json.clone())];
            if let Some(ref f) = frame_opt {
                events.push(("browser.frame".into(), f.clone()));
            }
            ok_with_events(json!({ "status": status_json, "frame": frame_opt }), events)
        }

        "browser.input" => {
            if let Some(denied) = require_full_control("browser.input") {
                return denied;
            }
            let Some(minion_id) = req
                .params
                .get("minionId")
                .and_then(JsonValue::as_str)
                .map(str::trim)
                .filter(|s| !s.is_empty())
            else {
                return err("invalid_request", "minionId is required.");
            };
            let action = req
                .params
                .get("action")
                .and_then(JsonValue::as_str)
                .unwrap_or("")
                .trim()
                .to_ascii_lowercase();

            // Enforce active control lock (`Take Control` required before interactive input!).
            {
                let Ok(reg) = remote_browsers.lock() else {
                    return err("internal_error", "Remote browser state unavailable.");
                };
                let holds_control = reg
                    .entries
                    .get(minion_id)
                    .and_then(|e| e.control_owner_phone_id.as_deref())
                    == Some(hello.phone_id.as_str());
                if !holds_control {
                    return err(
                        "control_required",
                        "Tap Take Control before interacting with this remote browser.",
                    );
                }
            }

            let bm_opt = browser_manager.lock().ok().and_then(|g| g.clone());
            if let Some(bm) = bm_opt {
                let nav_res = match action.as_str() {
                    "tap" => {
                        let x = req.params.get("xNorm").and_then(JsonValue::as_f64).unwrap_or(0.5);
                        let y = req.params.get("yNorm").and_then(JsonValue::as_f64).unwrap_or(0.5);
                        bm.remote_tap(minion_id, x, y)
                    }
                    "scroll" => {
                        let x = req.params.get("xNorm").and_then(JsonValue::as_f64).unwrap_or(0.5);
                        let y = req.params.get("yNorm").and_then(JsonValue::as_f64).unwrap_or(0.5);
                        let dx = req.params.get("deltaX").and_then(JsonValue::as_f64).unwrap_or(0.0);
                        let dy = req.params.get("deltaY").and_then(JsonValue::as_f64).unwrap_or(360.0);
                        bm.remote_scroll(minion_id, x, y, dx, dy)
                    }
                    "type" => {
                        let text = req.params.get("text").and_then(JsonValue::as_str).unwrap_or("");
                        bm.remote_insert_text(minion_id, text)
                    }
                    "key" => {
                        let key = req.params.get("key").and_then(JsonValue::as_str).unwrap_or("");
                        bm.remote_press_key(minion_id, key)
                    }
                    "navigate" => {
                        let url = req.params.get("url").and_then(JsonValue::as_str).unwrap_or("");
                        bm.remote_navigate_url(minion_id, url)
                    }
                    "back" | "forward" | "reload" => bm.remote_history(minion_id, &action),
                    _ => return err("invalid_request", "Unsupported browser input action."),
                };
                if let Err(e) = nav_res {
                    return err("browser_error", &e);
                }
                let frame_opt = bm.capture_remote_jpeg_frame(minion_id).ok();
                let (status_json, frame_json) = {
                    let Ok(mut reg) = remote_browsers.lock() else {
                        return err("internal_error", "Remote browser state unavailable.");
                    };
                    let entry = reg.entries.entry(minion_id.to_string()).or_default();
                    let f = frame_opt.map(|fr| {
                        entry.frame_seq += 1;
                        json!({
                            "minionId": fr.minion_id,
                            "seq": entry.frame_seq,
                            "mimeType": fr.mime_type,
                            "dataBase64": fr.data_base64,
                            "viewportWidth": fr.viewport_width,
                            "viewportHeight": fr.viewport_height,
                            "currentUrl": fr.current_url,
                            "currentTitle": fr.current_title,
                            "capturedAt": fr.captured_at,
                        })
                    });
                    let st = build_remote_browser_status_json(minion_id, Some(&bm), Some(entry));
                    (st, f)
                };
                // Privacy invariant (D-M5): NEVER log typed text/passwords to mobile_activity_log!
                let mut events = vec![("browser.status".into(), status_json.clone())];
                if let Some(ref f) = frame_json {
                    events.push(("browser.frame".into(), f.clone()));
                }
                ok_with_events(json!({ "status": status_json, "frame": frame_json }), events)
            } else {
                // Deterministic mock browser input handler (validates URLs with the exact same desktop validator!).
                let nav_url_validated = if action == "navigate" {
                    let raw = req.params.get("url").and_then(JsonValue::as_str).unwrap_or("");
                    match validate_owner_start_url(raw) {
                        Ok(clean) => Some(clean),
                        Err(e) => return err("invalid_url", &e),
                    }
                } else {
                    None
                };

                let (status_json, frame_json) = {
                    let Ok(mut reg) = remote_browsers.lock() else {
                        return err("internal_error", "Remote browser state unavailable.");
                    };
                    let entry = reg.entries.entry(minion_id.to_string()).or_default();
                    let Some(mock) = entry.mock.as_mut() else {
                        return err("browser_closed", "Remote browser is not open.");
                    };
                    match action.as_str() {
                        "tap" => {
                            let x = req.params.get("xNorm").and_then(JsonValue::as_f64).unwrap_or(0.5).clamp(0.0, 1.0);
                            let y = req.params.get("yNorm").and_then(JsonValue::as_f64).unwrap_or(0.5).clamp(0.0, 1.0);
                            mock.tap_count += 1;
                            mock.last_tap_x = x;
                            mock.last_tap_y = y;
                            // Interactive CTA hit region (yNorm ~ 0.42..0.60, xNorm ~ 0.10..0.90)
                            if (0.10..=0.90).contains(&x) && (0.42..=0.60).contains(&y) {
                                mock.cta_confirmed = !mock.cta_confirmed;
                            }
                        }
                        "scroll" => {
                            let dy = req.params.get("deltaY").and_then(JsonValue::as_f64).unwrap_or(240.0);
                            mock.scroll_y = (mock.scroll_y + (dy.round() as i32)).clamp(0, 4000);
                        }
                        "type" => {
                            let text = req.params.get("text").and_then(JsonValue::as_str).unwrap_or("");
                            if text.is_empty() {
                                return err("invalid_request", "Enter text to send to the browser.");
                            }
                            mock.typed_text.push_str(&text.chars().take(256).collect::<String>());
                            if mock.typed_text.len() > 256 {
                                mock.typed_text.truncate(256);
                            }
                        }
                        "key" => {
                            let key = req.params.get("key").and_then(JsonValue::as_str).unwrap_or("");
                            match key {
                                "Backspace" => {
                                    mock.typed_text.pop();
                                }
                                "Escape" => {
                                    mock.typed_text.clear();
                                }
                                "Enter" | "Tab" | "Space" | "ArrowUp" | "ArrowDown" | "ArrowLeft"
                                | "ArrowRight" | "PageUp" | "PageDown" => {
                                    if key == "Space" {
                                        mock.typed_text.push(' ');
                                    }
                                }
                                _ => return err("invalid_request", "Unsupported browser key."),
                            }
                        }
                        "navigate" => {
                            if let Some(clean) = nav_url_validated {
                                mock.navigate(clean);
                            }
                        }
                        "back" => {
                            if mock.history_index > 0 {
                                mock.history_index -= 1;
                            }
                        }
                        "forward" => {
                            if mock.history_index + 1 < mock.history.len() {
                                mock.history_index += 1;
                            }
                        }
                        "reload" => {}
                        _ => return err("invalid_request", "Unsupported browser input action."),
                    }
                    entry.frame_seq += 1;
                    let controlled = entry.control_owner_phone_id.is_some();
                    let mock_ref = entry.mock.as_ref().unwrap();
                    let f = json!({
                        "minionId": minion_id,
                        "seq": entry.frame_seq,
                        "mimeType": "image/png",
                        "dataBase64": mock_ref.render_frame_base64(controlled),
                        "viewportWidth": MOCK_BROWSER_WIDTH,
                        "viewportHeight": MOCK_BROWSER_HEIGHT,
                        "currentUrl": mock_ref.current_url(),
                        "currentTitle": mock_ref.current_title(),
                        "capturedAt": now_ms(),
                    });
                    let st = build_remote_browser_status_json(minion_id, None, Some(entry));
                    (st, f)
                };
                ok_with_events(
                    json!({ "status": status_json.clone(), "frame": frame_json.clone() }),
                    vec![
                        ("browser.status".into(), status_json),
                        ("browser.frame".into(), frame_json),
                    ],
                )
            }
        }

        "browser.stop_stream" => {
            let Some(minion_id) = req
                .params
                .get("minionId")
                .and_then(JsonValue::as_str)
                .map(str::trim)
                .filter(|s| !s.is_empty())
            else {
                return err("invalid_request", "minionId is required.");
            };
            let bm_opt = browser_manager.lock().ok().and_then(|g| g.clone());
            let mut should_stop_cdp = false;
            let status_json = {
                let Ok(mut reg) = remote_browsers.lock() else {
                    return err("internal_error", "Remote browser state unavailable.");
                };
                if let Some(entry) = reg.entries.get_mut(minion_id) {
                    if entry.control_owner_phone_id.as_deref() == Some(hello.phone_id.as_str()) {
                        entry.control_owner_phone_id = None;
                    }
                    entry.streaming_phones.remove(&hello.phone_id);
                    if entry.streaming_phones.is_empty() {
                        should_stop_cdp = true;
                    }
                }
                build_remote_browser_status_json(minion_id, bm_opt.as_ref(), reg.entries.get(minion_id))
            };
            if should_stop_cdp {
                if let Some(bm) = bm_opt {
                    bm.stop_remote_screencast(minion_id);
                }
            }
            ok_with_events(
                json!({ "status": status_json.clone() }),
                vec![("browser.status".into(), status_json)],
            )
        }

        "browser.close" => {
            if let Some(denied) = require_full_control("browser.close") {
                return denied;
            }
            let Some(minion_id) = req
                .params
                .get("minionId")
                .and_then(JsonValue::as_str)
                .map(str::trim)
                .filter(|s| !s.is_empty())
            else {
                return err("invalid_request", "minionId is required.");
            };
            let bm_opt = browser_manager.lock().ok().and_then(|g| g.clone());
            if let Some(ref bm) = bm_opt {
                bm.stop_remote_screencast(minion_id);
                let _ = bm.close_minion_browser(minion_id);
            }
            let status_json = {
                let Ok(mut reg) = remote_browsers.lock() else {
                    return err("internal_error", "Remote browser state unavailable.");
                };
                if let Some(entry) = reg.entries.get_mut(minion_id) {
                    entry.control_owner_phone_id = None;
                    entry.streaming_phones.clear();
                    entry.mock = None;
                }
                build_remote_browser_status_json(minion_id, bm_opt.as_ref(), reg.entries.get(minion_id))
            };
            let _ = db.log_mobile_activity(
                "browser_close",
                Some(&hello.phone_id),
                &hello.display_name,
                &hello.route_kind,
                remote_addr,
                "allowed",
                &format!("Closed Remote Browser for bot {minion_id}."),
            );
            ok_with_events(
                json!({ "status": status_json.clone() }),
                vec![("browser.status".into(), status_json)],
            )
        }

        _ => {
            let _ = &req.params;
            err(
                "method_not_found",
                &format!("Unknown or unsupported mobile RPC method: {}", req.method),
            )
        }
    }
}

fn send_handshake_error(stream: &mut TcpStream, code: &str, message: &str) {
    let payload = MobileHandshakeError {
        msg_type: "handshake_error".into(),
        code: code.into(),
        message: message.into(),
    };
    if let Ok(bytes) = serde_json::to_vec(&payload) {
        let _ = write_ws_frame(stream, 0x1, &bytes, false);
    }
    let _ = write_ws_close_frame(stream, 1008, message);
}

// ---- Minimal Zero-Dependency HTTP/1.1 & RFC 6455 WebSocket Framing ----

fn read_http_request(
    reader: &mut BufReader<TcpStream>,
) -> Result<(String, String, HashMap<String, String>), String> {
    let mut raw = Vec::new();
    while !raw.ends_with(b"\r\n\r\n") {
        if raw.len() >= MAX_HTTP_HEADER_BYTES {
            return Err("HTTP header exceeded limit.".into());
        }
        let chunk = reader
            .fill_buf()
            .map_err(|e| format!("Failed reading HTTP request: {e}"))?;
        if chunk.is_empty() {
            return Err("Client closed connection before HTTP request completed.".into());
        }
        raw.push(chunk[0]);
        reader.consume(1);
    }
    let text = std::str::from_utf8(&raw).map_err(|_| "Invalid UTF-8 HTTP request.")?;
    let mut lines = text.split("\r\n");
    let req_line = lines.next().ok_or("Empty HTTP request.")?;
    let mut parts = req_line.split_whitespace();
    let method = parts.next().ok_or("Missing HTTP method.")?.to_string();
    let path = parts.next().ok_or("Missing HTTP path.")?.to_string();
    let _version = parts.next().ok_or("Missing HTTP version.")?;

    let mut headers = HashMap::new();
    for line in lines.take_while(|l| !l.is_empty()) {
        if let Some((k, v)) = line.split_once(':') {
            headers.insert(k.trim().to_ascii_lowercase(), v.trim().to_string());
        }
    }
    Ok((method, path, headers))
}

fn write_http_response(
    stream: &mut TcpStream,
    status: &str,
    content_type: &str,
    body: &str,
) -> Result<(), String> {
    let resp = format!(
        "HTTP/1.1 {status}\r\n\
         Content-Type: {content_type}\r\n\
         Content-Length: {}\r\n\
         Cache-Control: no-store\r\n\
         Connection: close\r\n\r\n\
         {body}",
        body.len()
    );
    stream
        .write_all(resp.as_bytes())
        .and_then(|_| stream.flush())
        .map_err(|e| format!("Failed to write HTTP response: {e}"))
}

fn read_ws_frame(
    reader: &mut BufReader<TcpStream>,
    require_masked: bool,
) -> Result<Option<(u8, Vec<u8>)>, String> {
    let mut assembled = Vec::new();
    let mut initial_opcode: Option<u8> = None;

    loop {
        let mut hdr = [0u8; 2];
        // Read first byte carefully so poll timeouts return Ok(None) cleanly at frame boundaries.
        loop {
            match reader.read(&mut hdr[..1]) {
                Ok(0) => return Err("WebSocket closed.".into()),
                Ok(_) => break,
                Err(e) if e.kind() == std::io::ErrorKind::Interrupted => continue,
                Err(e)
                    if (e.kind() == std::io::ErrorKind::TimedOut
                        || e.kind() == std::io::ErrorKind::WouldBlock)
                        && initial_opcode.is_none() =>
                {
                    return Ok(None);
                }
                Err(e) => return Err(format!("WebSocket read error: {e}")),
            }
        }
        reader
            .read_exact(&mut hdr[1..])
            .map_err(|e| format!("WebSocket header read error: {e}"))?;

        let fin = (hdr[0] & 0x80) != 0;
        let rsv = hdr[0] & 0x70;
        let opcode = hdr[0] & 0x0f;
        let masked = (hdr[1] & 0x80) != 0;
        let len_code = (hdr[1] & 0x7f) as u64;

        if rsv != 0 {
            return Err("Unsupported WebSocket reserved bits.".into());
        }
        if require_masked && !masked {
            return Err("Client WebSocket frames must be masked per RFC 6455.".into());
        }

        let payload_len: usize = if len_code <= 125 {
            len_code as usize
        } else if len_code == 126 {
            let mut ext = [0u8; 2];
            reader
                .read_exact(&mut ext)
                .map_err(|e| format!("Failed reading 16-bit frame length: {e}"))?;
            u16::from_be_bytes(ext) as usize
        } else {
            let mut ext = [0u8; 8];
            reader
                .read_exact(&mut ext)
                .map_err(|e| format!("Failed reading 64-bit frame length: {e}"))?;
            let v = u64::from_be_bytes(ext);
            if v > MAX_WS_PAYLOAD_BYTES as u64 {
                return Err("WebSocket frame exceeds maximum size.".into());
            }
            v as usize
        };

        if assembled.len().saturating_add(payload_len) > MAX_WS_PAYLOAD_BYTES {
            return Err("Assembled WebSocket message exceeds maximum size.".into());
        }

        let mask_key = if masked {
            let mut mk = [0u8; 4];
            reader
                .read_exact(&mut mk)
                .map_err(|e| format!("Failed reading WebSocket mask key: {e}"))?;
            Some(mk)
        } else {
            None
        };

        let mut payload = vec![0u8; payload_len];
        if payload_len > 0 {
            reader
                .read_exact(&mut payload)
                .map_err(|e| format!("Failed reading WebSocket payload: {e}"))?;
            if let Some(mk) = mask_key {
                for (i, b) in payload.iter_mut().enumerate() {
                    *b ^= mk[i & 3];
                }
            }
        }

        // Control frames (Close/Ping/Pong) cannot be fragmented and return immediately.
        if opcode >= 0x8 {
            return Ok(Some((opcode, payload)));
        }

        if opcode != 0 {
            if initial_opcode.is_some() {
                return Err("Unexpected non-continuation WebSocket frame.".into());
            }
            initial_opcode = Some(opcode);
        } else if initial_opcode.is_none() {
            return Err("Unexpected WebSocket continuation frame.".into());
        }

        assembled.extend_from_slice(&payload);
        if fin {
            return Ok(Some((initial_opcode.unwrap_or(0x2), assembled)));
        }
    }
}

fn write_ws_frame(
    stream: &mut TcpStream,
    opcode: u8,
    payload: &[u8],
    mask: bool,
) -> Result<(), String> {
    let mut frame = Vec::with_capacity(14 + payload.len());
    frame.push(0x80 | (opcode & 0x0f));
    let mask_bit = if mask { 0x80u8 } else { 0x00u8 };
    if payload.len() <= 125 {
        frame.push(mask_bit | (payload.len() as u8));
    } else if payload.len() <= u16::MAX as usize {
        frame.push(mask_bit | 126);
        frame.extend_from_slice(&(payload.len() as u16).to_be_bytes());
    } else {
        frame.push(mask_bit | 127);
        frame.extend_from_slice(&(payload.len() as u64).to_be_bytes());
    }
    if mask {
        let mut mk = [0u8; 4];
        fill_os_random(&mut mk)?;
        frame.extend_from_slice(&mk);
        for (i, &b) in payload.iter().enumerate() {
            frame.push(b ^ mk[i & 3]);
        }
    } else {
        frame.extend_from_slice(payload);
    }
    stream
        .write_all(&frame)
        .and_then(|_| stream.flush())
        .map_err(|e| format!("Failed writing WebSocket frame: {e}"))
}

fn write_ws_close_frame(stream: &mut TcpStream, code: u16, reason: &str) -> Result<(), String> {
    let mut payload = Vec::with_capacity(2 + reason.len().min(120));
    payload.extend_from_slice(&code.to_be_bytes());
    payload.extend_from_slice(reason.as_bytes().iter().take(120).copied().collect::<Vec<_>>().as_slice());
    write_ws_frame(stream, 0x8, &payload, false)
}

fn compute_ws_accept(ws_key: &str) -> String {
    let mut input = Vec::with_capacity(ws_key.len() + WS_GUID.len());
    input.extend_from_slice(ws_key.as_bytes());
    input.extend_from_slice(WS_GUID.as_bytes());
    base64_std_encode(&sha1_bytes(&input))
}

#[allow(clippy::chunks_exact_to_as_chunks)]
fn sha1_bytes(input: &[u8]) -> [u8; 20] {
    let mut h0: u32 = 0x6745_2301;
    let mut h1: u32 = 0xEFCD_AB89;
    let mut h2: u32 = 0x98BA_DCFE;
    let mut h3: u32 = 0x1032_5476;
    let mut h4: u32 = 0xC3D2_E1F0;

    let bit_len = (input.len() as u64).wrapping_mul(8);
    let mut msg = input.to_vec();
    msg.push(0x80);
    while (msg.len() % 64) != 56 {
        msg.push(0);
    }
    msg.extend_from_slice(&bit_len.to_be_bytes());

    for chunk in msg.chunks_exact(64) {
        let mut w = [0u32; 80];
        for (i, slot) in w.iter_mut().enumerate().take(16) {
            let off = i * 4;
            *slot = u32::from_be_bytes([chunk[off], chunk[off + 1], chunk[off + 2], chunk[off + 3]]);
        }
        for i in 16..80 {
            w[i] = (w[i - 3] ^ w[i - 8] ^ w[i - 14] ^ w[i - 16]).rotate_left(1);
        }

        let (mut a, mut b, mut c, mut d, mut e) = (h0, h1, h2, h3, h4);
        for (i, &wi) in w.iter().enumerate() {
            let (f, k) = match i {
                0..=19 => ((b & c) | ((!b) & d), 0x5A82_7999u32),
                20..=39 => (b ^ c ^ d, 0x6ED9_EBA1u32),
                40..=59 => ((b & c) | (b & d) | (c & d), 0x8F1B_BCDC),
                _ => (b ^ c ^ d, 0xCA62_C1D6),
            };
            let temp = a
                .rotate_left(5)
                .wrapping_add(f)
                .wrapping_add(e)
                .wrapping_add(k)
                .wrapping_add(wi);
            e = d;
            d = c;
            c = b.rotate_left(30);
            b = a;
            a = temp;
        }
        h0 = h0.wrapping_add(a);
        h1 = h1.wrapping_add(b);
        h2 = h2.wrapping_add(c);
        h3 = h3.wrapping_add(d);
        h4 = h4.wrapping_add(e);
    }

    let mut out = [0u8; 20];
    out[0..4].copy_from_slice(&h0.to_be_bytes());
    out[4..8].copy_from_slice(&h1.to_be_bytes());
    out[8..12].copy_from_slice(&h2.to_be_bytes());
    out[12..16].copy_from_slice(&h3.to_be_bytes());
    out[16..20].copy_from_slice(&h4.to_be_bytes());
    out
}

fn base64_std_encode(input: &[u8]) -> String {
    const TABLE: &[u8; 64] = b"ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/";
    let mut out = String::with_capacity((input.len() * 4).div_ceil(3));
    for chunk in input.chunks(3) {
        let b0 = chunk[0] as u32;
        let b1 = if chunk.len() > 1 { chunk[1] as u32 } else { 0 };
        let b2 = if chunk.len() > 2 { chunk[2] as u32 } else { 0 };
        let n = (b0 << 16) | (b1 << 8) | b2;
        out.push(TABLE[((n >> 18) & 0x3f) as usize] as char);
        out.push(TABLE[((n >> 12) & 0x3f) as usize] as char);
        if chunk.len() > 1 {
            out.push(TABLE[((n >> 6) & 0x3f) as usize] as char);
        } else {
            out.push('=');
        }
        if chunk.len() > 2 {
            out.push(TABLE[(n & 0x3f) as usize] as char);
        } else {
            out.push('=');
        }
    }
    out
}

// ---- Live E2EE WebSocket Integration & Security Tests ----

#[cfg(test)]
mod tests {
    use super::*;

    struct TestWsClient {
        reader: BufReader<TcpStream>,
        writer: TcpStream,
        cipher: SessionCipher,
        server_hello: MobileServerHello,
    }

    fn ws_connect_and_handshake(
        port: u16,
        mode: &str,
        phone_id: &str,
        route_kind: &str,
        secret: &str,
        invite_id: Option<&str>,
    ) -> Result<TestWsClient, MobileHandshakeError> {
        let stream = TcpStream::connect(("127.0.0.1", port)).expect("connect loopback gateway");
        stream
            .set_read_timeout(Some(Duration::from_secs(5)))
            .unwrap();
        stream
            .set_write_timeout(Some(Duration::from_secs(5)))
            .unwrap();
        let mut writer = stream.try_clone().unwrap();
        let mut reader = BufReader::new(stream);

        let key = "dGhlIHNhbXBsZSBub25jZQ==";
        let req = format!(
            "GET /ws/mobile HTTP/1.1\r\n\
             Host: 127.0.0.1:{port}\r\n\
             Upgrade: websocket\r\n\
             Connection: Upgrade\r\n\
             Sec-WebSocket-Key: {key}\r\n\
             Sec-WebSocket-Version: 13\r\n\r\n"
        );
        writer.write_all(req.as_bytes()).unwrap();
        writer.flush().unwrap();

        let mut resp_hdr = Vec::new();
        while !resp_hdr.ends_with(b"\r\n\r\n") {
            let mut b = [0u8; 1];
            reader.read_exact(&mut b).unwrap();
            resp_hdr.push(b[0]);
        }
        let resp_str = std::str::from_utf8(&resp_hdr).unwrap();
        assert!(resp_str.starts_with("HTTP/1.1 101 "));
        assert!(resp_str.contains("s3pPLMBiTxaQ9kYGzzhZRbK+xOo="));

        let (c_priv, c_pub) = x25519_keypair().unwrap();
        let mut c_nonce = [0u8; 16];
        fill_os_random(&mut c_nonce).unwrap();
        let c_pub_b64 = base64url_encode(&c_pub);
        let c_nonce_b64 = base64url_encode(&c_nonce);
        let auth_proof = if mode == "pair" {
            compute_client_pair_proof(secret, &c_pub_b64, &c_nonce_b64, phone_id, route_kind)
        } else {
            compute_client_session_proof(secret, &c_pub_b64, &c_nonce_b64, phone_id)
        };

        let hello = MobileClientHello {
            msg_type: "client_hello".into(),
            protocol: MOBILE_PROTOCOL_VERSION.into(),
            mode: mode.into(),
            client_ephemeral_pub: c_pub_b64.clone(),
            client_nonce: c_nonce_b64.clone(),
            phone_id: phone_id.into(),
            display_name: "Pixel 9 Pro".into(),
            platform: "android".into(),
            os_version: "Android 16".into(),
            app_version: "0.1.0".into(),
            route_kind: route_kind.into(),
            invite_id: invite_id.map(str::to_string),
            auth_proof,
        };
        write_ws_frame(&mut writer, 0x1, &serde_json::to_vec(&hello).unwrap(), true).unwrap();

        let (op, frame) = read_ws_frame(&mut reader, false)
            .expect("read server response")
            .expect("expected frame");
        assert_eq!(op, 0x1);
        let val: JsonValue = serde_json::from_slice(&frame).unwrap();
        if val["type"] == "handshake_error" {
            return Err(serde_json::from_value(val).unwrap());
        }
        let sh: MobileServerHello = serde_json::from_value(val).unwrap();
        let s_pub_vec = base64url_decode(&sh.server_ephemeral_pub).unwrap();
        let mut s_pub = [0u8; 32];
        s_pub.copy_from_slice(&s_pub_vec);
        let shared = x25519_shared_secret(&c_priv, &s_pub).unwrap();
        let transcript_hash = compute_handshake_transcript_hash(
            mode,
            phone_id,
            route_kind,
            &c_pub_b64,
            &c_nonce_b64,
            &sh.host_device_id,
            &sh.host_fingerprint,
            &sh.server_ephemeral_pub,
            &sh.server_nonce,
        );
        let expected_server_proof = compute_server_proof(secret, &transcript_hash);
        assert_eq!(sh.server_proof, expected_server_proof, "MITM-proof server proof verified");

        let cipher = SessionCipher::derive_with_domain(
            SessionRole::Client,
            &shared,
            &transcript_hash,
            MOBILE_HKDF_INFO,
            MOBILE_FRAME_DOMAIN,
        );

        Ok(TestWsClient {
            reader,
            writer,
            cipher,
            server_hello: sh,
        })
    }

    impl TestWsClient {
        fn rpc(&mut self, id: &str, method: &str, params: JsonValue) -> JsonValue {
            let req = json!({
                "kind": "rpc_request",
                "id": id,
                "method": method,
                "params": params,
            });
            let enc = self
                .cipher
                .encrypt_frame_body(&serde_json::to_vec(&req).unwrap())
                .unwrap();
            write_ws_frame(&mut self.writer, 0x2, &enc, true).unwrap();
            let (op, enc_resp) = read_ws_frame(&mut self.reader, false)
                .expect("read encrypted rpc response")
                .expect("expected binary frame");
            assert_eq!(op, 0x2);
            let pt = self.cipher.decrypt_frame_body(&enc_resp).unwrap();
            serde_json::from_slice(&pt).unwrap()
        }
    }

    #[test]
    fn rfc6455_websocket_accept_vector() {
        assert_eq!(
            compute_ws_accept("dGhlIHNhbXBsZSBub25jZQ=="),
            "s3pPLMBiTxaQ9kYGzzhZRbK+xOo="
        );
    }

    #[test]
    fn gateway_is_off_by_default_and_binds_zero_sockets_at_startup() {
        let dir = tempfile::tempdir().unwrap();
        let db = Arc::new(Database::open(&dir.path().join("mbots.db")).unwrap());
        let secrets = Arc::new(SecretStore::new(dir.path().to_path_buf()));
        let rt = MobileGatewayRuntime::new_loopback_for_test(db, secrets);
        rt.start_if_enabled().unwrap();
        assert!(!rt.is_running());
        assert!(rt.bound_port().is_none());
        let ov = rt.get_overview().unwrap();
        assert!(!ov.config.enabled);
        assert_eq!(ov.config.port, DEFAULT_MOBILE_GATEWAY_PORT);
        assert_eq!(ov.protocol_version, MOBILE_PROTOCOL_VERSION);
    }

    #[test]
    fn live_e2ee_pairing_rpc_reconnect_revocation_and_zero_secret_leak() {
        let dir = tempfile::tempdir().unwrap();
        let db = Arc::new(Database::open(&dir.path().join("mbots.db")).unwrap());
        let secrets = Arc::new(SecretStore::new(dir.path().to_path_buf()));

        // Seed sensitive desktop secrets & a minion so we can prove zero secrets ever leak!
        let canary_secret = "sk-SUPER-SECRET-COMPOSIO-CANARY-998877";
        secrets.set("composio_api_key", canary_secret).unwrap();
        secrets.set("app_env:stripe", canary_secret).unwrap();
        {
            let now = now_ms();
            let conn = db.lock_conn().unwrap();
            conn.execute(
                "INSERT INTO minions
                 (id, name, role_id, character_id, palette_id, folder, permission_level, pinned_at, created_at, updated_at)
                 VALUES ('bot-sales', 'Bramble', 'sales', 'bramble', 'sky', 'bramble', 'ask', ?1, ?1, ?1)",
                params![now],
            )
            .unwrap();
        }

        let rt = MobileGatewayRuntime::new_loopback_for_test(Arc::clone(&db), Arc::clone(&secrets));
        let ov = rt
            .update_config(UpdateMobileGatewayConfigInput {
                enabled: Some(true),
                port: Some(0), // ephemeral loopback port
                active_route_kind: Some("lan".into()),
                relay_url: None,
            })
            .unwrap();
        assert!(ov.running);
        let port = ov.bound_port.expect("bound ephemeral port");

        // 1. Verify unauthenticated `/health` exposes ONLY safe host identity (zero workspace/secrets).
        {
            let mut s = TcpStream::connect(("127.0.0.1", port)).unwrap();
            s.write_all(b"GET /health HTTP/1.1\r\nHost: 127.0.0.1\r\n\r\n")
                .unwrap();
            let mut body = String::new();
            s.read_to_string(&mut body).unwrap();
            assert!(body.contains("200 OK"));
            assert!(body.contains(MOBILE_PROTOCOL_VERSION));
            assert!(!body.contains("Bramble"));
            assert!(!body.contains(canary_secret));
        }

        // 2. Create 10-minute pairing invite & test cross-route rejection BEFORE valid pair.
        let invite = rt
            .create_pairing_invite(Some("lan".into()), Some("full_control".into()), Some("My Pixel".into()))
            .unwrap();
        let raw_code = normalize_pairing_code(invite.pairing_code.as_deref().unwrap());
        assert_eq!(raw_code.len(), 8);
        assert!(invite.pairing_uri.as_deref().unwrap().starts_with("mbots-mobile://1?"));

        let cross_route_err = ws_connect_and_handshake(
            port,
            "pair",
            "phone-pixel-1",
            "tailscale", // wrong route!
            &raw_code,
            Some(&invite.id),
        )
        .err()
        .expect("cross-route invite must fail");
        assert_eq!(cross_route_err.code, "route_mismatch");

        // 3. Complete valid E2EE pairing over LAN WebSocket.
        let mut client = ws_connect_and_handshake(
            port,
            "pair",
            "phone-pixel-1",
            "lan",
            &raw_code,
            Some(&invite.id),
        )
        .expect("valid E2EE pairing handshake");
        assert_eq!(client.server_hello.host_device_id, ov.host_device_id);
        assert_eq!(client.server_hello.host_fingerprint, ov.host_fingerprint);

        // Calling ping before pair.complete is refused.
        let pre_ping = client.rpc("r0", "ping", json!({}));
        assert_eq!(pre_ping["ok"], false);
        assert_eq!(pre_ping["error"]["code"], "pairing_incomplete");

        // Complete pairing inside E2EE tunnel -> receives freshly minted deviceToken.
        let paired = client.rpc("r1", "pair.complete", json!({}));
        assert_eq!(paired["ok"], true);
        let device_token = paired["result"]["deviceToken"]
            .as_str()
            .expect("minted deviceToken")
            .to_string();
        assert!(device_token.len() >= 32);

        // Single-use invite cannot be reused after consumption.
        let reuse_err = ws_connect_and_handshake(
            port,
            "pair",
            "phone-evil",
            "lan",
            &raw_code,
            Some(&invite.id),
        )
        .err()
        .expect("reused invite must fail");
        assert_eq!(reuse_err.code, "invalid_code");

        // 4. Encrypted `ping`, `host.identity`, and `workspace.summary` RPCs + zero-secret check.
        let ping_resp = client.rpc("r2", "ping", json!({}));
        assert_eq!(ping_resp["ok"], true);
        assert_eq!(ping_resp["result"]["protocol"], MOBILE_PROTOCOL_VERSION);

        let id_resp = client.rpc("r3", "host.identity", json!({}));
        assert_eq!(id_resp["ok"], true);
        assert_eq!(id_resp["result"]["hostFingerprint"], ov.host_fingerprint);

        let ws_resp = client.rpc("r4", "workspace.summary", json!({}));
        assert_eq!(ws_resp["ok"], true);
        assert_eq!(ws_resp["result"]["minions"][0]["name"], "Bramble");
        let serialized_all = format!("{paired}{id_resp}{ws_resp}");
        assert!(!serialized_all.contains(canary_secret), "Desktop secrets MUST never leak!");

        // Phone shows online in overview.
        let ov_online = rt.get_overview().unwrap();
        assert_eq!(ov_online.paired_phones.len(), 1);
        assert!(ov_online.paired_phones[0].online);

        // 5. Disconnect cleanly & reconnect using stored `deviceToken`.
        let _ = write_ws_close_frame(&mut client.writer, 1000, "Going offline");
        drop(client);
        thread::sleep(Duration::from_millis(80));

        let mut reconnected = ws_connect_and_handshake(
            port,
            "session",
            "phone-pixel-1",
            "lan",
            &device_token,
            None,
        )
        .expect("reconnect with stored device token");
        let ping2 = reconnected.rpc("r5", "ping", json!({}));
        assert_eq!(ping2["ok"], true);

        // 6. Instant live revocation pushes encrypted `session.revoked` and kicks the socket!
        let ov_revoked = rt
            .revoke_paired_phone("phone-pixel-1", Some("Lost phone".into()))
            .unwrap();
        assert_eq!(ov_revoked.paired_phones[0].status, "revoked");
        assert!(!ov_revoked.paired_phones[0].online);

        let (ev_op, ev_enc) = read_ws_frame(&mut reconnected.reader, false)
            .expect("read revoked event frame")
            .expect("expected encrypted session.revoked event");
        assert_eq!(ev_op, 0x2);
        let ev_pt = reconnected.cipher.decrypt_frame_body(&ev_enc).unwrap();
        let ev_json: JsonValue = serde_json::from_slice(&ev_pt).unwrap();
        assert_eq!(ev_json["kind"], "event");
        assert_eq!(ev_json["event"], "session.revoked");
        assert_eq!(ev_json["payload"]["reason"], "Lost phone");

        // Subsequent reconnect attempt with revoked token is strictly denied & logged.
        let revoked_err = ws_connect_and_handshake(
            port,
            "session",
            "phone-pixel-1",
            "lan",
            &device_token,
            None,
        )
        .err()
        .expect("revoked phone must be rejected");
        assert_eq!(revoked_err.code, "revoked");

        let log = db.list_mobile_activity_log(50).unwrap();
        assert!(log.iter().any(|e| e.event_kind == "phone_paired"));
        assert!(log.iter().any(|e| e.event_kind == "session_reconnected"));
        assert!(log.iter().any(|e| e.event_kind == "phone_revoked"));
        assert!(log.iter().any(|e| e.event_kind == "revoked_denied"));

        rt.shutdown();
    }

    #[test]
    fn bad_code_lockout_tampered_frame_and_unpaired_rejection() {
        let dir = tempfile::tempdir().unwrap();
        let db = Arc::new(Database::open(&dir.path().join("mbots.db")).unwrap());
        let secrets = Arc::new(SecretStore::new(dir.path().to_path_buf()));
        let rt = MobileGatewayRuntime::new_loopback_for_test(Arc::clone(&db), Arc::clone(&secrets));
        let ov = rt
            .update_config(UpdateMobileGatewayConfigInput {
                enabled: Some(true),
                port: Some(0),
                active_route_kind: Some("lan".into()),
                relay_url: None,
            })
            .unwrap();
        let port = ov.bound_port.unwrap();

        // 1. Unpaired phone rejected immediately.
        let unpaired = ws_connect_and_handshake(
            port,
            "session",
            "phone-unknown",
            "lan",
            "fake-token-1234",
            None,
        )
        .err()
        .expect("unpaired phone must fail");
        assert_eq!(unpaired.code, "unpaired");

        // 2. Five wrong codes lock out the invite permanently (even the real code fails afterward!).
        let inv = rt
            .create_pairing_invite(Some("lan".into()), None, None)
            .unwrap();
        let real_code = normalize_pairing_code(inv.pairing_code.as_deref().unwrap());
        for _ in 0..MAX_INVITE_FAILED_ATTEMPTS {
            let bad = ws_connect_and_handshake(
                port,
                "pair",
                "phone-attacker",
                "lan",
                "WRONGCOD",
                Some(&inv.id),
            )
            .err()
            .expect("wrong code must fail");
            assert_eq!(bad.code, "invalid_code");
        }
        let locked = ws_connect_and_handshake(
            port,
            "pair",
            "phone-legit",
            "lan",
            &real_code,
            Some(&inv.id),
        )
        .err()
        .expect("locked invite must reject even real code");
        assert_eq!(locked.code, "invite_locked");

        // 3. Tampered ciphertext frame is rejected and drops the connection.
        let inv2 = rt
            .create_pairing_invite(Some("lan".into()), None, None)
            .unwrap();
        let code2 = normalize_pairing_code(inv2.pairing_code.as_deref().unwrap());
        let mut client =
            ws_connect_and_handshake(port, "pair", "phone-tamper", "lan", &code2, Some(&inv2.id))
                .expect("pair handshake");
        let mut tampered = client
            .cipher
            .encrypt_frame_body(br#"{"kind":"rpc_request","id":"t1","method":"pair.complete","params":{}}"#)
            .unwrap();
        // Flip a byte inside ciphertext!
        tampered[12] ^= 0xff;
        write_ws_frame(&mut client.writer, 0x2, &tampered, true).unwrap();
        // Server responds with WebSocket Close (1002) and logs frame_rejected.
        let close_frame = read_ws_frame(&mut client.reader, false);
        assert!(matches!(close_frame, Ok(Some((0x8, _))) | Err(_)));
        thread::sleep(Duration::from_millis(60));
        let log = db.list_mobile_activity_log(20).unwrap();
        assert!(log.iter().any(|e| e.event_kind == "frame_rejected"));

        rt.shutdown();
    }

    #[test]
    fn mu05_muse_mobile_companion_e2ee_rpcs_streaming_events_scope_lock_high_risk_approval_and_zero_secret_leak() {
        let dir = tempfile::tempdir().unwrap();
        let db = Arc::new(Database::open(&dir.path().join("mbots.db")).unwrap());
        let workspace = Arc::new(WorkspaceRoot::new(dir.path().join("MBots")).unwrap());
        let secrets = Arc::new(SecretStore::new(dir.path().to_path_buf()));

        // Seed sensitive secrets across ALL secret categories to prove ZERO leaks on `muse.*`!
        let canary_composio = "sk-CANARY-COMPOSIO-554433";
        let canary_tg = "999111:CANARY-TELEGRAM-BOT-TOKEN";
        let canary_voice = "sk-CANARY-OPENAI-REALTIME-887766";
        secrets.set("composio_api_key", canary_composio).unwrap();
        secrets
            .set("muse_messenger:telegram_bot_token", canary_tg)
            .unwrap();
        secrets
            .set("muse_voice:openai_realtime_api_key", canary_voice)
            .unwrap();

        // Seed a bot, a Space, a Heartbeat, and a high-risk Telegram-locked payment challenge.
        let now = now_ms();
        {
            let conn = db.lock_conn().unwrap();
            conn.execute(
                "INSERT INTO minions
                 (id, name, role_id, character_id, palette_id, folder, permission_level, pinned_at, created_at, updated_at)
                 VALUES ('bot-sales', 'Bramble', 'sales', 'bramble', 'sky', 'bramble', 'ask', ?1, ?1, ?1)",
                params![now],
            )
            .unwrap();
        }
        let seeded_space =
            muse_spaces::create_muse_space_from_prompt(&db, "Track open sales deals").unwrap();
        let high_risk = muse_messengers::dispatch_messenger_approval_challenge(
            &db,
            muse_messengers::DispatchMessengerApprovalInput {
                platform: "telegram".to_string(),
                target_kind: "action_approval".to_string(),
                target_id: "pay-mu05-1".to_string(),
                risk_level: "money".to_string(),
                summary: "Pay vendor invoice $2,400".to_string(),
            },
        )
        .unwrap();
        assert_eq!(high_risk.approval.status, "blocked_desktop_only");

        let rt = MobileGatewayRuntime::new_loopback_for_test_with_workspace(
            Arc::clone(&db),
            Arc::clone(&workspace),
            Arc::clone(&secrets),
        );
        let ov = rt
            .update_config(UpdateMobileGatewayConfigInput {
                enabled: Some(true),
                port: Some(0),
                active_route_kind: Some("lan".into()),
                relay_url: None,
            })
            .unwrap();
        assert_eq!(ov.muse_namespace_version, MUSE_MOBILE_NAMESPACE_VERSION);
        assert_eq!(ov.muse_rpc_methods.len(), 14);
        assert_eq!(ov.muse_events.len(), 4);
        let port = ov.bound_port.unwrap();

        // 1. Pair a READ-ONLY phone -> verify read RPCs succeed AND control RPCs return `scope_denied`!
        let ro_inv = rt
            .create_pairing_invite(
                Some("lan".into()),
                Some("read_only".into()),
                Some("Read-Only Tablet".into()),
            )
            .unwrap();
        let ro_code = normalize_pairing_code(ro_inv.pairing_code.as_deref().unwrap());
        let mut ro_client = ws_connect_and_handshake(
            port,
            "pair",
            "phone-readonly-1",
            "lan",
            &ro_code,
            Some(&ro_inv.id),
        )
        .expect("pair read_only phone");
        assert_eq!(ro_client.rpc("ro1", "pair.complete", json!({}))["ok"], true);

        let ro_ov = ro_client.rpc("ro2", "muse.overview", json!({}));
        assert_eq!(ro_ov["ok"], true);
        assert_eq!(ro_ov["result"]["namespace"], "muse-v1");
        assert_eq!(ro_ov["result"]["scope"], "read_only");
        assert_eq!(ro_ov["result"]["overview"]["spaces"][0]["id"], seeded_space.id);

        let ro_apprs = ro_client.rpc("ro3", "muse.approvals.list", json!({}));
        assert_eq!(ro_apprs["ok"], true);
        assert_eq!(
            ro_apprs["result"]["highRiskMessengerLocks"][0]["id"],
            high_risk.approval.id
        );

        let ro_send_denied = ro_client.rpc(
            "ro4",
            "muse.send",
            json!({ "content": "Hire a Marketing bot" }),
        );
        assert_eq!(ro_send_denied["ok"], false);
        assert_eq!(ro_send_denied["error"]["code"], "scope_denied");

        let ro_resolve_denied = ro_client.rpc(
            "ro5",
            "muse.approvals.resolve",
            json!({
                "targetKind": "messenger_high_risk",
                "targetId": high_risk.approval.id,
                "decision": "approve"
            }),
        );
        assert_eq!(ro_resolve_denied["ok"], false);
        assert_eq!(ro_resolve_denied["error"]["code"], "scope_denied");

        // 2. Pair a FULL-CONTROL phone -> exercise muse.send + encrypted streaming events + proposal hire + Space create + high-risk confirmation!
        let fc_inv = rt
            .create_pairing_invite(
                Some("lan".into()),
                Some("full_control".into()),
                Some("Owner Phone".into()),
            )
            .unwrap();
        let fc_code = normalize_pairing_code(fc_inv.pairing_code.as_deref().unwrap());
        let mut fc_client = ws_connect_and_handshake(
            port,
            "pair",
            "phone-owner-1",
            "lan",
            &fc_code,
            Some(&fc_inv.id),
        )
        .expect("pair full_control phone");
        assert_eq!(fc_client.rpc("fc0", "pair.complete", json!({}))["ok"], true);

        let host_id = fc_client.rpc("fc1", "host.identity", json!({}));
        assert_eq!(host_id["result"]["museNamespaceVersion"], "muse-v1");

        // Send a hire proposal via mobile -> receives RPC result + 3 encrypted push events (muse.delta, muse.task.updated, muse.approval.requested)
        let sent = fc_client.rpc(
            "fc2",
            "muse.send",
            json!({ "content": "Hire a Marketing bot to write weekly customer updates" }),
        );
        assert_eq!(sent["ok"], true);
        let task_id = sent["result"]["task"]["id"].as_str().unwrap().to_string();
        assert_eq!(sent["result"]["task"]["proposalKind"], "hire_bot");

        let mut received_events = Vec::new();
        for _ in 0..3 {
            let (op, enc) = read_ws_frame(&mut fc_client.reader, false)
                .expect("read encrypted push event")
                .expect("expected binary event frame");
            assert_eq!(op, 0x2);
            let pt = fc_client.cipher.decrypt_frame_body(&enc).unwrap();
            let ev: JsonValue = serde_json::from_slice(&pt).unwrap();
            assert_eq!(ev["kind"], "event");
            received_events.push(ev["event"].as_str().unwrap().to_string());
        }
        assert_eq!(
            received_events,
            vec!["muse.delta", "muse.task.updated", "muse.approval.requested"]
        );

        // Approve the Hire Bot proposal via `muse.approvals.resolve` -> hires real bot on desktop!
        let minions_before = db.list_minions().unwrap().len();
        let resolved_prop = fc_client.rpc(
            "fc3",
            "muse.approvals.resolve",
            json!({
                "targetKind": "muse_proposal",
                "targetId": task_id,
                "decision": "approve"
            }),
        );
        assert_eq!(resolved_prop["ok"], true);
        // Drain encrypted `muse.task.updated` event
        let (_op, enc_upd) = read_ws_frame(&mut fc_client.reader, false).unwrap().unwrap();
        let upd_ev: JsonValue =
            serde_json::from_slice(&fc_client.cipher.decrypt_frame_body(&enc_upd).unwrap())
                .unwrap();
        assert_eq!(upd_ev["event"], "muse.task.updated");
        assert_eq!(db.list_minions().unwrap().len(), minions_before + 1);

        // Create a live Space from mobile
        let created_space = fc_client.rpc(
            "fc4",
            "muse.spaces.create",
            json!({ "prompt": "Track pending approvals and schedules" }),
        );
        assert_eq!(created_space["ok"], true);

        // Confirm the high-risk payment that was BLOCKED in Telegram via E2EE Mobile app!
        let resolved_pay = fc_client.rpc(
            "fc5",
            "muse.approvals.resolve",
            json!({
                "targetKind": "messenger_high_risk",
                "targetId": high_risk.approval.id,
                "decision": "approve"
            }),
        );
        assert_eq!(resolved_pay["ok"], true);
        assert_eq!(resolved_pay["result"]["approval"]["status"], "approved");

        // Broadcast an async `muse.heartbeat` push event from desktop -> both phones receive encrypted event!
        rt.broadcast_event(
            "muse.heartbeat",
            json!({ "heartbeatId": "mhb-1", "headline": "1 deal needs follow-up" }),
        );
        let (_hb_op, hb_enc) = read_ws_frame(&mut fc_client.reader, false).unwrap().unwrap();
        let hb_ev: JsonValue =
            serde_json::from_slice(&fc_client.cipher.decrypt_frame_body(&hb_enc).unwrap()).unwrap();
        assert_eq!(hb_ev["event"], "muse.heartbeat");
        assert_eq!(hb_ev["payload"]["headline"], "1 deal needs follow-up");

        // Verify ZERO canary secrets appeared in ANY response!
        let all_payloads = format!("{ro_ov}{ro_apprs}{host_id}{sent}{resolved_prop}{created_space}{resolved_pay}");
        for secret in [canary_composio, canary_tg, canary_voice] {
            assert!(
                !all_payloads.contains(secret),
                "Secret canary leaked across mobile protocol!"
            );
        }

        // Verify audit log captured scope_denied and high_risk_approval_resolved
        let log = db.list_mobile_activity_log(50).unwrap();
        assert!(log.iter().any(|e| e.event_kind == "scope_denied"));
        assert!(log.iter().any(|e| e.event_kind == "high_risk_approval_resolved"));

        rt.shutdown();
    }

    #[test]
    fn b9_m02_concurrent_broadcast_and_rpc_preserve_e2ee_order_and_execute_high_risk_targets() {
        let dir = tempfile::tempdir().unwrap();
        let db = Arc::new(Database::open(&dir.path().join("mbots.db")).unwrap());
        let workspace = Arc::new(WorkspaceRoot::new(dir.path().join("MBots")).unwrap());
        let secrets = Arc::new(SecretStore::new(dir.path().to_path_buf()));

        let rt = Arc::new(MobileGatewayRuntime::new_loopback_for_test_with_workspace(
            Arc::clone(&db),
            Arc::clone(&workspace),
            Arc::clone(&secrets),
        ));
        let ov = rt
            .update_config(UpdateMobileGatewayConfigInput {
                enabled: Some(true),
                port: Some(0),
                active_route_kind: Some("lan".into()),
                relay_url: None,
            })
            .unwrap();
        let port = ov.bound_port.unwrap();

        // 1. Pre-pairing socket MUST NOT receive broadcast_event frames before `pair.complete`!
        let inv = rt
            .create_pairing_invite(Some("lan".into()), Some("full_control".into()), None)
            .unwrap();
        let code = normalize_pairing_code(inv.pairing_code.as_deref().unwrap());
        let mut client =
            ws_connect_and_handshake(port, "pair", "phone-m02-race", "lan", &code, Some(&inv.id))
                .expect("pair handshake");

        // Broadcast BEFORE pair.complete -> must be ignored for this pre-pair socket.
        rt.broadcast_event(
            "muse.heartbeat",
            json!({ "heartbeatId": "pre-pair", "headline": "should not arrive yet" }),
        );
        thread::sleep(Duration::from_millis(30));

        // First decrypted frame MUST be the `pair.complete` rpc_response (not a leaked broadcast)!
        let pair_resp = client.rpc("m02-pair", "pair.complete", json!({}));
        assert_eq!(pair_resp["kind"], "rpc_response");
        assert_eq!(pair_resp["ok"], true);

        // `workspace.summary` now advertises `museNamespaceVersion` consistently with TS types.
        let summary = client.rpc("m02-sum", "workspace.summary", json!({}));
        assert_eq!(summary["ok"], true);
        assert_eq!(summary["result"]["museNamespaceVersion"], "muse-v1");

        // 2. Hammer concurrent `broadcast_event` calls while firing `ping` RPCs:
        //    every single frame MUST decrypt in strict monotonic sequence order!
        let rt_bg = Arc::clone(&rt);
        let bg = thread::spawn(move || {
            for i in 0..20 {
                rt_bg.broadcast_event("muse.heartbeat", json!({ "heartbeatId": format!("hb-{i}") }));
                thread::sleep(Duration::from_millis(2));
            }
        });

        let mut rpc_responses = 0usize;
        let mut broadcast_events = 0usize;
        for i in 0..20 {
            let req = json!({
                "kind": "rpc_request",
                "id": format!("ping-{i}"),
                "method": "ping",
                "params": {},
            });
            let enc = client
                .cipher
                .encrypt_frame_body(&serde_json::to_vec(&req).unwrap())
                .unwrap();
            write_ws_frame(&mut client.writer, 0x2, &enc, true).unwrap();
        }
        bg.join().unwrap();

        while rpc_responses < 20 || broadcast_events < 20 {
            let (op, enc) = read_ws_frame(&mut client.reader, false)
                .expect("read frame during concurrent stress")
                .expect("expected binary frame");
            assert_eq!(op, 0x2);
            let pt = client
                .cipher
                .decrypt_frame_body(&enc)
                .expect("strict monotonic E2EE sequence order must hold under concurrency");
            let env: JsonValue = serde_json::from_slice(&pt).unwrap();
            if env["kind"] == "rpc_response" {
                rpc_responses += 1;
            } else if env["kind"] == "event" && env["event"] == "muse.heartbeat" {
                broadcast_events += 1;
            }
        }
        assert_eq!(rpc_responses, 20);
        assert_eq!(broadcast_events, 20);

        // 3. Resolving a `messenger_high_risk` approval backed by a real `action_approvals` row
        //    AND one backed by a real `muse_proposal` MUST resolve the underlying targets!
        let now = now_ms();
        {
            let conn = db.lock_conn().unwrap();
            conn.execute(
                "INSERT INTO minions
                 (id, name, role_id, character_id, palette_id, folder, permission_level, pinned_at, created_at, updated_at)
                 VALUES ('bot-fin', 'Penny', 'cfo', 'kip', 'mint', 'penny', 'ask', ?1, ?1, ?1)",
                params![now],
            )
            .unwrap();
            conn.execute(
                "INSERT INTO action_approvals
                 (id, minion_id, minion_name, thread_id, app_id, app_name, tool_name, action_title,
                  risk_level, summary_fields_json, arguments_json, status, created_at)
                 VALUES ('appr-real-pay', 'bot-fin', 'Penny', NULL, NULL, 'Stripe', 'pay_invoice',
                         'Wire $9,200 invoice', 'money', '[]', '{}', 'pending', ?1)",
                params![now],
            )
            .unwrap();
        }
        let high_action = muse_messengers::dispatch_messenger_approval_challenge(
            &db,
            muse_messengers::DispatchMessengerApprovalInput {
                platform: "telegram".into(),
                target_kind: "action_approval".into(),
                target_id: "appr-real-pay".into(),
                risk_level: "money".into(),
                summary: "Wire $9,200 invoice payment".into(),
            },
        )
        .unwrap();
        let resolved_action = client.rpc(
            "m02-appr-1",
            "muse.approvals.resolve",
            json!({
                "targetKind": "messenger_high_risk",
                "targetId": high_action.approval.id,
                "decision": "approve",
            }),
        );
        assert_eq!(resolved_action["ok"], true);
        assert_eq!(resolved_action["result"]["approval"]["status"], "approved");
        assert_eq!(resolved_action["result"]["result"]["status"], "approved");
        assert_eq!(
            db.get_action_approval("appr-real-pay").unwrap().status,
            "approved"
        );

        // High-risk messenger approval backed by a real `muse_proposal` -> approves and hires bot!
        let hire_msg = muse::send_muse_message(&db, None, "Hire a Sales bot").unwrap();
        let prop_task_id = hire_msg.task.unwrap().id;
        let high_prop = muse_messengers::dispatch_messenger_approval_challenge(
            &db,
            muse_messengers::DispatchMessengerApprovalInput {
                platform: "whatsapp".into(),
                target_kind: "muse_proposal".into(),
                target_id: prop_task_id.clone(),
                risk_level: "destructive".into(),
                summary: "Delete and replace sales bot".into(),
            },
        )
        .unwrap();
        let bots_before = db.list_minions().unwrap().len();
        let resolved_prop = client.rpc(
            "m02-appr-2",
            "muse.approvals.resolve",
            json!({
                "targetKind": "messenger_high_risk",
                "targetId": high_prop.approval.id,
                "decision": "approve",
            }),
        );
        assert_eq!(resolved_prop["ok"], true);
        assert_eq!(resolved_prop["result"]["approval"]["status"], "approved");
        assert_eq!(db.list_minions().unwrap().len(), bots_before + 1);

        rt.shutdown();
    }

    #[test]
    fn b9_m03_chat_channels_streaming_scope_lock_attachments_and_client_id_dedup() {
        let dir = tempfile::tempdir().unwrap();
        let db = Arc::new(Database::open(&dir.path().join("mbots.db")).unwrap());
        let workspace = Arc::new(WorkspaceRoot::new(dir.path().join("MBots")).unwrap());
        let secrets = Arc::new(SecretStore::new(dir.path().to_path_buf()));

        let canary = "sk-CANARY-M03-CHAT-SECRET-112233";
        secrets.set("composio_api_key", canary).unwrap();

        let now = now_ms();
        {
            let conn = db.lock_conn().unwrap();
            conn.execute(
                "INSERT INTO minions
                 (id, name, role_id, character_id, palette_id, folder, permission_level, pinned_at, created_at, updated_at)
                 VALUES
                 ('bot-sales', 'Bramble', 'sales', 'bramble', 'sky', 'bramble', 'ask', ?1, ?1, ?1),
                 ('bot-cfo', 'Penny', 'cfo', 'kip', 'mint', 'penny', 'ask', ?1, ?1, ?1)",
                params![now],
            )
            .unwrap();
        }
        let channel = db
            .create_channel(
                "Executive Room",
                "Leadership sync",
                &["bot-sales".into(), "bot-cfo".into()],
            )
            .unwrap();

        let rt = Arc::new(MobileGatewayRuntime::new_loopback_for_test_with_workspace(
            Arc::clone(&db),
            Arc::clone(&workspace),
            Arc::clone(&secrets),
        ));

        let chat_send_calls = Arc::new(AtomicUsize::new(0));
        let channel_send_calls = Arc::new(AtomicUsize::new(0));
        {
            let db_c = Arc::clone(&db);
            let rt_c = Arc::clone(&rt);
            let cnt_c = Arc::clone(&chat_send_calls);
            let db_ch = Arc::clone(&db);
            let rt_ch = Arc::clone(&rt);
            let cnt_ch = Arc::clone(&channel_send_calls);
            rt.set_chat_bridge(MobileChatBridge {
                send_chat: Arc::new(move |thread_id, content| {
                    cnt_c.fetch_add(1, Ordering::AcqRel);
                    let (u, a) =
                        db_c.begin_turn(&thread_id, &content, "claude", Some("claude-sonnet-4"))?;
                    let done = db_c.finalize_message_with_routing(
                        &a.id,
                        &format!("Echo: {content}"),
                        None,
                        &[],
                        "completed",
                        Some("claude"),
                        Some("claude-sonnet-4"),
                        None,
                        None,
                    )?;
                    let rt_ev = Arc::clone(&rt_c);
                    let tid = thread_id.clone();
                    let aid = a.id.clone();
                    thread::spawn(move || {
                        thread::sleep(Duration::from_millis(15));
                        rt_ev.broadcast_event(
                            "chat.done",
                            json!({
                                "threadId": tid,
                                "minionId": "bot-sales",
                                "messageId": aid,
                                "expression": "idle",
                                "message": done,
                            }),
                        );
                    });
                    Ok(json!({
                        "userMessage": u,
                        "assistantMessage": a,
                        "providerId": "claude",
                        "modelId": "claude-sonnet-4",
                    }))
                }),
                stop_chat: Arc::new(|_| Ok(true)),
                send_channel: Arc::new(move |channel_id, content| {
                    cnt_ch.fetch_add(1, Ordering::AcqRel);
                    let u = db_ch.insert_channel_user_message(&channel_id, &content)?;
                    let bot = db_ch.get_minion("bot-cfo")?;
                    let m = db_ch.begin_channel_minion_message(
                        &channel_id,
                        &bot,
                        "Finance",
                        None,
                        Some("claude"),
                        Some("claude-sonnet-4"),
                    )?;
                    let done = db_ch.finalize_channel_message_with_routing(
                        &m.id,
                        "Penny verified Q4 budget.",
                        None,
                        &[],
                        "completed",
                        Some("claude"),
                        Some("claude-sonnet-4"),
                        None,
                        None,
                    )?;
                    let rt_ev = Arc::clone(&rt_ch);
                    let cid = channel_id.clone();
                    let mid = m.id.clone();
                    thread::spawn(move || {
                        thread::sleep(Duration::from_millis(15));
                        rt_ev.broadcast_event(
                            "channel.done",
                            json!({
                                "channelId": cid,
                                "messageId": mid,
                                "minionId": "bot-cfo",
                                "message": done,
                            }),
                        );
                    });
                    Ok(json!({
                        "userMessage": u,
                        "targetMinionIds": ["bot-cfo"],
                    }))
                }),
                stop_channel: Arc::new(|_| Ok(true)),
            });
        }

        let ov = rt
            .update_config(UpdateMobileGatewayConfigInput {
                enabled: Some(true),
                port: Some(0),
                active_route_kind: Some("lan".into()),
                relay_url: None,
            })
            .unwrap();
        let port = ov.bound_port.unwrap();

        // 1. Read-only phone can list threads/channels/messages, but gets `scope_denied` on all sends/creates/stops.
        let ro_inv = rt
            .create_pairing_invite(Some("lan".into()), Some("read_only".into()), None)
            .unwrap();
        let ro_code = normalize_pairing_code(ro_inv.pairing_code.as_deref().unwrap());
        let mut ro =
            ws_connect_and_handshake(port, "pair", "phone-m03-ro", "lan", &ro_code, Some(&ro_inv.id))
                .expect("pair read_only");
        assert_eq!(ro.rpc("ro0", "pair.complete", json!({}))["ok"], true);
        let ro_threads = ro.rpc("ro1", "chat.threads.list", json!({ "minionId": "bot-sales" }));
        assert_eq!(ro_threads["ok"], true);
        let thread_id = ro_threads["result"]["threads"][0]["id"]
            .as_str()
            .unwrap()
            .to_string();
        assert_eq!(
            ro.rpc("ro2", "channels.list", json!({}))["result"]["channels"][0]["id"],
            channel.id
        );
        for (idx, (method, params)) in [
            ("chat.threads.create", json!({ "minionId": "bot-sales", "title": "Nope" })),
            ("chat.send", json!({ "threadId": thread_id, "content": "Hi" })),
            ("chat.stop", json!({ "threadId": thread_id })),
            ("channels.send", json!({ "channelId": channel.id, "content": "Hi" })),
            ("channels.stop", json!({ "channelId": channel.id })),
        ]
        .into_iter()
        .enumerate()
        {
            let res = ro.rpc(&format!("ro-deny-{idx}"), method, params);
            assert_eq!(res["ok"], false, "{method} should be denied for read_only");
            assert_eq!(res["error"]["code"], "scope_denied");
        }

        // 2. Full-control phone creates a thread, sends with safe attachment, verifies clientMessageId dedup!
        let fc_inv = rt
            .create_pairing_invite(Some("lan".into()), Some("full_control".into()), None)
            .unwrap();
        let fc_code = normalize_pairing_code(fc_inv.pairing_code.as_deref().unwrap());
        let mut fc =
            ws_connect_and_handshake(port, "pair", "phone-m03-fc", "lan", &fc_code, Some(&fc_inv.id))
                .expect("pair full_control");
        assert_eq!(fc.rpc("fc0", "pair.complete", json!({}))["ok"], true);

        let created = fc.rpc(
            "fc1",
            "chat.threads.create",
            json!({ "minionId": "bot-sales", "title": "Mobile Deals" }),
        );
        assert_eq!(created["ok"], true);
        let new_tid = created["result"]["thread"]["id"].as_str().unwrap().to_string();

        // Attachment with path traversal gets safely sanitized into bot workspace `attachments/`.
        let send1 = fc.rpc(
            "fc2",
            "chat.send",
            json!({
                "threadId": new_tid,
                "content": "Review this Q4 note",
                "clientMessageId": "outbox-101",
                "attachments": [{
                    "name": "../../etc/q4-note.txt",
                    "mimeType": "text/plain",
                    "dataBase64": "SGVsbG8gTSBCb3Rz"
                }]
            }),
        );
        assert_eq!(send1["ok"], true);
        assert_eq!(chat_send_calls.load(Ordering::Acquire), 1);
        let saved_msg = send1["result"]["userMessage"]["content"].as_str().unwrap();
        assert!(saved_msg.contains("q4-note.txt"));
        assert!(!saved_msg.contains(".."));

        // Drain async `chat.done` push event before next RPC.
        let (_op, enc_ev) = read_ws_frame(&mut fc.reader, false).unwrap().unwrap();
        let ev: JsonValue =
            serde_json::from_slice(&fc.cipher.decrypt_frame_body(&enc_ev).unwrap()).unwrap();
        assert_eq!(ev["event"], "chat.done");

        // Retrying the SAME `clientMessageId` MUST deduplicate and NOT invoke send_chat twice!
        let send1_dup = fc.rpc(
            "fc3",
            "chat.send",
            json!({
                "threadId": new_tid,
                "content": "Review this Q4 note",
                "clientMessageId": "outbox-101",
            }),
        );
        assert_eq!(send1_dup["ok"], true);
        assert_eq!(send1_dup["result"]["deduplicated"], true);
        assert_eq!(chat_send_calls.load(Ordering::Acquire), 1);

        // Channels send + clientMessageId dedup
        let ch_send = fc.rpc(
            "fc4",
            "channels.send",
            json!({
                "channelId": channel.id,
                "content": "@Penny confirm Q4 budget",
                "clientMessageId": "outbox-ch-1",
            }),
        );
        assert_eq!(ch_send["ok"], true);
        assert_eq!(channel_send_calls.load(Ordering::Acquire), 1);
        let (_cop, enc_cev) = read_ws_frame(&mut fc.reader, false).unwrap().unwrap();
        let cev: JsonValue =
            serde_json::from_slice(&fc.cipher.decrypt_frame_body(&enc_cev).unwrap()).unwrap();
        assert_eq!(cev["event"], "channel.done");

        let ch_dup = fc.rpc(
            "fc5",
            "channels.send",
            json!({
                "channelId": channel.id,
                "content": "@Penny confirm Q4 budget",
                "clientMessageId": "outbox-ch-1",
            }),
        );
        assert_eq!(ch_dup["ok"], true);
        assert_eq!(ch_dup["result"]["deduplicated"], true);
        assert_eq!(channel_send_calls.load(Ordering::Acquire), 1);

        // `muse.send` clientMessageId dedup
        let m1 = fc.rpc(
            "fc6",
            "muse.send",
            json!({ "content": "Give me a business status check", "clientMessageId": "outbox-muse-1" }),
        );
        assert_eq!(m1["ok"], true);
        let (_mop, enc_mev) = read_ws_frame(&mut fc.reader, false).unwrap().unwrap();
        let _ = fc.cipher.decrypt_frame_body(&enc_mev).unwrap();
        let m1_dup = fc.rpc(
            "fc7",
            "muse.send",
            json!({ "content": "Give me a business status check", "clientMessageId": "outbox-muse-1" }),
        );
        assert_eq!(m1_dup["ok"], true);
        assert_eq!(m1_dup["result"]["deduplicated"], true);

        // Over-limit attachments (> 3 files) rejected cleanly.
        let too_many = fc.rpc(
            "fc8",
            "chat.send",
            json!({
                "threadId": new_tid,
                "content": "Too many files",
                "attachments": [
                    { "name": "a.txt", "mimeType": "text/plain", "dataBase64": "QQ==" },
                    { "name": "b.txt", "mimeType": "text/plain", "dataBase64": "Qg==" },
                    { "name": "c.txt", "mimeType": "text/plain", "dataBase64": "Qw==" },
                    { "name": "d.txt", "mimeType": "text/plain", "dataBase64": "RA==" },
                ]
            }),
        );
        assert_eq!(too_many["ok"], false);
        assert_eq!(too_many["error"]["code"], "invalid_request");

        // Zero secret canary leaked across any chat/channel/muse response.
        let msgs = fc.rpc("fc9", "chat.messages.list", json!({ "threadId": new_tid }));
        let cmsgs = fc.rpc("fc10", "channels.messages.list", json!({ "channelId": channel.id }));
        let all = format!("{created}{send1}{ch_send}{m1}{msgs}{cmsgs}");
        assert!(!all.contains(canary), "Secret canary must never leak!");

        rt.shutdown();
    }

    #[test]
    fn b9_m04_briefing_approvals_messenger_locks_heartbeats_and_scope_guard() {
        let dir = tempfile::tempdir().unwrap();
        let db = Arc::new(Database::open(&dir.path().join("mbots.db")).unwrap());
        let workspace = Arc::new(WorkspaceRoot::new(dir.path().join("MBots")).unwrap());
        let secrets = Arc::new(SecretStore::new(dir.path().to_path_buf()));

        let canary = "sk-CANARY-M04-INBOX-SECRET-778899";
        secrets.set("composio_api_key", canary).unwrap();
        secrets
            .set("muse_messenger:telegram_bot_token", canary)
            .unwrap();

        let now = now_ms();
        {
            let conn = db.lock_conn().unwrap();
            conn.execute(
                "INSERT INTO minions
                 (id, name, role_id, character_id, palette_id, folder, permission_level, pinned_at, created_at, updated_at)
                 VALUES ('bot-cfo', 'Penny', 'cfo', 'kip', 'mint', 'penny', 'ask', ?1, ?1, ?1)",
                params![now],
            )
            .unwrap();
            conn.execute(
                "INSERT INTO action_approvals
                 (id, minion_id, minion_name, minion_role_name, minion_character_id, minion_palette_id,
                  app_name, tool_name, action_title, risk_level, summary_fields_json, arguments_json, status, created_at)
                 VALUES ('appr-m04-1', 'bot-cfo', 'Penny', 'CFO', 'kip', 'mint',
                         'Stripe', 'wire_invoice', 'Wire $2,400 invoice', 'money',
                         '[{\"label\":\"Recipient\",\"value\":\"Northstar\"}]', '{}', 'pending', ?1)",
                params![now],
            )
            .unwrap();
            conn.execute(
                "INSERT INTO automation_runs
                 (id, minion_id, minion_name, minion_role_name, minion_character_id, minion_palette_id,
                  automation_name, trigger_kind, status, summary_markdown, started_at, completed_at)
                 VALUES ('run-m04-1', 'bot-cfo', 'Penny', 'CFO', 'kip', 'mint',
                         'Morning Briefing', 'briefing', 'completed', 'All cashflow healthy.', ?1, ?1)",
                params![now - 10_000],
            )
            .unwrap();
        }
        let tg_lock = muse_messengers::dispatch_messenger_approval_challenge(
            &db,
            muse_messengers::DispatchMessengerApprovalInput {
                platform: "telegram".into(),
                target_kind: "action_approval".into(),
                target_id: "appr-tg-m04".into(),
                risk_level: "money".into(),
                summary: "Send $5,000 wire".into(),
            },
        )
        .unwrap();

        let rt = Arc::new(MobileGatewayRuntime::new_loopback_for_test_with_workspace(
            Arc::clone(&db),
            Arc::clone(&workspace),
            Arc::clone(&secrets),
        ));
        let ov = rt
            .update_config(UpdateMobileGatewayConfigInput {
                enabled: Some(true),
                port: Some(0),
                active_route_kind: Some("lan".into()),
                relay_url: None,
            })
            .unwrap();
        let port = ov.bound_port.unwrap();

        // 1. Read-only phone can read `briefing.get` and `approvals.list`, but gets `scope_denied` on `briefing.acknowledge` and `approvals.decide`!
        let ro_inv = rt
            .create_pairing_invite(Some("lan".into()), Some("read_only".into()), None)
            .unwrap();
        let ro_code = normalize_pairing_code(ro_inv.pairing_code.as_deref().unwrap());
        let mut ro = ws_connect_and_handshake(port, "pair", "phone-m04-ro", "lan", &ro_code, Some(&ro_inv.id))
            .expect("pair ro");
        assert_eq!(ro.rpc("ro0", "pair.complete", json!({}))["ok"], true);
        let ro_brief = ro.rpc("ro1", "briefing.get", json!({ "hoursBack": 24 }));
        assert_eq!(ro_brief["ok"], true);
        assert_eq!(ro_brief["result"]["briefing"]["runs"].as_array().unwrap().len(), 1);
        let ro_appr = ro.rpc("ro2", "approvals.list", json!({}));
        assert_eq!(ro_appr["ok"], true);
        assert_eq!(ro_appr["result"]["actionApprovals"].as_array().unwrap().len(), 1);
        assert_eq!(
            ro.rpc("ro3", "briefing.acknowledge", json!({}))["error"]["code"],
            "scope_denied"
        );
        assert_eq!(
            ro.rpc(
                "ro4",
                "approvals.decide",
                json!({ "targetKind": "action_approval", "targetId": "appr-m04-1", "decision": "approve" })
            )["error"]["code"],
            "scope_denied"
        );

        // 2. Full-control phone approves real action_approval, resolves Telegram high-risk lock, and acknowledges briefing!
        let fc_inv = rt
            .create_pairing_invite(Some("lan".into()), Some("full_control".into()), None)
            .unwrap();
        let fc_code = normalize_pairing_code(fc_inv.pairing_code.as_deref().unwrap());
        let mut fc = ws_connect_and_handshake(port, "pair", "phone-m04-fc", "lan", &fc_code, Some(&fc_inv.id))
            .expect("pair fc");
        assert_eq!(fc.rpc("fc0", "pair.complete", json!({}))["ok"], true);

        let decided = fc.rpc(
            "fc1",
            "approvals.decide",
            json!({
                "targetKind": "action_approval",
                "targetId": "appr-m04-1",
                "decision": "approve"
            }),
        );
        assert_eq!(decided["ok"], true);
        assert_eq!(decided["result"]["approval"]["status"], "approved");
        // Drain encrypted `approval.resolved` push event
        let (_op, enc_ev) = read_ws_frame(&mut fc.reader, false).unwrap().unwrap();
        let ev: JsonValue =
            serde_json::from_slice(&fc.cipher.decrypt_frame_body(&enc_ev).unwrap()).unwrap();
        assert_eq!(ev["event"], "approval.resolved");
        assert_eq!(db.get_action_approval("appr-m04-1").unwrap().status, "approved");

        let decided_tg = fc.rpc(
            "fc2",
            "approvals.decide",
            json!({
                "targetKind": "messenger_high_risk",
                "targetId": tg_lock.approval.id,
                "decision": "decline",
                "note": "Hold until Monday"
            }),
        );
        assert_eq!(decided_tg["ok"], true);
        assert_eq!(decided_tg["result"]["approval"]["status"], "declined");

        let ack_brief = fc.rpc("fc3", "briefing.acknowledge", json!({}));
        assert_eq!(ack_brief["ok"], true);
        assert_eq!(ack_brief["result"]["acknowledgedCount"], 1);

        let all = format!("{ro_brief}{ro_appr}{decided}{decided_tg}{ack_brief}");
        assert!(!all.contains(canary), "Secret canary must never leak!");

        rt.shutdown();
    }

    #[test]
    fn b9_m05_hire_bot_profile_apps_permissions_spaces_and_zero_secret_leak() {
        let dir = tempfile::tempdir().unwrap();
        let db = Arc::new(Database::open(&dir.path().join("mbots.db")).unwrap());
        let workspace = Arc::new(WorkspaceRoot::new(dir.path().join("MBots")).unwrap());
        let secrets = Arc::new(SecretStore::new(dir.path().to_path_buf()));

        let canary_store = "sk-CANARY-M05-STORE-9988";
        let canary_cfg = "sk-CANARY-M05-CONFIG-JSON-7766";
        secrets.set("composio_api_key", canary_store).unwrap();

        let now = now_ms();
        {
            let conn = db.lock_conn().unwrap();
            conn.execute(
                "INSERT INTO connected_apps
                 (id, kind, slug, name, category, icon_key, status, config_json, tools_cache_json, created_at, updated_at)
                 VALUES ('app-gmail', 'composio', 'gmail', 'Gmail', 'email', 'mail', 'connected', ?1,
                         '[{\"name\":\"send_email\"}]', ?2, ?2)",
                params![format!("{{\"secret\":\"{canary_cfg}\"}}"), now],
            )
            .unwrap();
        }
        let seeded_space =
            muse_spaces::create_muse_space_from_prompt(&db, "Track weekly deliverables").unwrap();

        let rt = Arc::new(MobileGatewayRuntime::new_loopback_for_test_with_workspace(
            Arc::clone(&db),
            Arc::clone(&workspace),
            Arc::clone(&secrets),
        ));
        let ov = rt
            .update_config(UpdateMobileGatewayConfigInput {
                enabled: Some(true),
                port: Some(0),
                active_route_kind: Some("lan".into()),
                relay_url: None,
            })
            .unwrap();
        let port = ov.bound_port.unwrap();

        // 1. Read-only phone can read roles & apps, but gets `scope_denied` on all M.05 write RPCs.
        let ro_inv = rt
            .create_pairing_invite(Some("lan".into()), Some("read_only".into()), None)
            .unwrap();
        let ro_code = normalize_pairing_code(ro_inv.pairing_code.as_deref().unwrap());
        let mut ro = ws_connect_and_handshake(port, "pair", "phone-m05-ro", "lan", &ro_code, Some(&ro_inv.id))
            .expect("pair ro");
        assert_eq!(ro.rpc("ro0", "pair.complete", json!({}))["ok"], true);
        let ro_roles = ro.rpc("ro1", "roles.list", json!({}));
        assert_eq!(ro_roles["ok"], true);
        assert!(!ro_roles["result"]["roles"].as_array().unwrap().is_empty());
        let ro_apps = ro.rpc("ro2", "apps.list", json!({}));
        assert_eq!(ro_apps["ok"], true);
        assert_eq!(ro_apps["result"]["apps"][0]["name"], "Gmail");
        assert!(ro_apps["result"]["apps"][0].get("configJson").is_none());

        for (idx, (method, params)) in [
            ("roles.create", json!({ "name": "Legal", "purpose": "Contracts", "instructions": "Review", "tone": "neutral" })),
            ("minions.create", json!({ "name": "Nova", "roleId": "sales" })),
            ("apps.permission.set", json!({ "minionId": "x", "appId": "app-gmail", "accessMode": "read_only" })),
            ("muse.spaces.toggle_pin", json!({ "spaceId": seeded_space.id })),
            ("muse.spaces.delete", json!({ "spaceId": seeded_space.id })),
        ]
        .into_iter()
        .enumerate()
        {
            let res = ro.rpc(&format!("ro-deny-{idx}"), method, params);
            assert_eq!(res["ok"], false, "{method} should deny read_only");
            assert_eq!(res["error"]["code"], "scope_denied");
        }

        // 2. Full-control phone creates a custom role, hires a bot, updates instructions/memory,
        //    sets Connected App permission, and pins/deletes an M Muse Space!
        let fc_inv = rt
            .create_pairing_invite(Some("lan".into()), Some("full_control".into()), None)
            .unwrap();
        let fc_code = normalize_pairing_code(fc_inv.pairing_code.as_deref().unwrap());
        let mut fc = ws_connect_and_handshake(port, "pair", "phone-m05-fc", "lan", &fc_code, Some(&fc_inv.id))
            .expect("pair fc");
        assert_eq!(fc.rpc("fc0", "pair.complete", json!({}))["ok"], true);

        let custom_role = fc.rpc(
            "fc1",
            "roles.create",
            json!({
                "name": "Growth Partner",
                "purpose": "Grow inbound leads",
                "instructions": "Audit funnel conversion weekly.",
                "tone": "emerald"
            }),
        );
        assert_eq!(custom_role["ok"], true);
        let role_id = custom_role["result"]["role"]["id"].as_str().unwrap().to_string();

        let hired = fc.rpc(
            "fc2",
            "minions.create",
            json!({
                "name": "Saffron",
                "roleId": role_id,
                "characterId": "saffron",
                "paletteId": "amber",
                "permissionLevel": "ask",
                "instructions": "Send weekly funnel recap every Friday.",
                "assignedComputerId": "auto"
            }),
        );
        assert_eq!(hired["ok"], true);
        let bot_id = hired["result"]["minion"]["id"].as_str().unwrap().to_string();
        assert_eq!(hired["result"]["minion"]["computerAssignmentMode"], "auto");

        // Update instructions, memory, and Connected App permission (Off -> Can act)
        assert_eq!(
            fc.rpc(
                "fc3",
                "minions.instructions.set",
                json!({ "minionId": bot_id, "content": "Updated Friday funnel checklist." })
            )["ok"],
            true
        );
        assert_eq!(
            fc.rpc(
                "fc4",
                "minions.memory.set",
                json!({ "minionId": bot_id, "content": "- Target CPA: $120" })
            )["ok"],
            true
        );
        let perm_set = fc.rpc(
            "fc5",
            "apps.permission.set",
            json!({ "minionId": bot_id, "appId": "app-gmail", "accessMode": "ask_to_act" }),
        );
        assert_eq!(perm_set["ok"], true);

        let profile = fc.rpc("fc6", "minions.profile.get", json!({ "minionId": bot_id }));
        assert_eq!(profile["ok"], true);
        assert!(profile["result"]["instructions"]
            .as_str()
            .unwrap()
            .contains("Updated Friday funnel checklist"));
        assert!(profile["result"]["memory"]
            .as_str()
            .unwrap()
            .contains("Target CPA: $120"));
        assert_eq!(profile["result"]["appPermissions"][0]["accessMode"], "ask_to_act");

        // Toggle Space pin & delete cleanly
        let toggled_pin = fc.rpc(
            "fc7",
            "muse.spaces.toggle_pin",
            json!({ "spaceId": seeded_space.id }),
        );
        assert_eq!(toggled_pin["ok"], true);
        assert_eq!(toggled_pin["result"]["space"]["pinned"], !seeded_space.pinned);
        let deleted = fc.rpc("fc8", "muse.spaces.delete", json!({ "spaceId": seeded_space.id }));
        assert_eq!(deleted["ok"], true);

        // Zero secret canary leaked from SecretStore OR connected_apps.config_json!
        let all_wire = format!("{ro_roles}{ro_apps}{custom_role}{hired}{perm_set}{profile}{toggled_pin}");
        assert!(!all_wire.contains(canary_store), "SecretStore canary leaked!");
        assert!(!all_wire.contains(canary_cfg), "ConnectedApp config_json secret leaked!");

        rt.shutdown();
    }

    #[test]
    fn b9_m06_usage_dashboard_quotas_budgets_crm_and_followup_approvals() {
        let dir = tempfile::tempdir().unwrap();
        let db = Arc::new(Database::open(&dir.path().join("mbots.db")).unwrap());
        let workspace = Arc::new(WorkspaceRoot::new(dir.path().join("ws")).unwrap());
        let broker = Arc::new(ApprovalBroker::default());
        let secrets = Arc::new(SecretStore::new(dir.path().to_path_buf()));
        let canary = "sk-CANARY-M06-USAGE-CRM-4455";
        secrets.set("composio_api_key", canary).unwrap();

        let now = now_ms();
        let bramble = service::create_minion_impl(&db, &workspace, "Bramble", "sales", "bramble", "sky", None).unwrap();
        let penny = service::create_minion_impl(&db, &workspace, "Penny", "cfo", "kip", "mint", None).unwrap();

        // Seed measured usage across bots + shared subscription quota + workspace budget triggering alert!
        let accounts = db.list_provider_accounts(None).unwrap();
        let claude_id = accounts.iter().find(|a| a.provider_id == "claude").unwrap().id.clone();
        {
            let conn = db.lock_conn().unwrap();
            conn.execute(
                "INSERT INTO provider_accounts
                 (id, computer_id, provider_id, name, profile_kind, profile_slug, enabled, auto_eligible, created_at, updated_at)
                 VALUES ('acc-m06-c2', 'local', 'claude', 'Claude Backup', 'isolated', 'backup', 1, 1, ?1, ?1)",
                params![now],
            ).unwrap();
        }
        db.insert_usage_record(&NewUsageRecord {
            source: "mbots".into(),
            dedup_key: Some("m06-u1".into()),
            computer_id: "local".into(),
            provider_id: "claude".into(),
            account_id: Some(claude_id.clone()),
            account_name_snapshot: "Claude Code (System)".into(),
            model_id: Some("claude-sonnet-4".into()),
            attempt_kind: "chat".into(),
            attempt_number: 1,
            status: "completed".into(),
            minion_id: Some(bramble.id.clone()),
            minion_name_snapshot: Some(bramble.name.clone()),
            thread_id: None,
            channel_id: None,
            automation_run_id: None,
            external_session_id: None,
            uncached_input_tokens: Some(12_000),
            cache_read_tokens: Some(3_000),
            cache_write_tokens: Some(0),
            output_tokens: Some(2_500),
            reasoning_tokens: None,
            usage_coverage: "measured".into(),
            estimated_cost_usd: Some(0.55),
            estimated_cache_savings_usd: Some(0.04),
            reported_cost_usd: Some(0.55),
            pricing_version: Some("v2026.1".into()),
            started_at: now - 600_000,
            completed_at: Some(now - 598_000),
            duration_ms: Some(2_000),
            selection_mode: Some("auto".into()),
            selection_reason: None,
            fallback_state: None,
        }).unwrap();

        let shared_snap = NewQuotaSnapshot {
            vendor_account_fingerprint: Some(format!(
                "sha256:{}",
                sha256_hex(b"shared-m06-sub")
            )),
            plan_label: Some("Claude Max".into()),
            window_label: "5h rolling".into(),
            used_percent: Some(58.0),
            resets_at: Some(now + 3_600_000),
            status: "available".into(),
            note: None,
            captured_at: now - 10_000,
        };
        db.replace_provider_quota_snapshots(&claude_id, std::slice::from_ref(&shared_snap)).unwrap();
        db.replace_provider_quota_snapshots("acc-m06-c2", &[shared_snap]).unwrap();

        db.create_usage_budget_now(&BudgetInput {
            scope_kind: "workspace".into(),
            scope_id: String::new(),
            source_mode: "mbots".into(),
            metric: "estimated_usd".into(),
            period: "day".into(),
            limit_units: 600_000, // $0.60
            warning_percent: 70,
            enabled: true,
        }).unwrap();
        db.evaluate_usage_budgets_now().unwrap();

        // Seed CRM stages, company, opted-in contact, deal, and pending customer follow-up
        let stages = db.list_crm_stages().unwrap();
        let stg_open = stages.iter().find(|s| s.outcome == "open").unwrap().id.clone();
        let stg_won = stages.iter().find(|s| s.outcome == "won").unwrap().id.clone();
        let company = db.save_crm_company(&crm::SaveCrmCompanyInput {
            id: None,
            name: "Northstar Corp".into(),
            domain: Some("northstar.io".into()),
            industry: Some("SaaS".into()),
            website: None,
            phone: None,
            location: Some("Austin".into()),
            summary: Some("Enterprise prospect".into()),
            owner_minion_id: Some(bramble.id.clone()),
            allow_duplicate: Some(true),
        }).unwrap();
        let contact = db.save_crm_contact(&crm::SaveCrmContactInput {
            id: None,
            company_id: Some(company.id.clone()),
            full_name: "Elena Vance".into(),
            job_title: Some("VP Ops".into()),
            email: Some("elena@northstar.io".into()),
            phone: None,
            preferred_channel: Some("email".into()),
            consent_status: Some("opted_in".into()),
            notes_summary: Some("Key champion".into()),
            owner_minion_id: Some(bramble.id.clone()),
        }).unwrap();
        let deal = db.save_crm_deal(&crm::SaveCrmDealInput {
            id: None,
            title: "Northstar Annual".into(),
            company_id: Some(company.id.clone()),
            primary_contact_id: Some(contact.id.clone()),
            stage_id: Some(stg_open.clone()),
            amount_minor: Some(4_500_000),
            currency: Some("USD".into()),
            manual_probability: None,
            clear_manual_probability: false,
            expected_close_date: None,
            close_reason: None,
            owner_minion_id: Some(bramble.id.clone()),
            next_step: Some("Send recap".into()),
            summary: Some("Annual contract".into()),
        }).unwrap();
        let followup = db.save_crm_followup(&crm_followups::SaveCrmFollowupInput {
            id: None,
            deal_id: Some(deal.id.clone()),
            company_id: Some(company.id.clone()),
            contact_id: Some(contact.id.clone()),
            minion_id: Some(bramble.id.clone()),
            due_at: now + 3_600_000,
            channel_kind: Some("test_inbox".into()),
            app_id: None,
            recipient_name: Some("Elena Vance".into()),
            recipient_email: "elena@northstar.io".into(),
            subject: "Initial Northstar Recap".into(),
            body: "Hi Elena, sending initial recap.".into(),
            attachment_item_ids: Vec::new(),
            mark_ready_for_review: true,
        }).unwrap();

        let mut rt = MobileGatewayRuntime::new(db.clone(), workspace, broker, secrets);
        rt.bind_host_override = Some("127.0.0.1".into());
        let ov = rt.update_config(UpdateMobileGatewayConfigInput {
            enabled: Some(true),
            port: Some(0),
            active_route_kind: Some("lan".into()),
            relay_url: None,
        }).unwrap();
        let port = ov.bound_port.unwrap();

        // 1. Read-only phone can inspect Usage & CRM, but is denied on all 7 M.06 write RPCs
        let ro_inv = rt.create_pairing_invite(Some("lan".into()), Some("read_only".into()), None).unwrap();
        let ro_code = normalize_pairing_code(ro_inv.pairing_code.as_deref().unwrap());
        let mut ro = ws_connect_and_handshake(port, "pair", "phone-m06-ro", "lan", &ro_code, Some(&ro_inv.id)).unwrap();
        assert_eq!(ro.rpc("ro0", "pair.complete", json!({}))["ok"], true);

        let ro_usage = ro.rpc("ro1", "usage.dashboard.get", json!({ "range": "7d", "groupBy": "bot" }));
        assert_eq!(ro_usage["ok"], true);
        assert_eq!(ro_usage["result"]["dashboard"]["totals"]["totalTokens"]["value"], 17_500);
        let limits = ro_usage["result"]["dashboard"]["limits"].as_array().unwrap();
        assert!(limits.iter().any(|l| l["sharedVerified"] == true && l["members"].as_array().unwrap().len() == 2));
        let alert_id = ro_usage["result"]["alerts"][0]["id"].as_str().unwrap().to_string();

        let ro_crm = ro.rpc("ro2", "crm.overview.get", json!({}));
        assert_eq!(ro_crm["ok"], true);
        assert_eq!(ro_crm["result"]["summary"]["openDealsCount"], 1);
        assert_eq!(ro_crm["result"]["summary"]["pendingFollowupsCount"], 1);
        assert_eq!(ro.rpc("ro3", "crm.deal.get", json!({ "dealId": deal.id }))["ok"], true);
        assert_eq!(ro.rpc("ro4", "crm.contact.get", json!({ "contactId": contact.id }))["ok"], true);

        for (idx, (method, params)) in [
            ("usage.alerts.acknowledge", json!({ "alertId": alert_id })),
            ("crm.deal.save", json!({ "title": "Blocked Deal" })),
            ("crm.deal.move_stage", json!({ "dealId": deal.id, "stageId": stg_won })),
            ("crm.note.add", json!({ "dealId": deal.id, "title": "Hi", "body": "Nope" })),
            ("crm.followup.revise", json!({ "followupId": followup.followup.id, "subject": "No" })),
            ("crm.followup.decide", json!({ "followupId": followup.followup.id, "action": "reject" })),
            ("crm.followup.stop", json!({ "followupId": followup.followup.id })),
        ].into_iter().enumerate() {
            let res = ro.rpc(&format!("ro-deny-{idx}"), method, params);
            assert_eq!(res["ok"], false, "{method} should deny read_only");
            assert_eq!(res["error"]["code"], "scope_denied");
        }

        // 2. Full-control phone dismisses budget alert, saves/moves/reassigns deal, adds note,
        //    verifies stale-revision rejection, revises follow-up, and approves+sends once!
        let fc_inv = rt.create_pairing_invite(Some("lan".into()), Some("full_control".into()), None).unwrap();
        let fc_code = normalize_pairing_code(fc_inv.pairing_code.as_deref().unwrap());
        let mut fc = ws_connect_and_handshake(port, "pair", "phone-m06-fc", "lan", &fc_code, Some(&fc_inv.id)).unwrap();
        assert_eq!(fc.rpc("fc0", "pair.complete", json!({}))["ok"], true);

        assert_eq!(fc.rpc("fc1", "usage.alerts.acknowledge", json!({ "alertId": alert_id }))["ok"], true);
        let usage_after = fc.rpc("fc2", "usage.dashboard.get", json!({ "range": "7d", "groupBy": "model" }));
        assert_eq!(usage_after["result"]["alerts"].as_array().unwrap().len(), 0);

        let created_deal = fc.rpc("fc3", "crm.deal.save", json!({
            "title": "Beta Expansion",
            "amountMinor": 1200000,
            "ownerMinionId": penny.id,
            "nextStep": "Send pilot scope"
        }));
        assert_eq!(created_deal["ok"], true);
        let created_deal_id = created_deal["result"]["deal"]["id"].as_str().unwrap().to_string();

        let moved = fc.rpc("fc4", "crm.deal.move_stage", json!({
            "dealId": created_deal_id,
            "stageId": stg_won,
            "closeReason": "Signed on mobile call"
        }));
        assert_eq!(moved["ok"], true);
        assert_eq!(moved["result"]["deal"]["stageOutcome"], "won");

        let note = fc.rpc("fc5", "crm.note.add", json!({
            "dealId": deal.id,
            "kind": "note",
            "title": "Mobile call recap",
            "body": "Elena requested revised Net-30 wording."
        }));
        assert_eq!(note["ok"], true);

        // Stale draft revision MUST be rejected before approval!
        let stale_try = fc.rpc("fc6", "crm.followup.decide", json!({
            "followupId": followup.followup.id,
            "action": "approve_and_send",
            "expectedDraftRevision": 999,
            "expectedDraftHash": followup.followup.draft_hash,
        }));
        assert_eq!(stale_try["ok"], false);
        assert_eq!(stale_try["error"]["code"], "stale_draft");

        // Revise follow-up -> increments draftRevision & updates draftHash
        let revised = fc.rpc("fc7", "crm.followup.revise", json!({
            "followupId": followup.followup.id,
            "subject": "Northstar Enterprise — Revised Net-30 Recap",
            "body": "Hi Elena, updated with Net-30 billing terms as requested."
        }));
        assert_eq!(revised["ok"], true);
        let rev_num = revised["result"]["followup"]["draftRevision"].as_i64().unwrap();
        let rev_hash = revised["result"]["followup"]["draftHash"].as_str().unwrap().to_string();
        assert!(rev_num > followup.followup.draft_revision);
        assert_ne!(rev_hash, followup.followup.draft_hash);

        // Approve & send exact revised draft once!
        let approved = fc.rpc("fc8", "crm.followup.decide", json!({
            "followupId": followup.followup.id,
            "action": "approve_and_send",
            "expectedDraftRevision": rev_num,
            "expectedDraftHash": rev_hash,
            "note": "Approved from mobile"
        }));
        assert_eq!(approved["ok"], true);
        assert_eq!(approved["result"]["followup"]["status"], "delivered");

        // Zero secret canary leaked across any Usage or CRM payload!
        let all_wire = format!("{ro_usage}{ro_crm}{usage_after}{created_deal}{moved}{note}{revised}{approved}");
        assert!(!all_wire.contains(canary), "Secret canary leaked on M.06 RPC!");

        rt.shutdown();
    }

    #[test]
    fn b9_m07_zero_knowledge_relay_e2ee_failover_and_revocation() {
        use std::collections::VecDeque;

        let dir = tempfile::tempdir().unwrap();
        let db = Arc::new(Database::open(&dir.path().join("mbots.db")).unwrap());
        let workspace = Arc::new(WorkspaceRoot::new(dir.path().join("ws")).unwrap());
        let broker = Arc::new(ApprovalBroker::default());
        let secrets = Arc::new(SecretStore::new(dir.path().to_path_buf()));
        let canary = "sk-CANARY-M07-RELAY-ZERO-KNOWLEDGE-9911";
        secrets.set("composio_api_key", canary).unwrap();
        let _ = service::create_minion_impl(&db, &workspace, "Bramble", "sales", "bramble", "sky", None).unwrap();

        let mut rt = MobileGatewayRuntime::new(db.clone(), workspace, broker, secrets);
        rt.bind_host_override = Some("127.0.0.1".into());

        // 1. Zero-cloud default: Relay route starts NOT ready and blocks pairing invites when empty.
        let ov_default = rt.get_overview().unwrap();
        let relay_default = ov_default
            .routes
            .iter()
            .find(|r| r.route_kind == "relay")
            .unwrap();
        assert!(!relay_default.ready);
        assert!(relay_default.ws_url.is_empty());
        assert!(rt
            .create_pairing_invite(Some("relay".into()), Some("full_control".into()), None)
            .is_err());

        // 2. Public plaintext http:// Relay URL is strictly rejected (TLS enforced).
        let bad_http = rt.update_config(UpdateMobileGatewayConfigInput {
            enabled: None,
            port: None,
            active_route_kind: None,
            relay_url: Some("http://relay.example.com".into()),
        });
        assert!(bad_http.is_err());

        // 3. Spin up an in-process zero-knowledge mock HTTP Relay server on loopback!
        let mock_listener = TcpListener::bind(("127.0.0.1", 0)).unwrap();
        let mock_port = mock_listener.local_addr().unwrap().port();
        mock_listener.set_nonblocking(true).unwrap();

        let to_host: Arc<Mutex<VecDeque<JsonValue>>> = Arc::new(Mutex::new(VecDeque::new()));
        let from_host: Arc<Mutex<VecDeque<JsonValue>>> = Arc::new(Mutex::new(VecDeque::new()));
        let observed_by_relay: Arc<Mutex<Vec<String>>> = Arc::new(Mutex::new(Vec::new()));
        let claimed_host_id: Arc<Mutex<Option<String>>> = Arc::new(Mutex::new(None));
        let host_closed: Arc<AtomicBool> = Arc::new(AtomicBool::new(false));
        let mock_stop: Arc<AtomicBool> = Arc::new(AtomicBool::new(false));

        let m_to_host = Arc::clone(&to_host);
        let m_from_host = Arc::clone(&from_host);
        let m_observed = Arc::clone(&observed_by_relay);
        let m_claimed = Arc::clone(&claimed_host_id);
        let m_closed = Arc::clone(&host_closed);
        let m_stop = Arc::clone(&mock_stop);

        let mock_thread = thread::spawn(move || {
            while !m_stop.load(Ordering::Acquire) {
                match mock_listener.accept() {
                    Ok((mut stream, _)) => {
                        let _ = stream.set_nonblocking(false);
                        let _ = stream.set_read_timeout(Some(Duration::from_secs(2)));
                        let mut reader = BufReader::new(stream.try_clone().unwrap());
                        let mut req_line = String::new();
                        if reader.read_line(&mut req_line).is_err() || req_line.is_empty() {
                            continue;
                        }
                        let path = req_line.split_whitespace().nth(1).unwrap_or("").to_string();
                        let mut content_len: usize = 0;
                        let mut host_hdr = String::new();
                        let mut token_hdr = String::new();
                        loop {
                            let mut h = String::new();
                            if reader.read_line(&mut h).is_err() || h.trim().is_empty() {
                                break;
                            }
                            if let Some((k, v)) = h.split_once(':') {
                                let kl = k.trim().to_ascii_lowercase();
                                let vl = v.trim().to_string();
                                if kl == "content-length" {
                                    content_len = vl.parse().unwrap_or(0);
                                } else if kl == "x-mbots-host-id" {
                                    host_hdr = vl;
                                } else if kl == "x-mbots-host-token" {
                                    token_hdr = vl;
                                }
                            }
                        }
                        let mut body_buf = vec![0u8; content_len];
                        if content_len > 0 {
                            let _ = reader.read_exact(&mut body_buf);
                        }
                        let body_str = String::from_utf8_lossy(&body_buf).to_string();

                        if path == "/relay/host/pull" {
                            assert!(!host_hdr.is_empty());
                            assert!(token_hdr.len() >= 32);
                            *m_claimed.lock().unwrap() = Some(host_hdr);
                            let mut out_frames = Vec::new();
                            let deadline = std::time::Instant::now() + Duration::from_millis(120);
                            while std::time::Instant::now() < deadline && !m_stop.load(Ordering::Acquire) {
                                let mut q = m_to_host.lock().unwrap();
                                while let Some(f) = q.pop_front() {
                                    out_frames.push(f);
                                }
                                drop(q);
                                if !out_frames.is_empty() {
                                    break;
                                }
                                thread::sleep(Duration::from_millis(15));
                            }
                            let resp_json = json!({ "ok": true, "frames": out_frames }).to_string();
                            let _ = write_http_response(&mut stream, "200 OK", "application/json", &resp_json);
                        } else if path == "/relay/host/push" {
                            m_observed.lock().unwrap().push(body_str.clone());
                            if let Ok(parsed) = serde_json::from_str::<JsonValue>(&body_str) {
                                if let Some(arr) = parsed["frames"].as_array() {
                                    let mut q = m_from_host.lock().unwrap();
                                    for item in arr {
                                        q.push_back(item.clone());
                                    }
                                }
                            }
                            let _ = write_http_response(&mut stream, "200 OK", "application/json", r#"{"ok":true,"delivered":1}"#);
                        } else if path == "/relay/host/close" {
                            m_closed.store(true, Ordering::Release);
                            let _ = write_http_response(&mut stream, "200 OK", "application/json", r#"{"ok":true}"#);
                        } else {
                            let _ = write_http_response(&mut stream, "404 Not Found", "application/json", r#"{"ok":false}"#);
                        }
                    }
                    Err(e) if e.kind() == std::io::ErrorKind::WouldBlock => {
                        thread::sleep(Duration::from_millis(10));
                    }
                    Err(_) => break,
                }
            }
        });

        // 4. Enable Phone Access with our loopback Relay URL -> route becomes ready & host claims room!
        let relay_http = format!("http://127.0.0.1:{mock_port}");
        let ov_relay = rt
            .update_config(UpdateMobileGatewayConfigInput {
                enabled: Some(true),
                port: Some(0),
                active_route_kind: Some("relay".into()),
                relay_url: Some(relay_http.clone()),
            })
            .unwrap();
        let relay_route = ov_relay.routes.iter().find(|r| r.route_kind == "relay").unwrap();
        assert!(relay_route.ready);
        assert!(relay_route.ws_url.starts_with(&format!("ws://127.0.0.1:{mock_port}/ws/mobile?host=")));

        let inv = rt
            .create_pairing_invite(Some("relay".into()), Some("full_control".into()), Some("Cellular Pixel".into()))
            .unwrap();
        let raw_code = normalize_pairing_code(inv.pairing_code.as_deref().unwrap());

        // Wait briefly for desktop's outbound relay loop to claim the room.
        for _ in 0..40 {
            if claimed_host_id.lock().unwrap().is_some() {
                break;
            }
            thread::sleep(Duration::from_millis(25));
        }
        assert_eq!(
            claimed_host_id.lock().unwrap().as_deref(),
            Some(ov_relay.host_device_id.as_str())
        );

        let wait_from_host = |q: &Arc<Mutex<VecDeque<JsonValue>>>| -> JsonValue {
            for _ in 0..120 {
                if let Some(item) = q.lock().unwrap().pop_front() {
                    return item;
                }
                thread::sleep(Duration::from_millis(20));
            }
            panic!("Timed out waiting for desktop relay push frame");
        };

        // 5. Simulate a relayed phone connecting via `open` -> `client_hello` -> `server_hello`!
        let conn_id = "rc-test-1";
        to_host.lock().unwrap().push_back(json!({
            "connId": conn_id,
            "kind": "open",
            "remoteHint": "203.0.113.42"
        }));

        let (c_priv, c_pub) = x25519_keypair().unwrap();
        let mut c_nonce = [0u8; 16];
        fill_os_random(&mut c_nonce).unwrap();
        let c_pub_b64 = base64url_encode(&c_pub);
        let c_nonce_b64 = base64url_encode(&c_nonce);
        let auth_proof = compute_client_pair_proof(&raw_code, &c_pub_b64, &c_nonce_b64, "phone-m07-cell", "relay");
        let client_hello = MobileClientHello {
            msg_type: "client_hello".into(),
            protocol: MOBILE_PROTOCOL_VERSION.into(),
            mode: "pair".into(),
            client_ephemeral_pub: c_pub_b64.clone(),
            client_nonce: c_nonce_b64.clone(),
            phone_id: "phone-m07-cell".into(),
            display_name: "Pixel Cellular".into(),
            platform: "android".into(),
            os_version: "Android 15".into(),
            app_version: "0.7.0".into(),
            route_kind: "relay".into(),
            invite_id: Some(inv.id.clone()),
            auth_proof,
        };
        let hello_text = serde_json::to_string(&client_hello).unwrap();
        observed_by_relay.lock().unwrap().push(hello_text.clone());
        to_host.lock().unwrap().push_back(json!({
            "connId": conn_id,
            "kind": "text",
            "text": hello_text
        }));

        let sh_frame = wait_from_host(&from_host);
        assert_eq!(sh_frame["kind"], "text");
        let sh: MobileServerHello = serde_json::from_str(sh_frame["text"].as_str().unwrap()).unwrap();
        let transcript = compute_handshake_transcript_hash(
            "pair",
            "phone-m07-cell",
            "relay",
            &c_pub_b64,
            &c_nonce_b64,
            &sh.host_device_id,
            &sh.host_fingerprint,
            &sh.server_ephemeral_pub,
            &sh.server_nonce,
        );
        assert_eq!(sh.server_proof, compute_server_proof(&raw_code, &transcript));
        let s_pub_vec = base64url_decode(&sh.server_ephemeral_pub).unwrap();
        let mut s_pub = [0u8; 32];
        s_pub.copy_from_slice(&s_pub_vec);
        let shared = x25519_shared_secret(&c_priv, &s_pub).unwrap();
        let mut client_cipher = SessionCipher::derive_with_domain(
            SessionRole::Client,
            &shared,
            &transcript,
            MOBILE_HKDF_INFO,
            MOBILE_FRAME_DOMAIN,
        );

        let mut relay_rpc = |id: &str, method: &str, params: JsonValue| -> JsonValue {
            let req = json!({ "kind": "rpc_request", "id": id, "method": method, "params": params });
            let enc = client_cipher.encrypt_frame_body(&serde_json::to_vec(&req).unwrap()).unwrap();
            let b64 = encode_standard_base64(&enc);
            observed_by_relay.lock().unwrap().push(b64.clone());
            to_host.lock().unwrap().push_back(json!({
                "connId": conn_id,
                "kind": "binary",
                "payloadBase64": b64
            }));
            let resp_frame = wait_from_host(&from_host);
            assert_eq!(resp_frame["kind"], "binary");
            let enc_resp = decode_standard_base64(resp_frame["payloadBase64"].as_str().unwrap()).unwrap();
            let pt = client_cipher.decrypt_frame_body(&enc_resp).unwrap();
            serde_json::from_slice(&pt).unwrap()
        };

        // 6. Complete pairing & run E2EE RPCs over Relay!
        let pair_resp = relay_rpc("m1", "pair.complete", json!({}));
        assert_eq!(pair_resp["ok"], true);
        let device_token = pair_resp["result"]["deviceToken"].as_str().unwrap().to_string();

        let id_resp = relay_rpc("m2", "host.identity", json!({}));
        assert_eq!(id_resp["ok"], true);
        let routes_arr = id_resp["result"]["availableRoutes"].as_array().unwrap();
        assert!(routes_arr.iter().any(|r| r["routeKind"] == "relay" && r["enabled"] == true));

        let ws_resp = relay_rpc("m3", "workspace.summary", json!({}));
        assert_eq!(ws_resp["ok"], true);
        assert_eq!(ws_resp["result"]["minions"][0]["name"], "Bramble");

        // 7. Broadcast live event over Relay -> arrives encrypted & decrypts cleanly!
        rt.broadcast_event("muse.heartbeat", json!({ "headline": "Secret boardroom update" }));
        let ev_frame = wait_from_host(&from_host);
        assert_eq!(ev_frame["kind"], "binary");
        let ev_pt = client_cipher
            .decrypt_frame_body(&decode_standard_base64(ev_frame["payloadBase64"].as_str().unwrap()).unwrap())
            .unwrap();
        let ev_json: JsonValue = serde_json::from_slice(&ev_pt).unwrap();
        assert_eq!(ev_json["event"], "muse.heartbeat");
        assert_eq!(ev_json["payload"]["headline"], "Secret boardroom update");

        // 8. Instant revocation over Relay delivers encrypted `session.revoked` + `close` frame!
        let ov_rev = rt.revoke_paired_phone("phone-m07-cell", Some("Revoked while on cellular".into())).unwrap();
        assert_eq!(ov_rev.paired_phones[0].status, "revoked");
        let rev_frame = wait_from_host(&from_host);
        assert_eq!(rev_frame["kind"], "binary");
        let rev_pt = client_cipher
            .decrypt_frame_body(&decode_standard_base64(rev_frame["payloadBase64"].as_str().unwrap()).unwrap())
            .unwrap();
        let rev_json: JsonValue = serde_json::from_slice(&rev_pt).unwrap();
        assert_eq!(rev_json["event"], "session.revoked");
        let close_frame = wait_from_host(&from_host);
        assert_eq!(close_frame["kind"], "close");

        // 9. ZERO-KNOWLEDGE ASSERTION: Relay saw ZERO plaintext secrets, tokens, pairing codes, or workspace data!
        let all_relay_seen = observed_by_relay.lock().unwrap().join("\n");
        assert!(!all_relay_seen.contains(&raw_code), "Pairing code must NEVER be visible to Relay!");
        assert!(!all_relay_seen.contains(&device_token), "deviceToken must NEVER be visible to Relay!");
        assert!(!all_relay_seen.contains("Bramble"), "Workspace bot names must NEVER be visible to Relay!");
        assert!(!all_relay_seen.contains("Secret boardroom update"), "Event payloads must NEVER be visible to Relay!");
        assert!(!all_relay_seen.contains(canary), "Desktop secrets must NEVER be visible to Relay!");

        // 10. Shutdown cleanly notifies `/relay/host/close`!
        rt.shutdown();
        assert!(host_closed.load(Ordering::Acquire), "Expected /relay/host/close on shutdown");

        mock_stop.store(true, Ordering::Release);
        let _ = mock_thread.join();
    }

    #[test]
    fn b9_m08_remote_browser_screencast_control_scope_and_revoke_cleanup() {
        let dir = tempfile::tempdir().unwrap();
        let db = Arc::new(Database::open(&dir.path().join("mbots.db")).unwrap());
        let workspace = Arc::new(WorkspaceRoot::new(dir.path().join("ws")).unwrap());
        let broker = Arc::new(ApprovalBroker::default());
        let secrets = Arc::new(SecretStore::new(dir.path().to_path_buf()));
        let bramble =
            service::create_minion_impl(&db, &workspace, "Bramble", "sales", "bramble", "sky", None)
                .unwrap();

        let mut rt = MobileGatewayRuntime::new(db.clone(), workspace, broker, secrets);
        rt.bind_host_override = Some("127.0.0.1".into());
        let ov = rt
            .update_config(UpdateMobileGatewayConfigInput {
                enabled: Some(true),
                port: Some(0),
                active_route_kind: Some("lan".into()),
                relay_url: None,
            })
            .unwrap();
        let port = ov.bound_port.unwrap();

        // 1. Read-only phone can inspect status, but is strictly denied open/control/input/close.
        let ro_inv = rt
            .create_pairing_invite(Some("lan".into()), Some("read_only".into()), None)
            .unwrap();
        let ro_code = normalize_pairing_code(ro_inv.pairing_code.as_deref().unwrap());
        let mut ro =
            ws_connect_and_handshake(port, "pair", "phone-m08-ro", "lan", &ro_code, Some(&ro_inv.id))
                .unwrap();
        assert_eq!(ro.rpc("ro0", "pair.complete", json!({}))["ok"], true);
        assert_eq!(
            ro.rpc("ro1", "browser.status", json!({ "minionId": bramble.id }))["ok"],
            true
        );
        for (idx, (method, params)) in [
            ("browser.open", json!({ "minionId": bramble.id })),
            ("browser.control", json!({ "minionId": bramble.id, "action": "take" })),
            ("browser.input", json!({ "minionId": bramble.id, "action": "tap", "xNorm": 0.5, "yNorm": 0.5 })),
            ("browser.close", json!({ "minionId": bramble.id })),
        ]
        .into_iter()
        .enumerate()
        {
            let res = ro.rpc(&format!("ro-deny-{idx}"), method, params);
            assert_eq!(res["ok"], false, "{method} should deny read_only");
            assert_eq!(res["error"]["code"], "scope_denied");
        }

        // 2. Full-control phone opens Remote Browser in Watch Only mode -> valid PNG frame!
        let fc_inv = rt
            .create_pairing_invite(Some("lan".into()), Some("full_control".into()), None)
            .unwrap();
        let fc_code = normalize_pairing_code(fc_inv.pairing_code.as_deref().unwrap());
        let mut fc =
            ws_connect_and_handshake(port, "pair", "phone-m08-fc", "lan", &fc_code, Some(&fc_inv.id))
                .unwrap();
        assert_eq!(fc.rpc("fc0", "pair.complete", json!({}))["ok"], true);

        let opened = fc.rpc("fc1", "browser.open", json!({ "minionId": bramble.id }));
        assert_eq!(opened["ok"], true);
        assert_eq!(opened["result"]["status"]["running"], true);
        assert_eq!(opened["result"]["status"]["streaming"], true);
        assert!(opened["result"]["status"]["controlOwnerPhoneId"].is_null());
        let png_b64 = opened["result"]["frame"]["dataBase64"].as_str().unwrap();
        let png_bytes = decode_standard_base64(png_b64).unwrap();
        assert!(png_bytes.starts_with(b"\x89PNG\r\n\x1a\n"), "Expected valid PNG frame!");

        let drain_event = |client: &mut TestWsClient| -> JsonValue {
            let (op, enc) = read_ws_frame(&mut client.reader, false)
                .expect("read pushed event")
                .expect("expected pushed event frame");
            assert_eq!(op, 0x2);
            let pt = client.cipher.decrypt_frame_body(&enc).unwrap();
            let ev: JsonValue = serde_json::from_slice(&pt).unwrap();
            assert_eq!(ev["kind"], "event");
            ev
        };

        // Drain the two pushed events (`browser.status`, `browser.frame`) emitted with browser.open
        assert_eq!(drain_event(&mut fc)["event"], "browser.status");
        assert_eq!(drain_event(&mut fc)["event"], "browser.frame");

        // 3. Input while still in Watch Only mode MUST be rejected with `control_required`!
        let blocked_tap = fc.rpc(
            "fc2",
            "browser.input",
            json!({ "minionId": bramble.id, "action": "tap", "xNorm": 0.5, "yNorm": 0.5 }),
        );
        assert_eq!(blocked_tap["ok"], false);
        assert_eq!(blocked_tap["error"]["code"], "control_required");

        // 4. Take Control -> dangerous URLs rejected; tap/type/navigate/back succeed; typed password never logged!
        let taken = fc.rpc(
            "fc3",
            "browser.control",
            json!({ "minionId": bramble.id, "action": "take" }),
        );
        assert_eq!(taken["ok"], true);
        assert_eq!(taken["result"]["status"]["controlOwnerPhoneId"], "phone-m08-fc");
        assert_eq!(drain_event(&mut fc)["event"], "browser.status");
        assert_eq!(drain_event(&mut fc)["event"], "browser.frame");

        let bad_url = fc.rpc(
            "fc4",
            "browser.input",
            json!({ "minionId": bramble.id, "action": "navigate", "url": "file:///etc/passwd" }),
        );
        assert_eq!(bad_url["ok"], false);
        assert_eq!(bad_url["error"]["code"], "invalid_url");

        let tapped = fc.rpc(
            "fc5",
            "browser.input",
            json!({ "minionId": bramble.id, "action": "tap", "xNorm": 0.5, "yNorm": 0.5 }),
        );
        assert_eq!(tapped["ok"], true);
        assert_eq!(drain_event(&mut fc)["event"], "browser.status");
        assert_eq!(drain_event(&mut fc)["event"], "browser.frame");

        let typed_secret = "SuperSecretPassword-M08-9941!";
        let typed = fc.rpc(
            "fc6",
            "browser.input",
            json!({ "minionId": bramble.id, "action": "type", "text": typed_secret }),
        );
        assert_eq!(typed["ok"], true);
        assert_eq!(drain_event(&mut fc)["event"], "browser.status");
        assert_eq!(drain_event(&mut fc)["event"], "browser.frame");

        let navigated = fc.rpc(
            "fc7",
            "browser.input",
            json!({ "minionId": bramble.id, "action": "navigate", "url": "https://stripe.com/billing" }),
        );
        assert_eq!(navigated["ok"], true);
        assert_eq!(navigated["result"]["status"]["canGoBack"], true);
        assert_eq!(drain_event(&mut fc)["event"], "browser.status");
        assert_eq!(drain_event(&mut fc)["event"], "browser.frame");

        let backed = fc.rpc(
            "fc8",
            "browser.input",
            json!({ "minionId": bramble.id, "action": "back" }),
        );
        assert_eq!(backed["ok"], true);
        assert!(backed["result"]["status"]["currentUrl"].as_str().unwrap().contains("northstar"));
        assert_eq!(drain_event(&mut fc)["event"], "browser.status");
        assert_eq!(drain_event(&mut fc)["event"], "browser.frame");

        // Verify typed password NEVER touched `mobile_activity_log`!
        let logs = db.list_mobile_activity_log(50).unwrap();
        let logs_str = json!(logs).to_string();
        assert!(!logs_str.contains(typed_secret), "Typed browser input must NEVER be logged!");

        // 5. Revoking the phone immediately releases control & stops streaming!
        rt.revoke_paired_phone("phone-m08-fc", Some("Test revoke".into())).unwrap();
        let st_after_revoke = ro.rpc("ro-after", "browser.status", json!({ "minionId": bramble.id }));
        assert_eq!(st_after_revoke["ok"], true);
        assert!(st_after_revoke["result"]["status"]["controlOwnerPhoneId"].is_null());
        assert_eq!(st_after_revoke["result"]["status"]["streaming"], false);

        rt.shutdown();
    }

    #[test]
    fn b9_m09_disconnect_during_approval_and_upgrade_recovery() {
        let dir = tempfile::tempdir().unwrap();
        let db_path = dir.path().join("mbots.db");
        let db = Arc::new(Database::open(&db_path).unwrap());
        let workspace = Arc::new(WorkspaceRoot::new(dir.path().join("ws")).unwrap());
        let broker = Arc::new(ApprovalBroker::default());
        let secrets = Arc::new(SecretStore::new(dir.path().to_path_buf()));

        // Verify schema is at v28 and Phone Access defaults OFF with zero sockets.
        {
            let conn = db.lock_conn().unwrap();
            let ver: i64 = conn
                .query_row("PRAGMA user_version", [], |r| r.get(0))
                .unwrap();
            assert_eq!(ver, 28);
        }

        let bramble =
            service::create_minion_impl(&db, &workspace, "Bramble", "sales", "bramble", "sky", None)
                .unwrap();
        let now = now_ms();

        // Seed an action approval + Telegram high-risk lock + CRM deal & customer follow-up.
        {
            let conn = db.lock_conn().unwrap();
            conn.execute(
                "INSERT INTO action_approvals
                 (id, minion_id, minion_name, minion_role_name, minion_character_id, minion_palette_id,
                  app_id, app_name, app_icon_key, tool_name, action_title, risk_level,
                  summary_fields_json, arguments_json, status, created_at)
                 VALUES
                 ('appr-m09-1', ?1, 'Bramble', 'Sales', 'bramble', 'sky',
                  NULL, 'Stripe', 'credit-card', 'create_payout', 'Send $1,200 invoice', 'money',
                  '[]', '{}', 'pending', ?2)",
                params![bramble.id, now],
            )
            .unwrap();
        }
        let tg_lock = muse_messengers::dispatch_messenger_approval_challenge(
            &db,
            muse_messengers::DispatchMessengerApprovalInput {
                platform: "telegram".into(),
                target_kind: "action_approval".into(),
                target_id: "appr-tg-m09".into(),
                risk_level: "destructive".into(),
                summary: "Archive old sales folder".into(),
            },
        )
        .unwrap();
        let stages = db.list_crm_stages().unwrap();
        let stg_open = stages.iter().find(|s| s.outcome == "open").unwrap().id.clone();
        let company = db
            .save_crm_company(&crm::SaveCrmCompanyInput {
                id: None,
                name: "M09 Co".into(),
                domain: Some("m09.io".into()),
                industry: None,
                website: None,
                phone: None,
                location: None,
                summary: None,
                owner_minion_id: Some(bramble.id.clone()),
                allow_duplicate: Some(true),
            })
            .unwrap();
        let contact = db
            .save_crm_contact(&crm::SaveCrmContactInput {
                id: None,
                company_id: Some(company.id.clone()),
                full_name: "Alex Buyer".into(),
                job_title: None,
                email: Some("alex@m09.io".into()),
                phone: None,
                preferred_channel: Some("email".into()),
                consent_status: Some("opted_in".into()),
                notes_summary: None,
                owner_minion_id: Some(bramble.id.clone()),
            })
            .unwrap();
        let deal = db
            .save_crm_deal(&crm::SaveCrmDealInput {
                id: None,
                title: "M09 Deal".into(),
                company_id: Some(company.id.clone()),
                primary_contact_id: Some(contact.id.clone()),
                stage_id: Some(stg_open),
                amount_minor: Some(2_500_000),
                currency: Some("USD".into()),
                manual_probability: None,
                clear_manual_probability: false,
                expected_close_date: None,
                close_reason: None,
                owner_minion_id: Some(bramble.id.clone()),
                next_step: None,
                summary: None,
            })
            .unwrap();
        let followup = db
            .save_crm_followup(&crm_followups::SaveCrmFollowupInput {
                id: None,
                deal_id: Some(deal.id.clone()),
                company_id: Some(company.id.clone()),
                contact_id: Some(contact.id.clone()),
                minion_id: Some(bramble.id.clone()),
                due_at: now + 3_600_000,
                channel_kind: Some("test_inbox".into()),
                app_id: None,
                recipient_name: Some("Alex Buyer".into()),
                recipient_email: "alex@m09.io".into(),
                subject: "M09 Final Contract".into(),
                body: "Hi Alex, attached final contract.".into(),
                attachment_item_ids: Vec::new(),
                mark_ready_for_review: true,
            })
            .unwrap();

        let mut rt = MobileGatewayRuntime::new(db.clone(), workspace, broker, secrets);
        rt.bind_host_override = Some("127.0.0.1".into());
        let ov = rt
            .update_config(UpdateMobileGatewayConfigInput {
                enabled: Some(true),
                port: Some(0),
                active_route_kind: Some("lan".into()),
                relay_url: None,
            })
            .unwrap();
        let port = ov.bound_port.unwrap();

        let inv = rt
            .create_pairing_invite(Some("lan".into()), Some("full_control".into()), None)
            .unwrap();
        let code = normalize_pairing_code(inv.pairing_code.as_deref().unwrap());
        let mut client =
            ws_connect_and_handshake(port, "pair", "phone-m09-accept", "lan", &code, Some(&inv.id))
                .unwrap();
        let pair_res = client.rpc("m0", "pair.complete", json!({}));
        assert_eq!(pair_res["ok"], true);
        let token = pair_res["result"]["deviceToken"].as_str().unwrap().to_string();

        // Approve CRM follow-up once & Telegram high-risk lock once, then simulate immediate disconnect!
        let f_ok = client.rpc(
            "m1",
            "crm.followup.decide",
            json!({
                "followupId": followup.followup.id,
                "action": "approve_and_send",
                "expectedDraftRevision": followup.followup.draft_revision,
                "expectedDraftHash": followup.followup.draft_hash,
            }),
        );
        assert_eq!(f_ok["ok"], true);
        assert_eq!(f_ok["result"]["followup"]["status"], "delivered");

        let tg_ok = client.rpc(
            "m2",
            "approvals.decide",
            json!({
                "targetKind": "messenger_high_risk",
                "targetId": tg_lock.approval.id,
                "decision": "approve",
            }),
        );
        assert_eq!(tg_ok["ok"], true);

        // Drop socket abruptly (disconnect-during-approval scenario) and reconnect with deviceToken!
        drop(client);
        thread::sleep(Duration::from_millis(60));
        let mut reconnected = ws_connect_and_handshake(
            port,
            "session",
            "phone-m09-accept",
            "lan",
            &token,
            None,
        )
        .unwrap();

        // 1. Desktop truth already reflects delivered follow-up (deliveryCount == 1) & resolved TG lock!
        let inbox = reconnected.rpc("m3", "approvals.list", json!({}));
        assert_eq!(inbox["ok"], true);
        assert!(!inbox["result"]["highRiskMessengerLocks"]
            .as_array()
            .unwrap()
            .iter()
            .any(|l| l["id"] == tg_lock.approval.id));

        // 2. Duplicate retry of already-delivered CRM follow-up MUST NOT send a second email!
        let dup_followup = reconnected.rpc(
            "m4",
            "crm.followup.decide",
            json!({
                "followupId": followup.followup.id,
                "action": "approve_and_send",
                "expectedDraftRevision": followup.followup.draft_revision,
                "expectedDraftHash": followup.followup.draft_hash,
            }),
        );
        assert_eq!(dup_followup["ok"], false, "Already-delivered follow-up must reject duplicate send!");

        let detail = db.get_crm_followup_detail(&followup.followup.id).unwrap();
        assert_eq!(detail.deliveries.len(), 1, "Follow-up MUST be delivered strictly once!");

        // 3. Duplicate retry of already-resolved Telegram high-risk lock is rejected cleanly!
        let dup_tg = reconnected.rpc(
            "m5",
            "approvals.decide",
            json!({
                "targetKind": "messenger_high_risk",
                "targetId": tg_lock.approval.id,
                "decision": "approve",
            }),
        );
        assert_eq!(dup_tg["ok"], false);

        rt.shutdown();
        // Verify reopening SQLite cleanly preserves all workspace & paired phone data (restart recovery).
        let db_reopened = Database::open(&db_path).unwrap();
        assert_eq!(db_reopened.list_minions().unwrap().len(), 1);
        assert_eq!(db_reopened.list_paired_phones_raw().unwrap().len(), 1);
    }
}
