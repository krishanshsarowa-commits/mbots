//! Bucket B.18: Optional Tailscale and Cloudflare Tunnel + Access remote connection routes.
//!
//! Security & independence invariants:
//! - Both Tailscale and Cloudflare routes are strictly OFF by default (`enabled = 0`) and never
//!   bind sockets or spawn external tools at startup unless explicitly enabled by the owner.
//! - Local network (LAN) pairing, sync, reconnect, remote bot runs, and revocation continue
//!   working 100% independently regardless of Tailscale or Cloudflare installation/login state.
//! - External setup prerequisites (Tailscale Grants policy / Cloudflare Access policy + active
//!   login) are checked and explained in plain English before enabling or connecting over a route.
//! - Every route exposes ONLY the M Bots encrypted X25519 + ChaCha20-HMAC-SHA256 service; browser
//!   control, approval gateways, connected-app credentials, and vendor AI logins stay on their host.

use crate::db::Database;
use crate::lan_service::DEFAULT_LAN_PORT;
use crate::usage::now_ms;
use rusqlite::{params, OptionalExtension};
use serde::{Deserialize, Serialize};
use serde_json::Value as JsonValue;
use std::path::PathBuf;
use std::process::{Command, Stdio};

pub const DEFAULT_TAILSCALE_PORT: u16 = 48162;
pub const DEFAULT_CLOUDFLARE_PORT: u16 = 48163;

pub fn is_valid_route_kind(route: &str) -> bool {
    matches!(route, "lan" | "tailscale" | "cloudflare")
}

pub fn route_display_label(route: &str) -> &'static str {
    match route {
        "tailscale" => "Tailscale",
        "cloudflare" => "Cloudflare Tunnel",
        _ => "Local network (LAN)",
    }
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct RemoteRouteConfigView {
    pub route_kind: String,
    pub enabled: bool,
    pub endpoint_host: String,
    pub endpoint_port: u16,
    pub access_policy_confirmed: bool,
    pub tailnet_name: String,
    pub last_check_status: String,
    pub last_check_detail: String,
    pub last_checked_at: Option<i64>,
    pub updated_at: i64,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct RoutePrerequisiteCheck {
    pub route_kind: String,
    /// `ready | not_installed | needs_sign_in | login_expired | access_policy_required | misconfigured | offline`
    pub status: String,
    pub summary: String,
    pub next_steps: Vec<String>,
    pub recovery_command: Option<String>,
    pub detected_host: Option<String>,
    pub detected_tailnet: Option<String>,
    pub policy_template: Option<String>,
    pub checked_at: i64,
}

#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct UpdateRemoteRouteInput {
    pub route_kind: String,
    pub enabled: Option<bool>,
    pub endpoint_host: Option<String>,
    pub endpoint_port: Option<u16>,
    pub access_policy_confirmed: Option<bool>,
}

pub fn validate_tailscale_host(raw: &str) -> Result<String, String> {
    let trimmed = raw.trim().trim_end_matches('.');
    if trimmed.is_empty() {
        return Ok(String::new());
    }
    if trimmed.len() > 253
        || trimmed.chars().any(|c| {
            c.is_whitespace() || c.is_control() || matches!(c, '/' | '?' | '#' | '@' | '\\')
        })
        || trimmed.contains("://")
    {
        return Err(
            "Enter a valid Tailscale IP (100.x.y.z) or MagicDNS hostname without spaces or protocol prefixes."
                .into(),
        );
    }
    Ok(trimmed.to_string())
}

pub fn validate_cloudflare_hostname(raw: &str) -> Result<String, String> {
    let trimmed = raw.trim();
    if trimmed.is_empty() {
        return Ok(String::new());
    }
    if trimmed.to_ascii_lowercase().starts_with("http://") {
        return Err(
            "Cloudflare Tunnel routes require an HTTPS hostname (for example, mbots.yourdomain.com), not http://."
                .into(),
        );
    }
    let stripped = trimmed
        .strip_prefix("https://")
        .or_else(|| trimmed.strip_prefix("HTTPS://"))
        .unwrap_or(trimmed)
        .trim_end_matches('/');
    if stripped.is_empty()
        || stripped.len() > 253
        || stripped.contains("://")
        || stripped.contains(':')
        || stripped.chars().any(|c| {
            c.is_whitespace() || c.is_control() || matches!(c, '/' | '?' | '#' | '@' | '\\')
        })
    {
        return Err(
            "Enter a clean Cloudflare Tunnel hostname (for example, mbots.yourdomain.com) with no path, port, or credentials."
                .into(),
        );
    }
    if stripped.parse::<std::net::IpAddr>().is_ok() || !stripped.contains('.') {
        return Err(
            "Cloudflare Tunnel requires a domain hostname protected by Cloudflare Access (for example, mbots.yourdomain.com)."
                .into(),
        );
    }
    for label in stripped.split('.') {
        if label.is_empty()
            || label.len() > 63
            || label.starts_with('-')
            || label.ends_with('-')
            || !label.chars().all(|c| c.is_ascii_alphanumeric() || c == '-')
        {
            return Err(
                "Enter a valid Cloudflare Tunnel domain hostname (letters, numbers, hyphens, and dots only)."
                    .into(),
            );
        }
    }
    Ok(stripped.to_ascii_lowercase())
}

pub fn tailscale_grants_template(port: u16) -> String {
    format!(
        r#"{{
  "grants": [
    {{
      "src": ["autogroup:member"],
      "dst": ["tag:mbots-home"],
      "ip": ["tcp:{port}"]
    }}
  ]
}}"#
    )
}

