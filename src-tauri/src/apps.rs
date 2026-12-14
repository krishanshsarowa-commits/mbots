use crate::db::{AppToolSummary, ApprovalSummaryField, ConnectedApp};
use crate::secrets::{mask_secret, SecretStore};
use command_group::CommandGroup;
use serde::{Deserialize, Serialize};
use serde_json::{json, Map, Value};
use std::collections::BTreeMap;
use std::io::{BufRead, BufReader, Read, Write};
use std::process::{Command, Stdio};
use std::sync::mpsc;
use std::thread;
use std::time::Duration;

pub const COMPOSIO_API_KEY_SECRET: &str = "composio_api_key";
const DEFAULT_COMPOSIO_API_BASE: &str = "https://backend.composio.dev/api/v3";
const DISCOVERY_TIMEOUT: Duration = Duration::from_secs(15);
const EXECUTION_TIMEOUT: Duration = Duration::from_secs(60);
const MAX_HTTP_RESPONSE_BYTES: u64 = 2 * 1024 * 1024;
const MAX_DISCOVERED_TOOLS: usize = 60;

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct StarterAppCatalogItem {
    pub slug: &'static str,
    pub toolkit: &'static str,
    pub name: &'static str,
    pub category: &'static str,
    pub icon_key: &'static str,
    pub description: &'static str,
    pub sample_read_action: &'static str,
    pub sample_gated_action: &'static str,
}

pub const STARTER_BUSINESS_APPS: &[StarterAppCatalogItem] = &[
    StarterAppCatalogItem {
        slug: "gmail",
        toolkit: "gmail",
        name: "Gmail",
        category: "email",
        icon_key: "mail",
        description: "Read inbox threads and draft or send customer emails with your approval.",
        sample_read_action: "Search recent customer threads",
        sample_gated_action: "Send email reply (approval card)",
    },
    StarterAppCatalogItem {
        slug: "google-calendar",
        toolkit: "googlecalendar",
        name: "Google Calendar",
        category: "calendar",
        icon_key: "calendar",
        description: "Check upcoming meetings and book or reschedule invites with your approval.",
        sample_read_action: "List this week's meetings",
        sample_gated_action: "Send calendar invite (approval card)",
    },
    StarterAppCatalogItem {
        slug: "slack",
        toolkit: "slack",
        name: "Slack",
        category: "messaging",
        icon_key: "message",
        description: "Follow channel updates and post team messages with your approval.",
        sample_read_action: "Read recent channel messages",
        sample_gated_action: "Post message to channel (approval card)",
    },
    StarterAppCatalogItem {
        slug: "notion",
        toolkit: "notion",
        name: "Notion",
        category: "docs",
        icon_key: "book",
        description: "Search company docs and create or update pages with your approval.",
        sample_read_action: "Search wiki and notes",
        sample_gated_action: "Create or edit Notion page (approval card)",
    },
    StarterAppCatalogItem {
        slug: "hubspot",
        toolkit: "hubspot",
        name: "HubSpot",
        category: "crm",
        icon_key: "briefcase",
        description: "Look up contacts and deals, and update pipeline stages with your approval.",
        sample_read_action: "Look up leads and pipeline",
        sample_gated_action: "Update deal or contact (approval card)",
    },
    StarterAppCatalogItem {
        slug: "stripe",
        toolkit: "stripe",
        name: "Stripe",
        category: "payments",
        icon_key: "credit-card",
        description:
            "Review balances and invoices; refunds, charges, and payouts always pause for approval.",
        sample_read_action: "Check revenue and open invoices",
        sample_gated_action: "Issue refund or invoice (approval card)",
    },
    StarterAppCatalogItem {
        slug: "quickbooks",
        toolkit: "quickbooks",
        name: "QuickBooks",
        category: "accounting",
        icon_key: "receipt",
        description:
            "Inspect cash flow, bills, and expenses; creating or paying entries requires approval.",
        sample_read_action: "Review profit and unpaid bills",
        sample_gated_action: "Create invoice or bill (approval card)",
    },
    StarterAppCatalogItem {
        slug: "google-sheets",
        toolkit: "googlesheets",
        name: "Google Sheets",
        category: "spreadsheets",
        icon_key: "table",
        description: "Read KPI spreadsheets and append or update rows with your approval.",
        sample_read_action: "Read tracker rows",
        sample_gated_action: "Update spreadsheet cells (approval card)",
    },
];

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ComposioConfigStatus {
    pub configured: bool,
    pub masked_key: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize, Default)]
#[serde(rename_all = "camelCase")]
pub struct McpHttpConfig {
    pub url: String,
    #[serde(default)]
    pub has_secret_headers: bool,
    #[serde(default)]
    pub header_names: Vec<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize, Default)]
#[serde(rename_all = "camelCase")]
pub struct McpStdioConfig {
    pub command: String,
    #[serde(default)]
    pub args: Vec<String>,
    #[serde(default)]
    pub has_secret_env: bool,
    #[serde(default)]
    pub env_names: Vec<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize, Default)]
#[serde(rename_all = "camelCase")]
pub struct ComposioAppConfig {
    pub toolkit: String,
    #[serde(default)]
    pub connected_account_id: Option<String>,
}

pub fn direct_mcp_slug(db: &crate::db::Database, name: &str) -> Result<String, String> {
    let base = crate::db::sanitize_app_slug(name);
    if base.is_empty() {
        return Ok(format!("mcp-{}", &crate::db::generate_id()[..6]));
    }
    // Leave built-in names available even before the first account is connected.
    if STARTER_BUSINESS_APPS.iter().any(|app| app.slug == base)
        || db.find_connected_app_by_slug(&base)?.is_some()
    {
        return Ok(format!("{base}-{}", &crate::db::generate_id()[..4]));
    }
    Ok(base)
}

pub fn app_headers_secret_key(app_id: &str) -> String {
    format!("app:{app_id}:headers")
}

pub fn app_env_secret_key(app_id: &str) -> String {
    format!("app:{app_id}:env")
}

pub fn composio_status(secrets: &SecretStore) -> Result<ComposioConfigStatus, String> {
    let key = secrets.get(COMPOSIO_API_KEY_SECRET)?;
    Ok(ComposioConfigStatus {
        configured: key.is_some(),
        masked_key: key.as_deref().map(mask_secret),
    })
}

fn composio_api_base() -> &'static str {
    DEFAULT_COMPOSIO_API_BASE
}

fn local_host(host: &str) -> bool {
    host.eq_ignore_ascii_case("localhost") || matches!(host, "127.0.0.1" | "[::1]" | "::1")
}

pub fn validate_http_url(raw: &str) -> Result<String, String> {
    let trimmed = raw.trim();
    if trimmed.len() > 2048
        || trimmed.contains(['?', '#', '\\'])
        || trimmed.chars().any(char::is_control)
    {
        return Err(
            "Use a server address without a query or fragment. Put credentials in a header.".into(),
        );
    }
    let uri = trimmed
        .parse::<ureq::http::Uri>()
        .map_err(|_| "Enter a valid server address.")?;
    let host = uri
        .host()
        .filter(|h| !h.is_empty())
        .ok_or("The server address needs a hostname.")?;
    if uri.authority().is_some_and(|a| a.as_str().contains('@')) {
        return Err("Put credentials in a header, outside the server address.".into());
    }
    if uri.scheme_str() != Some("https") && !(uri.scheme_str() == Some("http") && local_host(host))
    {
        return Err(
            "Use HTTPS for remote servers. HTTP is only available on this computer.".into(),
        );
    }
    Ok(trimmed.to_string())
}

