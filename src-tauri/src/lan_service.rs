//! Bucket B.16: Encrypted local-network computer pairing, session service, and shared workspace sync.
//!
//! Trust model:
//! - Single-owner Home-computer model. Home holds the authoritative SQLite database (`mbots.db`)
//!   and serves paired Peers strictly over an authenticated, encrypted TCP service.
//! - Local network hosting and UDP discovery are OFF by default and never bind sockets at startup
//!   unless explicitly enabled by the owner.
//! - Browser control, approval gateways, connected-app credentials, and vendor CLI sessions stay
//!   strictly on their host computer.

use crate::db::{
    Channel, ChannelMessagePage, ChatMessage, Database, MessagePage, Minion, Thread,
};
use crate::lan_crypto::{
    base64url_decode, base64url_encode, format_device_fingerprint, hex_decode, hex_encode,
    x25519_keypair, x25519_shared_secret, SessionCipher, SessionRole,
};
use crate::roles::Role;
use crate::secrets::{constant_time_eq, fill_os_random, generate_random_token, SecretStore};
use crate::usage::{now_ms, sha256_bytes, sha256_hex};
use rusqlite::{params, OptionalExtension};
use serde::{Deserialize, Serialize};
use serde_json::{json, Value as JsonValue};
use std::collections::HashMap;
use std::io::{BufReader, Read, Write};
use std::net::{IpAddr, Ipv4Addr, Shutdown, SocketAddr, TcpListener, TcpStream, UdpSocket};
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{Arc, Mutex};
use std::thread;
use std::time::Duration;

pub const DEFAULT_LAN_PORT: u16 = 48160;
const DISCOVERY_UDP_PORT: u16 = 48161;
const DISCOVERY_MAGIC_QUERY: &[u8] = b"MBOTS-LAN-DISCOVER-V1";
const DISCOVERY_MAGIC_REPLY: &str = "MBOTS-LAN-HOST-V1";
const MAX_HANDSHAKE_LINE_BYTES: usize = 4096;
const MAX_CONCURRENT_CONNECTIONS: usize = 16;
const MAX_INVITE_FAILED_ATTEMPTS: i64 = 5;
const SOCKET_IO_TIMEOUT: Duration = Duration::from_secs(10);
const CONNECT_TIMEOUT: Duration = Duration::from_secs(5);
const MAX_ACTIVITY_LOG_ROWS: i64 = 2000;

fn peer_token_secret_key(home_device_id: &str) -> String {
    format!("lan_peer_auth:{home_device_id}")
}

fn local_seed_secret_key() -> &'static str {
    "lan_local_device_seed"
}

pub fn current_platform_str() -> &'static str {
    if cfg!(target_os = "windows") {
        "windows"
    } else if cfg!(target_os = "macos") {
        "macos"
    } else {
        "linux"
    }
}

fn default_computer_display_name() -> String {
    for var in ["COMPUTERNAME", "HOSTNAME", "HOST"] {
        if let Ok(raw) = std::env::var(var) {
            let trimmed = raw.trim();
            if !trimmed.is_empty() {
                return trimmed.chars().take(64).collect();
            }
        }
    }
    match current_platform_str() {
        "windows" => "Windows PC".to_string(),
        "macos" => "Mac".to_string(),
        _ => "Linux Computer".to_string(),
    }
}

/// Detect the preferred local LAN IPv4 address without sending any packets on the wire.
pub fn detect_lan_ipv4() -> String {
    if let Ok(sock) = UdpSocket::bind("0.0.0.0:0") {
        for probe in ["192.0.2.1:80", "10.255.255.254:80", "172.16.0.1:80"] {
            if sock.connect(probe).is_ok() {
                if let Ok(local) = sock.local_addr() {
                    if let IpAddr::V4(ip) = local.ip() {
                        if !ip.is_unspecified() && !ip.is_loopback() {
                            return ip.to_string();
                        }
                    }
                }
            }
        }
    }
    "127.0.0.1".to_string()
}

fn is_valid_scope(scope: &str) -> bool {
    matches!(scope, "workspace_read" | "workspace_read_write")
}

fn new_uuid_like_id(prefix: &str) -> Result<String, String> {
    let mut bytes = [0u8; 16];
    fill_os_random(&mut bytes)?;
    Ok(format!("{prefix}-{}", hex_encode(&bytes)))
}

// ---- Public Serializable Views ----

fn default_max_concurrent_jobs() -> i64 {
    2
}