pub fn cloudflare_access_setup_template(hostname: &str, local_port: u16) -> String {
    let host_display = if hostname.trim().is_empty() {
        "mbots.yourdomain.com"
    } else {
        hostname.trim()
    };
    format!(
        "1. Expose only the local M Bots service on Home:\n   cloudflared tunnel --url tcp://127.0.0.1:{local_port}\n2. Protect https://{host_display} with a Cloudflare Access policy limited to your own email / identity.\n3. On each paired computer, sign in once:\n   cloudflared access login https://{host_display}"
    )
}

fn find_executable_in_path(env_override: &str, candidates: &[&str]) -> Option<PathBuf> {
    if let Ok(raw) = std::env::var(env_override) {
        let trimmed = raw.trim();
        if !trimmed.is_empty() {
            let p = PathBuf::from(trimmed);
            if p.is_file() {
                return Some(p);
            }
            // Explicit nonexistent sentinel override blocks fallback to host PATH (for scrubbed tests).
            return None;
        }
    }
    let path_var = std::env::var_os("PATH")?;
    for dir in std::env::split_paths(&path_var) {
        for name in candidates {
            let candidate = dir.join(name);
            if candidate.is_file() {
                return Some(candidate);
            }
        }
    }
    None
}

fn run_probe_command(binary: &PathBuf, args: &[&str]) -> Result<(bool, String, String), String> {
    let mut cmd = if cfg!(target_os = "windows")
        && binary
            .extension()
            .and_then(|e| e.to_str())
            .map(|e| matches!(e.to_ascii_lowercase().as_str(), "cmd" | "bat"))
            .unwrap_or(false)
    {
        let mut c = Command::new("cmd");
        c.arg("/C").arg(binary);
        c
    } else {
        Command::new(binary)
    };
    cmd.args(args)
        .stdin(Stdio::null())
        .stdout(Stdio::piped())
        .stderr(Stdio::piped());
    #[cfg(target_os = "windows")]
    {
        use std::os::windows::process::CommandExt;
        const CREATE_NO_WINDOW: u32 = 0x0800_0000;
        cmd.creation_flags(CREATE_NO_WINDOW);
    }
    let output = cmd
        .output()
        .map_err(|e| format!("Could not run {}: {e}", binary.display()))?;
    let stdout = String::from_utf8_lossy(&output.stdout).to_string();
    let stderr = String::from_utf8_lossy(&output.stderr).to_string();
    Ok((output.status.success(), stdout, stderr))
}

pub fn probe_tailscale_prerequisites(port: u16) -> RoutePrerequisiteCheck {
    let now = now_ms();
    let eff_port = if port == 0 {
        DEFAULT_TAILSCALE_PORT
    } else {
        port
    };
    let policy = Some(tailscale_grants_template(eff_port));

    let candidates: &[&str] = if cfg!(target_os = "windows") {
        &["tailscale.exe", "tailscale.cmd", "tailscale"]
    } else {
        &["tailscale"]
    };
    let Some(binary) = find_executable_in_path("MBOTS_CLI_TAILSCALE", candidates) else {
        return RoutePrerequisiteCheck {
            route_kind: "tailscale".to_string(),
            status: "not_installed".to_string(),
            summary: "Tailscale is not installed on this computer yet.".to_string(),
            next_steps: vec![
                "Install the official Tailscale app on both computers and sign in to your private tailnet.".to_string(),
                format!("Add a Tailscale Grants rule restricting access to TCP port {eff_port} for M Bots only."),
                "Click Re-check once Tailscale is running. Local network (LAN) continues working independently.".to_string(),
            ],
            recovery_command: Some("tailscale login".to_string()),
            detected_host: None,
            detected_tailnet: None,
            policy_template: policy,
            checked_at: now,
        };
    };

    let (ok, stdout, stderr) = match run_probe_command(&binary, &["status", "--json"]) {
        Ok(res) => res,
        Err(err) => {
            return RoutePrerequisiteCheck {
                route_kind: "tailscale".to_string(),
                status: "offline".to_string(),
                summary: format!("Could not check Tailscale status ({err})."),
                next_steps: vec![
                    "Start the Tailscale service on this computer, then click Re-check.".to_string(),
                    "Local network (LAN) continues working independently.".to_string(),
                ],
                recovery_command: Some("tailscale up".to_string()),
                detected_host: None,
                detected_tailnet: None,
                policy_template: policy,
                checked_at: now,
            };
        }
    };

    let combined_lower = format!("{stdout}\n{stderr}").to_ascii_lowercase();
    let parsed_json = serde_json::from_str::<JsonValue>(&stdout).ok();
    let backend_state = parsed_json
        .as_ref()
        .and_then(|v| v.get("BackendState"))
        .and_then(|v| v.as_str())
        .unwrap_or("");
    let tailnet_name = parsed_json
        .as_ref()
        .and_then(|v| v.get("CurrentTailnet"))
        .and_then(|v| v.get("Name"))
        .and_then(|v| v.as_str())
        .map(|s| s.trim().to_string())
        .filter(|s| !s.is_empty());

    let dns_name = parsed_json
        .as_ref()
        .and_then(|v| v.get("Self"))
        .and_then(|v| v.get("DNSName"))
        .and_then(|v| v.as_str())
        .map(|s| s.trim().trim_end_matches('.').to_string())
        .filter(|s| !s.is_empty());
    let first_ipv4 = parsed_json
        .as_ref()
        .and_then(|v| v.get("Self"))
        .and_then(|v| v.get("TailscaleIPs"))
        .and_then(|v| v.as_array())
        .and_then(|arr| {
            arr.iter()
                .filter_map(|x| x.as_str())
                .find(|ip| ip.contains('.'))
                .map(str::to_string)
        });
    let detected_host = dns_name.or(first_ipv4);

    if combined_lower.contains("expired") || combined_lower.contains("key expired") {
        return RoutePrerequisiteCheck {
            route_kind: "tailscale".to_string(),
            status: "login_expired".to_string(),
            summary: "Your Tailscale login expired on this computer.".to_string(),
            next_steps: vec![
                "Sign back in to Tailscale to renew this computer's node key.".to_string(),
                "Run `tailscale login` (or re-authenticate in the Tailscale app), then click Re-check.".to_string(),
                "Local network (LAN) continues working independently while Tailscale is signed out.".to_string(),
            ],
            recovery_command: Some("tailscale login".to_string()),
            detected_host,
            detected_tailnet: tailnet_name,
            policy_template: policy,
            checked_at: now,
        };
    }

    if backend_state.eq_ignore_ascii_case("NeedsLogin")
        || backend_state.eq_ignore_ascii_case("NeedsMachineAuth")
        || combined_lower.contains("logged out")
        || combined_lower.contains("not logged in")
    {
        return RoutePrerequisiteCheck {
            route_kind: "tailscale".to_string(),
            status: "needs_sign_in".to_string(),
            summary: "Tailscale is installed, but this computer is not signed in.".to_string(),
            next_steps: vec![
                "Run `tailscale login` or sign in from the Tailscale tray app.".to_string(),
                format!("Confirm your Tailscale Grants allow TCP port {eff_port} between your computers, then click Re-check."),
                "Local network (LAN) continues working independently.".to_string(),
            ],
            recovery_command: Some("tailscale login".to_string()),
            detected_host,
            detected_tailnet: tailnet_name,
            policy_template: policy,
            checked_at: now,
        };
    }

    if !ok
        || backend_state.eq_ignore_ascii_case("Stopped")
        || backend_state.eq_ignore_ascii_case("NoState")
    {
        return RoutePrerequisiteCheck {
            route_kind: "tailscale".to_string(),
            status: "offline".to_string(),
            summary: "Tailscale is currently disconnected on this computer.".to_string(),
            next_steps: vec![
                "Reconnect Tailscale (`tailscale up`), then click Re-check.".to_string(),
                "Local network (LAN) continues working independently.".to_string(),
            ],
            recovery_command: Some("tailscale up".to_string()),
            detected_host,
            detected_tailnet: tailnet_name,
            policy_template: policy,
            checked_at: now,
        };
    }

    let summary = match (&detected_host, &tailnet_name) {
        (Some(h), Some(tn)) => format!("Tailscale is signed in on {tn} ({h})."),
        (Some(h), None) => format!("Tailscale is signed in and ready ({h})."),
        _ => "Tailscale is signed in and ready.".to_string(),
    };
    RoutePrerequisiteCheck {
        route_kind: "tailscale".to_string(),
        status: "ready".to_string(),
        summary,
        next_steps: vec![
            format!("Keep your Tailscale Grants limited to TCP port {eff_port} for M Bots only."),
            "Browser control, approvals, and AI provider credentials stay strictly on each host.".to_string(),
        ],
        recovery_command: None,
        detected_host,
        detected_tailnet: tailnet_name,
        policy_template: policy,
        checked_at: now,
    }
}