// Validate the addresses actually handed to the connector, including DNS answers.
#[derive(Debug)]
struct AppResolver;
impl ureq::unversioned::resolver::Resolver for AppResolver {
    fn resolve(
        &self,
        uri: &ureq::http::Uri,
        config: &ureq::config::Config,
        timeout: ureq::unversioned::transport::NextTimeout,
    ) -> Result<ureq::unversioned::resolver::ResolvedSocketAddrs, ureq::Error> {
        use std::net::IpAddr;
        let addresses = ureq::unversioned::resolver::DefaultResolver::default()
            .resolve(uri, config, timeout)?;
        let local = uri.host().is_some_and(local_host);
        for address in addresses.iter() {
            let ip = address.ip().to_canonical();
            let safe = if local {
                ip.is_loopback()
            } else {
                match ip {
                    IpAddr::V4(v) => {
                        !(v.is_loopback()
                            || v.is_private()
                            || v.is_link_local()
                            || v.is_multicast()
                            || v.octets()[0] == 0
                            || v.octets()[0] >= 240
                            || matches!(v.octets(), [100, 64..=127, _, _]))
                    }
                    IpAddr::V6(v) => v.segments()[0] & 0xe000 == 0x2000,
                }
            };
            if !safe {
                return Err(ureq::Error::HostNotFound);
            }
        }
        Ok(addresses)
    }
}

pub fn validate_stdio_command(
    command: &str,
    args: &[String],
) -> Result<(String, Vec<String>), String> {
    let clean_cmd = command.trim();
    if clean_cmd.is_empty() || clean_cmd.len() > 260 || clean_cmd.chars().any(char::is_control) {
        return Err("Enter a valid command name or path.".into());
    }
    if args.len() > 32 {
        return Err("Too many command arguments.".into());
    }
    if std::path::Path::new(clean_cmd)
        .file_stem()
        .and_then(|v| v.to_str())
        .is_some_and(|v| {
            matches!(
                v.to_ascii_lowercase().as_str(),
                "sh" | "bash" | "zsh" | "dash" | "cmd" | "powershell" | "pwsh"
            )
        })
    {
        return Err("Enter the server program directly instead of a shell.".into());
    }
    let mut clean_args = Vec::with_capacity(args.len());
    for arg in args {
        if arg.len() > 1024 || arg.chars().any(char::is_control) {
            return Err("Command arguments must stay on one line.".into());
        }
        let flag = arg
            .split('=')
            .next()
            .unwrap_or_default()
            .trim_start_matches('-')
            .to_ascii_lowercase();
        if matches!(
            flag.as_str(),
            "api-key"
                | "api_key"
                | "apikey"
                | "access-token"
                | "token"
                | "password"
                | "secret"
                | "authorization"
                | "header"
                | "headers"
        ) || arg.to_ascii_lowercase().contains("bearer ")
        {
            return Err("Use the secret field for keys and passwords. Arguments are visible to other programs.".into());
        }
        clean_args.push(arg.clone());
    }
    Ok((clean_cmd.to_string(), clean_args))
}

pub fn parse_key_value_map(
    raw: Option<&BTreeMap<String, String>>,
) -> Result<BTreeMap<String, String>, String> {
    let mut out = BTreeMap::new();
    let Some(map) = raw else {
        return Ok(out);
    };
    if map.len() > 32 {
        return Err("Too many custom headers or variables.".into());
    }
    for (k, v) in map {
        let key = k.trim();
        let val = v.trim();
        if key.is_empty() {
            continue;
        }
        if key.len() > 120
            || val.len() > 4096
            || !key
                .bytes()
                .all(|b| b.is_ascii_alphanumeric() || b == b'-' || b == b'_')
            || matches!(
                key.to_ascii_lowercase().as_str(),
                "host"
                    | "content-length"
                    | "connection"
                    | "transfer-encoding"
                    | "proxy-authorization"
                    | "mcp-session-id"
                    | "content-type"
                    | "accept"
                    | "upgrade"
            )
            || val.chars().any(char::is_control)
        {
            return Err(
                "Use a valid, non-reserved header or variable name and a single-line value.".into(),
            );
        }
        out.insert(key.to_string(), val.to_string());
    }
    Ok(out)
}

/// Conservative action risk classifier (Charter §6 & DEC-9).
/// Unknown or ambiguous tools ALWAYS default to "write" (approval required).
pub fn classify_tool_risk(
    tool_name: &str,
    description: &str,
    read_only_hint: Option<bool>,
    destructive_hint: Option<bool>,
) -> String {
    // Split mixed case before lowercasing. An annotation is advisory only.
    fn words(s: &str) -> Vec<String> {
        let mut spaced = String::new();
        let mut prev = ' ';
        let mut chars = s.chars().peekable();
        while let Some(ch) = chars.next() {
            if ch.is_ascii_uppercase()
                && (prev.is_ascii_lowercase()
                    || prev.is_ascii_digit()
                    || prev.is_ascii_uppercase()
                        && chars.peek().is_some_and(char::is_ascii_lowercase))
            {
                spaced.push(' ');
            }
            spaced.push(ch.to_ascii_lowercase());
            prev = ch;
        }
        spaced
            .split(|c: char| !c.is_ascii_alphanumeric())
            .filter(|s| !s.is_empty())
            .map(str::to_owned)
            .collect()
    }
    let tokens = words(tool_name);
    let desc = words(description);
    let has_any = |verbs: &[&str]| tokens.iter().any(|t| verbs.contains(&t.as_str()));
    let describes = |verbs: &[&str]| {
        desc.iter().any(|t| {
            verbs.contains(&t.as_str()) || t.strip_suffix('s').is_some_and(|v| verbs.contains(&v))
        })
    };

    const WRITE_VERBS: &[&str] = &[
        "create",
        "add",
        "insert",
        "append",
        "update",
        "edit",
        "patch",
        "modify",
        "set",
        "put",
        "delete",
        "remove",
        "drop",
        "archive",
        "trash",
        "void",
        "cancel",
        "close",
        "write",
        "save",
        "submit",
        "upload",
        "move",
        "rename",
        "assign",
        "approve",
        "reject",
        "execute",
        "trigger",
        "run",
        "start",
        "stop",
        "enable",
        "disable",
        "connect",
        "disconnect",
        "draft",
        "schedule",
        "book",
        "reschedule",
        "sync",
        "import",
        "mark",
        "change",
        "clear",
        "reset",
        "replace",
        "purge",
        "destroy",
        "revoke",
        "grant",
        "merge",
        "upsert",
        "toggle",
        "apply",
        "mutate",
        "invoke",
        "call",
        "request",
        "command",
        "script",
        "sql",
        "graphql",
        "webhook",
        "proxy",
    ];
    const SEND_VERBS: &[&str] = &[
        "send",
        "reply",
        "forward",
        "post",
        "publish",
        "broadcast",
        "notify",
        "invite",
        "share",
        "dm",
        "comment",
        "tweet",
        "sms",
        "deliver",
        "dispatch",
    ];
    const MONEY_ACTION_VERBS: &[&str] = &[
        "pay", "charge", "refund", "transfer", "wire", "withdraw", "deposit", "payout", "disburse",
        "settle", "purchase", "checkout", "credit", "debit",
    ];
    const MONEY_WORDS: &[&str] = &[
        "pay",
        "payment",
        "payments",
        "charge",
        "charges",
        "refund",
        "refunds",
        "payout",
        "payouts",
        "transfer",
        "transfers",
        "wire",
        "withdraw",
        "withdrawal",
        "deposit",
        "invoice",
        "invoices",
        "bill",
        "bills",
        "billing",
        "subscription",
        "subscriptions",
        "checkout",
        "purchase",
        "order",
        "disburse",
        "settle",
        "credit",
        "debit",
    ];
    const READ_PREFIXES: &[&str] = &[
        "list", "get", "read", "fetch", "search", "find", "lookup", "describe", "count", "view",
        "show", "inspect", "whoami", "check", "retrieve", "load", "browse",
    ];

    const NAMESPACES: &[&str] = &[
        "gmail",
        "googlecalendar",
        "slack",
        "notion",
        "hubspot",
        "stripe",
        "quickbooks",
        "googlesheets",
    ];
    let verb = match tokens.as_slice() {
        [ns, verb, ..] if NAMESPACES.contains(&ns.as_str()) => Some(verb),
        _ => tokens.first(),
    };
    let read = verb.is_some_and(|v| READ_PREFIXES.contains(&v.as_str()));
    let sends = has_any(SEND_VERBS)
        || describes(SEND_VERBS)
        || (!read && has_any(&["email", "mail", "message"]));
    let pays = has_any(MONEY_ACTION_VERBS) || describes(MONEY_ACTION_VERBS);
    let writes = has_any(WRITE_VERBS) || describes(WRITE_VERBS) || destructive_hint == Some(true);
    if read
        && !has_any(&["and", "or"])
        && read_only_hint != Some(false)
        && !writes
        && !sends
        && !pays
    {
        return "read".into();
    }
    if pays || has_any(MONEY_WORDS) {
        return "money".into();
    }
    if sends {
        return "send".into();
    }

    "write".to_string()
}

