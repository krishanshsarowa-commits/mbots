use crate::db::{AppToolSummary, ApprovalSummaryField, ConnectedApp};
use crate::secrets::{mask_secret, SecretStore};
use command_group::CommandGroup;
use serde::{Deserialize, Serialize};
use serde_json::{json, Map, Value};
use std::collections::BTreeMap;
use std::io::{BufRead, BufReader, Write};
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
        description: "Review balances and invoices; refunds, charges, and payouts always pause for approval.",
        sample_read_action: "Check revenue and open invoices",
        sample_gated_action: "Issue refund or invoice (approval card)",
    },
    StarterAppCatalogItem {
        slug: "quickbooks",
        toolkit: "quickbooks",
        name: "QuickBooks",
        category: "accounting",
        icon_key: "receipt",
        description: "Inspect cash flow, bills, and expenses; creating or paying entries requires approval.",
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
    #[serde(default)]
    pub auth_url: Option<String>,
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

pub fn composio_api_base() -> String {
    std::env::var("MBOTS_COMPOSIO_API_BASE")
        .ok()
        .map(|v| v.trim().trim_end_matches('/').to_string())
        .filter(|v| !v.is_empty())
        .unwrap_or_else(|| DEFAULT_COMPOSIO_API_BASE.to_string())
}

pub fn validate_http_url(raw: &str) -> Result<String, String> {
    let trimmed = raw.trim();
    if trimmed.is_empty() || trimmed.len() > 2048 || trimmed.chars().any(char::is_control) {
        return Err("Enter a valid http:// or https:// server address.".into());
    }
    let lower = trimmed.to_ascii_lowercase();
    if !lower.starts_with("https://") && !lower.starts_with("http://") {
        return Err("Server address must start with https:// or http://.".into());
    }
    let after_scheme = if lower.starts_with("https://") {
        &trimmed[8..]
    } else {
        &trimmed[7..]
    };
    let host = after_scheme
        .split(['/', '?', '#'])
        .next()
        .unwrap_or("")
        .trim();
    if host.is_empty() {
        return Err("Server address is missing a hostname.".into());
    }
    Ok(trimmed.to_string())
}

pub fn validate_stdio_command(command: &str, args: &[String]) -> Result<(String, Vec<String>), String> {
    let clean_cmd = command.trim();
    if clean_cmd.is_empty() || clean_cmd.len() > 260 || clean_cmd.chars().any(char::is_control) {
        return Err("Enter a valid command name or path.".into());
    }
    if args.len() > 32 {
        return Err("Too many command arguments.".into());
    }
    let mut clean_args = Vec::with_capacity(args.len());
    for arg in args {
        if arg.len() > 1024 || arg.chars().any(char::is_control) {
            return Err("Command arguments must stay on one line.".into());
        }
        clean_args.push(arg.clone());
    }
    Ok((clean_cmd.to_string(), clean_args))
}

pub fn parse_key_value_map(raw: Option<&BTreeMap<String, String>>) -> Result<BTreeMap<String, String>, String> {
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
            || key.chars().any(|c| c.is_control() || c == ':' || c == '\r' || c == '\n')
            || val.chars().any(char::is_control)
        {
            return Err(format!("Header or variable '{key}' contains invalid characters."));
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
    let lower_name = tool_name.trim().to_ascii_lowercase();
    let tokens: Vec<&str> = lower_name
        .split(|c: char| !c.is_ascii_alphanumeric())
        .filter(|s| !s.is_empty())
        .collect();
    let joined = format!(" {} ", tokens.join(" "));
    let lower_desc = description.to_ascii_lowercase();

    let has_any = |words: &[&str]| {
        words
            .iter()
            .any(|w| tokens.contains(w) || joined.contains(&format!(" {w} ")))
    };

    const WRITE_VERBS: &[&str] = &[
        "create", "add", "insert", "append", "update", "edit", "patch", "modify", "set",
        "put", "delete", "remove", "drop", "archive", "trash", "void", "cancel", "close",
        "write", "save", "submit", "upload", "move", "rename", "assign", "approve", "reject",
        "execute", "trigger", "run", "start", "stop", "enable", "disable", "connect",
        "disconnect", "draft", "schedule", "book", "reschedule", "sync", "import",
    ];
    const SEND_VERBS: &[&str] = &[
        "send", "reply", "forward", "post", "publish", "broadcast", "notify", "invite",
        "share", "dm", "comment", "tweet", "sms", "deliver", "dispatch", "email", "mail",
    ];
    const MONEY_ACTION_VERBS: &[&str] = &[
        "pay", "charge", "refund", "transfer", "wire", "withdraw", "deposit",
        "payout", "disburse", "settle", "purchase", "checkout", "credit", "debit",
    ];
    const MONEY_WORDS: &[&str] = &[
        "pay", "payment", "payments", "charge", "charges", "refund", "refunds", "payout",
        "payouts", "transfer", "transfers", "wire", "withdraw", "withdrawal", "deposit",
        "invoice", "invoices", "bill", "bills", "billing", "subscription", "subscriptions",
        "checkout", "purchase", "order", "disburse", "settle", "credit", "debit",
    ];
    const READ_PREFIXES: &[&str] = &[
        "list", "get", "read", "fetch", "search", "find", "lookup", "query", "describe",
        "count", "view", "show", "inspect", "whoami", "check", "retrieve", "load", "browse",
        "select",
    ];

    let has_money_action = has_any(MONEY_ACTION_VERBS);
    let has_write = has_any(WRITE_VERBS) || has_money_action || destructive_hint == Some(true);
    let has_send = has_any(SEND_VERBS);
    let has_money = has_any(MONEY_WORDS);
    let starts_with_read = tokens
        .first()
        .is_some_and(|first| READ_PREFIXES.contains(first))
        || tokens
            .get(1)
            .is_some_and(|second| READ_PREFIXES.contains(second));

    // Read-only ONLY if explicitly read-like AND contains no mutating/send verbs.
    if !has_write && !has_send && (read_only_hint == Some(true) || starts_with_read) {
        // Double check description does not declare a send/payment mutation.
        let desc_mutates = lower_desc.contains("sends an email")
            || lower_desc.contains("send a message")
            || lower_desc.contains("creates a refund")
            || lower_desc.contains("charges a card")
            || lower_desc.contains("transfers funds");
        if !desc_mutates {
            return "read".to_string();
        }
    }

    if has_money {
        return "money".to_string();
    }
    if has_send
        || lower_desc.contains("send email")
        || lower_desc.contains("send a message")
        || lower_desc.contains("post a message")
        || lower_desc.contains("send reply")
    {
        return "send".to_string();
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
        if let Some((actual_key, val)) = obj
            .iter()
            .find(|(k, _)| k.eq_ignore_ascii_case(key))
        {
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
        Value::Bool(b) => if *b { "Yes".into() } else { "No".into() },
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
        .http_status_as_error(false)
        .build();
    config.into()
}

fn read_response_body_string(mut resp: ureq::http::Response<ureq::Body>) -> Result<(u16, String, Option<String>), String> {
    let status = resp.status().as_u16();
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
    let resp = req
        .send_json(payload)
        .map_err(|_| "Could not reach the MCP server. Check the URL and network connection.".to_string())?;
    let (status, body, next_sid) = read_response_body_string(resp)?;
    if status == 401 || status == 403 {
        return Err("The MCP server rejected your credentials. Check the auth headers.".to_string());
    }
    if status >= 400 {
        return Err(format!("The MCP server returned HTTP {status}."));
    }
    let val = extract_jsonrpc_from_http_body(&body)?;
    if let Some(err) = val.get("error") {
        let msg = err
            .get("message")
            .and_then(Value::as_str)
            .unwrap_or("The MCP server reported an error.");
        return Err(msg.chars().take(240).collect());
    }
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
        if clean_name.is_empty() {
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
        let risk_level =
            classify_tool_risk(clean_name, &description, read_only_hint, destructive_hint);
        let title = item
            .get("title")
            .and_then(Value::as_str)
            .map(str::trim)
            .filter(|s| !s.is_empty())
            .map(str::to_string)
            .unwrap_or_else(|| humanize_tool_title(app_slug, clean_name));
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
    let _ = mcp_http_post(
        &agent,
        &clean_url,
        headers,
        sid.as_deref(),
        &json!({ "jsonrpc": "2.0", "method": "notifications/initialized" }),
    );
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

pub fn call_mcp_http_tool(
    url: &str,
    headers: &BTreeMap<String, String>,
    tool_name: &str,
    arguments: &Value,
) -> Result<String, String> {
    let clean_url = validate_http_url(url)?;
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
    let _ = mcp_http_post(
        &agent,
        &clean_url,
        headers,
        sid.as_deref(),
        &json!({ "jsonrpc": "2.0", "method": "notifications/initialized" }),
    );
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
        return Err(extract_mcp_call_text(result).chars().take(400).collect());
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
) -> Result<Value, String> {
    let (clean_cmd, clean_args) = validate_stdio_command(command, args)?;
    let mut cmd = Command::new(&clean_cmd);
    cmd.args(&clean_args)
        .stdin(Stdio::piped())
        .stdout(Stdio::piped())
        .stderr(Stdio::null());
    for (k, v) in env_vars {
        cmd.env(k, v);
    }

    let mut child = cmd
        .group_spawn()
        .map_err(|_| "Could not start the local MCP command. Check that it is installed.".to_string())?;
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

    let (tx, rx) = mpsc::channel::<Result<Value, String>>();
    let reader_handle = thread::spawn(move || {
        let mut reader = BufReader::new(stdout);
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
                        if val.get("id").and_then(Value::as_i64) == Some(2) {
                            let _ = tx.send(Ok(val));
                            return;
                        }
                    }
                }
                Err(_) => break,
            }
        }
        let _ = tx.send(Err("The local MCP server closed before replying.".to_string()));
    });

    let init = json!({
        "jsonrpc": "2.0",
        "id": 1,
        "method": "initialize",
        "params": {
            "protocolVersion": "2025-03-26",
            "capabilities": {},
            "clientInfo": { "name": "M Bots", "version": "0.1.0" }
        }
    });
    let initialized = json!({ "jsonrpc": "2.0", "method": "notifications/initialized" });
    let call = json!({
        "jsonrpc": "2.0",
        "id": 2,
        "method": request_method,
        "params": request_params
    });

    let write_res = (|| -> std::io::Result<()> {
        writeln!(stdin, "{init}")?;
        writeln!(stdin, "{initialized}")?;
        writeln!(stdin, "{call}")?;
        stdin.flush()?;
        Ok(())
    })();

    let outcome = if write_res.is_err() {
        Err("Could not send request to the local MCP server.".to_string())
    } else {
        match rx.recv_timeout(timeout) {
            Ok(Ok(val)) => {
                if let Some(err) = val.get("error") {
                    let msg = err
                        .get("message")
                        .and_then(Value::as_str)
                        .unwrap_or("The local MCP server reported an error.");
                    Err(msg.chars().take(240).collect())
                } else {
                    Ok(val)
                }
            }
            Ok(Err(e)) => Err(e),
            Err(_) => Err("The local MCP server timed out before replying.".to_string()),
        }
    };

    drop(stdin);
    let _ = child.kill();
    let _ = child.wait();
    let _ = reader_handle.join();
    outcome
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
) -> Result<String, String> {
    let resp = run_stdio_mcp_request(
        command,
        args,
        env_vars,
        "tools/call",
        json!({ "name": tool_name, "arguments": arguments }),
        EXECUTION_TIMEOUT,
    )?;
    let result = resp.get("result").unwrap_or(&resp);
    if result.get("isError").and_then(Value::as_bool) == Some(true) {
        return Err(extract_mcp_call_text(result).chars().take(400).collect());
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
        return Err(format!("Composio returned HTTP {status}. Please try again."));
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

    let acc_url = format!("{base}/connected_accounts?toolkit_slugs={toolkit_slug}&limit=10");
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
        return Err(format!("Composio returned HTTP {acc_status} while checking account status."));
    }
    let acc_json: Value = serde_json::from_str(&acc_body).unwrap_or_else(|_| json!({}));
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
                if status == "ACTIVE" || status == "CONNECTED" {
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
        return Err(format!("Composio returned HTTP {tools_status} while loading tools."));
    }
    let tools_json: Value = serde_json::from_str(&tools_body).unwrap_or_else(|_| json!({}));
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
            let risk_level = classify_tool_risk(slug, &description, None, None);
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
    let mut payload = Map::new();
    if let Some(acc) = connected_account_id.filter(|s| !s.trim().is_empty()) {
        payload.insert("connected_account_id".into(), Value::String(acc.to_string()));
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
        return Err(format!("Composio returned HTTP {status} while running the action."));
    }
    let val: Value = serde_json::from_str(&body).unwrap_or_else(|_| Value::String(body.clone()));
    if val.get("successful").and_then(Value::as_bool) == Some(false) {
        let err = val
            .get("error")
            .and_then(Value::as_str)
            .unwrap_or("The connected app could not complete this action.");
        return Err(err.chars().take(400).collect());
    }
    let data = val.get("data").unwrap_or(&val);
    Ok(serde_json::to_string(data)
        .unwrap_or_else(|_| "Action completed.".to_string())
        .chars()
        .take(16_000)
        .collect())
}

pub fn load_secret_map(secrets: &SecretStore, key: &str) -> Result<BTreeMap<String, String>, String> {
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
) -> Result<String, String> {
    match app.kind.as_str() {
        "mcp_http" => {
            let cfg: McpHttpConfig = serde_json::from_str(&app.config_json)
                .map_err(|_| "This MCP server configuration is invalid.".to_string())?;
            let headers = load_secret_map(secrets, &app_headers_secret_key(&app.id))?;
            call_mcp_http_tool(&cfg.url, &headers, tool_name, arguments)
        }
        "mcp_stdio" => {
            let cfg: McpStdioConfig = serde_json::from_str(&app.config_json)
                .map_err(|_| "This local MCP server configuration is invalid.".to_string())?;
            let env_vars = load_secret_map(secrets, &app_env_secret_key(&app.id))?;
            call_mcp_stdio_tool(&cfg.command, &cfg.args, &env_vars, tool_name, arguments)
        }
        "composio" => {
            let api_key = secrets
                .get(COMPOSIO_API_KEY_SECRET)?
                .ok_or_else(|| "Add your Composio API key in Connected Apps first.".to_string())?;
            let cfg: ComposioAppConfig = serde_json::from_str(&app.config_json)
                .map_err(|_| "This Composio app configuration is invalid.".to_string())?;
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
    fn risk_classifier_is_conservative_for_unknown_and_accurate_for_business_tools() {
        assert_eq!(
            classify_tool_risk("gmail_list_messages", "List recent emails", Some(true), None),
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
            classify_tool_risk("stripe_create_refund", "Refund a customer payment", None, None),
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
    fn humanize_and_summary_fields_stay_plain_english() {
        assert_eq!(humanize_tool_title("gmail", "gmail_send_email"), "Send Email");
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