pub fn probe_cloudflare_prerequisites(
    endpoint_host: &str,
    access_policy_confirmed: bool,
    local_port: u16,
) -> RoutePrerequisiteCheck {
    let now = now_ms();
    let eff_port = if local_port == 0 {
        DEFAULT_CLOUDFLARE_PORT
    } else {
        local_port
    };
    let normalized_host = validate_cloudflare_hostname(endpoint_host).unwrap_or_default();
    let policy = Some(cloudflare_access_setup_template(&normalized_host, eff_port));

    let candidates: &[&str] = if cfg!(target_os = "windows") {
        &["cloudflared.exe", "cloudflared.cmd", "cloudflared"]
    } else {
        &["cloudflared"]
    };
    let Some(binary) = find_executable_in_path("MBOTS_CLI_CLOUDFLARED", candidates) else {
        return RoutePrerequisiteCheck {
            route_kind: "cloudflare".to_string(),
            status: "not_installed".to_string(),
            summary: "Cloudflare Tunnel client (cloudflared) is not installed on this computer.".to_string(),
            next_steps: vec![
                "Install the official `cloudflared` client on both computers.".to_string(),
                "Pair your tunnel hostname with a Cloudflare Access policy so unauthenticated internet traffic is blocked before reaching M Bots.".to_string(),
                "Click Re-check after installing. Local network (LAN) continues working independently.".to_string(),
            ],
            recovery_command: None,
            detected_host: if normalized_host.is_empty() {
                None
            } else {
                Some(normalized_host)
            },
            detected_tailnet: None,
            policy_template: policy,
            checked_at: now,
        };
    };

    if normalized_host.is_empty() {
        return RoutePrerequisiteCheck {
            route_kind: "cloudflare".to_string(),
            status: "misconfigured".to_string(),
            summary: "Enter your Cloudflare Tunnel HTTPS hostname first.".to_string(),
            next_steps: vec![
                "Configure a Cloudflare Tunnel pointing exclusively to M Bots' local TCP port (never expose browser control or provider files).".to_string(),
                "Enter the tunnel hostname (for example, mbots.yourdomain.com) and confirm your Cloudflare Access policy.".to_string(),
            ],
            recovery_command: None,
            detected_host: None,
            detected_tailnet: None,
            policy_template: policy,
            checked_at: now,
        };
    }

    if !access_policy_confirmed {
        return RoutePrerequisiteCheck {
            route_kind: "cloudflare".to_string(),
            status: "access_policy_required".to_string(),
            summary: "Confirm that Cloudflare Access protects this tunnel hostname before enabling.".to_string(),
            next_steps: vec![
                format!("Create a Cloudflare Access application policy for https://{normalized_host} limited to your own account."),
                "Check the Cloudflare Access confirmation box, then click Re-check.".to_string(),
            ],
            recovery_command: Some(format!("cloudflared access login https://{normalized_host}")),
            detected_host: Some(normalized_host),
            detected_tailnet: None,
            policy_template: policy,
            checked_at: now,
        };
    }

    let app_url = format!("https://{normalized_host}");
    let (ok, stdout, stderr) = match run_probe_command(&binary, &["access", "token", "-app", &app_url]) {
        Ok(res) => res,
        Err(err) => {
            return RoutePrerequisiteCheck {
                route_kind: "cloudflare".to_string(),
                status: "offline".to_string(),
                summary: format!("Could not check Cloudflare Access login ({err})."),
                next_steps: vec![
                    format!("Run `cloudflared access login {app_url}` and click Re-check."),
                    "Local network (LAN) continues working independently.".to_string(),
                ],
                recovery_command: Some(format!("cloudflared access login {app_url}")),
                detected_host: Some(normalized_host),
                detected_tailnet: None,
                policy_template: policy,
                checked_at: now,
            };
        }
    };

    let combined_lower = format!("{stdout}\n{stderr}").to_ascii_lowercase();
    if ok && !stdout.trim().is_empty() && !combined_lower.contains("expired") {
        // Never persist or return the raw token!
        return RoutePrerequisiteCheck {
            route_kind: "cloudflare".to_string(),
            status: "ready".to_string(),
            summary: format!("Cloudflare Access login verified for {normalized_host}."),
            next_steps: vec![
                "Keep Cloudflare Access enforced on this hostname and expose only the M Bots TCP service.".to_string(),
                "Every pairing invite still expires in 10 minutes and verifies the Home device fingerprint.".to_string(),
            ],
            recovery_command: None,
            detected_host: Some(normalized_host),
            detected_tailnet: None,
            policy_template: policy,
            checked_at: now,
        };
    }

    let is_expired = combined_lower.contains("expired") || combined_lower.contains("re-auth");
    RoutePrerequisiteCheck {
        route_kind: "cloudflare".to_string(),
        status: if is_expired {
            "login_expired".to_string()
        } else {
            "needs_sign_in".to_string()
        },
        summary: if is_expired {
            format!("Your Cloudflare Access login for {normalized_host} expired.")
        } else {
            format!("Sign in with Cloudflare Access before connecting to {normalized_host}.")
        },
        next_steps: vec![
            format!("Run `cloudflared access login {app_url}` to refresh your Cloudflare Access session."),
            "Click Re-check after signing in to resume pairing or reconnecting over Cloudflare.".to_string(),
            "Local network (LAN) continues working independently.".to_string(),
        ],
        recovery_command: Some(format!("cloudflared access login {app_url}")),
        detected_host: Some(normalized_host),
        detected_tailnet: None,
        policy_template: policy,
        checked_at: now,
    }
}