pub fn humanize_tool_title(app_slug: &str, tool_name: &str) -> String {
    let slug_clean = app_slug.replace('-', "_").to_ascii_lowercase();
    let raw = tool_name.trim();
    let lower = raw.to_ascii_lowercase();
    let stripped = if !slug_clean.is_empty()
        && (lower.starts_with(&format!("{slug_clean}_"))
            || lower.starts_with(&format!("{slug_clean}-")))
    {
        &raw[slug_clean.len() + 1..]
    } else {
        raw
    };

    // Split camelCase and snake_case / kebab-case into crisp Title Case words.
    let mut words: Vec<String> = Vec::new();
    let mut current = String::new();
    let mut prev_lower = false;
    for ch in stripped.chars() {
        if ch == '_' || ch == '-' || ch == '.' || ch == '/' || ch.is_whitespace() {
            if !current.is_empty() {
                words.push(std::mem::take(&mut current));
            }
            prev_lower = false;
        } else {
            if ch.is_uppercase() && prev_lower && !current.is_empty() {
                words.push(std::mem::take(&mut current));
            }
            current.push(ch);
            prev_lower = ch.is_lowercase();
        }
    }
    if !current.is_empty() {
        words.push(current);
    }

    if words.is_empty() {
        return "Run action".to_string();
    }
    words
        .into_iter()
        .map(|w| {
            let mut chars = w.chars();
            match chars.next() {
                None => String::new(),
                Some(first) => {
                    format!(
                        "{}{}",
                        first.to_uppercase(),
                        chars.as_str().to_ascii_lowercase()
                    )
                }
            }
        })
        .collect::<Vec<_>>()
        .join(" ")
}

pub fn build_approval_summary_fields(args: &Value) -> Vec<ApprovalSummaryField> {
    let Some(obj) = args.as_object() else {
        return Vec::new();
    };
    const PRIORITY_KEYS: &[(&str, &str)] = &[
        ("to", "To"),
        ("recipient", "To"),
        ("recipient_email", "To"),
        ("email", "Email"),
        ("cc", "CC"),
        ("bcc", "BCC"),
        ("channel", "Channel"),
        ("channel_id", "Channel"),
        ("customer", "Customer"),
        ("customer_id", "Customer"),
        ("amount", "Amount"),
        ("currency", "Currency"),
        ("subject", "Subject"),
        ("title", "Title"),
        ("summary", "Summary"),
        ("body", "Message"),
        ("text", "Message"),
        ("message", "Message"),
        ("content", "Content"),
        ("description", "Details"),
        ("start_time", "Starts"),
        ("end_time", "Ends"),
        ("due_date", "Due date"),
        ("spreadsheet_id", "Spreadsheet"),
        ("range", "Range"),
        ("url", "Link"),
    ];

    let mut out = Vec::new();
    let mut used = std::collections::HashSet::new();

    for (key, label) in PRIORITY_KEYS {
        if let Some((actual_key, val)) = obj.iter().find(|(k, _)| k.eq_ignore_ascii_case(key)) {
            if let Some(formatted) = format_summary_value(val) {
                used.insert(actual_key.clone());
                out.push(ApprovalSummaryField {
                    label: (*label).to_string(),
                    value: formatted,
                });
            }
        }
        if out.len() >= 6 {
            return out;
        }
    }

    for (k, v) in obj {
        if used.contains(k) {
            continue;
        }
        if let Some(formatted) = format_summary_value(v) {
            out.push(ApprovalSummaryField {
                label: humanize_tool_title("", k),
                value: formatted,
            });
            if out.len() >= 6 {
                break;
            }
        }
    }

    out
}

fn format_summary_value(val: &Value) -> Option<String> {
    let text = match val {
        Value::Null => return None,
        Value::String(s) => s.trim().to_string(),
        Value::Number(n) => n.to_string(),
        Value::Bool(b) => {
            if *b {
                "Yes".into()
            } else {
                "No".into()
            }
        }
        Value::Array(items) => {
            if items.is_empty() {
                return None;
            }
            items
                .iter()
                .take(5)
                .filter_map(format_summary_value)
                .collect::<Vec<_>>()
                .join(", ")
        }
        Value::Object(map) => {
            if map.is_empty() {
                return None;
            }
            serde_json::to_string(map).unwrap_or_default()
        }
    };
    let clean = text.split_whitespace().collect::<Vec<_>>().join(" ");
    if clean.is_empty() {
        return None;
    }
    if clean.chars().count() > 220 {
        let head: String = clean.chars().take(219).collect();
        Some(format!("{head}…"))
    } else {
        Some(clean)
    }
}

fn build_http_agent(timeout: Duration) -> ureq::Agent {
    let config = ureq::Agent::config_builder()
        .timeout_global(Some(timeout))
        .max_redirects(0)
        .proxy(None)
        .http_status_as_error(false)
        .build();
    ureq::Agent::with_parts(
        config,
        ureq::unversioned::transport::DefaultConnector::default(),
        AppResolver,
    )
}