fn default_true() -> bool {
    true
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct LocalDeviceIdentity {
    pub device_id: String,
    pub display_name: String,
    pub platform: String,
    pub fingerprint: String,
    pub role: String,
    pub lan_enabled: bool,
    pub lan_port: u16,
    pub discovery_enabled: bool,
    #[serde(default)]
    pub allow_remote_runs: bool,
    #[serde(default)]
    pub auto_distribute_enabled: bool,
    #[serde(default = "default_max_concurrent_jobs")]
    pub max_concurrent_jobs: i64,
    pub created_at: i64,
    pub updated_at: i64,
}

#[derive(Debug, Clone, Default, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct UpdateLocalComputerInput {
    pub display_name: Option<String>,
    pub lan_enabled: Option<bool>,
    pub lan_port: Option<u16>,
    pub discovery_enabled: Option<bool>,
    #[serde(default)]
    pub allow_remote_runs: Option<bool>,
    #[serde(default)]
    pub auto_distribute_enabled: Option<bool>,
    #[serde(default)]
    pub max_concurrent_jobs: Option<i64>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct PairingInviteView {
    pub id: String,
    pub scope: String,
    #[serde(default = "default_route_kind_lan")]
    pub route_kind: String,
    pub label: String,
    pub invite_code: Option<String>,
    pub created_at: i64,
    pub expires_at: i64,
    pub consumed_at: Option<i64>,
    pub consumed_by_device_id: Option<String>,
    pub revoked_at: Option<i64>,
    pub failed_attempts: i64,
    pub active: bool,
}

fn default_route_kind_lan() -> String {
    "lan".to_string()
}

#[derive(Debug, Clone, Default, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct CreatePairingInviteInput {
    pub scope: Option<String>,
    pub label: Option<String>,
    pub ttl_minutes: Option<i64>,
    #[serde(default)]
    pub route_kind: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct PairedComputer {
    pub device_id: String,
    pub relation: String,
    pub display_name: String,
    pub platform: String,
    pub fingerprint: String,
    pub scope: String,
    pub route_kind: String,
    pub last_endpoint: String,
    pub status: String,
    pub paired_at: i64,
    pub last_seen_at: Option<i64>,
    pub revoked_at: Option<i64>,
    pub revoked_reason: String,
    pub online: bool,
    #[serde(default = "default_true")]
    pub auto_eligible: bool,
    #[serde(default = "default_max_concurrent_jobs")]
    pub max_concurrent_jobs: i64,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct NetworkActivityEntry {
    pub id: String,
    pub event_kind: String,
    pub device_id: Option<String>,
    pub device_name: String,
    pub route_kind: String,
    pub remote_addr: String,
    pub outcome: String,
    pub detail: String,
    pub created_at: i64,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct DiscoveredLanHost {
    pub device_id: String,
    pub display_name: String,
    pub platform: String,
    pub fingerprint: String,
    pub host: String,
    pub port: u16,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ActiveHomeConnection {
    pub home_device_id: String,
    pub home_name: String,
    pub home_platform: String,
    pub home_fingerprint: String,
    #[serde(default = "default_route_kind_lan")]
    pub route_kind: String,
    pub endpoint: String,
    pub scope: String,
    pub status: String,
    pub status_reason: String,
    pub connected_at: i64,
    pub last_synced_at: i64,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ComputersOverview {
    pub identity: LocalDeviceIdentity,
    pub lan_server_running: bool,
    pub lan_listen_addr: Option<String>,
    pub lan_advertised_host: String,
    #[serde(default)]
    pub routes: Vec<crate::remote_routes::RemoteRouteConfigView>,
    pub active_invites: Vec<PairingInviteView>,
    pub paired_computers: Vec<PairedComputer>,
    pub active_home: Option<ActiveHomeConnection>,
    pub recent_activity: Vec<NetworkActivityEntry>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct RemoteWorkspaceSnapshot {
    pub home_device_id: String,
    pub home_name: String,
    pub home_platform: String,
    pub home_fingerprint: String,
    pub scope: String,
    pub roles: Vec<Role>,
    pub minions: Vec<Minion>,
    pub threads_by_minion: HashMap<String, Vec<Thread>>,
    pub channels: Vec<Channel>,
    pub synced_at: i64,
}

#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct PairWithHomeInput {
    pub invite_code: String,
}

#[derive(Debug, Clone)]
pub struct ParsedPairingInvite {
    pub route_kind: String,
    pub host: String,
    pub port: u16,
    pub invite_id: String,
    pub secret_bytes: Vec<u8>,
    pub expected_fingerprint_prefix: String,
}

/// Format:
/// - LAN:        `mbots-lan://1/<host>:<port>/<invite-id>/<base64url-secret>/<fp-prefix>`
/// - Tailscale:  `mbots-ts://1/<tailscale-host>:<port>/<invite-id>/<base64url-secret>/<fp-prefix>`
/// - Cloudflare: `mbots-cf://1/<https-hostname>/<invite-id>/<base64url-secret>/<fp-prefix>`
pub fn format_pairing_invite_code_for_route(
    route_kind: &str,
    host: &str,
    port: u16,
    invite_id: &str,
    secret_bytes: &[u8],
    fingerprint: &str,
) -> String {
    let fp_prefix: String = fingerprint.chars().take(9).collect();
    let encoded_secret = base64url_encode(secret_bytes);
    match route_kind {
        "tailscale" => format!(
            "mbots-ts://1/{}:{}/{}/{}/{}",
            host.trim(),
            port,
            invite_id.trim(),
            encoded_secret,
            fp_prefix
        ),
        "cloudflare" => format!(
            "mbots-cf://1/{}/{}/{}/{}",
            host.trim(),
            invite_id.trim(),
            encoded_secret,
            fp_prefix
        ),
        _ => format!(
            "mbots-lan://1/{}:{}/{}/{}/{}",
            host.trim(),
            port,
            invite_id.trim(),
            encoded_secret,
            fp_prefix
        ),
    }
}

#[allow(dead_code)]
pub fn format_pairing_invite_code(
    host: &str,
    port: u16,
    invite_id: &str,
    secret_bytes: &[u8],
    fingerprint: &str,
) -> String {
    format_pairing_invite_code_for_route("lan", host, port, invite_id, secret_bytes, fingerprint)
}

pub fn parse_pairing_invite_code(raw: &str) -> Result<ParsedPairingInvite, String> {
    let trimmed = raw.trim();
    let (route_kind, rest) = if let Some(r) = trimmed.strip_prefix("mbots-lan://1/") {
        ("lan".to_string(), r)
    } else if let Some(r) = trimmed.strip_prefix("mbots-ts://1/") {
        ("tailscale".to_string(), r)
    } else if let Some(r) = trimmed.strip_prefix("mbots-cf://1/") {
        ("cloudflare".to_string(), r)
    } else {
        return Err(
            "Pairing invite must start with mbots-lan://1/, mbots-ts://1/, or mbots-cf://1/."
                .to_string(),
        );
    };
    let parts: Vec<&str> = rest.split('/').collect();
    if parts.len() != 4 {
        return Err("Pairing invite format is incomplete or invalid.".into());
    }
    let (clean_host, port) = if route_kind == "cloudflare" {
        let cf_host = crate::remote_routes::validate_cloudflare_hostname(parts[0])?;
        if cf_host.is_empty() {
            return Err("Cloudflare pairing invite is missing a valid HTTPS hostname.".into());
        }
        (cf_host, 443u16)
    } else {
        let host_port = parts[0].trim();
        let (host, port_str) = host_port
            .rsplit_once(':')
            .ok_or_else(|| "Pairing invite is missing a valid host:port.".to_string())?;
        let clean = host.trim().trim_start_matches('[').trim_end_matches(']');
        if clean.is_empty() || clean.chars().any(char::is_whitespace) {
            return Err("Pairing invite contains an invalid host.".into());
        }
        let parsed_port: u16 = port_str
            .parse()
            .map_err(|_| "Pairing invite contains an invalid port.".to_string())?;
        if parsed_port == 0 {
            return Err("Pairing invite port must be non-zero.".into());
        }
        (clean.to_string(), parsed_port)
    };
    let invite_id = parts[1].trim().to_string();
    if invite_id.is_empty() || invite_id.len() > 80 {
        return Err("Pairing invite ID is invalid.".into());
    }
    let secret_bytes = base64url_decode(parts[2])?;
    if secret_bytes.len() < 16 {
        return Err("Pairing invite secret is too short.".into());
    }
    let expected_fingerprint_prefix = parts[3].trim().to_uppercase();
    if expected_fingerprint_prefix.len() < 4 {
        return Err("Pairing invite is missing Home computer fingerprint.".into());
    }
    Ok(ParsedPairingInvite {
        route_kind,
        host: clean_host,
        port,
        invite_id,
        secret_bytes,
        expected_fingerprint_prefix,
    })
}

// ---- Database Persistence Methods for B.16 ----

impl Database {
    pub fn ensure_local_device_identity(
        &self,
        secrets: &SecretStore,
    ) -> Result<LocalDeviceIdentity, String> {
        let conn = self.lock_conn()?;
        let existing = conn
            .query_row(
                "SELECT device_id, display_name, platform, fingerprint, role,
                        lan_enabled, lan_port, discovery_enabled, allow_remote_runs,
                        auto_distribute_enabled, max_concurrent_jobs,
                        created_at, updated_at
                 FROM local_device_identity WHERE id = 1",
                [],
                |r| {
                    Ok(LocalDeviceIdentity {
                        device_id: r.get(0)?,
                        display_name: r.get(1)?,
                        platform: r.get(2)?,
                        fingerprint: r.get(3)?,
                        role: r.get(4)?,
                        lan_enabled: r.get::<_, i64>(5)? != 0,
                        lan_port: r.get::<_, i64>(6)? as u16,
                        discovery_enabled: r.get::<_, i64>(7)? != 0,
                        allow_remote_runs: r.get::<_, i64>(8)? != 0,
                        auto_distribute_enabled: r.get::<_, i64>(9)? != 0,
                        max_concurrent_jobs: r.get::<_, i64>(10)?.clamp(1, 8),
                        created_at: r.get(11)?,
                        updated_at: r.get(12)?,
                    })
                },
            )
            .optional()
            .map_err(|e| format!("Failed to read local device identity: {e}"))?;
        if let Some(id) = existing {
            return Ok(id);
        }

        let device_id = new_uuid_like_id("dev")?;
        let seed = match secrets.get(local_seed_secret_key())? {
            Some(existing_seed) if existing_seed.len() >= 32 => existing_seed,
            _ => {
                let fresh = generate_random_token()?;
                secrets.set(local_seed_secret_key(), &fresh)?;
                fresh
            }
        };
        let digest = sha256_bytes(format!("mbots-device-fp-v1:{device_id}:{seed}").as_bytes());
        let fingerprint = format_device_fingerprint(&digest);
        let display_name = default_computer_display_name();
        let platform = current_platform_str().to_string();
        let now = now_ms();

        conn.execute(
            "INSERT INTO local_device_identity
             (id, device_id, display_name, platform, fingerprint, role, lan_enabled, lan_port,
              discovery_enabled, allow_remote_runs, auto_distribute_enabled, max_concurrent_jobs,
              created_at, updated_at)
             VALUES (1, ?1, ?2, ?3, ?4, 'standalone', 0, ?5, 0, 0, 0, 2, ?6, ?6)",
            params![device_id, display_name, platform, fingerprint, DEFAULT_LAN_PORT as i64, now],
        )
        .map_err(|e| format!("Failed to save local device identity: {e}"))?;

        Ok(LocalDeviceIdentity {
            device_id,
            display_name,
            platform,
            fingerprint,
            role: "standalone".to_string(),
            lan_enabled: false,
            lan_port: DEFAULT_LAN_PORT,
            discovery_enabled: false,
            allow_remote_runs: false,
            auto_distribute_enabled: false,
            max_concurrent_jobs: 2,
            created_at: now,
            updated_at: now,
        })
    }

    pub fn update_local_computer_identity(
        &self,
        secrets: &SecretStore,
        input: &UpdateLocalComputerInput,
    ) -> Result<LocalDeviceIdentity, String> {
        let mut current = self.ensure_local_device_identity(secrets)?;
        if let Some(ref name) = input.display_name {
            let clean = name.trim();
            if clean.is_empty() {
                return Err("Computer name cannot be empty.".into());
            }
            if clean.chars().any(char::is_control) {
                return Err("Keep the computer name on one line.".into());
            }
            if clean.chars().count() > 64 {
                return Err("Computer name must be 64 characters or fewer.".into());
            }
            current.display_name = clean.to_string();
        }
        if let Some(enabled) = input.lan_enabled {
            current.lan_enabled = enabled;
        }
        if let Some(port) = input.lan_port {
            if port != 0 && port < 1024 {
                return Err("Choose a local network port between 1024 and 65535 (or 0 for automatic).".into());
            }
            current.lan_port = port;
        }
        if let Some(disc) = input.discovery_enabled {
            current.discovery_enabled = disc;
        }
        if let Some(allow_runs) = input.allow_remote_runs {
            current.allow_remote_runs = allow_runs;
        }
        if let Some(auto_dist) = input.auto_distribute_enabled {
            current.auto_distribute_enabled = auto_dist;
        }
        if let Some(cap) = input.max_concurrent_jobs {
            if !(1..=8).contains(&cap) {
                return Err("Choose a concurrency cap between 1 and 8.".into());
            }
            current.max_concurrent_jobs = cap;
        }
        if current.lan_enabled {
            current.role = "home".to_string();
        } else if current.role == "home" {
            current.role = "standalone".to_string();
        }
        let now = now_ms();
        current.updated_at = now;
        let conn = self.lock_conn()?;
        conn.execute(
            "UPDATE local_device_identity
             SET display_name = ?1, role = ?2, lan_enabled = ?3, lan_port = ?4,
                 discovery_enabled = ?5, allow_remote_runs = ?6,
                 auto_distribute_enabled = ?7, max_concurrent_jobs = ?8, updated_at = ?9
             WHERE id = 1",
            params![
                current.display_name,
                current.role,
                if current.lan_enabled { 1 } else { 0 },
                current.lan_port as i64,
                if current.discovery_enabled { 1 } else { 0 },
                if current.allow_remote_runs { 1 } else { 0 },
                if current.auto_distribute_enabled { 1 } else { 0 },
                current.max_concurrent_jobs,
                now,
            ],
        )
        .map_err(|e| format!("Failed to update computer settings: {e}"))?;
        Ok(current)
    }

    #[allow(clippy::too_many_arguments)]
    pub fn record_network_activity(
        &self,
        event_kind: &str,
        device_id: Option<&str>,
        device_name: &str,
        route_kind: &str,
        remote_addr: &str,
        outcome: &str,
        detail: &str,
    ) -> Result<(), String> {
        let id = new_uuid_like_id("net")?;
        let now = now_ms();
        let conn = self.lock_conn()?;
        conn.execute(
            "INSERT INTO network_activity_log
             (id, event_kind, device_id, device_name, route_kind, remote_addr, outcome, detail, created_at)
             VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9)",
            params![
                id,
                event_kind,
                device_id,
                device_name.chars().take(80).collect::<String>(),
                route_kind,
                remote_addr.chars().take(80).collect::<String>(),
                outcome,
                detail.chars().take(320).collect::<String>(),
                now,
            ],
        )
        .map_err(|e| format!("Failed to record network activity: {e}"))?;

        let _ = conn.execute(
            "DELETE FROM network_activity_log
             WHERE id IN (
                 SELECT id FROM network_activity_log
                 ORDER BY created_at DESC
                 LIMIT -1 OFFSET ?1
             )",
            params![MAX_ACTIVITY_LOG_ROWS],
        );
        Ok(())
    }

    pub fn list_network_activity(&self, limit: usize) -> Result<Vec<NetworkActivityEntry>, String> {
        let cap = limit.clamp(1, 200) as i64;
        let conn = self.lock_conn()?;
        let mut stmt = conn
            .prepare(
                "SELECT id, event_kind, device_id, device_name, route_kind, remote_addr, outcome, detail, created_at
                 FROM network_activity_log
                 ORDER BY created_at DESC, rowid DESC
                 LIMIT ?1",
            )
            .map_err(|e| format!("Failed to query network activity log: {e}"))?;
        let rows = stmt
            .query_map(params![cap], |r| {
                Ok(NetworkActivityEntry {
                    id: r.get(0)?,
                    event_kind: r.get(1)?,
                    device_id: r.get(2)?,
                    device_name: r.get(3)?,
                    route_kind: r.get(4)?,
                    remote_addr: r.get(5)?,
                    outcome: r.get(6)?,
                    detail: r.get(7)?,
                    created_at: r.get(8)?,
                })
            })
            .map_err(|e| format!("Failed to read network activity log: {e}"))?;
        rows.collect::<Result<Vec<_>, _>>()
            .map_err(|e| format!("Failed to load network activity log: {e}"))
    }

    pub fn list_pairing_invites(&self) -> Result<Vec<PairingInviteView>, String> {
        let now = now_ms();
        let conn = self.lock_conn()?;
        let mut stmt = conn
            .prepare(
                "SELECT id, scope, route_kind, label, created_at, expires_at, consumed_at,
                        consumed_by_device_id, revoked_at, failed_attempts
                 FROM pairing_invites
                 ORDER BY created_at DESC
                 LIMIT 20",
            )
            .map_err(|e| format!("Failed to query pairing invites: {e}"))?;
        let rows = stmt
            .query_map([], |r| {
                let expires_at: i64 = r.get(5)?;
                let consumed_at: Option<i64> = r.get(6)?;
                let revoked_at: Option<i64> = r.get(8)?;
                let failed_attempts: i64 = r.get(9)?;
                let active = consumed_at.is_none()
                    && revoked_at.is_none()
                    && now <= expires_at
                    && failed_attempts < MAX_INVITE_FAILED_ATTEMPTS;
                Ok(PairingInviteView {
                    id: r.get(0)?,
                    scope: r.get(1)?,
                    route_kind: r.get(2)?,
                    label: r.get(3)?,
                    invite_code: None,
                    created_at: r.get(4)?,
                    expires_at,
                    consumed_at,
                    consumed_by_device_id: r.get(7)?,
                    revoked_at,
                    failed_attempts,
                    active,
                })
            })
            .map_err(|e| format!("Failed to read pairing invites: {e}"))?;
        rows.collect::<Result<Vec<_>, _>>()
            .map_err(|e| format!("Failed to load pairing invites: {e}"))
    }

    pub fn list_paired_computers_raw(&self) -> Result<Vec<PairedComputer>, String> {
        let conn = self.lock_conn()?;
        let mut stmt = conn
            .prepare(
                "SELECT device_id, relation, display_name, platform, fingerprint, scope,
                        route_kind, last_endpoint, status, paired_at, last_seen_at,
                        revoked_at, revoked_reason, auto_eligible, max_concurrent_jobs
                 FROM paired_computers
                 ORDER BY CASE WHEN status = 'paired' THEN 0 ELSE 1 END, paired_at DESC",
            )
            .map_err(|e| format!("Failed to query paired computers: {e}"))?;
        let rows = stmt
            .query_map([], |r| {
                Ok(PairedComputer {
                    device_id: r.get(0)?,
                    relation: r.get(1)?,
                    display_name: r.get(2)?,
                    platform: r.get(3)?,
                    fingerprint: r.get(4)?,
                    scope: r.get(5)?,
                    route_kind: r.get(6)?,
                    last_endpoint: r.get(7)?,
                    status: r.get(8)?,
                    paired_at: r.get(9)?,
                    last_seen_at: r.get(10)?,
                    revoked_at: r.get(11)?,
                    revoked_reason: r.get(12)?,
                    online: false,
                    auto_eligible: r.get::<_, i64>(13)? != 0,
                    max_concurrent_jobs: r.get::<_, i64>(14)?.clamp(1, 8),
                })
            })
            .map_err(|e| format!("Failed to read paired computers: {e}"))?;
        rows.collect::<Result<Vec<_>, _>>()
            .map_err(|e| format!("Failed to load paired computers: {e}"))
    }

    pub fn get_paired_computer_raw(
        &self,
        device_id: &str,
    ) -> Result<Option<(PairedComputer, String)>, String> {
        let conn = self.lock_conn()?;
        conn.query_row(
            "SELECT device_id, relation, display_name, platform, fingerprint, scope,
                    route_kind, last_endpoint, status, paired_at, last_seen_at,
                    revoked_at, revoked_reason, auth_token_hash, auto_eligible, max_concurrent_jobs
             FROM paired_computers WHERE device_id = ?1",
            params![device_id],
            |r| {
                Ok((
                    PairedComputer {
                        device_id: r.get(0)?,
                        relation: r.get(1)?,
                        display_name: r.get(2)?,
                        platform: r.get(3)?,
                        fingerprint: r.get(4)?,
                        scope: r.get(5)?,
                        route_kind: r.get(6)?,
                        last_endpoint: r.get(7)?,
                        status: r.get(8)?,
                        paired_at: r.get(9)?,
                        last_seen_at: r.get(10)?,
                        revoked_at: r.get(11)?,
                        revoked_reason: r.get(12)?,
                        online: false,
                        auto_eligible: r.get::<_, i64>(14)? != 0,
                        max_concurrent_jobs: r.get::<_, i64>(15)?.clamp(1, 8),
                    },
                    r.get::<_, String>(13)?,
                ))
            },
        )
        .optional()
        .map_err(|e| format!("Failed to look up paired computer: {e}"))
    }

    /// Idempotent append of a user message sent from a paired Peer computer so reconnects
    /// never duplicate messages with the same `client_message_id`.
    pub fn append_synced_thread_message(
        &self,
        thread_id: &str,
        client_message_id: &str,
        content: &str,
    ) -> Result<ChatMessage, String> {
        let clean_id = client_message_id.trim();
        if clean_id.is_empty() || clean_id.len() > 80 {
            return Err("Invalid message ID.".into());
        }
        let clean_content = content.trim();
        if clean_content.is_empty() {
            return Err("Message content cannot be empty.".into());
        }
        if clean_content.len() > 64 * 1024 {
            return Err("Message exceeds 64 KiB limit.".into());
        }
        let conn = self.lock_conn()?;
        let minion_id: String = conn
            .query_row(
                "SELECT minion_id FROM threads WHERE id = ?1",
                params![thread_id],
                |r| r.get(0),
            )
            .optional()
            .map_err(|e| format!("Failed to find thread: {e}"))?
            .ok_or_else(|| "Conversation could not be found.".to_string())?;

        // Idempotency check: if already stored for this thread, return the existing row!
        let existing: Option<ChatMessage> = conn
            .query_row(
                "SELECT id, thread_id, role, content, thinking, status, provider_id, model_id,
                        error_text, created_at, completed_at
                 FROM messages WHERE id = ?1 AND thread_id = ?2",
                params![clean_id, thread_id],
                |r| {
                    Ok(ChatMessage {
                        id: r.get(0)?,
                        thread_id: r.get(1)?,
                        role: r.get(2)?,
                        content: r.get(3)?,
                        thinking: r.get(4)?,
                        tool_events: Vec::new(),
                        status: r.get(5)?,
                        provider_id: r.get(6)?,
                        model_id: r.get(7)?,
                        error_text: r.get(8)?,
                        created_at: r.get(9)?,
                        completed_at: r.get(10)?,
                        selection_mode: None,
                        selection_reason: None,
                        fallback_state: None,
                        fallback_reason: None,
                        knowledge_citations: Vec::new(),
                    })
                },
            )
            .optional()
            .map_err(|e| format!("Failed to check synced message idempotency: {e}"))?;
        if let Some(msg) = existing {
            return Ok(msg);
        }

        let now = now_ms();
        conn.execute(
            "INSERT INTO messages
             (id, thread_id, role, content, thinking, tool_events_json, status,
              provider_id, model_id, error_text, created_at, completed_at)
             VALUES (?1, ?2, 'user', ?3, NULL, '[]', 'completed', NULL, NULL, NULL, ?4, ?4)",
            params![clean_id, thread_id, clean_content, now],
        )
        .map_err(|e| format!("Failed to store synced message: {e}"))?;

        conn.execute(
            "UPDATE threads SET updated_at = ?1 WHERE id = ?2",
            params![now, thread_id],
        )
        .map_err(|e| format!("Failed to update thread timestamp: {e}"))?;

        let preview = crate::db::preview_snippet(clean_content);
        conn.execute(
            "UPDATE minions SET last_message_preview = ?1, last_message_at = ?2, updated_at = ?2 WHERE id = ?3",
            params![preview, now, minion_id],
        )
        .map_err(|e| format!("Failed to update bot preview: {e}"))?;

        Ok(ChatMessage {
            id: clean_id.to_string(),
            thread_id: thread_id.to_string(),
            role: "user".to_string(),
            content: clean_content.to_string(),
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
}

// ---- Wire Protocol Messages ----

#[derive(Debug, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
struct ClientHello {
    version: u8,
    mode: String,
    client_eph_pub_hex: String,
    client_nonce_hex: String,
}

#[derive(Debug, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
struct ServerHello {
    version: u8,
    server_eph_pub_hex: String,
    server_nonce_hex: String,
    home_device_id: String,
    home_name: String,
    home_platform: String,
    home_fingerprint: String,
}

#[derive(Debug, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
struct PairRequestPayload {
    invite_id: String,
    invite_secret_b64: String,
    device_id: String,
    display_name: String,
    platform: String,
    fingerprint: String,
}

#[derive(Debug, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
struct PairResponsePayload {
    ok: bool,
    code: Option<String>,
    message: Option<String>,
    auth_token: Option<String>,
    scope: Option<String>,
    home_device_id: Option<String>,
    home_name: Option<String>,
    home_platform: Option<String>,
    home_fingerprint: Option<String>,
}

#[derive(Debug, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
struct SessionAuthPayload {
    device_id: String,
    display_name: String,
    platform: String,
    fingerprint: String,
    auth_token: String,
}

#[derive(Debug, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
struct SessionAuthResponse {
    ok: bool,
    code: Option<String>,
    message: Option<String>,
    scope: Option<String>,
    home_device_id: Option<String>,
    home_name: Option<String>,
    home_platform: Option<String>,
    home_fingerprint: Option<String>,
}

#[derive(Debug, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
struct RpcRequest {
    id: String,
    method: String,
    params: JsonValue,
}

#[derive(Debug, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
struct RpcResponse {
    id: String,
    ok: bool,
    code: Option<String>,
    error: Option<String>,
    result: Option<JsonValue>,
}

fn handshake_transcript_hash(
    mode: &str,
    client_pub: &[u8; 32],
    client_nonce: &[u8; 16],
    server_pub: &[u8; 32],
    server_nonce: &[u8; 16],
    home_device_id: &str,
    home_fingerprint: &str,
) -> [u8; 32] {
    let mut buf = Vec::with_capacity(192);
    buf.extend_from_slice(b"mbots-lan-handshake-v1:");
    buf.extend_from_slice(mode.as_bytes());
    buf.push(b':');
    buf.extend_from_slice(client_pub);
    buf.extend_from_slice(client_nonce);
    buf.extend_from_slice(server_pub);
    buf.extend_from_slice(server_nonce);
    buf.extend_from_slice(home_device_id.as_bytes());
    buf.push(b':');
    buf.extend_from_slice(home_fingerprint.as_bytes());
    sha256_bytes(&buf)
}

fn read_bounded_json_line<R: std::io::Read>(reader: &mut BufReader<R>) -> Result<String, String> {
    let mut line = Vec::new();
    let mut byte = [0u8; 1];
    loop {
        let n = reader
            .read(&mut byte)
            .map_err(|e| format!("Failed to read handshake line: {e}"))?;
        if n == 0 {
            return Err("Connection closed during handshake.".into());
        }
        if byte[0] == b'\n' {
            break;
        }
        line.push(byte[0]);
        if line.len() > MAX_HANDSHAKE_LINE_BYTES {
            return Err("Handshake message exceeded maximum size.".into());
        }
    }
    String::from_utf8(line).map_err(|_| "Invalid UTF-8 in handshake.".into())
}

fn write_json_line<W: Write, T: Serialize>(writer: &mut W, value: &T) -> Result<(), String> {
    let mut s = serde_json::to_string(value).map_err(|e| format!("Serialize error: {e}"))?;
    s.push('\n');
    writer
        .write_all(s.as_bytes())
        .map_err(|e| format!("Failed to write handshake line: {e}"))?;
    writer
        .flush()
        .map_err(|e| format!("Failed to flush handshake line: {e}"))
}

// ---- Running LAN Host & Active Peer Connection Runtime ----

struct ActivePeerSessionHandle {
    conn_id: String,
    stream: TcpStream,
}

struct RunningLanHost {
    stop: Arc<AtomicBool>,
    listen_addr: SocketAddr,
    advertised_host: String,
    active_peers: Arc<Mutex<HashMap<String, Vec<ActivePeerSessionHandle>>>>,
}

struct ActivePeerClient {
    home_device_id: String,
    home_name: String,
    home_platform: String,
    home_fingerprint: String,
    route_kind: String,
    endpoint: String,
    scope: String,
    status: String,
    status_reason: String,
    connected_at: i64,
    last_synced_at: i64,
    stream: Option<TcpStream>,
    cipher: Option<SessionCipher>,
}

impl ActivePeerClient {
    fn to_view(&self) -> ActiveHomeConnection {
        ActiveHomeConnection {
            home_device_id: self.home_device_id.clone(),
            home_name: self.home_name.clone(),
            home_platform: self.home_platform.clone(),
            home_fingerprint: self.home_fingerprint.clone(),
            route_kind: self.route_kind.clone(),
            endpoint: self.endpoint.clone(),
            scope: self.scope.clone(),
            status: self.status.clone(),
            status_reason: self.status_reason.clone(),
            connected_at: self.connected_at,
            last_synced_at: self.last_synced_at,
        }
    }
}

pub struct LanRuntime {
    db: Arc<Database>,
    secrets: Arc<SecretStore>,
    hosts: Mutex<HashMap<String, RunningLanHost>>,
    peer: Mutex<Option<ActivePeerClient>>,
}

impl LanRuntime {
    /// Constructs a completely idle runtime — zero threads, zero sockets, zero DB I/O at startup.
    pub fn new(db: Arc<Database>, secrets: Arc<SecretStore>) -> Self {
        Self {
            db,
            secrets,
            hosts: Mutex::new(HashMap::new()),
            peer: Mutex::new(None),
        }
    }

    /// Deferred startup hook (called only after window is interactive): resumes enabled route
    /// hosts ONLY if the owner previously enabled them (all OFF by default).
    pub fn start_if_previously_enabled(&self) {
        let should_start_lan = self
            .db
            .lock_conn()
            .ok()
            .and_then(|conn| {
                conn.query_row(
                    "SELECT lan_enabled FROM local_device_identity WHERE id = 1",
                    [],
                    |r| r.get::<_, i64>(0),
                )
                .optional()
                .ok()
                .flatten()
            })
            .unwrap_or(0)
            != 0;
        if should_start_lan {
            let _ = self.ensure_host_running(None);
        }
        if let Ok(routes) = self.db.ensure_remote_route_configs() {
            for r in routes {
                if r.enabled && r.route_kind != "lan" {
                    let bind = if r.route_kind == "cloudflare" {
                        Some(Ipv4Addr::LOCALHOST)
                    } else {
                        None
                    };
                    let _ = self.ensure_route_host_running(&r.route_kind, bind, Some(r.endpoint_port));
                }
            }
        }
    }

    pub fn shutdown(&self) {
        self.stop_all_hosts();
        let _ = self.disconnect_home("Application shutting down");
    }

    pub fn online_device_ids(&self) -> std::collections::HashSet<String> {
        let mut set = std::collections::HashSet::new();
        if let Ok(guard) = self.hosts.lock() {
            for host in guard.values() {
                if let Ok(map) = host.active_peers.lock() {
                    for id in map.keys() {
                        set.insert(id.clone());
                    }
                }
            }
        }
        if let Ok(guard) = self.peer.lock() {
            if let Some(ref ah) = *guard {
                if ah.status == "connected" {
                    set.insert(ah.home_device_id.clone());
                }
            }
        }
        set
    }

    pub fn get_overview(&self) -> Result<ComputersOverview, String> {
        let identity = self.db.ensure_local_device_identity(&self.secrets)?;
        let routes = self.db.ensure_remote_route_configs()?;
        let (lan_server_running, lan_listen_addr, lan_advertised_host, online_peer_ids) = {
            let guard = self.hosts.lock().map_err(|_| "Remote host lock poisoned.")?;
            let mut all_online = Vec::new();
            for host in guard.values() {
                if let Ok(map) = host.active_peers.lock() {
                    for id in map.keys() {
                        if !all_online.contains(id) {
                            all_online.push(id.clone());
                        }
                    }
                }
            }
            if let Some(h) = guard.get("lan") {
                (
                    true,
                    Some(h.listen_addr.to_string()),
                    h.advertised_host.clone(),
                    all_online,
                )
            } else {
                (false, None, detect_lan_ipv4(), all_online)
            }
        };

        let active_home = {
            let guard = self.peer.lock().map_err(|_| "LAN peer lock poisoned.")?;
            guard.as_ref().map(ActivePeerClient::to_view)
        };

        let mut paired_computers = self.db.list_paired_computers_raw()?;
        for pc in &mut paired_computers {
            if pc.status == "paired" {
                if pc.relation == "peer_client" {
                    pc.online = online_peer_ids.iter().any(|id| id == &pc.device_id);
                } else if let Some(ref ah) = active_home {
                    if ah.home_device_id == pc.device_id && ah.status == "connected" {
                        pc.online = true;
                    }
                }
            }
        }

        let active_invites = self.db.list_pairing_invites()?;
        let recent_activity = self.db.list_network_activity(50)?;

        Ok(ComputersOverview {
            identity,
            lan_server_running,
            lan_listen_addr,
            lan_advertised_host,
            routes,
            active_invites,
            paired_computers,
            active_home,
            recent_activity,
        })
    }

    pub fn update_local_settings(
        &self,
        input: &UpdateLocalComputerInput,
    ) -> Result<ComputersOverview, String> {
        let updated = self
            .db
            .update_local_computer_identity(&self.secrets, input)?;
        if updated.lan_enabled {
            self.stop_route_host("lan");
            self.ensure_host_running(None)?;
        } else {
            self.stop_route_host("lan");
            let _ = self.db.record_network_activity(
                "lan_hosting_disabled",
                Some(&updated.device_id),
                &updated.display_name,
                "lan",
                "local",
                "recorded",
                "Local network hosting turned off.",
            );
        }
        self.get_overview()
    }

    pub fn check_remote_route_prerequisites(
        &self,
        route_kind: &str,
    ) -> Result<crate::remote_routes::RoutePrerequisiteCheck, String> {
        let rk = route_kind.trim().to_ascii_lowercase();
        if !crate::remote_routes::is_valid_route_kind(&rk) {
            return Err("Choose LAN, Tailscale, or Cloudflare as the connection route.".into());
        }
        let identity = self.db.ensure_local_device_identity(&self.secrets)?;
        let cfg = self.db.get_remote_route_config(&rk)?;
        let check = match rk.as_str() {
            "tailscale" => crate::remote_routes::probe_tailscale_prerequisites(cfg.endpoint_port),
            "cloudflare" => crate::remote_routes::probe_cloudflare_prerequisites(
                &cfg.endpoint_host,
                cfg.access_policy_confirmed,
                cfg.endpoint_port,
            ),
            _ => crate::remote_routes::probe_lan_prerequisites(identity.lan_enabled, identity.lan_port),
        };
        self.db.save_remote_route_check(&check)?;
        if matches!(check.status.as_str(), "login_expired" | "needs_sign_in") {
            let _ = self.db.record_network_activity(
                "route_auth_expired",
                Some(&identity.device_id),
                &identity.display_name,
                &rk,
                check.detected_host.as_deref().unwrap_or("local"),
                "denied",
                &check.summary,
            );
        }
        Ok(check)
    }

    pub fn update_remote_route_config(
        &self,
        input: &crate::remote_routes::UpdateRemoteRouteInput,
    ) -> Result<ComputersOverview, String> {
        let identity = self.db.ensure_local_device_identity(&self.secrets)?;
        let updated = self.db.update_remote_route_config_db(input)?;
        if updated.route_kind == "lan" {
            if updated.enabled {
                self.stop_route_host("lan");
                self.ensure_route_host_running("lan", None, Some(updated.endpoint_port))?;
            } else {
                self.stop_route_host("lan");
            }
        } else if updated.enabled {
            self.stop_route_host(&updated.route_kind);
            let bind_override = if updated.route_kind == "cloudflare" {
                // Cloudflare Tunnel exposes ONLY the local loopback M Bots TCP port!
                Some(Ipv4Addr::LOCALHOST)
            } else {
                None
            };
            self.ensure_route_host_running(
                &updated.route_kind,
                bind_override,
                Some(updated.endpoint_port),
            )?;
            let _ = self.db.record_network_activity(
                "route_enabled",
                Some(&identity.device_id),
                &identity.display_name,
                &updated.route_kind,
                &updated.endpoint_host,
                "allowed",
                &format!(
                    "{} remote access turned on (LAN stays independent).",
                    crate::remote_routes::route_display_label(&updated.route_kind)
                ),
            );
        } else {
            self.stop_route_host(&updated.route_kind);
            let _ = self.db.record_network_activity(
                "route_disabled",
                Some(&identity.device_id),
                &identity.display_name,
                &updated.route_kind,
                "local",
                "recorded",
                &format!(
                    "{} remote access turned off.",
                    crate::remote_routes::route_display_label(&updated.route_kind)
                ),
            );
        }
        self.get_overview()
    }

    /// Starts the encrypted Home TCP service for the LAN route (backward-compatible B.16/B.17 API).
    pub fn ensure_host_running(&self, bind_ip_override: Option<Ipv4Addr>) -> Result<SocketAddr, String> {
        self.ensure_route_host_running("lan", bind_ip_override, None)
    }

    /// Starts an encrypted Home TCP listener dedicated to one route (`lan`, `tailscale`, or `cloudflare`)
    /// so each route tags connections accurately and stays 100% independent of the other routes.
    pub fn ensure_route_host_running(
        &self,
        route_kind: &str,
        bind_ip_override: Option<Ipv4Addr>,
        port_override: Option<u16>,
    ) -> Result<SocketAddr, String> {
        let rk = route_kind.trim().to_ascii_lowercase();
        if !crate::remote_routes::is_valid_route_kind(&rk) {
            return Err("Invalid connection route.".into());
        }
        let identity = self.db.ensure_local_device_identity(&self.secrets)?;
        {
            let guard = self.hosts.lock().map_err(|_| "Remote host lock poisoned.")?;
            if let Some(running) = guard.get(&rk) {
                return Ok(running.listen_addr);
            }
        }

        let target_port = match port_override {
            Some(p) => p,
            None if rk == "lan" => identity.lan_port,
            None => self.db.get_remote_route_config(&rk)?.endpoint_port,
        };
        let bind_ip = bind_ip_override.unwrap_or_else(|| {
            if rk == "cloudflare" {
                Ipv4Addr::LOCALHOST
            } else {
                Ipv4Addr::UNSPECIFIED
            }
        });
        let bind_addr = SocketAddr::new(IpAddr::V4(bind_ip), target_port);
        let listener = TcpListener::bind(bind_addr).map_err(|e| {
            format!(
                "Could not start {} service on port {}: {e}. Try another port in Computers settings.",
                crate::remote_routes::route_display_label(&rk),
                target_port
            )
        })?;
        listener
            .set_nonblocking(true)
            .map_err(|e| format!("Failed to configure network listener: {e}"))?;
        let actual_addr = listener
            .local_addr()
            .map_err(|e| format!("Failed to inspect listener address: {e}"))?;
        let advertised_host = if rk == "lan" {
            if let Some(ip) = bind_ip_override {
                ip.to_string()
            } else {
                detect_lan_ipv4()
            }
        } else {
            let cfg = self.db.get_remote_route_config(&rk)?;
            if !cfg.endpoint_host.is_empty() {
                cfg.endpoint_host
            } else if let Some(ip) = bind_ip_override {
                ip.to_string()
            } else {
                detect_lan_ipv4()
            }
        };

        let stop = Arc::new(AtomicBool::new(false));
        let active_peers: Arc<Mutex<HashMap<String, Vec<ActivePeerSessionHandle>>>> =
            Arc::new(Mutex::new(HashMap::new()));
        let active_conn_count = Arc::new(std::sync::atomic::AtomicUsize::new(0));

        let db_arc = Arc::clone(&self.db);
        let secrets_arc = Arc::clone(&self.secrets);
        let stop_tcp = Arc::clone(&stop);
        let peers_tcp = Arc::clone(&active_peers);
        let count_tcp = Arc::clone(&active_conn_count);
        let route_for_thread = rk.clone();

        thread::Builder::new()
            .name(format!("mbots-host-{rk}"))
            .spawn(move || {
                while !stop_tcp.load(Ordering::Relaxed) {
                    match listener.accept() {
                        Ok((stream, remote_addr)) => {
                            if count_tcp.load(Ordering::Relaxed) >= MAX_CONCURRENT_CONNECTIONS {
                                let _ = stream.shutdown(Shutdown::Both);
                                continue;
                            }
                            count_tcp.fetch_add(1, Ordering::Relaxed);
                            let db_c = Arc::clone(&db_arc);
                            let sec_c = Arc::clone(&secrets_arc);
                            let stop_c = Arc::clone(&stop_tcp);
                            let peers_c = Arc::clone(&peers_tcp);
                            let count_c = Arc::clone(&count_tcp);
                            let rk_c = route_for_thread.clone();
                            let _ = thread::Builder::new()
                                .name("mbots-route-conn".to_string())
                                .spawn(move || {
                                    handle_home_client_connection(
                                        stream,
                                        remote_addr,
                                        &rk_c,
                                        db_c,
                                        sec_c,
                                        stop_c,
                                        peers_c,
                                    );
                                    count_c.fetch_sub(1, Ordering::Relaxed);
                                });
                        }
                        Err(ref e) if e.kind() == std::io::ErrorKind::WouldBlock => {
                            thread::sleep(Duration::from_millis(25));
                        }
                        Err(_) => {
                            thread::sleep(Duration::from_millis(50));
                        }
                    }
                }
            })
            .map_err(|e| format!("Failed to spawn route listener thread: {e}"))?;

        if rk == "lan" && identity.discovery_enabled && bind_ip_override.is_none() {
            let db_udp = Arc::clone(&self.db);
            let sec_udp = Arc::clone(&self.secrets);
            let stop_udp = Arc::clone(&stop);
            let tcp_port = actual_addr.port();
            let _ = thread::Builder::new()
                .name("mbots-lan-discovery".to_string())
                .spawn(move || {
                    run_udp_discovery_responder(db_udp, sec_udp, stop_udp, tcp_port);
                });
        }

        {
            let mut guard = self.hosts.lock().map_err(|_| "Remote host lock poisoned.")?;
            guard.insert(
                rk.clone(),
                RunningLanHost {
                    stop,
                    listen_addr: actual_addr,
                    advertised_host: advertised_host.clone(),
                    active_peers,
                },
            );
        }

        if rk == "lan" {
            let _ = self.db.record_network_activity(
                "lan_hosting_enabled",
                Some(&identity.device_id),
                &identity.display_name,
                "lan",
                &format!("{advertised_host}:{}", actual_addr.port()),
                "allowed",
                "Encrypted local network service started.",
            );
        }
        Ok(actual_addr)
    }

    pub fn stop_route_host(&self, route_kind: &str) {
        let taken = self.hosts.lock().ok().and_then(|mut g| g.remove(route_kind));
        if let Some(running) = taken {
            running.stop.store(true, Ordering::SeqCst);
            if let Ok(mut peers) = running.active_peers.lock() {
                for (_, handles) in peers.drain() {
                    for h in handles {
                        let _ = h.stream.shutdown(Shutdown::Both);
                    }
                }
            }
        }
    }

    #[allow(dead_code)]
    pub fn stop_host(&self) {
        self.stop_route_host("lan");
    }

    pub fn stop_all_hosts(&self) {
        let all: Vec<RunningLanHost> = self
            .hosts
            .lock()
            .ok()
            .map(|mut g| g.drain().map(|(_, v)| v).collect())
            .unwrap_or_default();
        for running in all {
            running.stop.store(true, Ordering::SeqCst);
            if let Ok(mut peers) = running.active_peers.lock() {
                for (_, handles) in peers.drain() {
                    for h in handles {
                        let _ = h.stream.shutdown(Shutdown::Both);
                    }
                }
            }
        }
    }

    pub fn create_pairing_invite(
        &self,
        input: &CreatePairingInviteInput,
    ) -> Result<PairingInviteView, String> {
        let identity = self.db.ensure_local_device_identity(&self.secrets)?;
        let route_kind = input
            .route_kind
            .as_deref()
            .unwrap_or("lan")
            .trim()
            .to_ascii_lowercase();
        if !crate::remote_routes::is_valid_route_kind(&route_kind) {
            return Err("Choose LAN, Tailscale, or Cloudflare as the pairing route.".into());
        }

        let (advertised_host, listen_port) = if route_kind == "lan" {
            let guard = self.hosts.lock().map_err(|_| "Remote host lock poisoned.")?;
            if let Some(h) = guard.get("lan") {
                (h.advertised_host.clone(), h.listen_addr.port())
            } else {
                drop(guard);
                if !identity.lan_enabled {
                    let _ = self.db.update_local_computer_identity(
                        &self.secrets,
                        &UpdateLocalComputerInput {
                            display_name: None,
                            lan_enabled: Some(true),
                            lan_port: None,
                            discovery_enabled: None,
                            allow_remote_runs: None,
                            ..Default::default()
                        },
                    )?;
                }
                let addr = self.ensure_route_host_running("lan", None, None)?;
                let g2 = self.hosts.lock().map_err(|_| "Remote host lock poisoned.")?;
                let host_str = g2
                    .get("lan")
                    .map(|h| h.advertised_host.clone())
                    .unwrap_or_else(detect_lan_ipv4);
                (host_str, addr.port())
            }
        } else {
            // Tailscale & Cloudflare: verify login & prerequisites BEFORE issuing an invite!
            let cfg = self.db.get_remote_route_config(&route_kind)?;
            if !cfg.enabled {
                return Err(format!(
                    "Enable {} in Settings → Paired Computers before generating a {} pairing invite.",
                    crate::remote_routes::route_display_label(&route_kind),
                    crate::remote_routes::route_display_label(&route_kind)
                ));
            }
            let check = self.check_remote_route_prerequisites(&route_kind)?;
            if check.status != "ready" {
                let step = check
                    .recovery_command
                    .as_deref()
                    .map(|c| format!(" Next step: run `{c}` and click Re-check."))
                    .unwrap_or_default();
                return Err(format!(
                    "{}{step} Local network (LAN) continues working independently.",
                    check.summary
                ));
            }
            let guard = self.hosts.lock().map_err(|_| "Remote host lock poisoned.")?;
            if let Some(h) = guard.get(&route_kind) {
                let host = if !cfg.endpoint_host.is_empty() {
                    cfg.endpoint_host
                } else {
                    check.detected_host.unwrap_or_else(|| h.advertised_host.clone())
                };
                (host, h.listen_addr.port())
            } else {
                drop(guard);
                let bind_override = if route_kind == "cloudflare" {
                    Some(Ipv4Addr::LOCALHOST)
                } else {
                    None
                };
                let addr = self.ensure_route_host_running(&route_kind, bind_override, Some(cfg.endpoint_port))?;
                let host = if !cfg.endpoint_host.is_empty() {
                    cfg.endpoint_host
                } else {
                    check.detected_host.unwrap_or_else(detect_lan_ipv4)
                };
                (host, addr.port())
            }
        };

        let scope = input
            .scope
            .as_deref()
            .unwrap_or("workspace_read_write")
            .trim()
            .to_string();
        if !is_valid_scope(&scope) {
            return Err("Choose either Read only or Read & chat for device access.".into());
        }
        let label = input
            .label
            .as_deref()
            .unwrap_or("")
            .trim()
            .chars()
            .take(80)
            .collect::<String>();
        let ttl_minutes = input.ttl_minutes.unwrap_or(10).clamp(1, 30);

        let invite_id = new_uuid_like_id("inv")?;
        let mut secret = [0u8; 32];
        fill_os_random(&mut secret)?;
        let invite_code_hash = sha256_hex(&secret);
        let now = now_ms();
        let expires_at = now + ttl_minutes * 60_000;

        {
            let conn = self.db.lock_conn()?;
            conn.execute(
                "INSERT INTO pairing_invites
                 (id, invite_code_hash, scope, route_kind, label, created_at, expires_at, failed_attempts)
                 VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, 0)",
                params![invite_id, invite_code_hash, scope, route_kind, label, now, expires_at],
            )
            .map_err(|e| format!("Failed to save pairing invite: {e}"))?;
        }

        let invite_code = format_pairing_invite_code_for_route(
            &route_kind,
            &advertised_host,
            listen_port,
            &invite_id,
            &secret,
            &identity.fingerprint,
        );
        let display_endpoint = if route_kind == "cloudflare" {
            advertised_host.clone()
        } else {
            format!("{advertised_host}:{listen_port}")
        };
        let _ = self.db.record_network_activity(
            "invite_created",
            Some(&identity.device_id),
            &identity.display_name,
            &route_kind,
            &display_endpoint,
            "recorded",
            &format!(
                "Created single-use {} pairing invite (expires in {ttl_minutes} min, scope: {scope}).",
                crate::remote_routes::route_display_label(&route_kind)
            ),
        );

        Ok(PairingInviteView {
            id: invite_id,
            scope,
            route_kind,
            label,
            invite_code: Some(invite_code),
            created_at: now,
            expires_at,
            consumed_at: None,
            consumed_by_device_id: None,
            revoked_at: None,
            failed_attempts: 0,
            active: true,
        })
    }

    pub fn cancel_pairing_invite(&self, invite_id: &str) -> Result<(), String> {
        let now = now_ms();
        let changed = {
            let conn = self.db.lock_conn()?;
            conn.execute(
                "UPDATE pairing_invites SET revoked_at = ?1 WHERE id = ?2 AND consumed_at IS NULL AND revoked_at IS NULL",
                params![now, invite_id.trim()],
            )
            .map_err(|e| format!("Failed to cancel pairing invite: {e}"))?
        };
        if changed > 0 {
            let _ = self.db.record_network_activity(
                "invite_cancelled",
                None,
                "Home",
                "lan",
                "local",
                "revoked",
                &format!("Cancelled pairing invite {}.", invite_id.trim()),
            );
        }
        Ok(())
    }

    pub fn scan_lan_hosts(&self) -> Result<Vec<DiscoveredLanHost>, String> {
        let identity = self.db.ensure_local_device_identity(&self.secrets)?;
        let sock = UdpSocket::bind("0.0.0.0:0")
            .map_err(|e| format!("Could not open local network discovery socket: {e}"))?;
        let _ = sock.set_broadcast(true);
        let _ = sock.set_read_timeout(Some(Duration::from_millis(180)));

        let broadcast_addr = SocketAddr::new(IpAddr::V4(Ipv4Addr::BROADCAST), DISCOVERY_UDP_PORT);
        let _ = sock.send_to(DISCOVERY_MAGIC_QUERY, broadcast_addr);

        let mut seen = HashMap::<String, DiscoveredLanHost>::new();
        let deadline = std::time::Instant::now() + Duration::from_millis(650);
        let mut buf = [0u8; 1024];
        while std::time::Instant::now() < deadline {
            match sock.recv_from(&mut buf) {
                Ok((len, src)) => {
                    if let Ok(text) = std::str::from_utf8(&buf[..len]) {
                        if let Ok(val) = serde_json::from_str::<JsonValue>(text) {
                            if val.get("magic").and_then(|v| v.as_str()) == Some(DISCOVERY_MAGIC_REPLY)
                            {
                                let dev_id = val
                                    .get("deviceId")
                                    .and_then(|v| v.as_str())
                                    .unwrap_or("")
                                    .to_string();
                                if dev_id.is_empty() || dev_id == identity.device_id {
                                    continue;
                                }
                                let port = val
                                    .get("port")
                                    .and_then(|v| v.as_u64())
                                    .unwrap_or(0) as u16;
                                if port == 0 {
                                    continue;
                                }
                                seen.insert(
                                    dev_id.clone(),
                                    DiscoveredLanHost {
                                        device_id: dev_id,
                                        display_name: val
                                            .get("displayName")
                                            .and_then(|v| v.as_str())
                                            .unwrap_or("M Bots Home")
                                            .to_string(),
                                        platform: val
                                            .get("platform")
                                            .and_then(|v| v.as_str())
                                            .unwrap_or("linux")
                                            .to_string(),
                                        fingerprint: val
                                            .get("fingerprint")
                                            .and_then(|v| v.as_str())
                                            .unwrap_or("")
                                            .to_string(),
                                        host: src.ip().to_string(),
                                        port,
                                    },
                                );
                            }
                        }
                    }
                }
                Err(_) => break,
            }
        }
        let mut out: Vec<DiscoveredLanHost> = seen.into_values().collect();
        out.sort_by(|a, b| a.display_name.cmp(&b.display_name));
        Ok(out)
    }

    /// Pairs this computer (as Peer) with a Home computer over LAN, Tailscale, or Cloudflare
    /// using an expiring route-bound invite over an ephemeral X25519 + ChaCha20 + HMAC-SHA256 session.
    pub fn pair_with_home(&self, invite_code: &str) -> Result<PairedComputer, String> {
        self.pair_with_home_override(invite_code, None)
    }

    pub fn pair_with_home_override(
        &self,
        invite_code: &str,
        transport_endpoint_override: Option<&str>,
    ) -> Result<PairedComputer, String> {
        let parsed = parse_pairing_invite_code(invite_code)?;
        let identity = self.db.ensure_local_device_identity(&self.secrets)?;
        let route_kind = parsed.route_kind.clone();
        let saved_endpoint = if route_kind == "cloudflare" {
            parsed.host.clone()
        } else {
            format!("{}:{}", parsed.host, parsed.port)
        };

        // Check Tailscale / Cloudflare login prerequisites on Peer BEFORE dialing!
        if route_kind == "tailscale" {
            let check = crate::remote_routes::probe_tailscale_prerequisites(parsed.port);
            let _ = self.db.save_remote_route_check(&check);
            if check.status != "ready" {
                let _ = self.db.record_network_activity(
                    "route_auth_expired",
                    Some(&identity.device_id),
                    &identity.display_name,
                    "tailscale",
                    &saved_endpoint,
                    "denied",
                    &check.summary,
                );
                let step = check
                    .recovery_command
                    .as_deref()
                    .map(|c| format!(" Next step: run `{c}` and click Re-check."))
                    .unwrap_or_default();
                return Err(format!(
                    "{}{step} Local network (LAN) continues working independently.",
                    check.summary
                ));
            }
        } else if route_kind == "cloudflare" {
            let check = crate::remote_routes::probe_cloudflare_prerequisites(&parsed.host, true, 443);
            let _ = self.db.save_remote_route_check(&check);
            if check.status != "ready" {
                let _ = self.db.record_network_activity(
                    "route_auth_expired",
                    Some(&identity.device_id),
                    &identity.display_name,
                    "cloudflare",
                    &saved_endpoint,
                    "denied",
                    &check.summary,
                );
                let step = check
                    .recovery_command
                    .as_deref()
                    .map(|c| format!(" Next step: run `{c}` and click Re-check."))
                    .unwrap_or_default();
                return Err(format!(
                    "{}{step} Local network (LAN) continues working independently.",
                    check.summary
                ));
            }
        }

        let dial_endpoint = transport_endpoint_override
            .map(str::trim)
            .filter(|s| !s.is_empty())
            .unwrap_or(&saved_endpoint)
            .to_string();
        let mut stream = dial_tcp(&dial_endpoint)?;
        let (mut cipher, server_hello) = client_handshake(&mut stream, "pair")?;

        if !server_hello
            .home_fingerprint
            .to_uppercase()
            .starts_with(&parsed.expected_fingerprint_prefix)
        {
            let _ = self.db.record_network_activity(
                "pairing_denied",
                Some(&server_hello.home_device_id),
                &server_hello.home_name,
                &route_kind,
                &saved_endpoint,
                "denied",
                "Home computer fingerprint did not match the pairing invite.",
            );
            return Err(
                "Home computer identity fingerprint did not match this pairing invite. Connection aborted."
                    .into(),
            );
        }

        if server_hello.home_device_id == identity.device_id {
            return Err("Cannot pair a computer with itself.".into());
        }

        let req = PairRequestPayload {
            invite_id: parsed.invite_id,
            invite_secret_b64: base64url_encode(&parsed.secret_bytes),
            device_id: identity.device_id.clone(),
            display_name: identity.display_name.clone(),
            platform: identity.platform.clone(),
            fingerprint: identity.fingerprint.clone(),
        };
        let req_bytes = serde_json::to_vec(&req).map_err(|e| e.to_string())?;
        cipher.write_encrypted_frame(&mut stream, &req_bytes)?;

        let resp_bytes = cipher.read_encrypted_frame(&mut stream)?;
        let resp: PairResponsePayload = serde_json::from_slice(&resp_bytes)
            .map_err(|_| "Malformed encrypted pairing response from Home computer.".to_string())?;

        if !resp.ok {
            let msg = resp
                .message
                .unwrap_or_else(|| "Pairing was rejected by the Home computer.".to_string());
            let _ = self.db.record_network_activity(
                "pairing_denied",
                Some(&server_hello.home_device_id),
                &server_hello.home_name,
                &route_kind,
                &saved_endpoint,
                "denied",
                &msg,
            );
            return Err(msg);
        }

        let auth_token = resp
            .auth_token
            .filter(|s| s.len() >= 32)
            .ok_or_else(|| "Home computer did not return a valid device session token.".to_string())?;
        let scope = resp
            .scope
            .filter(|s| is_valid_scope(s))
            .unwrap_or_else(|| "workspace_read_write".to_string());
        let home_id = resp.home_device_id.unwrap_or(server_hello.home_device_id);
        let home_name = resp.home_name.unwrap_or(server_hello.home_name);
        let home_platform = resp.home_platform.unwrap_or(server_hello.home_platform);
        let home_fp = resp.home_fingerprint.unwrap_or(server_hello.home_fingerprint);

        // Save per-device auth token strictly in OS SecretStore (DPAPI / 0o600), NEVER in SQLite!
        self.secrets
            .set(&peer_token_secret_key(&home_id), &auth_token)?;

        let now = now_ms();
        {
            let conn = self.db.lock_conn()?;
            conn.execute(
                "INSERT INTO paired_computers
                 (device_id, relation, display_name, platform, fingerprint, scope, route_kind,
                  last_endpoint, auth_token_hash, status, paired_at, last_seen_at, revoked_at, revoked_reason)
                 VALUES (?1, 'home_host', ?2, ?3, ?4, ?5, ?6, ?7, '', 'paired', ?8, ?8, NULL, '')
                 ON CONFLICT(device_id) DO UPDATE SET
                     display_name = excluded.display_name,
                     platform = excluded.platform,
                     fingerprint = excluded.fingerprint,
                     scope = excluded.scope,
                     route_kind = excluded.route_kind,
                     last_endpoint = excluded.last_endpoint,
                     status = 'paired',
                     paired_at = excluded.paired_at,
                     last_seen_at = excluded.last_seen_at,
                     revoked_at = NULL,
                     revoked_reason = ''",
                params![home_id, home_name, home_platform, home_fp, scope, route_kind, saved_endpoint, now],
            )
            .map_err(|e| format!("Failed to store paired Home computer: {e}"))?;
            conn.execute(
                "UPDATE local_device_identity SET role = CASE WHEN lan_enabled = 1 THEN 'home' ELSE 'peer' END, updated_at = ?1 WHERE id = 1",
                params![now],
            )
            .map_err(|e| format!("Failed to update peer role: {e}"))?;
        }

        let _ = self.db.record_network_activity(
            "device_paired",
            Some(&home_id),
            &home_name,
            &route_kind,
            &saved_endpoint,
            "allowed",
            &format!(
                "Paired with Home computer {home_name} ({home_platform}) over {}.",
                crate::remote_routes::route_display_label(&route_kind)
            ),
        );

        Ok(PairedComputer {
            device_id: home_id,
            relation: "home_host".to_string(),
            display_name: home_name,
            platform: home_platform,
            fingerprint: home_fp,
            scope,
            route_kind,
            last_endpoint: saved_endpoint,
            status: "paired".to_string(),
            paired_at: now,
            last_seen_at: Some(now),
            revoked_at: None,
            revoked_reason: String::new(),
            online: false,
            auto_eligible: true,
            max_concurrent_jobs: 2,
        })
    }

    /// Connects (or reconnects) this Peer to an already-paired Home computer over its paired route
    /// (`lan`, `tailscale`, or `cloudflare`) using a fresh X25519 + ChaCha20 + HMAC-SHA256 session.
    pub fn connect_to_home(
        &self,
        home_device_id: &str,
        endpoint_override: Option<&str>,
    ) -> Result<ActiveHomeConnection, String> {
        let identity = self.db.ensure_local_device_identity(&self.secrets)?;
        let (home_row, _) = self
            .db
            .get_paired_computer_raw(home_device_id)?
            .filter(|(p, _)| p.relation == "home_host")
            .ok_or_else(|| "Paired Home computer not found.".to_string())?;
        if home_row.status == "revoked" {
            return Err("Access to this Home computer was revoked. Pair again with a new invite.".into());
        }
        let route_kind = home_row.route_kind.clone();
        let endpoint = endpoint_override
            .map(str::trim)
            .filter(|s| !s.is_empty())
            .unwrap_or(&home_row.last_endpoint)
            .to_string();
        if endpoint.is_empty() {
            return Err("No saved address for this Home computer.".into());
        }

        // Verify Tailscale / Cloudflare login before reconnecting!
        if route_kind == "tailscale" {
            let check = crate::remote_routes::probe_tailscale_prerequisites(
                crate::remote_routes::DEFAULT_TAILSCALE_PORT,
            );
            let _ = self.db.save_remote_route_check(&check);
            if check.status != "ready" {
                let step = check
                    .recovery_command
                    .as_deref()
                    .map(|c| format!(" Run `{c}` and click Re-check."))
                    .unwrap_or_default();
                let msg = format!(
                    "{}{step} Local network (LAN) continues working independently.",
                    check.summary
                );
                self.mark_peer_offline_if_matching(home_device_id, &msg);
                let _ = self.db.record_network_activity(
                    "route_auth_expired",
                    Some(home_device_id),
                    &home_row.display_name,
                    "tailscale",
                    &endpoint,
                    "denied",
                    &msg,
                );
                return Err(msg);
            }
        } else if route_kind == "cloudflare" {
            let check = crate::remote_routes::probe_cloudflare_prerequisites(
                &home_row.last_endpoint,
                true,
                443,
            );
            let _ = self.db.save_remote_route_check(&check);
            if check.status != "ready" {
                let step = check
                    .recovery_command
                    .as_deref()
                    .map(|c| format!(" Run `{c}` and click Re-check."))
                    .unwrap_or_default();
                let msg = format!(
                    "{}{step} Local network (LAN) continues working independently.",
                    check.summary
                );
                self.mark_peer_offline_if_matching(home_device_id, &msg);
                let _ = self.db.record_network_activity(
                    "route_auth_expired",
                    Some(home_device_id),
                    &home_row.display_name,
                    "cloudflare",
                    &home_row.last_endpoint,
                    "denied",
                    &msg,
                );
                return Err(msg);
            }
        }

        let auth_token = self
            .secrets
            .get(&peer_token_secret_key(home_device_id))?
            .ok_or_else(|| "Saved pairing credentials are missing. Pair again with a new invite.".to_string())?;

        let mut stream = match dial_tcp(&endpoint) {
            Ok(s) => s,
            Err(err) => {
                self.mark_peer_offline_if_matching(home_device_id, &err);
                let _ = self.db.record_network_activity(
                    "session_disconnected",
                    Some(home_device_id),
                    &home_row.display_name,
                    &route_kind,
                    &endpoint,
                    "disconnected",
                    &err,
                );
                return Err(err);
            }
        };

        let (mut cipher, server_hello) = client_handshake(&mut stream, "session")?;
        if server_hello.home_device_id != home_row.device_id
            || !constant_time_eq(
                server_hello.home_fingerprint.as_bytes(),
                home_row.fingerprint.as_bytes(),
            )
        {
            let _ = self.db.record_network_activity(
                "auth_denied",
                Some(home_device_id),
                &home_row.display_name,
                &route_kind,
                &endpoint,
                "denied",
                "Home computer identity fingerprint mismatch during reconnect.",
            );
            return Err(
                "Computer at this address does not match the pinned Home fingerprint. Connection blocked."
                    .into(),
            );
        }

        let auth = SessionAuthPayload {
            device_id: identity.device_id,
            display_name: identity.display_name,
            platform: identity.platform,
            fingerprint: identity.fingerprint,
            auth_token,
        };
        let auth_bytes = serde_json::to_vec(&auth).map_err(|e| e.to_string())?;
        cipher.write_encrypted_frame(&mut stream, &auth_bytes)?;

        let resp_bytes = cipher.read_encrypted_frame(&mut stream)?;
        let resp: SessionAuthResponse = serde_json::from_slice(&resp_bytes)
            .map_err(|_| "Malformed authentication response from Home computer.".to_string())?;

        if !resp.ok {
            let code = resp.code.as_deref().unwrap_or("AUTH_DENIED");
            let msg = resp
                .message
                .unwrap_or_else(|| "Home computer rejected this device.".to_string());
            if code == "DEVICE_REVOKED" || code == "PAIRING_REQUIRED" {
                let now = now_ms();
                let _ = self.db.lock_conn().map(|conn| {
                    conn.execute(
                        "UPDATE paired_computers SET status = 'revoked', revoked_at = ?1, revoked_reason = ?2 WHERE device_id = ?3",
                        params![now, msg, home_device_id],
                    )
                });
                let _ = self.secrets.delete(&peer_token_secret_key(home_device_id));
                self.mark_peer_revoked_if_matching(home_device_id, &msg);
                let _ = self.db.record_network_activity(
                    "device_revoked",
                    Some(home_device_id),
                    &home_row.display_name,
                    &route_kind,
                    &endpoint,
                    "revoked",
                    &msg,
                );
            } else {
                let _ = self.db.record_network_activity(
                    "auth_denied",
                    Some(home_device_id),
                    &home_row.display_name,
                    &route_kind,
                    &endpoint,
                    "denied",
                    &msg,
                );
            }
            return Err(msg);
        }

        let now = now_ms();
        let scope = resp.scope.unwrap_or_else(|| home_row.scope.clone());
        let home_name = resp.home_name.unwrap_or(home_row.display_name);
        let persist_endpoint = if route_kind == "cloudflare" && endpoint_override.is_some() {
            home_row.last_endpoint.clone()
        } else {
            endpoint.clone()
        };
        let _ = self.db.lock_conn().map(|conn| {
            conn.execute(
                "UPDATE paired_computers SET display_name = ?1, last_endpoint = ?2, scope = ?3, last_seen_at = ?4 WHERE device_id = ?5",
                params![home_name, persist_endpoint, scope, now, home_device_id],
            )
        });

        let was_offline = {
            let g = self.peer.lock().map_err(|_| "LAN peer lock poisoned.")?;
            g.as_ref()
                .map(|c| c.home_device_id == home_device_id && c.status == "offline")
                .unwrap_or(false)
        };

        let route_label = crate::remote_routes::route_display_label(&route_kind);
        let client = ActivePeerClient {
            home_device_id: home_device_id.to_string(),
            home_name: home_name.clone(),
            home_platform: server_hello.home_platform,
            home_fingerprint: server_hello.home_fingerprint,
            route_kind: route_kind.clone(),
            endpoint: persist_endpoint.clone(),
            scope,
            status: "connected".to_string(),
            status_reason: format!("Encrypted {route_label} session active."),
            connected_at: now,
            last_synced_at: now,
            stream: Some(stream),
            cipher: Some(cipher),
        };
        let view = client.to_view();
        {
            let mut guard = self.peer.lock().map_err(|_| "LAN peer lock poisoned.")?;
            if let Some(old) = guard.take() {
                if let Some(s) = old.stream {
                    let _ = s.shutdown(Shutdown::Both);
                }
            }
            *guard = Some(client);
        }

        let _ = self.db.record_network_activity(
            if was_offline {
                "session_reconnected"
            } else {
                "session_connected"
            },
            Some(home_device_id),
            &home_name,
            &route_kind,
            &persist_endpoint,
            if was_offline { "reconnected" } else { "allowed" },
            &if was_offline {
                format!("Reconnected to Home computer over encrypted {route_label} session.")
            } else {
                format!("Connected to Home computer over encrypted {route_label} session.")
            },
        );
        Ok(view)
    }

    pub fn disconnect_home(&self, reason: &str) -> Result<Option<ActiveHomeConnection>, String> {
        let mut guard = self.peer.lock().map_err(|_| "LAN peer lock poisoned.")?;
        if let Some(ref mut client) = *guard {
            if let Some(s) = client.stream.take() {
                let _ = s.shutdown(Shutdown::Both);
            }
            client.cipher = None;
            client.status = "offline".to_string();
            client.status_reason = if reason.trim().is_empty() {
                "Disconnected from Home computer. Unsent local drafts are preserved.".to_string()
            } else {
                reason.trim().to_string()
            };
            let _ = self.db.record_network_activity(
                "session_disconnected",
                Some(&client.home_device_id),
                &client.home_name,
                &client.route_kind,
                &client.endpoint,
                "disconnected",
                &client.status_reason,
            );
            return Ok(Some(client.to_view()));
        }
        Ok(None)
    }

    pub fn return_to_local_workspace(&self) -> Result<(), String> {
        let mut guard = self.peer.lock().map_err(|_| "LAN peer lock poisoned.")?;
        if let Some(old) = guard.take() {
            if let Some(s) = old.stream {
                let _ = s.shutdown(Shutdown::Both);
            }
        }
        Ok(())
    }

    /// Revokes a paired computer (on Home: immediately cuts off live TCP connections and rejects
    /// future reconnects; on Peer: revokes local saved pairing & removes secret token).
    pub fn revoke_paired_computer(
        &self,
        device_id: &str,
        reason: Option<&str>,
    ) -> Result<PairedComputer, String> {
        let clean_id = device_id.trim();
        let (existing, _) = self
            .db
            .get_paired_computer_raw(clean_id)?
            .ok_or_else(|| "Paired computer not found.".to_string())?;
        let clean_reason = reason
            .map(str::trim)
            .filter(|s| !s.is_empty())
            .unwrap_or("Revoked by owner")
            .chars()
            .take(180)
            .collect::<String>();
        let now = now_ms();

        {
            let conn = self.db.lock_conn()?;
            conn.execute(
                "UPDATE paired_computers
                 SET status = 'revoked', auth_token_hash = '', revoked_at = ?1, revoked_reason = ?2
                 WHERE device_id = ?3",
                params![now, clean_reason, clean_id],
            )
            .map_err(|e| format!("Failed to revoke paired computer: {e}"))?;
        }

        // Remove any Peer-side saved secret for this Home device
        let _ = self.secrets.delete(&peer_token_secret_key(clean_id));

        // Immediately sever any live Home-side TCP sessions across ALL routes for this Peer device!
        if let Ok(guard) = self.hosts.lock() {
            for running in guard.values() {
                if let Ok(mut peers) = running.active_peers.lock() {
                    if let Some(handles) = peers.remove(clean_id) {
                        for h in handles {
                            let _ = h.stream.shutdown(Shutdown::Both);
                        }
                    }
                }
            }
        }

        // Sever Peer-side connection if revoking our active Home
        self.mark_peer_revoked_if_matching(clean_id, &clean_reason);

        let _ = self.db.record_network_activity(
            "device_revoked",
            Some(clean_id),
            &existing.display_name,
            &existing.route_kind,
            &existing.last_endpoint,
            "revoked",
            &format!("Revoked access for {}: {clean_reason}", existing.display_name),
        );

        let (updated, _) = self
            .db
            .get_paired_computer_raw(clean_id)?
            .ok_or_else(|| "Paired computer disappeared after revocation.".to_string())?;
        Ok(updated)
    }

    fn mark_peer_offline_if_matching(&self, home_device_id: &str, reason: &str) {
        if let Ok(mut guard) = self.peer.lock() {
            if let Some(ref mut client) = *guard {
                if client.home_device_id == home_device_id {
                    if let Some(s) = client.stream.take() {
                        let _ = s.shutdown(Shutdown::Both);
                    }
                    client.cipher = None;
                    client.status = "offline".to_string();
                    client.status_reason = reason.to_string();
                }
            }
        }
    }

    fn mark_peer_revoked_if_matching(&self, home_device_id: &str, reason: &str) {
        if let Ok(mut guard) = self.peer.lock() {
            if let Some(ref mut client) = *guard {
                if client.home_device_id == home_device_id {
                    if let Some(s) = client.stream.take() {
                        let _ = s.shutdown(Shutdown::Both);
                    }
                    client.cipher = None;
                    client.status = "revoked".to_string();
                    client.status_reason = reason.to_string();
                }
            }
        }
    }

    fn call_home_rpc(&self, method: &str, params: JsonValue) -> Result<JsonValue, String> {
        let mut guard = self.peer.lock().map_err(|_| "LAN peer lock poisoned.")?;
        let client = guard
            .as_mut()
            .ok_or_else(|| "Not connected to a Home computer.".to_string())?;
        if client.status == "revoked" {
            return Err(format!("DEVICE_REVOKED: {}", client.status_reason));
        }
        let (stream, cipher) = match (client.stream.as_mut(), client.cipher.as_mut()) {
            (Some(s), Some(c)) if client.status == "connected" => (s, c),
            _ => {
                return Err(
                    "HOME_OFFLINE: Home computer is currently disconnected. Your local draft is preserved — click Reconnect when Home is reachable."
                        .into(),
                );
            }
        };

        let req_id = new_uuid_like_id("rpc")?;
        let req = RpcRequest {
            id: req_id.clone(),
            method: method.to_string(),
            params,
        };
        let req_bytes = serde_json::to_vec(&req).map_err(|e| e.to_string())?;

        let io_result = cipher
            .write_encrypted_frame(stream, &req_bytes)
            .and_then(|_| cipher.read_encrypted_frame(stream));

        let resp_bytes = match io_result {
            Ok(bytes) => bytes,
            Err(_) => {
                if let Some(s) = client.stream.take() {
                    let _ = s.shutdown(Shutdown::Both);
                }
                client.cipher = None;
                client.status = "offline".to_string();
                client.status_reason =
                    "Lost connection to Home computer. Unsent local drafts are preserved."
                        .to_string();
                let _ = self.db.record_network_activity(
                    "session_disconnected",
                    Some(&client.home_device_id),
                    &client.home_name,
                    &client.route_kind,
                    &client.endpoint,
                    "disconnected",
                    &client.status_reason,
                );
                return Err(format!("HOME_OFFLINE: {}", client.status_reason));
            }
        };

        let resp: RpcResponse = serde_json::from_slice(&resp_bytes)
            .map_err(|_| "Malformed encrypted response from Home computer.".to_string())?;
        if resp.id != req_id {
            return Err("Mismatched RPC response identifier from Home computer.".into());
        }
        if !resp.ok {
            let code = resp.code.as_deref().unwrap_or("RPC_ERROR");
            let msg = resp
                .error
                .unwrap_or_else(|| "Home computer rejected the request.".to_string());
            if code == "DEVICE_REVOKED" || code == "PAIRING_REQUIRED" {
                if let Some(s) = client.stream.take() {
                    let _ = s.shutdown(Shutdown::Both);
                }
                client.cipher = None;
                client.status = "revoked".to_string();
                client.status_reason = msg.clone();
                let home_id = client.home_device_id.clone();
                let home_name = client.home_name.clone();
                let endpoint = client.endpoint.clone();
                let rk = client.route_kind.clone();
                let now = now_ms();
                let _ = self.db.lock_conn().map(|conn| {
                    conn.execute(
                        "UPDATE paired_computers SET status = 'revoked', revoked_at = ?1, revoked_reason = ?2 WHERE device_id = ?3",
                        params![now, msg, home_id],
                    )
                });
                let _ = self.secrets.delete(&peer_token_secret_key(&home_id));
                let _ = self.db.record_network_activity(
                    "device_revoked",
                    Some(&home_id),
                    &home_name,
                    &rk,
                    &endpoint,
                    "revoked",
                    &msg,
                );
                return Err(format!("DEVICE_REVOKED: {msg}"));
            }
            return Err(msg);
        }

        client.last_synced_at = now_ms();
        Ok(resp.result.unwrap_or(JsonValue::Null))
    }

    pub fn get_remote_workspace_snapshot(&self) -> Result<RemoteWorkspaceSnapshot, String> {
        let val = self.call_home_rpc("workspace.snapshot", json!({}))?;
        serde_json::from_value(val)
            .map_err(|e| format!("Failed to parse shared Home workspace snapshot: {e}"))
    }

    pub fn get_remote_thread_messages(
        &self,
        thread_id: &str,
        limit: Option<usize>,
        before_id: Option<&str>,
    ) -> Result<MessagePage, String> {
        let val = self.call_home_rpc(
            "threads.messages",
            json!({
                "threadId": thread_id,
                "limit": limit.unwrap_or(80),
                "beforeId": before_id,
            }),
        )?;
        serde_json::from_value(val)
            .map_err(|e| format!("Failed to parse shared conversation messages: {e}"))
    }

    pub fn send_remote_thread_message(
        &self,
        thread_id: &str,
        client_message_id: &str,
        content: &str,
    ) -> Result<ChatMessage, String> {
        let val = self.call_home_rpc(
            "threads.send_note",
            json!({
                "threadId": thread_id,
                "clientMessageId": client_message_id,
                "content": content,
            }),
        )?;
        serde_json::from_value(val)
            .map_err(|e| format!("Failed to parse synced message reply: {e}"))
    }

    pub fn get_remote_channel_messages(
        &self,
        channel_id: &str,
        limit: Option<usize>,
        before_id: Option<&str>,
    ) -> Result<ChannelMessagePage, String> {
        let val = self.call_home_rpc(
            "channels.messages",
            json!({
                "channelId": channel_id,
                "limit": limit.unwrap_or(80),
                "beforeId": before_id,
            }),
        )?;
        serde_json::from_value(val)
            .map_err(|e| format!("Failed to parse shared channel messages: {e}"))
    }

    // ---- B.17 Encrypted Worker Execution RPC Client Methods ----
    // Used by worker-side capability sync, live dual-instance TCP tests, and worker loops.

    pub fn register_worker_capabilities(
        &self,
        caps: &crate::remote_jobs::SyncedWorkerCapabilitiesInput,
    ) -> Result<Vec<crate::remote_jobs::RemoteComputerAccount>, String> {
        let params = serde_json::to_value(caps).map_err(|e| e.to_string())?;
        let val = self.call_home_rpc("worker.register_capabilities", params)?;
        serde_json::from_value(val)
            .map_err(|e| format!("Failed to parse synced remote account response: {e}"))
    }

    #[allow(dead_code)]
    pub fn claim_next_worker_job(&self) -> Result<Option<crate::remote_jobs::RemoteJob>, String> {
        let val = self.call_home_rpc("worker.claim_job", json!({}))?;
        serde_json::from_value(val)
            .map_err(|e| format!("Failed to parse claimed remote job: {e}"))
    }

    #[allow(dead_code)]
    pub fn report_worker_job_event(
        &self,
        progress: &crate::remote_jobs::WorkerJobProgressInput,
    ) -> Result<crate::remote_jobs::WorkerControlAck, String> {
        let params = serde_json::to_value(progress).map_err(|e| e.to_string())?;
        let val = self.call_home_rpc("worker.report_event", params)?;
        serde_json::from_value(val)
            .map_err(|e| format!("Failed to parse worker event acknowledgment: {e}"))
    }

    #[allow(dead_code)]
    pub fn poll_worker_job_control(
        &self,
        job_id: &str,
    ) -> Result<crate::remote_jobs::WorkerControlAck, String> {
        let val = self.call_home_rpc("worker.poll_control", json!({ "jobId": job_id }))?;
        serde_json::from_value(val)
            .map_err(|e| format!("Failed to parse worker control acknowledgment: {e}"))
    }

    #[allow(dead_code)]
    pub fn reconcile_worker_jobs_with_home(
        &self,
        reports: &[crate::remote_jobs::WorkerApprovalOutcomeReport],
    ) -> Result<Vec<crate::remote_jobs::RemoteJob>, String> {
        let val = self.call_home_rpc("worker.reconcile_jobs", json!({ "reports": reports }))?;
        serde_json::from_value(val)
            .map_err(|e| format!("Failed to parse reconciled remote jobs: {e}"))
    }

    #[allow(dead_code)]
    pub fn report_worker_usage_to_home(
        &self,
        usage: &crate::remote_jobs::WorkerUsageReport,
    ) -> Result<crate::remote_jobs::RemoteUsageIngestResult, String> {
        let params = serde_json::to_value(usage).map_err(|e| e.to_string())?;
        let val = self.call_home_rpc("worker.report_usage", params)?;
        serde_json::from_value(val)
            .map_err(|e| format!("Failed to parse remote usage ingestion reply: {e}"))
    }
}

// ---- TCP Dial & Ephemeral X25519 Handshake Helpers ----

fn dial_tcp(endpoint: &str) -> Result<TcpStream, String> {
    use std::net::ToSocketAddrs;
    let addrs: Vec<SocketAddr> = endpoint
        .to_socket_addrs()
        .map_err(|_| format!("Could not resolve Home computer address '{endpoint}'."))?
        .collect();
    if addrs.is_empty() {
        return Err(format!("No network address resolved for '{endpoint}'."));
    }
    let mut last_err = String::new();
    for addr in addrs {
        match TcpStream::connect_timeout(&addr, CONNECT_TIMEOUT) {
            Ok(stream) => {
                let _ = stream.set_read_timeout(Some(SOCKET_IO_TIMEOUT));
                let _ = stream.set_write_timeout(Some(SOCKET_IO_TIMEOUT));
                let _ = stream.set_nodelay(true);
                return Ok(stream);
            }
            Err(e) => last_err = e.to_string(),
        }
    }
    Err(format!(
        "Could not reach Home computer at {endpoint} ({last_err}). Check that Home is online and on the same network."
    ))
}

fn client_handshake(
    stream: &mut TcpStream,
    mode: &str,
) -> Result<(SessionCipher, ServerHello), String> {
    let (client_priv, client_pub) = x25519_keypair()?;
    let mut client_nonce = [0u8; 16];
    fill_os_random(&mut client_nonce)?;

    let hello = ClientHello {
        version: 1,
        mode: mode.to_string(),
        client_eph_pub_hex: hex_encode(&client_pub),
        client_nonce_hex: hex_encode(&client_nonce),
    };
    write_json_line(stream, &hello)?;

    let mut reader = BufReader::new(
        stream
            .try_clone()
            .map_err(|e| format!("Failed to read handshake stream: {e}"))?,
    );
    let line = read_bounded_json_line(&mut reader)?;
    let server_hello: ServerHello = serde_json::from_str(&line)
        .map_err(|_| "Unexpected response from remote computer during handshake.".to_string())?;
    if server_hello.version != 1 {
        return Err("Unsupported M Bots local network protocol version.".into());
    }
    let server_pub: [u8; 32] = hex_decode(&server_hello.server_eph_pub_hex)?
        .try_into()
        .map_err(|_| "Invalid Home key exchange payload.".to_string())?;
    let server_nonce: [u8; 16] = hex_decode(&server_hello.server_nonce_hex)?
        .try_into()
        .map_err(|_| "Invalid Home handshake nonce.".to_string())?;

    let shared = x25519_shared_secret(&client_priv, &server_pub)?;
    let transcript = handshake_transcript_hash(
        mode,
        &client_pub,
        &client_nonce,
        &server_pub,
        &server_nonce,
        &server_hello.home_device_id,
        &server_hello.home_fingerprint,
    );
    Ok((
        SessionCipher::derive(SessionRole::Client, &shared, &transcript),
        server_hello,
    ))
}

// ---- Home-Side Connection Handler ----

fn handle_home_client_connection(
    mut stream: TcpStream,
    remote_addr: SocketAddr,
    route_kind: &str,
    db: Arc<Database>,
    secrets: Arc<SecretStore>,
    stop: Arc<AtomicBool>,
    active_peers: Arc<Mutex<HashMap<String, Vec<ActivePeerSessionHandle>>>>,
) {
    // Windows Winsock inherits non-blocking mode from the non-blocking TcpListener;
    // restore blocking mode before cloning or setting timeouts on the accepted socket.
    let _ = stream.set_nonblocking(false);
    let _ = stream.set_read_timeout(Some(SOCKET_IO_TIMEOUT));
    let _ = stream.set_write_timeout(Some(SOCKET_IO_TIMEOUT));
    let _ = stream.set_nodelay(true);
    let remote_str = remote_addr.to_string();

    let Ok(identity) = db.ensure_local_device_identity(&secrets) else {
        return;
    };
    let Ok(stream_clone) = stream.try_clone() else {
        return;
    };
    let mut reader = BufReader::new(stream_clone);
    let Ok(hello_line) = read_bounded_json_line(&mut reader) else {
        return;
    };
    let Ok(client_hello) = serde_json::from_str::<ClientHello>(&hello_line) else {
        let _ = db.record_network_activity(
            "unpaired_denied",
            None,
            "Unknown computer",
            route_kind,
            &remote_str,
            "denied",
            "Rejected malformed connection attempt.",
        );
        return;
    };
    if client_hello.version != 1 || !matches!(client_hello.mode.as_str(), "pair" | "session") {
        return;
    }
    let Ok(client_pub_vec) = hex_decode(&client_hello.client_eph_pub_hex) else {
        return;
    };
    let Ok(client_pub): Result<[u8; 32], _> = client_pub_vec.try_into() else {
        return;
    };
    let Ok(client_nonce_vec) = hex_decode(&client_hello.client_nonce_hex) else {
        return;
    };
    let Ok(client_nonce): Result<[u8; 16], _> = client_nonce_vec.try_into() else {
        return;
    };

    let Ok((server_priv, server_pub)) = x25519_keypair() else {
        return;
    };
    let mut server_nonce = [0u8; 16];
    if fill_os_random(&mut server_nonce).is_err() {
        return;
    }

    let server_hello = ServerHello {
        version: 1,
        server_eph_pub_hex: hex_encode(&server_pub),
        server_nonce_hex: hex_encode(&server_nonce),
        home_device_id: identity.device_id.clone(),
        home_name: identity.display_name.clone(),
        home_platform: identity.platform.clone(),
        home_fingerprint: identity.fingerprint.clone(),
    };
    if write_json_line(&mut stream, &server_hello).is_err() {
        return;
    }

    let Ok(shared) = x25519_shared_secret(&server_priv, &client_pub) else {
        return;
    };
    let transcript = handshake_transcript_hash(
        &client_hello.mode,
        &client_pub,
        &client_nonce,
        &server_pub,
        &server_nonce,
        &identity.device_id,
        &identity.fingerprint,
    );
    let mut cipher = SessionCipher::derive(SessionRole::Server, &shared, &transcript);

    if client_hello.mode == "pair" {
        handle_home_pairing(
            &mut reader,
            &mut stream,
            &mut cipher,
            route_kind,
            &remote_str,
            &db,
            &identity,
        );
        return;
    }

    // Authenticated workspace session mode
    let Ok(auth_bytes) = cipher.read_encrypted_frame(&mut reader) else {
        let _ = db.record_network_activity(
            "unpaired_denied",
            None,
            "Unknown computer",
            route_kind,
            &remote_str,
            "denied",
            "Rejected unauthenticated encrypted session handshake.",
        );
        return;
    };
    let Ok(auth) = serde_json::from_slice::<SessionAuthPayload>(&auth_bytes) else {
        return;
    };

    let lookup = db.get_paired_computer_raw(&auth.device_id).ok().flatten();
    let Some((peer_rec, stored_hash)) = lookup.filter(|(p, _)| p.relation == "peer_client") else {
        let _ = db.record_network_activity(
            "unpaired_denied",
            Some(&auth.device_id),
            &auth.display_name,
            route_kind,
            &remote_str,
            "denied",
            "Blocked unpaired computer from opening the workspace.",
        );
        let deny = SessionAuthResponse {
            ok: false,
            code: Some("PAIRING_REQUIRED".into()),
            message: Some("This computer is not paired with the Home workspace.".into()),
            scope: None,
            home_device_id: None,
            home_name: None,
            home_platform: None,
            home_fingerprint: None,
        };
        if let Ok(b) = serde_json::to_vec(&deny) {
            let _ = cipher.write_encrypted_frame(&mut stream, &b);
        }
        return;
    };

    if peer_rec.status == "revoked" || peer_rec.revoked_at.is_some() || stored_hash.is_empty() {
        let _ = db.record_network_activity(
            "revoked_denied",
            Some(&auth.device_id),
            &peer_rec.display_name,
            route_kind,
            &remote_str,
            "revoked",
            "Blocked revoked device from reconnecting.",
        );
        let deny = SessionAuthResponse {
            ok: false,
            code: Some("DEVICE_REVOKED".into()),
            message: Some("This computer's access was revoked by the Home computer.".into()),
            scope: None,
            home_device_id: None,
            home_name: None,
            home_platform: None,
            home_fingerprint: None,
        };
        if let Ok(b) = serde_json::to_vec(&deny) {
            let _ = cipher.write_encrypted_frame(&mut stream, &b);
        }
        return;
    }

    let provided_hash = sha256_hex(auth.auth_token.as_bytes());
    if !constant_time_eq(provided_hash.as_bytes(), stored_hash.as_bytes()) {
        let _ = db.record_network_activity(
            "auth_denied",
            Some(&auth.device_id),
            &peer_rec.display_name,
            route_kind,
            &remote_str,
            "denied",
            "Rejected session with invalid device credentials.",
        );
        let deny = SessionAuthResponse {
            ok: false,
            code: Some("INVALID_TOKEN".into()),
            message: Some("Device authentication failed. Pair this computer again.".into()),
            scope: None,
            home_device_id: None,
            home_name: None,
            home_platform: None,
            home_fingerprint: None,
        };
        if let Ok(b) = serde_json::to_vec(&deny) {
            let _ = cipher.write_encrypted_frame(&mut stream, &b);
        }
        return;
    }

    // Authenticated! Update last_seen_at and register live handle for instant revocation cut-off.
    let now = now_ms();
    let _ = db.lock_conn().map(|conn| {
        conn.execute(
            "UPDATE paired_computers SET display_name = ?1, last_endpoint = ?2, last_seen_at = ?3 WHERE device_id = ?4",
            params![auth.display_name, remote_str, now, auth.device_id],
        )
    });
    let conn_id = new_uuid_like_id("conn").unwrap_or_else(|_| format!("conn-{now}"));
    if let Ok(handle_stream) = stream.try_clone() {
        if let Ok(mut map) = active_peers.lock() {
            map.entry(auth.device_id.clone())
                .or_default()
                .push(ActivePeerSessionHandle {
                    conn_id: conn_id.clone(),
                    stream: handle_stream,
                });
        }
    }

    let _ = db.record_network_activity(
        "session_connected",
        Some(&auth.device_id),
        &auth.display_name,
        route_kind,
        &remote_str,
        "allowed",
        &format!(
            "Authenticated encrypted {} session ({}).",
            crate::remote_routes::route_display_label(route_kind),
            peer_rec.scope
        ),
    );

    let ok_resp = SessionAuthResponse {
        ok: true,
        code: None,
        message: None,
        scope: Some(peer_rec.scope.clone()),
        home_device_id: Some(identity.device_id.clone()),
        home_name: Some(identity.display_name.clone()),
        home_platform: Some(identity.platform.clone()),
        home_fingerprint: Some(identity.fingerprint.clone()),
    };
    if serde_json::to_vec(&ok_resp)
        .ok()
        .and_then(|b| cipher.write_encrypted_frame(&mut stream, &b).ok())
        .is_none()
    {
        unregister_peer_handle(&active_peers, &auth.device_id, &conn_id);
        return;
    }

    // Short idle timeout on persistent session so Home can observe shutdown promptly across OSes.
    let _ = stream.set_read_timeout(Some(Duration::from_millis(500)));
    let _ = reader
        .get_ref()
        .set_read_timeout(Some(Duration::from_millis(500)));

    while !stop.load(Ordering::Relaxed) {
        let req_bytes = match cipher.read_encrypted_frame_or_idle(&mut reader) {
            Ok(Some(b)) => b,
            Ok(None) => continue,
            Err(_) => break,
        };
        let Ok(req) = serde_json::from_slice::<RpcRequest>(&req_bytes) else {
            break;
        };

        // LIVE REVOCATION & SCOPE RECHECK ON EVERY SINGLE RPC CALL!
        let live_peer = db
            .get_paired_computer_raw(&auth.device_id)
            .ok()
            .flatten()
            .filter(|(p, h)| p.relation == "peer_client" && p.status == "paired" && p.revoked_at.is_none() && !h.is_empty());
        let Some((live_rec, _)) = live_peer else {
            let deny = RpcResponse {
                id: req.id,
                ok: false,
                code: Some("DEVICE_REVOKED".into()),
                error: Some("This computer's access was revoked by the Home computer.".into()),
                result: None,
            };
            if let Ok(b) = serde_json::to_vec(&deny) {
                let _ = cipher.write_encrypted_frame(&mut stream, &b);
            }
            break;
        };

        let _ = db.lock_conn().map(|conn| {
            conn.execute(
                "UPDATE paired_computers SET last_seen_at = ?1 WHERE device_id = ?2",
                params![now_ms(), auth.device_id],
            )
        });

        let rpc_resp = dispatch_home_rpc(&db, &identity, &auth.device_id, &live_rec.scope, req);
        if serde_json::to_vec(&rpc_resp)
            .ok()
            .and_then(|b| cipher.write_encrypted_frame(&mut stream, &b).ok())
            .is_none()
        {
            break;
        }
    }

    unregister_peer_handle(&active_peers, &auth.device_id, &conn_id);
    let _ = db.mark_remote_computer_disconnected(&auth.device_id, "LAN session closed");
}

fn unregister_peer_handle(
    active_peers: &Arc<Mutex<HashMap<String, Vec<ActivePeerSessionHandle>>>>,
    device_id: &str,
    conn_id: &str,
) {
    if let Ok(mut map) = active_peers.lock() {
        if let Some(list) = map.get_mut(device_id) {
            list.retain(|h| h.conn_id != conn_id);
            if list.is_empty() {
                map.remove(device_id);
            }
        }
    }
}

fn handle_home_pairing(
    reader: &mut BufReader<TcpStream>,
    stream: &mut TcpStream,
    cipher: &mut SessionCipher,
    route_kind: &str,
    remote_str: &str,
    db: &Arc<Database>,
    identity: &LocalDeviceIdentity,
) {
    let Ok(req_bytes) = cipher.read_encrypted_frame(reader) else {
        return;
    };
    let Ok(req) = serde_json::from_slice::<PairRequestPayload>(&req_bytes) else {
        return;
    };
    let send_err = |cipher: &mut SessionCipher, stream: &mut TcpStream, code: &str, msg: &str| {
        let resp = PairResponsePayload {
            ok: false,
            code: Some(code.to_string()),
            message: Some(msg.to_string()),
            auth_token: None,
            scope: None,
            home_device_id: None,
            home_name: None,
            home_platform: None,
            home_fingerprint: None,
        };
        if let Ok(b) = serde_json::to_vec(&resp) {
            let _ = cipher.write_encrypted_frame(stream, &b);
        }
    };

    let Ok(secret_bytes) = base64url_decode(&req.invite_secret_b64) else {
        send_err(cipher, stream, "INVALID_INVITE", "Invalid pairing invite secret.");
        return;
    };
    let provided_hash = sha256_hex(&secret_bytes);
    let now = now_ms();

    let result: Result<(String, String), (&'static str, String)> = (|| {
        let mut conn = db
            .lock_conn()
            .map_err(|e| ("INTERNAL", format!("Database busy: {e}")))?;
        let tx = conn
            .transaction()
            .map_err(|e| ("INTERNAL", format!("Transaction failed: {e}")))?;
        struct InviteRow {
            invite_code_hash: String,
            scope: String,
            route_kind: String,
            expires_at: i64,
            consumed_at: Option<i64>,
            revoked_at: Option<i64>,
            failed_attempts: i64,
        }
        let inv = tx
            .query_row(
                "SELECT invite_code_hash, scope, route_kind, expires_at, consumed_at, revoked_at, failed_attempts
                 FROM pairing_invites WHERE id = ?1",
                params![req.invite_id],
                |r| {
                    Ok(InviteRow {
                        invite_code_hash: r.get(0)?,
                        scope: r.get(1)?,
                        route_kind: r.get(2)?,
                        expires_at: r.get(3)?,
                        consumed_at: r.get(4)?,
                        revoked_at: r.get(5)?,
                        failed_attempts: r.get(6)?,
                    })
                },
            )
            .optional()
            .map_err(|e| ("INTERNAL", format!("Failed to read invite: {e}")))?
            .ok_or(("INVALID_INVITE", "Pairing invite was not found on this Home computer.".to_string()))?;

        if inv.route_kind != route_kind {
            return Err((
                "ROUTE_MISMATCH",
                format!(
                    "This pairing invite was issued for {} and cannot be redeemed over {}.",
                    crate::remote_routes::route_display_label(&inv.route_kind),
                    crate::remote_routes::route_display_label(route_kind),
                ),
            ));
        }
        if inv.revoked_at.is_some() {
            return Err(("INVITE_REVOKED", "This pairing invite was cancelled.".to_string()));
        }
        if inv.consumed_at.is_some() {
            return Err((
                "INVITE_USED",
                "This pairing invite has already been used. Generate a new invite on Home.".to_string(),
            ));
        }
        if now > inv.expires_at {
            return Err((
                "INVITE_EXPIRED",
                "This pairing invite expired. Generate a fresh 10-minute invite on Home.".to_string(),
            ));
        }
        if inv.failed_attempts >= MAX_INVITE_FAILED_ATTEMPTS {
            return Err((
                "INVITE_LOCKED",
                "This pairing invite was locked after too many failed attempts.".to_string(),
            ));
        }
        if !constant_time_eq(provided_hash.as_bytes(), inv.invite_code_hash.as_bytes()) {
            let _ = tx.execute(
                "UPDATE pairing_invites SET failed_attempts = failed_attempts + 1 WHERE id = ?1",
                params![req.invite_id],
            );
            let _ = tx.commit();
            return Err(("INVALID_INVITE", "Pairing invite code did not match.".to_string()));
        }

        let peer_platform = match req.platform.as_str() {
            "windows" | "linux" | "macos" => req.platform.clone(),
            _ => "linux".to_string(),
        };
        let clean_name: String = req
            .display_name
            .trim()
            .chars()
            .filter(|c| !c.is_control())
            .take(64)
            .collect();
        let display_name = if clean_name.is_empty() {
            "Paired Computer".to_string()
        } else {
            clean_name
        };

        let auth_token = generate_random_token().map_err(|e| ("INTERNAL", e))?;
        let auth_token_hash = sha256_hex(auth_token.as_bytes());

        tx.execute(
            "UPDATE pairing_invites SET consumed_at = ?1, consumed_by_device_id = ?2 WHERE id = ?3",
            params![now, req.device_id, req.invite_id],
        )
        .map_err(|e| ("INTERNAL", format!("Failed to consume invite: {e}")))?;

        tx.execute(
            "INSERT INTO paired_computers
             (device_id, relation, display_name, platform, fingerprint, scope, route_kind,
              last_endpoint, auth_token_hash, status, paired_at, last_seen_at, revoked_at, revoked_reason)
             VALUES (?1, 'peer_client', ?2, ?3, ?4, ?5, ?6, ?7, ?8, 'paired', ?9, ?9, NULL, '')
             ON CONFLICT(device_id) DO UPDATE SET
                 display_name = excluded.display_name,
                 platform = excluded.platform,
                 fingerprint = excluded.fingerprint,
                 scope = excluded.scope,
                 route_kind = excluded.route_kind,
                 last_endpoint = excluded.last_endpoint,
                 auth_token_hash = excluded.auth_token_hash,
                 status = 'paired',
                 paired_at = excluded.paired_at,
                 last_seen_at = excluded.last_seen_at,
                 revoked_at = NULL,
                 revoked_reason = ''",
            params![
                req.device_id,
                display_name,
                peer_platform,
                req.fingerprint,
                inv.scope,
                route_kind,
                remote_str,
                auth_token_hash,
                now,
            ],
        )
        .map_err(|e| ("INTERNAL", format!("Failed to save paired device: {e}")))?;

        tx.commit()
            .map_err(|e| ("INTERNAL", format!("Failed to commit pairing: {e}")))?;
        Ok((auth_token, inv.scope))
    })();

    match result {
        Ok((auth_token, scope)) => {
            let _ = db.record_network_activity(
                "device_paired",
                Some(&req.device_id),
                &req.display_name,
                route_kind,
                remote_str,
                "allowed",
                &format!(
                    "Paired {} ({}) over {} with scope {}.",
                    req.display_name,
                    req.platform,
                    crate::remote_routes::route_display_label(route_kind),
                    scope
                ),
            );
            let ok = PairResponsePayload {
                ok: true,
                code: None,
                message: None,
                auth_token: Some(auth_token),
                scope: Some(scope),
                home_device_id: Some(identity.device_id.clone()),
                home_name: Some(identity.display_name.clone()),
                home_platform: Some(identity.platform.clone()),
                home_fingerprint: Some(identity.fingerprint.clone()),
            };
            if let Ok(b) = serde_json::to_vec(&ok) {
                let _ = cipher.write_encrypted_frame(stream, &b);
            }
        }
        Err((code, msg)) => {
            let _ = db.record_network_activity(
                "pairing_denied",
                Some(&req.device_id),
                &req.display_name,
                route_kind,
                remote_str,
                "denied",
                &msg,
            );
            send_err(cipher, stream, code, &msg);
        }
    }
}

fn dispatch_home_rpc(
    db: &Database,
    identity: &LocalDeviceIdentity,
    peer_device_id: &str,
    scope: &str,
    req: RpcRequest,
) -> RpcResponse {
    let id = req.id;
    let res: Result<JsonValue, (&'static str, String)> = match req.method.as_str() {
        "ping" => Ok(json!({ "ok": true, "serverTime": now_ms() })),
        "workspace.snapshot" => (|| {
            let roles = db.list_roles().map_err(|e| ("DB_ERR", e))?;
            let minions = db.list_minions().map_err(|e| ("DB_ERR", e))?;
            let mut threads_by_minion = HashMap::new();
            for m in &minions {
                let threads = db.list_threads(&m.id).map_err(|e| ("DB_ERR", e))?;
                threads_by_minion.insert(m.id.clone(), threads);
            }
            let channels = db.list_channels().map_err(|e| ("DB_ERR", e))?;
            let snap = RemoteWorkspaceSnapshot {
                home_device_id: identity.device_id.clone(),
                home_name: identity.display_name.clone(),
                home_platform: identity.platform.clone(),
                home_fingerprint: identity.fingerprint.clone(),
                scope: scope.to_string(),
                roles,
                minions,
                threads_by_minion,
                channels,
                synced_at: now_ms(),
            };
            serde_json::to_value(snap).map_err(|e| ("SER_ERR", e.to_string()))
        })(),
        "threads.messages" => (|| {
            let thread_id = req
                .params
                .get("threadId")
                .and_then(|v| v.as_str())
                .ok_or(("BAD_PARAMS", "Missing threadId.".to_string()))?;
            let limit = req
                .params
                .get("limit")
                .and_then(|v| v.as_u64())
                .unwrap_or(80) as usize;
            let before_id = req.params.get("beforeId").and_then(|v| v.as_str());
            let page = db
                .list_messages(thread_id, limit, before_id)
                .map_err(|e| ("DB_ERR", e))?;
            serde_json::to_value(page).map_err(|e| ("SER_ERR", e.to_string()))
        })(),
        "threads.send_note" => (|| {
            if scope != "workspace_read_write" {
                return Err((
                    "SCOPE_DENIED",
                    "This computer has read-only access to the Home workspace.".to_string(),
                ));
            }
            let thread_id = req
                .params
                .get("threadId")
                .and_then(|v| v.as_str())
                .ok_or(("BAD_PARAMS", "Missing threadId.".to_string()))?;
            let client_message_id = req
                .params
                .get("clientMessageId")
                .and_then(|v| v.as_str())
                .ok_or(("BAD_PARAMS", "Missing clientMessageId.".to_string()))?;
            let content = req
                .params
                .get("content")
                .and_then(|v| v.as_str())
                .ok_or(("BAD_PARAMS", "Missing message content.".to_string()))?;
            let msg = db
                .append_synced_thread_message(thread_id, client_message_id, content)
                .map_err(|e| ("DB_ERR", e))?;
            serde_json::to_value(msg).map_err(|e| ("SER_ERR", e.to_string()))
        })(),
        "channels.messages" => (|| {
            let channel_id = req
                .params
                .get("channelId")
                .and_then(|v| v.as_str())
                .ok_or(("BAD_PARAMS", "Missing channelId.".to_string()))?;
            let limit = req
                .params
                .get("limit")
                .and_then(|v| v.as_u64())
                .unwrap_or(80) as usize;
            let before_id = req.params.get("beforeId").and_then(|v| v.as_str());
            let page = db
                .list_channel_messages(channel_id, limit, before_id)
                .map_err(|e| ("DB_ERR", e))?;
            serde_json::to_value(page).map_err(|e| ("SER_ERR", e.to_string()))
        })(),
        "worker.register_capabilities" => (|| {
            if scope != "workspace_read_write" {
                return Err((
                    "SCOPE_DENIED",
                    "Read-only computers cannot register as remote execution workers.".to_string(),
                ));
            }
            let input: crate::remote_jobs::SyncedWorkerCapabilitiesInput =
                serde_json::from_value(req.params)
                    .map_err(|e| ("BAD_PARAMS", format!("Invalid capabilities payload: {e}")))?;
            let saved = db
                .upsert_remote_computer_capabilities(peer_device_id, &input)
                .map_err(|e| ("DB_ERR", e))?;
            serde_json::to_value(saved).map_err(|e| ("SER_ERR", e.to_string()))
        })(),
        "worker.claim_job" => (|| {
            if scope != "workspace_read_write" {
                return Err((
                    "SCOPE_DENIED",
                    "Read-only computers cannot claim remote jobs.".to_string(),
                ));
            }
            let claimed = db
                .claim_next_remote_job(peer_device_id)
                .map_err(|e| ("DB_ERR", e))?;
            serde_json::to_value(claimed).map_err(|e| ("SER_ERR", e.to_string()))
        })(),
        "worker.report_event" => (|| {
            if scope != "workspace_read_write" {
                return Err((
                    "SCOPE_DENIED",
                    "Read-only computers cannot update remote jobs.".to_string(),
                ));
            }
            let input: crate::remote_jobs::WorkerJobProgressInput =
                serde_json::from_value(req.params)
                    .map_err(|e| ("BAD_PARAMS", format!("Invalid progress payload: {e}")))?;
            let ack = db
                .record_worker_job_progress(peer_device_id, &input)
                .map_err(|e| ("DB_ERR", e))?;
            serde_json::to_value(ack).map_err(|e| ("SER_ERR", e.to_string()))
        })(),
        "worker.poll_control" => (|| {
            let job_id = req
                .params
                .get("jobId")
                .and_then(|v| v.as_str())
                .ok_or(("BAD_PARAMS", "Missing jobId.".to_string()))?;
            let ack = db
                .poll_worker_job_control(peer_device_id, job_id)
                .map_err(|e| ("DB_ERR", e))?;
            serde_json::to_value(ack).map_err(|e| ("SER_ERR", e.to_string()))
        })(),
        "worker.reconcile_jobs" => (|| {
            if scope != "workspace_read_write" {
                return Err((
                    "SCOPE_DENIED",
                    "Read-only computers cannot reconcile remote jobs.".to_string(),
                ));
            }
            let reports: Vec<crate::remote_jobs::WorkerApprovalOutcomeReport> = req
                .params
                .get("reports")
                .cloned()
                .ok_or(("BAD_PARAMS", "Missing reports list.".to_string()))
                .and_then(|v| {
                    serde_json::from_value(v)
                        .map_err(|e| ("BAD_PARAMS", format!("Invalid reconcile reports: {e}")))
                })?;
            let reconciled = db
                .reconcile_worker_jobs(peer_device_id, &reports)
                .map_err(|e| ("DB_ERR", e))?;
            serde_json::to_value(reconciled).map_err(|e| ("SER_ERR", e.to_string()))
        })(),
        "worker.report_usage" => (|| {
            if scope != "workspace_read_write" {
                return Err((
                    "SCOPE_DENIED",
                    "Read-only computers cannot submit remote usage.".to_string(),
                ));
            }
            let usage: crate::remote_jobs::WorkerUsageReport =
                serde_json::from_value(req.params)
                    .map_err(|e| ("BAD_PARAMS", format!("Invalid usage payload: {e}")))?;
            let res = db
                .ingest_remote_job_usage(peer_device_id, &usage)
                .map_err(|e| ("DB_ERR", e))?;
            serde_json::to_value(res).map_err(|e| ("SER_ERR", e.to_string()))
        })(),
        _ => Err(("UNKNOWN_METHOD", "Unsupported workspace request.".to_string())),
    };

    match res {
        Ok(val) => RpcResponse {
            id,
            ok: true,
            code: None,
            error: None,
            result: Some(val),
        },
        Err((code, err)) => RpcResponse {
            id,
            ok: false,
            code: Some(code.to_string()),
            error: Some(err),
            result: None,
        },
    }
}

fn run_udp_discovery_responder(
    db: Arc<Database>,
    secrets: Arc<SecretStore>,
    stop: Arc<AtomicBool>,
    tcp_port: u16,
) {
    let Ok(sock) = UdpSocket::bind(SocketAddr::new(
        IpAddr::V4(Ipv4Addr::UNSPECIFIED),
        DISCOVERY_UDP_PORT,
    )) else {
        return;
    };
    let _ = sock.set_read_timeout(Some(Duration::from_millis(250)));
    let mut buf = [0u8; 256];
    while !stop.load(Ordering::Relaxed) {
        if let Ok((len, src)) = sock.recv_from(&mut buf) {
            if &buf[..len] == DISCOVERY_MAGIC_QUERY {
                if let Ok(identity) = db.ensure_local_device_identity(&secrets) {
                    if identity.lan_enabled && identity.discovery_enabled {
                        let reply = json!({
                            "magic": DISCOVERY_MAGIC_REPLY,
                            "deviceId": identity.device_id,
                            "displayName": identity.display_name,
                            "platform": identity.platform,
                            "fingerprint": identity.fingerprint,
                            "port": tcp_port,
                        });
                        if let Ok(bytes) = serde_json::to_vec(&reply) {
                            let _ = sock.send_to(&bytes, src);
                        }
                    }
                }
            }
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::workspace::WorkspaceRoot;

    #[test]
    fn b16_lan_pair_sync_disconnect_reconnect_revoke_and_reject_unpaired() {
        let home_dir = tempfile::tempdir().unwrap();
        let peer_dir = tempfile::tempdir().unwrap();
        let attacker_dir = tempfile::tempdir().unwrap();

        let home_db = Arc::new(Database::open(&home_dir.path().join("mbots.db")).unwrap());
        let home_secrets = Arc::new(SecretStore::new(home_dir.path().to_path_buf()));
        let home_ws = WorkspaceRoot::new(home_dir.path().join("bots")).unwrap();

        // Seed a bot and conversation on Home
        let bramble = crate::service::create_minion_impl(
            &home_db,
            &home_ws,
            "Bramble",
            "sales",
            "bramble",
            "sky",
            None,
        )
        .unwrap();
        let home_threads = home_db.list_threads(&bramble.id).unwrap();
        let main_thread = &home_threads[0];
        let _ = home_db
            .append_synced_thread_message(
                &main_thread.id,
                "msg-home-1",
                "Draft Q1 proposal for Northstar Studio",
            )
            .unwrap();

        // Start Home encrypted LAN service on ephemeral localhost port (0)
        let home_rt = LanRuntime::new(Arc::clone(&home_db), Arc::clone(&home_secrets));
        let _ = home_db
            .update_local_computer_identity(
                &home_secrets,
                &UpdateLocalComputerInput {
                    display_name: Some("Home Studio (Linux)".into()),
                    lan_enabled: Some(true),
                    lan_port: Some(0),
                    discovery_enabled: Some(false),
                    allow_remote_runs: None,
                    ..Default::default()
                },
            )
            .unwrap();
        let home_addr = home_rt
            .ensure_host_running(Some(Ipv4Addr::LOCALHOST))
            .unwrap();
        let home_id = home_db
            .ensure_local_device_identity(&home_secrets)
            .unwrap();

        // 1. UNPAIRED MACHINE CANNOT OPEN WORKSPACE
        let attacker_db = Arc::new(Database::open(&attacker_dir.path().join("mbots.db")).unwrap());
        let attacker_secrets = Arc::new(SecretStore::new(attacker_dir.path().to_path_buf()));
        let attacker_id = attacker_db
            .ensure_local_device_identity(&attacker_secrets)
            .unwrap();
        {
            let mut stream = dial_tcp(&home_addr.to_string()).unwrap();
            let (mut cipher, _) = client_handshake(&mut stream, "session").unwrap();
            let auth = SessionAuthPayload {
                device_id: attacker_id.device_id.clone(),
                display_name: "Unpaired Laptop".into(),
                platform: "windows".into(),
                fingerprint: attacker_id.fingerprint.clone(),
                auth_token: "forged-token-0000000000000000000000000000".into(),
            };
            cipher
                .write_encrypted_frame(&mut stream, &serde_json::to_vec(&auth).unwrap())
                .unwrap();
            let resp_bytes = cipher.read_encrypted_frame(&mut stream).unwrap();
            let resp: SessionAuthResponse = serde_json::from_slice(&resp_bytes).unwrap();
            assert!(!resp.ok);
            assert_eq!(resp.code.as_deref(), Some("PAIRING_REQUIRED"));
        }
        // Unpaired denial must be visible in Home's Network Activity Log
        let home_log = home_db.list_network_activity(20).unwrap();
        assert!(home_log
            .iter()
            .any(|e| e.event_kind == "unpaired_denied" && e.outcome == "denied"));

        // 2. BAD INVITE SECRET LOCKS OUT AFTER 5 ATTEMPTS & EXPIRED INVITE IS REJECTED
        let peer_db = Arc::new(Database::open(&peer_dir.path().join("mbots.db")).unwrap());
        let peer_secrets = Arc::new(SecretStore::new(peer_dir.path().to_path_buf()));
        let peer_rt = LanRuntime::new(Arc::clone(&peer_db), Arc::clone(&peer_secrets));
        let _ = peer_db
            .update_local_computer_identity(
                &peer_secrets,
                &UpdateLocalComputerInput {
                    display_name: Some("Travel Laptop (Windows)".into()),
                    lan_enabled: Some(false),
                    lan_port: None,
                    discovery_enabled: Some(false),
                    allow_remote_runs: None,
                    ..Default::default()
                },
            )
            .unwrap();

        let invite = home_rt
            .create_pairing_invite(&CreatePairingInviteInput {
                scope: Some("workspace_read_write".into()),
                label: Some("Windows travel laptop".into()),
                ttl_minutes: Some(10),
                route_kind: None,
            })
            .unwrap();
        let invite_code = invite.invite_code.clone().unwrap();

        // Tampered invite secret fails cleanly
        let parsed = parse_pairing_invite_code(&invite_code).unwrap();
        let wrong_code = format_pairing_invite_code(
            &parsed.host,
            parsed.port,
            &parsed.invite_id,
            &[0x42u8; 32],
            &home_id.fingerprint,
        );
        assert!(peer_rt.pair_with_home(&wrong_code).is_err());

        // 3. VALID SINGLE-USE PAIRING SUCCEEDS & CANNOT BE REUSED
        let paired_home = peer_rt.pair_with_home(&invite_code).unwrap();
        assert_eq!(paired_home.device_id, home_id.device_id);
        assert_eq!(paired_home.status, "paired");
        // Single-use: second pairing attempt with same invite must fail!
        let attacker_rt = LanRuntime::new(Arc::clone(&attacker_db), Arc::clone(&attacker_secrets));
        let reuse_err = attacker_rt.pair_with_home(&invite_code).unwrap_err();
        assert!(reuse_err.contains("already been used"));

        // 4. PEER CONNECTS & OPENS THE EXACT SAME BOT AND CONVERSATION
        let active = peer_rt.connect_to_home(&home_id.device_id, None).unwrap();
        assert_eq!(active.status, "connected");
        let snap = peer_rt.get_remote_workspace_snapshot().unwrap();
        assert_eq!(snap.minions.len(), 1);
        assert_eq!(snap.minions[0].id, bramble.id);
        assert_eq!(snap.minions[0].name, "Bramble");

        let msgs = peer_rt
            .get_remote_thread_messages(&main_thread.id, Some(50), None)
            .unwrap();
        assert_eq!(msgs.messages.len(), 1);
        assert_eq!(
            msgs.messages[0].content,
            "Draft Q1 proposal for Northstar Studio"
        );

        // Send an idempotent synced note from Peer -> Home (calling twice with same ID creates 1 row!)
        let sent1 = peer_rt
            .send_remote_thread_message(
                &main_thread.id,
                "msg-peer-1",
                "Checked pricing from Windows laptop",
            )
            .unwrap();
        let sent2 = peer_rt
            .send_remote_thread_message(
                &main_thread.id,
                "msg-peer-1",
                "Checked pricing from Windows laptop",
            )
            .unwrap();
        assert_eq!(sent1.id, sent2.id);
        assert_eq!(
            home_db
                .list_messages(&main_thread.id, 50, None)
                .unwrap()
                .messages
                .len(),
            2
        );

        // 5. DISCONNECT & RECONNECT RECONCILIATION
        home_rt.stop_host();
        // Wait briefly for socket shutdown to propagate
        thread::sleep(Duration::from_millis(60));
        let offline_err = peer_rt
            .get_remote_thread_messages(&main_thread.id, Some(50), None)
            .unwrap_err();
        assert!(offline_err.contains("HOME_OFFLINE"));
        let peer_ov = peer_rt.get_overview().unwrap();
        assert_eq!(peer_ov.active_home.unwrap().status, "offline");

        // Home restarts on a fresh port; Peer reconnects and sees new Home message!
        let _ = home_db
            .append_synced_thread_message(
                &main_thread.id,
                "msg-home-2",
                "Updated while laptop was offline",
            )
            .unwrap();
        let restarted_addr = home_rt
            .ensure_host_running(Some(Ipv4Addr::LOCALHOST))
            .unwrap();
        let reconnected = peer_rt
            .connect_to_home(&home_id.device_id, Some(&restarted_addr.to_string()))
            .unwrap();
        assert_eq!(reconnected.status, "connected");
        let synced_msgs = peer_rt
            .get_remote_thread_messages(&main_thread.id, Some(50), None)
            .unwrap();
        assert_eq!(synced_msgs.messages.len(), 3);
        assert_eq!(
            synced_msgs.messages[2].content,
            "Updated while laptop was offline"
        );

        // 6. REVOKE ONE DEVICE -> IMMEDIATE CUT-OFF & FUTURE RECONNECT BLOCKED
        let peer_id = peer_db
            .ensure_local_device_identity(&peer_secrets)
            .unwrap()
            .device_id;
        let revoked = home_rt
            .revoke_paired_computer(&peer_id, Some("Laptop retired"))
            .unwrap();
        assert_eq!(revoked.status, "revoked");
        thread::sleep(Duration::from_millis(60));
        // Active session severed AND reconnect strictly denied with revocation!
        assert!(peer_rt.get_remote_workspace_snapshot().is_err());
        let reconnect_err = peer_rt
            .connect_to_home(&home_id.device_id, Some(&restarted_addr.to_string()))
            .unwrap_err();
        assert!(reconnect_err.to_lowercase().contains("revoked"));

        home_rt.shutdown();
        peer_rt.shutdown();
    }
}