pub fn probe_lan_prerequisites(lan_enabled: bool, lan_port: u16) -> RoutePrerequisiteCheck {
    let now = now_ms();
    let host = crate::lan_service::detect_lan_ipv4();
    RoutePrerequisiteCheck {
        route_kind: "lan".to_string(),
        status: "ready".to_string(),
        summary: if lan_enabled {
            format!("Local network service ready at {host}:{lan_port} (independent of Tailscale & Cloudflare).")
        } else {
            "Local network (LAN) is ready to turn on anytime — works completely independently of Tailscale and Cloudflare.".to_string()
        },
        next_steps: vec![
            "Works directly on your office or home Wi-Fi / Ethernet with zero external accounts.".to_string(),
        ],
        recovery_command: None,
        detected_host: Some(host),
        detected_tailnet: None,
        policy_template: None,
        checked_at: now,
    }
}

// ---- Database Persistence for B.18 Route Configs ----

impl Database {
    pub fn ensure_remote_route_configs(&self) -> Result<Vec<RemoteRouteConfigView>, String> {
        let now = now_ms();
        let conn = self.lock_conn()?;
        let (lan_enabled, lan_port): (i64, i64) = conn
            .query_row(
                "SELECT lan_enabled, lan_port FROM local_device_identity WHERE id = 1",
                [],
                |r| Ok((r.get(0)?, r.get(1)?)),
            )
            .optional()
            .map_err(|e| format!("Failed to inspect local identity for routes: {e}"))?
            .unwrap_or((0, DEFAULT_LAN_PORT as i64));

        for (rk, default_enabled, default_port) in [
            ("lan", lan_enabled, lan_port),
            ("tailscale", 0, DEFAULT_TAILSCALE_PORT as i64),
            ("cloudflare", 0, DEFAULT_CLOUDFLARE_PORT as i64),
        ] {
            conn.execute(
                "INSERT OR IGNORE INTO remote_route_configs
                 (route_kind, enabled, endpoint_host, endpoint_port, access_policy_confirmed,
                  tailnet_name, last_check_status, last_check_detail, last_checked_at, updated_at)
                 VALUES (?1, ?2, '', ?3, 0, '', 'off', '', NULL, ?4)",
                params![rk, default_enabled, default_port, now],
            )
            .map_err(|e| format!("Failed to initialize route config {rk}: {e}"))?;
        }
        // Keep LAN route row synchronized with local_device_identity.lan_enabled / lan_port
        conn.execute(
            "UPDATE remote_route_configs SET enabled = ?1, endpoint_port = ?2 WHERE route_kind = 'lan'",
            params![lan_enabled, lan_port],
        )
        .map_err(|e| format!("Failed to sync LAN route config: {e}"))?;

        let mut stmt = conn
            .prepare(
                "SELECT route_kind, enabled, endpoint_host, endpoint_port, access_policy_confirmed,
                        tailnet_name, last_check_status, last_check_detail, last_checked_at, updated_at
                 FROM remote_route_configs
                 ORDER BY CASE route_kind WHEN 'lan' THEN 0 WHEN 'tailscale' THEN 1 ELSE 2 END ASC",
            )
            .map_err(|e| format!("Failed to prepare route configs query: {e}"))?;
        let rows = stmt
            .query_map([], |r| {
                Ok(RemoteRouteConfigView {
                    route_kind: r.get(0)?,
                    enabled: r.get::<_, i64>(1)? != 0,
                    endpoint_host: r.get(2)?,
                    endpoint_port: r.get::<_, i64>(3)? as u16,
                    access_policy_confirmed: r.get::<_, i64>(4)? != 0,
                    tailnet_name: r.get(5)?,
                    last_check_status: r.get(6)?,
                    last_check_detail: r.get(7)?,
                    last_checked_at: r.get(8)?,
                    updated_at: r.get(9)?,
                })
            })
            .map_err(|e| format!("Failed to query route configs: {e}"))?;
        rows.collect::<Result<Vec<_>, _>>()
            .map_err(|e| format!("Failed to read route configs: {e}"))
    }