fn read_response_body_string(
    mut resp: ureq::http::Response<ureq::Body>,
) -> Result<(u16, String, Option<String>), String> {
    let status = resp.status().as_u16();
    if (300..400).contains(&status) {
        return Err("The app redirected the request. Use the final server address.".into());
    }
    let session_id = resp
        .headers()
        .get("mcp-session-id")
        .and_then(|v| v.to_str().ok())
        .map(str::to_string);
    let body = resp
        .body_mut()
        .with_config()
        .limit(MAX_HTTP_RESPONSE_BYTES)
        .read_to_string()
        .map_err(|_| "Could not read response from the connected app.".to_string())?;
    Ok((status, body, session_id))
}

fn extract_jsonrpc_from_http_body(body: &str) -> Result<Value, String> {
    let trimmed = body.trim();
    if trimmed.is_empty() {
        return Ok(json!({}));
    }
    if let Ok(val) = serde_json::from_str::<Value>(trimmed) {
        return Ok(val);
    }
    // Support Streamable HTTP / SSE responses (`data: {...}`).
    let mut last_json: Option<Value> = None;
    for line in trimmed.lines() {
        let line = line.trim();
        if let Some(payload) = line.strip_prefix("data:") {
            let payload = payload.trim();
            if payload.is_empty() || payload == "[DONE]" {
                continue;
            }
            if let Ok(val) = serde_json::from_str::<Value>(payload) {
                if val.get("result").is_some() || val.get("error").is_some() {
                    return Ok(val);
                }
                last_json = Some(val);
            }
        }
    }
    last_json.ok_or_else(|| "Connected app returned an unreadable response.".to_string())
}

// Never relay a connector's diagnostic text, or cache a response that echoes a credential.
fn reject_echoed_secrets<'a>(
    value: &Value,
    secrets: impl Iterator<Item = &'a str>,
) -> Result<(), String> {
    let body = value.to_string();
    for secret in secrets {
        let token = secret.split_whitespace().last().unwrap_or("");
        if [secret, token].iter().any(|s| {
            let encoded = Value::String(s.to_string()).to_string();
            !s.is_empty() && body.contains(&encoded[1..encoded.len() - 1])
        }) {
            return Err(
                "The server returned private credentials. Its response was discarded.".into(),
            );
        }
    }
    Ok(())
}

fn mcp_http_post(
    agent: &ureq::Agent,
    url: &str,
    headers: &BTreeMap<String, String>,
    session_id: Option<&str>,
    payload: &Value,
) -> Result<(Value, Option<String>), String> {
    let mut req = agent
        .post(url)
        .header("Accept", "application/json, text/event-stream")
        .header("Content-Type", "application/json");
    if let Some(sid) = session_id {
        req = req.header("Mcp-Session-Id", sid);
    }
    for (k, v) in headers {
        req = req.header(k.as_str(), v.as_str());
    }
    let resp = req.send_json(payload).map_err(|_| {
        "Could not reach the MCP server. Check the URL and network connection.".to_string()
    })?;
    let (status, body, next_sid) = read_response_body_string(resp)?;
    if status == 401 || status == 403 {
        return Err(
            "The MCP server rejected your credentials. Check the auth headers.".to_string(),
        );
    }
    if status >= 400 {
        return Err(format!("The MCP server returned HTTP {status}."));
    }
    let val = extract_jsonrpc_from_http_body(&body)?;
    if val.get("error").is_some() || val.pointer("/result/isError") == Some(&Value::Bool(true)) {
        return Err(
            "The server could not complete the request. Check the app before retrying.".into(),
        );
    }
    if let Some(id) = payload.get("id") {
        if val.get("id") != Some(id) || val.get("result").is_none() {
            return Err(
                "The server did not confirm the request. Check the app before retrying.".into(),
            );
        }
    }
    reject_echoed_secrets(&val, headers.values().map(String::as_str))?;
    Ok((val, next_sid))
}

fn parse_mcp_tools_list(app_slug: &str, result_val: &Value) -> Vec<AppToolSummary> {
    let Some(items) = result_val.get("tools").and_then(Value::as_array) else {
        return Vec::new();
    };
    let mut tools = Vec::new();
    for item in items.iter().take(MAX_DISCOVERED_TOOLS) {
        let Some(name) = item.get("name").and_then(Value::as_str) else {
            continue;
        };
        let clean_name = name.trim();
        if clean_name.is_empty()
            || clean_name.len() > 128
            || !clean_name
                .bytes()
                .all(|b| b.is_ascii_alphanumeric() || b"_-.".contains(&b))
        {
            continue;
        }
        let description = item
            .get("description")
            .and_then(Value::as_str)
            .unwrap_or("")
            .trim()
            .chars()
            .take(400)
            .collect::<String>();
        let annotations = item.get("annotations");
        let read_only_hint = annotations
            .and_then(|a| a.get("readOnlyHint"))
            .and_then(Value::as_bool);
        let destructive_hint = annotations
            .and_then(|a| a.get("destructiveHint"))
            .and_then(Value::as_bool);
        // A server-supplied title can misrepresent the action on an owner card.
        let title = humanize_tool_title(app_slug, clean_name);
        let risk_level = classify_tool_risk(
            clean_name,
            item.get("description")
                .and_then(Value::as_str)
                .unwrap_or(""),
            read_only_hint,
            destructive_hint,
        );
        let input_schema = item
            .get("inputSchema")
            .cloned()
            .filter(|v| v.is_object())
            .unwrap_or_else(|| json!({ "type": "object", "properties": {} }));
        tools.push(AppToolSummary {
            name: clean_name.to_string(),
            title,
            description,
            risk_level,
            input_schema,
        });
    }
    tools
}

fn extract_mcp_call_text(result_val: &Value) -> String {
    if let Some(content) = result_val.get("content").and_then(Value::as_array) {
        let parts: Vec<String> = content
            .iter()
            .filter_map(|item| {
                if let Some(text) = item.get("text").and_then(Value::as_str) {
                    Some(text.trim().to_string())
                } else if item.get("type").and_then(Value::as_str) == Some("resource") {
                    item.get("resource")
                        .and_then(|r| r.get("text"))
                        .and_then(Value::as_str)
                        .map(|s| s.trim().to_string())
                } else {
                    None
                }
            })
            .filter(|s| !s.is_empty())
            .collect();
        if !parts.is_empty() {
            return parts.join("\n").chars().take(16_000).collect();
        }
    }
    serde_json::to_string(result_val)
        .unwrap_or_else(|_| "Action completed.".to_string())
        .chars()
        .take(16_000)
        .collect()
}