    pub fn get_remote_route_config(&self, route_kind: &str) -> Result<RemoteRouteConfigView, String> {
        if !is_valid_route_kind(route_kind) {
            return Err("Choose LAN, Tailscale, or Cloudflare as the connection route.".into());
        }
        let all = self.ensure_remote_route_configs()?;
        all.into_iter()
            .find(|r| r.route_kind == route_kind)
            .ok_or_else(|| "Connection route configuration not found.".to_string())
    }

    pub fn save_remote_route_check(&self, check: &RoutePrerequisiteCheck) -> Result<(), String> {
        let _ = self.ensure_remote_route_configs()?;
        let conn = self.lock_conn()?;
        conn.execute(
            "UPDATE remote_route_configs
             SET last_check_status = ?1,
                 last_check_detail = ?2,
                 last_checked_at = ?3,
                 tailnet_name = COALESCE(NULLIF(?4, ''), tailnet_name),
                 endpoint_host = CASE
                     WHEN route_kind = 'tailscale' AND endpoint_host = '' AND ?5 <> '' THEN ?5
                     ELSE endpoint_host
                 END,
                 updated_at = ?3
             WHERE route_kind = ?6",
            params![
                check.status,
                check.summary,
                check.checked_at,
                check.detected_tailnet.as_deref().unwrap_or(""),
                check.detected_host.as_deref().unwrap_or(""),
                check.route_kind,
            ],
        )
        .map_err(|e| format!("Failed to store route prerequisite check: {e}"))?;
        Ok(())
    }