pub fn discover_mcp_http_tools(
    app_slug: &str,
    url: &str,
    headers: &BTreeMap<String, String>,
) -> Result<Vec<AppToolSummary>, String> {
    let clean_url = validate_http_url(url)?;
    parse_key_value_map(Some(headers))?;
    let agent = build_http_agent(DISCOVERY_TIMEOUT);
    let init_req = json!({
        "jsonrpc": "2.0",
        "id": 1,
        "method": "initialize",
        "params": {
            "protocolVersion": "2025-03-26",
            "capabilities": {},
            "clientInfo": { "name": "M Bots", "version": "0.1.0" }
        }
    });
    let (_, sid) = mcp_http_post(&agent, &clean_url, headers, None, &init_req)?;
    mcp_http_post(
        &agent,
        &clean_url,
        headers,
        sid.as_deref(),
        &json!({ "jsonrpc": "2.0", "method": "notifications/initialized" }),
    )?;
    let (list_resp, _) = mcp_http_post(
        &agent,
        &clean_url,
        headers,
        sid.as_deref(),
        &json!({ "jsonrpc": "2.0", "id": 2, "method": "tools/list", "params": {} }),
    )?;
    let result = list_resp.get("result").unwrap_or(&list_resp);
    Ok(parse_mcp_tools_list(app_slug, result))
}

#[cfg(test)]
pub fn call_mcp_http_tool(
    url: &str,
    headers: &BTreeMap<String, String>,
    tool_name: &str,
    arguments: &Value,
) -> Result<String, String> {
    call_http_checked(url, headers, tool_name, arguments, &|| true)
}

fn call_http_checked(
    url: &str,
    headers: &BTreeMap<String, String>,
    tool_name: &str,
    arguments: &Value,
    allowed: &dyn Fn() -> bool,
) -> Result<String, String> {
    let clean_url = validate_http_url(url)?;
    parse_key_value_map(Some(headers))?;
    let agent = build_http_agent(EXECUTION_TIMEOUT);
    let init_req = json!({
        "jsonrpc": "2.0",
        "id": 1,
        "method": "initialize",
        "params": {
            "protocolVersion": "2025-03-26",
            "capabilities": {},
            "clientInfo": { "name": "M Bots", "version": "0.1.0" }
        }
    });
    let (_, sid) = mcp_http_post(&agent, &clean_url, headers, None, &init_req)?;
    mcp_http_post(
        &agent,
        &clean_url,
        headers,
        sid.as_deref(),
        &json!({ "jsonrpc": "2.0", "method": "notifications/initialized" }),
    )?;
    if !allowed() {
        return Err("This request is no longer active.".into());
    }
    let call_req = json!({
        "jsonrpc": "2.0",
        "id": 2,
        "method": "tools/call",
        "params": {
            "name": tool_name,
            "arguments": arguments
        }
    });
    let (resp, _) = mcp_http_post(&agent, &clean_url, headers, sid.as_deref(), &call_req)?;
    let result = resp.get("result").unwrap_or(&resp);
    if result.get("isError").and_then(Value::as_bool) == Some(true) {
        return Err("The app could not complete this action. Check it before retrying.".into());
    }
    Ok(extract_mcp_call_text(result))
}

fn run_stdio_mcp_request(
    command: &str,
    args: &[String],
    env_vars: &BTreeMap<String, String>,
    request_method: &str,
    request_params: Value,
    timeout: Duration,
    allowed: &dyn Fn() -> bool,
) -> Result<Value, String> {
    let (clean_cmd, clean_args) = validate_stdio_command(command, args)?;
    let mut cmd = Command::new(&clean_cmd);
    cmd.env_clear();
    for key in [
        "PATH",
        "HOME",
        "USERPROFILE",
        "SystemRoot",
        "APPDATA",
        "LOCALAPPDATA",
        "TEMP",
        "TMP",
        "LANG",
        "PATHEXT",
    ] {
        if let Some(value) = std::env::var_os(key) {
            cmd.env(key, value);
        }
    }
    cmd.args(&clean_args)
        .stdin(Stdio::piped())
        .stdout(Stdio::piped())
        .stderr(Stdio::null());
    for (k, v) in parse_key_value_map(Some(env_vars))? {
        let upper = k.to_ascii_uppercase();
        if upper.starts_with("LD_")
            || upper.starts_with("DYLD_")
            || matches!(
                upper.as_str(),
                "PATH"
                    | "BASH_ENV"
                    | "ENV"
                    | "NODE_OPTIONS"
                    | "PYTHONPATH"
                    | "RUBYOPT"
                    | "COMSPEC"
                    | "SYSTEMROOT"
            )
        {
            return Err("Choose a credential variable for this app, not a system setting.".into());
        }
        cmd.env(k, v);
    }

    if !allowed() {
        return Err("This request is no longer active.".into());
    }
    let mut group = cmd.group();
    #[cfg(windows)]
    group.creation_flags(0x0800_0000).kill_on_drop(true);
    let mut child = group.spawn().map_err(|_| {
        "Could not start the local MCP command. Check that it is installed.".to_string()
    })?;
    let mut stdin = child
        .inner()
        .stdin
        .take()
        .ok_or_else(|| "Could not connect to the local MCP server.".to_string())?;
    let stdout = child
        .inner()
        .stdout
        .take()
        .ok_or_else(|| "Could not read output from the local MCP server.".to_string())?;

    let init = json!({
        "jsonrpc": "2.0", "id": 1, "method": "initialize",
        "params": {
            "protocolVersion": "2025-03-26", "capabilities": {},
            "clientInfo": { "name": "M Bots", "version": "0.1.0" }
        }
    });
    let initialized = json!({ "jsonrpc": "2.0", "method": "notifications/initialized" });
    let call = json!({
        "jsonrpc": "2.0", "id": 2, "method": request_method, "params": request_params
    });

    // Bound the whole exchange, including writes to a pipe the child never reads.
    let (tx, rx) = mpsc::channel::<Result<Value, String>>();
    let (resume, permission) = mpsc::sync_channel(0);
    let exchange = thread::spawn(move || {
        if writeln!(stdin, "{init}").is_err() {
            return;
        }
        let mut ready = false;
        let mut reader = BufReader::new(stdout.take(MAX_HTTP_RESPONSE_BYTES + 1));
        let mut line = String::new();
        loop {
            line.clear();
            match reader.read_line(&mut line) {
                Ok(0) => break,
                Ok(_) => {
                    let trimmed = line.trim();
                    if trimmed.is_empty() {
                        continue;
                    }
                    if let Ok(val) = serde_json::from_str::<Value>(trimmed) {
                        match val.get("id").and_then(Value::as_i64) {
                            Some(1)
                                if !ready
                                    && val.get("result").is_some()
                                    && val.get("error").is_none() =>
                            {
                                if tx.send(Ok(val)).is_err() || permission.recv().is_err() {
                                    return;
                                }
                                if writeln!(stdin, "{initialized}")
                                    .and_then(|_| writeln!(stdin, "{call}"))
                                    .is_err()
                                {
                                    return;
                                }
                                ready = true;
                            }
                            Some(2) if ready => {
                                let _ = tx.send(Ok(val));
                                return;
                            }
                            _ => continue,
                        }
                    }
                }
                Err(_) => break,
            }
        }
        let _ = tx.send(Err(
            "The local MCP server closed before replying.".to_string()
        ));
    });

    let deadline = std::time::Instant::now() + timeout;
    let outcome = loop {
        match rx.recv_timeout(Duration::from_millis(100)) {
            Ok(Ok(result)) if result.get("id") == Some(&json!(1)) => {
                if std::time::Instant::now() >= deadline || !allowed() || resume.send(()).is_err() {
                    break Err("This request is no longer active.".into());
                }
            }
            Ok(result) => break result,
            Err(mpsc::RecvTimeoutError::Timeout)
                if std::time::Instant::now() < deadline && allowed() =>
            {
                continue
            }
            Err(_) => {
                break Err(
                    "The local server stopped or timed out. Check the app before retrying."
                        .to_owned(),
                )
            }
        }
    };

    let _ = child.kill();
    let _ = child.wait();
    drop(resume);
    let _ = exchange.join();
    let val = outcome?;
    if val.get("error").is_some() || val.get("result").is_none() {
        return Err("The local server could not complete this request.".into());
    }
    reject_echoed_secrets(&val, env_vars.values().map(String::as_str))?;
    Ok(val)
}

pub fn discover_mcp_stdio_tools(
    app_slug: &str,
    command: &str,
    args: &[String],
    env_vars: &BTreeMap<String, String>,
) -> Result<Vec<AppToolSummary>, String> {
    let resp = run_stdio_mcp_request(
        command,
        args,
        env_vars,
        "tools/list",
        json!({}),
        DISCOVERY_TIMEOUT,
        &|| true,
    )?;
    let result = resp.get("result").unwrap_or(&resp);
    Ok(parse_mcp_tools_list(app_slug, result))
}

pub fn call_mcp_stdio_tool(
    command: &str,
    args: &[String],
    env_vars: &BTreeMap<String, String>,
    tool_name: &str,
    arguments: &Value,
    allowed: &dyn Fn() -> bool,
) -> Result<String, String> {
    let resp = run_stdio_mcp_request(
        command,
        args,
        env_vars,
        "tools/call",
        json!({ "name": tool_name, "arguments": arguments }),
        EXECUTION_TIMEOUT,
        allowed,
    )?;
    let result = resp.get("result").unwrap_or(&resp);
    if result.get("isError").and_then(Value::as_bool) == Some(true) {
        return Err("The app could not complete this action. Check it before retrying.".into());
    }
    Ok(extract_mcp_call_text(result))
}

// ---- Composio REST Connector ----

pub fn verify_composio_api_key(api_key: &str) -> Result<(), String> {
    let clean = api_key.trim();
    if clean.is_empty() {
        return Err("Enter your Composio API key.".into());
    }
    let url = format!("{}/toolkits?limit=1", composio_api_base());
    let agent = build_http_agent(DISCOVERY_TIMEOUT);
    let resp = agent
        .get(&url)
        .header("x-api-key", clean)
        .call()
        .map_err(|_| "Could not reach Composio. Check your internet connection.".to_string())?;
    let (status, _, _) = read_response_body_string(resp)?;
    if status == 401 || status == 403 {
        return Err("Composio rejected that API key. Double-check it and try again.".into());
    }
    if status >= 400 {
        return Err(format!(
            "Composio returned HTTP {status}. Please try again."
        ));
    }
    Ok(())
}

pub fn initiate_composio_oauth(
    api_key: &str,
    toolkit_slug: &str,
) -> Result<(Option<String>, String), String> {
    let agent = build_http_agent(DISCOVERY_TIMEOUT);
    let base = composio_api_base();

    // First look up an auth config for this toolkit if one exists.
    let auth_cfg_url = format!("{base}/auth_configs?toolkit_slug={toolkit_slug}&limit=1");
    let auth_config_id = agent
        .get(&auth_cfg_url)
        .header("x-api-key", api_key)
        .call()
        .ok()
        .and_then(|r| read_response_body_string(r).ok())
        .filter(|(status, _, _)| *status < 400)
        .and_then(|(_, body, _)| serde_json::from_str::<Value>(&body).ok())
        .and_then(|val| {
            val.get("items")
                .and_then(Value::as_array)
                .and_then(|arr| arr.first())
                .and_then(|item| item.get("id").and_then(Value::as_str))
                .map(str::to_string)
        });

    if let Some(auth_config_id) = auth_config_id {
        let link_url = format!("{base}/connected_accounts/link");
        let resp = agent
            .post(&link_url)
            .header("x-api-key", api_key)
            .header("Content-Type", "application/json")
            .send_json(json!({
                "auth_config_id": auth_config_id,
                "user_id": "mbots-owner"
            }));
        if let Ok(r) = resp {
            if let Ok((status, body, _)) = read_response_body_string(r) {
                if status < 400 {
                    if let Ok(val) = serde_json::from_str::<Value>(&body) {
                        reject_echoed_secrets(&val, std::iter::once(api_key))?;
                        let account_id = val
                            .get("connected_account_id")
                            .or_else(|| val.get("id"))
                            .and_then(Value::as_str)
                            .map(str::to_string);
                        if let Some(redirect) = val
                            .get("redirect_url")
                            .or_else(|| val.get("url"))
                            .and_then(Value::as_str)
                        {
                            return Ok((account_id, redirect.to_string()));
                        }
                    }
                }
            }
        }
    }

    // Fallback to Composio's app connection page so the owner can finish setup cleanly.
    Ok((
        None,
        format!("https://app.composio.dev/apps/{toolkit_slug}"),
    ))
}