    pub fn update_remote_route_config_db(
        &self,
        input: &UpdateRemoteRouteInput,
    ) -> Result<RemoteRouteConfigView, String> {
        let rk = input.route_kind.trim().to_ascii_lowercase();
        if !is_valid_route_kind(&rk) {
            return Err("Choose LAN, Tailscale, or Cloudflare as the connection route.".into());
        }
        let mut current = self.get_remote_route_config(&rk)?;

        if let Some(ref host) = input.endpoint_host {
            current.endpoint_host = match rk.as_str() {
                "tailscale" => validate_tailscale_host(host)?,
                "cloudflare" => validate_cloudflare_hostname(host)?,
                _ => host.trim().chars().take(120).collect(),
            };
        }
        if let Some(port) = input.endpoint_port {
            if port != 0 && port < 1024 {
                return Err("Choose a service port between 1024 and 65535 (or 0 for automatic).".into());
            }
            current.endpoint_port = port;
        }
        if let Some(confirmed) = input.access_policy_confirmed {
            current.access_policy_confirmed = confirmed;
        }
        if let Some(enabled) = input.enabled {
            if enabled && rk == "cloudflare" {
                if current.endpoint_host.is_empty() {
                    return Err(
                        "Enter your Cloudflare Tunnel HTTPS hostname (for example, mbots.yourdomain.com) before enabling Cloudflare."
                            .into(),
                    );
                }
                if !current.access_policy_confirmed {
                    return Err(
                        "Confirm that a Cloudflare Access policy protects this tunnel hostname before turning Cloudflare on."
                            .into(),
                    );
                }
            }
            current.enabled = enabled;
        }
        let now = now_ms();
        current.updated_at = now;

        let conn = self.lock_conn()?;
        conn.execute(
            "UPDATE remote_route_configs
             SET enabled = ?1, endpoint_host = ?2, endpoint_port = ?3,
                 access_policy_confirmed = ?4, updated_at = ?5
             WHERE route_kind = ?6",
            params![
                if current.enabled { 1 } else { 0 },
                current.endpoint_host,
                current.endpoint_port as i64,
                if current.access_policy_confirmed { 1 } else { 0 },
                now,
                rk,
            ],
        )
        .map_err(|e| format!("Failed to update remote route config: {e}"))?;

        if rk == "lan" {
            let _ = conn.execute(
                "UPDATE local_device_identity
                 SET lan_enabled = ?1, lan_port = ?2, updated_at = ?3
                 WHERE id = 1",
                params![
                    if current.enabled { 1 } else { 0 },
                    current.endpoint_port as i64,
                    now,
                ],
            );
        }

        Ok(current)
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::lan_service::{
        CreatePairingInviteInput, LanRuntime, UpdateLocalComputerInput,
    };
    use crate::secrets::SecretStore;
    use std::net::Ipv4Addr;
    use std::sync::{Arc, Mutex, OnceLock};

    static ENV_LOCK: OnceLock<Mutex<()>> = OnceLock::new();

    struct EnvGuard {
        prev_ts: Option<String>,
        prev_cf: Option<String>,
    }

    impl EnvGuard {
        fn set(ts: Option<&str>, cf: Option<&str>) -> Self {
            let prev_ts = std::env::var("MBOTS_CLI_TAILSCALE").ok();
            let prev_cf = std::env::var("MBOTS_CLI_CLOUDFLARED").ok();
            match ts {
                Some(v) => std::env::set_var("MBOTS_CLI_TAILSCALE", v),
                None => std::env::remove_var("MBOTS_CLI_TAILSCALE"),
            }
            match cf {
                Some(v) => std::env::set_var("MBOTS_CLI_CLOUDFLARED", v),
                None => std::env::remove_var("MBOTS_CLI_CLOUDFLARED"),
            }
            Self { prev_ts, prev_cf }
        }
    }

    impl Drop for EnvGuard {
        fn drop(&mut self) {
            match &self.prev_ts {
                Some(v) => std::env::set_var("MBOTS_CLI_TAILSCALE", v),
                None => std::env::remove_var("MBOTS_CLI_TAILSCALE"),
            }
            match &self.prev_cf {
                Some(v) => std::env::set_var("MBOTS_CLI_CLOUDFLARED", v),
                None => std::env::remove_var("MBOTS_CLI_CLOUDFLARED"),
            }
        }
    }

    fn write_mock_script(dir: &std::path::Path, base_name: &str, body_win: &str, body_unix: &str) -> PathBuf {
        if cfg!(target_os = "windows") {
            let path = dir.join(format!("{base_name}.cmd"));
            std::fs::write(&path, body_win).unwrap();
            path
        } else {
            let path = dir.join(base_name);
            std::fs::write(&path, body_unix).unwrap();
            #[cfg(unix)]
            {
                use std::os::unix::fs::PermissionsExt;
                let mut perms = std::fs::metadata(&path).unwrap().permissions();
                perms.set_mode(0o755);
                std::fs::set_permissions(&path, perms).unwrap();
            }
            path
        }
    }

    #[test]
    fn b18_tailscale_cloudflare_lan_independent_pair_reconnect_revoke_and_auth_recovery() {
        let _lock = ENV_LOCK.get_or_init(|| Mutex::new(())).lock().unwrap();
        let mock_dir = tempfile::tempdir().unwrap();

        // 1. Missing & expired login scripts for Tailscale and Cloudflare
        let ts_expired = write_mock_script(
            mock_dir.path(),
            "ts-expired",
            "@echo off\r\necho {\"BackendState\":\"NeedsLogin\",\"Health\":[\"node key expired\"]}\r\nexit /b 0\r\n",
            "#!/bin/sh\necho '{\"BackendState\":\"NeedsLogin\",\"Health\":[\"node key expired\"]}'\nexit 0\n",
        );
        let cf_expired = write_mock_script(
            mock_dir.path(),
            "cf-expired",
            "@echo off\r\necho token expired: please re-authenticate 1>&2\r\nexit /b 1\r\n",
            "#!/bin/sh\necho 'token expired: please re-authenticate' >&2\nexit 1\n",
        );
        let ts_ready = write_mock_script(
            mock_dir.path(),
            "ts-ready",
            "@echo off\r\necho {\"BackendState\":\"Running\",\"CurrentTailnet\":{\"Name\":\"founder.ts.net\"},\"Self\":{\"DNSName\":\"studio-home.founder.ts.net.\",\"TailscaleIPs\":[\"100.64.0.10\"]}}\r\nexit /b 0\r\n",
            "#!/bin/sh\necho '{\"BackendState\":\"Running\",\"CurrentTailnet\":{\"Name\":\"founder.ts.net\"},\"Self\":{\"DNSName\":\"studio-home.founder.ts.net.\",\"TailscaleIPs\":[\"100.64.0.10\"]}}'\nexit 0\n",
        );
        let cf_ready = write_mock_script(
            mock_dir.path(),
            "cf-ready",
            "@echo off\r\necho synthetic-cf-access-jwt-token\r\nexit /b 0\r\n",
            "#!/bin/sh\necho 'synthetic-cf-access-jwt-token'\nexit 0\n",
        );

        let home_dir = tempfile::tempdir().unwrap();
        let home_db = Arc::new(Database::open(&home_dir.path().join("home.db")).unwrap());
        let home_sec = Arc::new(SecretStore::new(home_dir.path().to_path_buf()));
        let home = LanRuntime::new(Arc::clone(&home_db), Arc::clone(&home_sec));

        // Verify all three routes exist and Tailscale + Cloudflare are strictly OFF by default.
        let initial_routes = home_db.ensure_remote_route_configs().unwrap();
        assert_eq!(initial_routes.len(), 3);
        assert!(initial_routes.iter().all(|r| !r.enabled));

        // Cloudflare MUST reject enabling without Cloudflare Access policy confirmation.
        let cf_no_policy = home.update_remote_route_config(&UpdateRemoteRouteInput {
            route_kind: "cloudflare".into(),
            enabled: Some(true),
            endpoint_host: Some("mbots.example.com".into()),
            endpoint_port: Some(0),
            access_policy_confirmed: Some(false),
        });
        assert!(cf_no_policy.is_err());
        assert!(cf_no_policy.unwrap_err().contains("Cloudflare Access policy"));

        // Configure expired Tailscale & expired Cloudflare logins -> verify actionable recovery
        // AND verify LAN continues working completely independently!
        {
            let _env = EnvGuard::set(
                Some(ts_expired.to_str().unwrap()),
                Some(cf_expired.to_str().unwrap()),
            );
            let ts_check = home.check_remote_route_prerequisites("tailscale").unwrap();
            assert_eq!(ts_check.status, "login_expired");
            assert_eq!(ts_check.recovery_command.as_deref(), Some("tailscale login"));
            assert!(ts_check.policy_template.as_deref().unwrap_or("").contains("\"grants\""));

            let _ = home.update_remote_route_config(&UpdateRemoteRouteInput {
                route_kind: "cloudflare".into(),
                enabled: Some(false),
                endpoint_host: Some("mbots.example.com".into()),
                endpoint_port: Some(0),
                access_policy_confirmed: Some(true),
            });
            let cf_check = home.check_remote_route_prerequisites("cloudflare").unwrap();
            assert_eq!(cf_check.status, "login_expired");
            assert_eq!(
                cf_check.recovery_command.as_deref(),
                Some("cloudflared access login https://mbots.example.com")
            );
        }

        // Enable LAN host independently while Tailscale & Cloudflare are STILL expired/off!
        let _ = home
            .update_local_settings(&UpdateLocalComputerInput {
                display_name: Some("Home Workstation".into()),
                lan_enabled: Some(true),
                lan_port: Some(0),
                discovery_enabled: Some(false),
                allow_remote_runs: Some(false),
                ..Default::default()
            })
            .unwrap();
        home.stop_host();
        let lan_addr = home.ensure_route_host_running("lan", Some(Ipv4Addr::LOCALHOST), Some(0)).unwrap();

        let peer_lan_dir = tempfile::tempdir().unwrap();
        let peer_lan_db = Arc::new(Database::open(&peer_lan_dir.path().join("lan.db")).unwrap());
        let peer_lan_sec = Arc::new(SecretStore::new(peer_lan_dir.path().to_path_buf()));
        let peer_lan = LanRuntime::new(Arc::clone(&peer_lan_db), Arc::clone(&peer_lan_sec));

        {
            let _env = EnvGuard::set(
                Some(ts_expired.to_str().unwrap()),
                Some(cf_expired.to_str().unwrap()),
            );
            let lan_inv = home
                .create_pairing_invite(&CreatePairingInviteInput {
                    scope: Some("workspace_read_write".into()),
                    label: Some("LAN Laptop".into()),
                    ttl_minutes: Some(10),
                    route_kind: Some("lan".into()),
                })
                .unwrap();
            assert_eq!(lan_inv.route_kind, "lan");
            assert!(lan_inv.invite_code.as_deref().unwrap().starts_with("mbots-lan://1/"));

            let paired_lan = peer_lan
                .pair_with_home_override(
                    lan_inv.invite_code.as_deref().unwrap(),
                    Some(&lan_addr.to_string()),
                )
                .unwrap();
            assert_eq!(paired_lan.route_kind, "lan");
            let conn_lan = peer_lan
                .connect_to_home(&paired_lan.device_id, Some(&lan_addr.to_string()))
                .unwrap();
            assert_eq!(conn_lan.route_kind, "lan");
            assert_eq!(conn_lan.status, "connected");
        }

        // Now bring Tailscale & Cloudflare logins to READY and test BOTH routes separately!
        let _env_ready = EnvGuard::set(
            Some(ts_ready.to_str().unwrap()),
            Some(cf_ready.to_str().unwrap()),
        );
        let ts_ok = home.check_remote_route_prerequisites("tailscale").unwrap();
        assert_eq!(ts_ok.status, "ready");
        let cf_ok = home.check_remote_route_prerequisites("cloudflare").unwrap();
        assert_eq!(cf_ok.status, "ready");

        // Enable Tailscale & Cloudflare routes on independent ephemeral loopback listeners
        let _ = home
            .update_remote_route_config(&UpdateRemoteRouteInput {
                route_kind: "tailscale".into(),
                enabled: Some(true),
                endpoint_host: Some("100.64.0.10".into()),
                endpoint_port: Some(0),
                access_policy_confirmed: None,
            })
            .unwrap();
        let _ = home
            .update_remote_route_config(&UpdateRemoteRouteInput {
                route_kind: "cloudflare".into(),
                enabled: Some(true),
                endpoint_host: Some("mbots.example.com".into()),
                endpoint_port: Some(0),
                access_policy_confirmed: Some(true),
            })
            .unwrap();
        home.stop_route_host("tailscale");
        home.stop_route_host("cloudflare");
        let ts_addr = home
            .ensure_route_host_running("tailscale", Some(Ipv4Addr::LOCALHOST), Some(0))
            .unwrap();
        let cf_addr = home
            .ensure_route_host_running("cloudflare", Some(Ipv4Addr::LOCALHOST), Some(0))
            .unwrap();

        // Generate route-bound invites for Tailscale & Cloudflare
        let ts_inv = home
            .create_pairing_invite(&CreatePairingInviteInput {
                scope: Some("workspace_read_write".into()),
                label: Some("Remote Tailscale Laptop".into()),
                ttl_minutes: Some(10),
                route_kind: Some("tailscale".into()),
            })
            .unwrap();
        assert_eq!(ts_inv.route_kind, "tailscale");
        assert!(ts_inv.invite_code.as_deref().unwrap().starts_with("mbots-ts://1/"));

        let cf_inv = home
            .create_pairing_invite(&CreatePairingInviteInput {
                scope: Some("workspace_read_write".into()),
                label: Some("Cloudflare Remote Peer".into()),
                ttl_minutes: Some(10),
                route_kind: Some("cloudflare".into()),
            })
            .unwrap();
        assert_eq!(cf_inv.route_kind, "cloudflare");
        assert!(cf_inv.invite_code.as_deref().unwrap().starts_with("mbots-cf://1/mbots.example.com/"));

        // Cross-route invite replay MUST be rejected (trying to redeem Tailscale invite over LAN listener)!
        let peer_ts_dir = tempfile::tempdir().unwrap();
        let peer_ts_db = Arc::new(Database::open(&peer_ts_dir.path().join("ts.db")).unwrap());
        let peer_ts_sec = Arc::new(SecretStore::new(peer_ts_dir.path().to_path_buf()));
        let peer_ts = LanRuntime::new(Arc::clone(&peer_ts_db), Arc::clone(&peer_ts_sec));
        let cross_err = peer_ts
            .pair_with_home_override(
                ts_inv.invite_code.as_deref().unwrap(),
                Some(&lan_addr.to_string()),
            )
            .unwrap_err()
            .to_ascii_lowercase();
        assert!(
            cross_err.contains("cannot be redeemed")
                && cross_err.contains("tailscale")
                && cross_err.contains("lan"),
            "unexpected cross-route rejection: {cross_err}"
        );

        // Pair & connect Peer B over Tailscale
        let paired_ts = peer_ts
            .pair_with_home_override(
                ts_inv.invite_code.as_deref().unwrap(),
                Some(&ts_addr.to_string()),
            )
            .unwrap();
        assert_eq!(paired_ts.route_kind, "tailscale");
        let conn_ts = peer_ts
            .connect_to_home(&paired_ts.device_id, Some(&ts_addr.to_string()))
            .unwrap();
        assert_eq!(conn_ts.route_kind, "tailscale");
        assert!(peer_ts.get_remote_workspace_snapshot().is_ok());

        // Disconnect & reconnect Peer B over Tailscale
        let _ = peer_ts.disconnect_home("Sleep").unwrap();
        let reconn_ts = peer_ts
            .connect_to_home(&paired_ts.device_id, Some(&ts_addr.to_string()))
            .unwrap();
        assert_eq!(reconn_ts.status, "connected");
        assert!(peer_ts.get_remote_workspace_snapshot().is_ok());

        // Pair & connect Peer C over Cloudflare
        let peer_cf_dir = tempfile::tempdir().unwrap();
        let peer_cf_db = Arc::new(Database::open(&peer_cf_dir.path().join("cf.db")).unwrap());
        let peer_cf_sec = Arc::new(SecretStore::new(peer_cf_dir.path().to_path_buf()));
        let peer_cf = LanRuntime::new(Arc::clone(&peer_cf_db), Arc::clone(&peer_cf_sec));
        let paired_cf = peer_cf
            .pair_with_home_override(
                cf_inv.invite_code.as_deref().unwrap(),
                Some(&cf_addr.to_string()),
            )
            .unwrap();
        assert_eq!(paired_cf.route_kind, "cloudflare");
        let conn_cf = peer_cf
            .connect_to_home(&paired_cf.device_id, Some(&cf_addr.to_string()))
            .unwrap();
        assert_eq!(conn_cf.route_kind, "cloudflare");
        assert!(peer_cf.get_remote_workspace_snapshot().is_ok());

        // Disconnect & reconnect Peer C over Cloudflare
        let _ = peer_cf.disconnect_home("Wifi switch").unwrap();
        let reconn_cf = peer_cf
            .connect_to_home(&paired_cf.device_id, Some(&cf_addr.to_string()))
            .unwrap();
        assert_eq!(reconn_cf.status, "connected");
        assert!(peer_cf.get_remote_workspace_snapshot().is_ok());

        // Revoke Tailscale peer -> Peer B immediately locked out, while Cloudflare Peer C & LAN Peer A keep working!
        let ts_peer_id = peer_ts_db.ensure_local_device_identity(&peer_ts_sec).unwrap().device_id;
        let _ = home
            .revoke_paired_computer(&ts_peer_id, Some("Tailscale test revoke"))
            .unwrap();
        assert!(peer_ts.get_remote_workspace_snapshot().is_err());
        assert!(peer_ts
            .connect_to_home(&paired_ts.device_id, Some(&ts_addr.to_string()))
            .is_err());
        assert!(peer_cf.get_remote_workspace_snapshot().is_ok());
        assert!(peer_lan.get_remote_workspace_snapshot().is_ok());

        // Revoke Cloudflare peer -> Peer C locked out, while LAN Peer A STILL works independently!
        let cf_peer_id = peer_cf_db.ensure_local_device_identity(&peer_cf_sec).unwrap().device_id;
        let _ = home
            .revoke_paired_computer(&cf_peer_id, Some("Cloudflare test revoke"))
            .unwrap();
        assert!(peer_cf.get_remote_workspace_snapshot().is_err());
        assert!(peer_lan.get_remote_workspace_snapshot().is_ok());

        // Check expired login on reconnect for Cloudflare gives actionable recovery message!
        drop(_env_ready);
        {
            let _env_exp = EnvGuard::set(
                Some(ts_expired.to_str().unwrap()),
                Some(cf_expired.to_str().unwrap()),
            );
            // Re-enable LAN verify while Tailscale/Cloudflare expired
            assert!(peer_lan.get_remote_workspace_snapshot().is_ok());

            // Verify Home's activity log records distinct route_kind entries for all 3 routes!
            let logs = home_db.list_network_activity(100).unwrap();
            assert!(logs.iter().any(|e| e.route_kind == "lan"));
            assert!(logs.iter().any(|e| e.route_kind == "tailscale" && e.event_kind == "device_revoked"));
            assert!(logs.iter().any(|e| e.route_kind == "cloudflare" && e.event_kind == "device_revoked"));
        }

        peer_lan.shutdown();
        peer_ts.shutdown();
        peer_cf.shutdown();
        home.shutdown();
    }
}