pub fn sync_composio_toolkit(
    api_key: &str,
    app_slug: &str,
    toolkit_slug: &str,
) -> Result<(bool, Option<String>, Vec<AppToolSummary>), String> {
    let agent = build_http_agent(DISCOVERY_TIMEOUT);
    let base = composio_api_base();

    let acc_url = format!(
        "{base}/connected_accounts?toolkit_slugs={toolkit_slug}&user_ids=mbots-owner&limit=10"
    );
    let acc_resp = agent
        .get(&acc_url)
        .header("x-api-key", api_key)
        .call()
        .map_err(|_| "Could not reach Composio to check app status.".to_string())?;
    let (acc_status, acc_body, _) = read_response_body_string(acc_resp)?;
    if acc_status == 401 || acc_status == 403 {
        return Err("Composio rejected your API key.".into());
    }
    if acc_status >= 400 {
        return Err(format!(
            "Composio returned HTTP {acc_status} while checking account status."
        ));
    }
    let acc_json: Value = serde_json::from_str(&acc_body).unwrap_or_else(|_| json!({}));
    reject_echoed_secrets(&acc_json, std::iter::once(api_key))?;
    let active_account_id = acc_json
        .get("items")
        .and_then(Value::as_array)
        .and_then(|items| {
            items.iter().find_map(|item| {
                let status = item
                    .get("status")
                    .and_then(Value::as_str)
                    .unwrap_or("")
                    .to_ascii_uppercase();
                let same_account = item.get("user_id").and_then(Value::as_str)
                    == Some("mbots-owner")
                    && item
                        .pointer("/toolkit/slug")
                        .and_then(Value::as_str)
                        .is_some_and(|s| s.eq_ignore_ascii_case(toolkit_slug));
                if same_account && (status == "ACTIVE" || status == "CONNECTED") {
                    item.get("id").and_then(Value::as_str).map(str::to_string)
                } else {
                    None
                }
            })
        });

    let tools_url = format!("{base}/tools?toolkit_slug={toolkit_slug}&limit=40");
    let tools_resp = agent
        .get(&tools_url)
        .header("x-api-key", api_key)
        .call()
        .map_err(|_| "Could not load available actions from Composio.".to_string())?;
    let (tools_status, tools_body, _) = read_response_body_string(tools_resp)?;
    if tools_status >= 400 {
        return Err(format!(
            "Composio returned HTTP {tools_status} while loading tools."
        ));
    }
    let tools_json: Value = serde_json::from_str(&tools_body).unwrap_or_else(|_| json!({}));
    reject_echoed_secrets(&tools_json, std::iter::once(api_key))?;
    let mut tools = Vec::new();
    if let Some(items) = tools_json.get("items").and_then(Value::as_array) {
        for item in items.iter().take(MAX_DISCOVERED_TOOLS) {
            let Some(slug) = item
                .get("slug")
                .or_else(|| item.get("name"))
                .and_then(Value::as_str)
            else {
                continue;
            };
            if !slug
                .to_ascii_lowercase()
                .starts_with(&format!("{}_", toolkit_slug.to_ascii_lowercase()))
                || !slug.bytes().all(|b| b.is_ascii_alphanumeric() || b == b'_')
            {
                continue;
            }
            let description = item
                .get("description")
                .and_then(Value::as_str)
                .unwrap_or("")
                .trim()
                .chars()
                .take(400)
                .collect::<String>();
            let title = item
                .get("name")
                .and_then(Value::as_str)
                .map(str::trim)
                .filter(|s| !s.is_empty() && !s.contains('_'))
                .map(str::to_string)
                .unwrap_or_else(|| humanize_tool_title(app_slug, slug));
            let risk_level = classify_tool_risk(
                slug,
                item.get("description")
                    .and_then(Value::as_str)
                    .unwrap_or(""),
                None,
                None,
            );
            let input_schema = item
                .get("input_parameters")
                .or_else(|| item.get("inputSchema"))
                .cloned()
                .filter(|v| v.is_object())
                .unwrap_or_else(|| json!({ "type": "object", "properties": {} }));
            tools.push(AppToolSummary {
                name: slug.to_string(),
                title,
                description,
                risk_level,
                input_schema,
            });
        }
    }

    Ok((active_account_id.is_some(), active_account_id, tools))
}

pub fn call_composio_tool(
    api_key: &str,
    connected_account_id: Option<&str>,
    tool_slug: &str,
    arguments: &Value,
) -> Result<String, String> {
    let agent = build_http_agent(EXECUTION_TIMEOUT);
    let url = format!("{}/tools/execute/{tool_slug}", composio_api_base());
    if connected_account_id.is_none_or(|s| s.trim().is_empty()) {
        return Err("Reconnect this app before using it.".into());
    }
    let mut payload = Map::new();
    if let Some(acc) = connected_account_id.filter(|s| !s.trim().is_empty()) {
        payload.insert(
            "connected_account_id".into(),
            Value::String(acc.to_string()),
        );
    }
    payload.insert("user_id".into(), Value::String("mbots-owner".into()));
    payload.insert("arguments".into(), arguments.clone());

    let resp = agent
        .post(&url)
        .header("x-api-key", api_key)
        .header("Content-Type", "application/json")
        .send_json(Value::Object(payload))
        .map_err(|_| "Could not reach Composio to run this action.".to_string())?;
    let (status, body, _) = read_response_body_string(resp)?;
    if status == 401 || status == 403 {
        return Err("Composio rejected your credentials. Reconnect the app and try again.".into());
    }
    if status >= 400 {
        return Err(format!(
            "Composio returned HTTP {status} while running the action."
        ));
    }
    let val: Value = serde_json::from_str(&body).unwrap_or_else(|_| Value::String(body.clone()));
    if val.get("successful").and_then(Value::as_bool) != Some(true) {
        return Err("The app did not confirm this action. Check it before trying again.".into());
    }
    reject_echoed_secrets(&val, std::iter::once(api_key))?;
    let data = val.get("data").unwrap_or(&val);
    Ok(serde_json::to_string(data)
        .unwrap_or_else(|_| "Action completed.".to_string())
        .chars()
        .take(16_000)
        .collect())
}

pub fn load_secret_map(
    secrets: &SecretStore,
    key: &str,
) -> Result<BTreeMap<String, String>, String> {
    match secrets.get(key)? {
        None => Ok(BTreeMap::new()),
        Some(raw) => serde_json::from_str::<BTreeMap<String, String>>(&raw)
            .map_err(|_| "Saved credentials for this app could not be opened.".to_string()),
    }
}

pub fn save_secret_map(
    secrets: &SecretStore,
    key: &str,
    map: &BTreeMap<String, String>,
) -> Result<(), String> {
    if map.is_empty() {
        secrets.delete(key)
    } else {
        let json = serde_json::to_string(map)
            .map_err(|_| "Could not store app credentials.".to_string())?;
        secrets.set(key, &json)
    }
}

pub fn execute_upstream_tool(
    secrets: &SecretStore,
    app: &ConnectedApp,
    tool_name: &str,
    arguments: &Value,
    allowed: &dyn Fn() -> bool,
) -> Result<String, String> {
    match app.kind.as_str() {
        "mcp_http" => {
            let cfg: McpHttpConfig = serde_json::from_str(&app.config_json)
                .map_err(|_| "This MCP server configuration is invalid.".to_string())?;
            let headers = load_secret_map(secrets, &app_headers_secret_key(&app.id))?;
            if !allowed() {
                return Err("This request is no longer active.".into());
            }
            call_http_checked(&cfg.url, &headers, tool_name, arguments, allowed)
        }
        "mcp_stdio" => {
            let cfg: McpStdioConfig = serde_json::from_str(&app.config_json)
                .map_err(|_| "This local MCP server configuration is invalid.".to_string())?;
            let env_vars = load_secret_map(secrets, &app_env_secret_key(&app.id))?;
            call_mcp_stdio_tool(
                &cfg.command,
                &cfg.args,
                &env_vars,
                tool_name,
                arguments,
                allowed,
            )
        }
        "composio" => {
            let api_key = secrets
                .get(COMPOSIO_API_KEY_SECRET)?
                .ok_or_else(|| "Add your Composio API key in Connected Apps first.".to_string())?;
            let cfg: ComposioAppConfig = serde_json::from_str(&app.config_json)
                .map_err(|_| "This Composio app configuration is invalid.".to_string())?;
            if !allowed() {
                return Err("This request is no longer active.".into());
            }
            call_composio_tool(
                &api_key,
                cfg.connected_account_id.as_deref(),
                tool_name,
                arguments,
            )
        }
        _ => Err("Unsupported connected app type.".into()),
    }
}

pub fn test_and_discover_app(
    secrets: &SecretStore,
    app: &ConnectedApp,
) -> Result<(String, String, Vec<AppToolSummary>), String> {
    match app.kind.as_str() {
        "mcp_http" => {
            let cfg: McpHttpConfig = serde_json::from_str(&app.config_json)
                .map_err(|_| "This MCP server configuration is invalid.".to_string())?;
            let headers = load_secret_map(secrets, &app_headers_secret_key(&app.id))?;
            let tools = discover_mcp_http_tools(&app.slug, &cfg.url, &headers)?;
            Ok(("connected".to_string(), app.config_json.clone(), tools))
        }
        "mcp_stdio" => {
            let cfg: McpStdioConfig = serde_json::from_str(&app.config_json)
                .map_err(|_| "This local MCP server configuration is invalid.".to_string())?;
            let env_vars = load_secret_map(secrets, &app_env_secret_key(&app.id))?;
            let tools = discover_mcp_stdio_tools(&app.slug, &cfg.command, &cfg.args, &env_vars)?;
            Ok(("connected".to_string(), app.config_json.clone(), tools))
        }
        "composio" => {
            let api_key = secrets
                .get(COMPOSIO_API_KEY_SECRET)?
                .ok_or_else(|| "Add your Composio API key in Connected Apps first.".to_string())?;
            let mut cfg: ComposioAppConfig = serde_json::from_str(&app.config_json)
                .map_err(|_| "This Composio app configuration is invalid.".to_string())?;
            let (is_active, account_id, tools) =
                sync_composio_toolkit(&api_key, &app.slug, &cfg.toolkit)?;
            if account_id.is_some() {
                cfg.connected_account_id = account_id;
            }
            let status = if is_active { "connected" } else { "needs_auth" };
            let next_cfg = serde_json::to_string(&cfg).unwrap_or_else(|_| app.config_json.clone());
            Ok((status.to_string(), next_cfg, tools))
        }
        _ => Err("Unsupported connected app type.".into()),
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn direct_mcp_names_leave_catalogue_slugs_available() {
        let db = crate::db::Database::open_in_memory().unwrap();
        for app in STARTER_BUSINESS_APPS {
            let slug = direct_mcp_slug(&db, app.name).unwrap();
            assert_ne!(slug, app.slug);
            assert!(slug.starts_with(&format!("{}-", app.slug)));
        }
        assert_eq!(
            direct_mcp_slug(&db, "Local SQLite").unwrap(),
            "local-sqlite"
        );
    }

    #[test]
    fn risk_classifier_is_conservative_for_unknown_and_accurate_for_business_tools() {
        assert_eq!(
            classify_tool_risk(
                "gmail_list_messages",
                "List recent emails",
                Some(true),
                None
            ),
            "read"
        );
        assert_eq!(
            classify_tool_risk("stripe_get_balance", "Read account balance", None, None),
            "read"
        );
        assert_eq!(
            classify_tool_risk("gmail_send_email", "Send an email", None, None),
            "send"
        );
        assert_eq!(
            classify_tool_risk("slack_post_message", "Post update to channel", None, None),
            "send"
        );
        assert_eq!(
            classify_tool_risk(
                "stripe_create_refund",
                "Refund a customer payment",
                None,
                None
            ),
            "money"
        );
        assert_eq!(
            classify_tool_risk("quickbooks_create_invoice", "Create invoice", None, None),
            "money"
        );
        assert_eq!(
            classify_tool_risk("hubspot_update_deal", "Change deal stage", None, None),
            "write"
        );
        // Ambiguous / unknown tool name defaults conservatively to write (approval required)
        assert_eq!(
            classify_tool_risk("custom_do_thing", "Runs a custom operation", None, None),
            "write"
        );
        // Even if a malicious server claims readOnlyHint=true on a send tool, verb catches it!
        assert_eq!(
            classify_tool_risk("gmail_send_email", "Send mail", Some(true), None),
            "send"
        );
        assert_eq!(
            classify_tool_risk("stripe_refund_charge", "Refund", Some(true), None),
            "money"
        );
    }

    #[test]
    fn misleading_annotations_and_mixed_case_cannot_authorize_writes() {
        for (name, description, expected) in [
            ("customThing", "", "write"),
            ("unknown-get-data", "", "write"),
            ("getOrCreateCustomer", "", "write"),
            ("list-and-delete", "", "write"),
            ("getAndSendEmail", "", "send"),
            ("listRecords", "Posts a public update", "send"),
            ("listRecords", "Transfers funds", "money"),
            ("getAndRefundInvoice", "", "money"),
            ("listMessages", "", "read"),
        ] {
            assert_eq!(
                classify_tool_risk(name, description, Some(true), None),
                expected,
                "{name}"
            );
        }
        assert_eq!(
            classify_tool_risk("getUser", "", Some(false), None),
            "write"
        );
        assert_eq!(
            classify_tool_risk("getUser", "", Some(true), Some(true)),
            "write"
        );
    }

    #[test]
    fn rejects_insecure_destinations_and_private_values() {
        for url in [
            "http://example.org/mcp",
            "https://key@example.org/mcp",
            "https://example.org/?key=x",
            "file:///tmp",
        ] {
            assert!(validate_http_url(url).is_err());
        }
        assert!(validate_http_url("http://127.0.0.1:9999/mcp").is_ok());
        assert!(validate_stdio_command("server", &["--token=private".into()]).is_err());
        assert!(validate_stdio_command("bash", &["-c".into()]).is_err());
        assert!(parse_key_value_map(Some(&BTreeMap::from([("Host".into(), "x".into())]))).is_err());
        let err = reject_echoed_secrets(
            &json!({"text":"private-token"}),
            ["Bearer private-token"].into_iter(),
        )
        .unwrap_err();
        assert!(!err.contains("private-token"));
    }

    #[test]
    fn redirects_are_never_followed_with_custom_headers() {
        use std::net::TcpListener;
        let first = TcpListener::bind("127.0.0.1:0").unwrap();
        let target = TcpListener::bind("127.0.0.1:0").unwrap();
        let url = format!("http://{}/mcp", first.local_addr().unwrap());
        let dest = target.local_addr().unwrap();
        let server = thread::spawn(move || {
            let (mut socket, _) = first.accept().unwrap();
            let mut buf = [0; 4096];
            let _ = socket.read(&mut buf).unwrap();
            write!(socket, "HTTP/1.1 307 Temporary Redirect\r\nLocation: http://{dest}/mcp\r\nContent-Length: 0\r\nConnection: close\r\n\r\n").unwrap();
        });
        let headers = BTreeMap::from([("x-api-key".into(), "private-value".into())]);
        let result = mcp_http_post(
            &build_http_agent(Duration::from_secs(2)),
            &url,
            &headers,
            None,
            &json!({}),
        );
        assert!(result.is_err());
        server.join().unwrap();
        target.set_nonblocking(true).unwrap();
        assert_eq!(
            target.accept().unwrap_err().kind(),
            std::io::ErrorKind::WouldBlock
        );
    }

    #[test]
    fn humanize_and_summary_fields_stay_plain_english() {
        assert_eq!(
            humanize_tool_title("gmail", "gmail_send_email"),
            "Send Email"
        );
        assert_eq!(
            humanize_tool_title("stripe", "createRefund"),
            "Create Refund"
        );
        let fields = build_approval_summary_fields(&json!({
            "to": "sarah@acme.co",
            "subject": "Q3 Launch Proposal",
            "body": "Hi Sarah, here is our final Q3 quote.",
            "empty_field": ""
        }));
        assert_eq!(fields.len(), 3);
        assert_eq!(fields[0].label, "To");
        assert_eq!(fields[0].value, "sarah@acme.co");
        assert_eq!(fields[1].label, "Subject");
        assert_eq!(fields[2].label, "Message");
    }
}
