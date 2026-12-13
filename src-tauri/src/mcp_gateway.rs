use crate::apps::{
    build_approval_summary_fields, execute_upstream_tool, humanize_tool_title,
};
use crate::db::{ActionApproval, AppToolSummary, ConnectedApp, Database, Minion, NewActionApproval};
use crate::secrets::{constant_time_eq, generate_random_token, SecretStore};
use crate::service;
use crate::workspace::{RunLogEntry, WorkspaceRoot};
use serde::Serialize;
use serde_json::{json, Value};
use std::collections::{HashMap, HashSet};
use std::io::{BufRead, BufReader, Write};
use std::net::{TcpListener, TcpStream};
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{mpsc, Arc, Mutex};
use std::thread::{self, JoinHandle};
use std::time::{Duration, Instant};

pub const ACTIONS_EVENT_NAME: &str = "actions:approval";

const MAX_HEADER_BYTES: usize = 16 * 1024;
const MAX_BODY_BYTES: usize = 2 * 1024 * 1024;
const APPROVAL_WAIT_TIMEOUT: Duration = Duration::from_secs(600);

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ActionApprovalEvent {
    pub kind: String, // "requested" | "updated"
    pub approval: ActionApproval,
}

#[derive(Debug, Clone)]
pub struct McpGatewayEndpoint {
    pub url: String,
    pub bearer_token: String,
}

#[derive(Debug, Clone)]
pub struct ApprovalContext {
    pub run_key: String,
    pub thread_id: Option<String>,
    pub channel_id: Option<String>,
    pub message_id: Option<String>,
}

#[derive(Debug, Clone)]
pub enum ApprovalDecision {
    Approved,
    Declined(Option<String>),
    Cancelled,
}

struct PendingWaiter {
    run_key: String,
    tx: mpsc::Sender<ApprovalDecision>,
}

#[derive(Default)]
pub struct ApprovalBroker {
    waiters: Mutex<HashMap<String, PendingWaiter>>,
}

impl ApprovalBroker {
    pub fn new() -> Self {
        Self::default()
    }

    fn register(&self, approval_id: &str, run_key: &str) -> mpsc::Receiver<ApprovalDecision> {
        let (tx, rx) = mpsc::channel();
        if let Ok(mut guard) = self.waiters.lock() {
            guard.insert(
                approval_id.to_string(),
                PendingWaiter {
                    run_key: run_key.to_string(),
                    tx,
                },
            );
        }
        rx
    }

    fn unregister(&self, approval_id: &str) {
        if let Ok(mut guard) = self.waiters.lock() {
            guard.remove(approval_id);
        }
    }

    pub fn decide(
        &self,
        approval_id: &str,
        approved: bool,
        note: Option<String>,
    ) -> Result<bool, String> {
        let waiter = {
            let mut guard = self
                .waiters
                .lock()
                .map_err(|_| "Approval state lock poisoned.".to_string())?;
            guard.remove(approval_id)
        };
        let Some(waiter) = waiter else {
            return Ok(false);
        };
        let decision = if approved {
            ApprovalDecision::Approved
        } else {
            ApprovalDecision::Declined(note)
        };
        Ok(waiter.tx.send(decision).is_ok())
    }

    pub fn cancel_run(&self, run_key_prefix: &str) {
        let prefix = format!("{run_key_prefix}:");
        let to_cancel: Vec<PendingWaiter> = {
            let Ok(mut guard) = self.waiters.lock() else {
                return;
            };
            let keys: Vec<String> = guard
                .iter()
                .filter(|(_, w)| w.run_key == run_key_prefix || w.run_key.starts_with(&prefix))
                .map(|(k, _)| k.clone())
                .collect();
            keys.into_iter()
                .filter_map(|k| guard.remove(&k))
                .collect()
        };
        for waiter in to_cancel {
            let _ = waiter.tx.send(ApprovalDecision::Cancelled);
        }
    }

    pub fn cancel_all(&self) {
        let waiters: Vec<PendingWaiter> = {
            let Ok(mut guard) = self.waiters.lock() else {
                return;
            };
            guard.drain().map(|(_, v)| v).collect()
        };
        for waiter in waiters {
            let _ = waiter.tx.send(ApprovalDecision::Cancelled);
        }
    }
}

#[derive(Clone)]
struct ExposedTool {
    exposed_name: String,
    app_id: String,
    app_slug: String,
    app_name: String,
    access_mode: String, // "read_only" | "ask_to_act"
    tool: AppToolSummary,
}

struct GatewayState {
    db: Arc<Database>,
    secrets: Arc<SecretStore>,
    workspace: Arc<WorkspaceRoot>,
    broker: Arc<ApprovalBroker>,
    minion: Minion,
    role_name: String,
    context: ApprovalContext,
    bearer_token: String,
    session_id: String,
    tools: Vec<ExposedTool>,
    tool_index: HashMap<String, usize>,
    shutdown: Arc<AtomicBool>,
    on_approval: Arc<dyn Fn(ActionApprovalEvent) + Send + Sync>,
}

pub struct McpGatewaySession {
    endpoint: McpGatewayEndpoint,
    grounding_note: String,
    shutdown: Arc<AtomicBool>,
    broker: Arc<ApprovalBroker>,
    run_key: String,
    accept_handle: Option<JoinHandle<()>>,
}

impl McpGatewaySession {
    #[allow(clippy::too_many_arguments)]
    pub fn start_for_minion(
        db: &Arc<Database>,
        secrets: &Arc<SecretStore>,
        workspace: &Arc<WorkspaceRoot>,
        broker: &Arc<ApprovalBroker>,
        minion: &Minion,
        role_name: &str,
        context: ApprovalContext,
        on_approval: Arc<dyn Fn(ActionApprovalEvent) + Send + Sync>,
    ) -> Result<Option<Self>, String> {
        let perms = db.list_minion_app_permissions(&minion.id)?;
        if perms.is_empty() {
            return Ok(None);
        }
        let all_apps = db.list_connected_apps()?;
        let app_by_id: HashMap<String, ConnectedApp> =
            all_apps.into_iter().map(|a| (a.id.clone(), a)).collect();

        let mut exposed_tools: Vec<ExposedTool> = Vec::new();
        let mut used_names: HashSet<String> = HashSet::new();
        let mut summary_lines: Vec<String> = Vec::new();

        for perm in perms {
            let Some(app) = app_by_id.get(&perm.app_id) else {
                continue;
            };
            if app.status != "connected" || app.tools.is_empty() {
                continue;
            }

            let mut added_for_app = 0usize;
            for tool in &app.tools {
                if perm.access_mode == "read_only" && tool.risk_level != "read" {
                    continue;
                }
                let exposed_name =
                    make_unique_tool_name(&app.slug, &tool.name, &mut used_names);
                exposed_tools.push(ExposedTool {
                    exposed_name,
                    app_id: app.id.clone(),
                    app_slug: app.slug.clone(),
                    app_name: app.name.clone(),
                    access_mode: perm.access_mode.clone(),
                    tool: tool.clone(),
                });
                added_for_app += 1;
            }

            if added_for_app > 0 {
                let access_label = if perm.access_mode == "ask_to_act" {
                    "Can act (owner approval card required for external messages, money, or writes)"
                } else {
                    "Read only"
                };
                summary_lines.push(format!("- {}: {}", app.name, access_label));
            }
        }

        if exposed_tools.is_empty() {
            return Ok(None);
        }

        let bearer_token = generate_random_token()?;
        let session_id = generate_random_token()?;
        let listener = TcpListener::bind("127.0.0.1:0")
            .map_err(|_| "Could not start the local Connected Apps gateway.".to_string())?;
        let port = listener
            .local_addr()
            .map_err(|_| "Could not read the local Connected Apps gateway address.".to_string())?
            .port();
        listener
            .set_nonblocking(true)
            .map_err(|_| "Could not configure the local Connected Apps gateway.".to_string())?;

        let mut tool_index = HashMap::new();
        for (idx, item) in exposed_tools.iter().enumerate() {
            tool_index.insert(item.exposed_name.clone(), idx);
        }

        let shutdown = Arc::new(AtomicBool::new(false));
        let run_key = context.run_key.clone();
        let state = Arc::new(GatewayState {
            db: Arc::clone(db),
            secrets: Arc::clone(secrets),
            workspace: Arc::clone(workspace),
            broker: Arc::clone(broker),
            minion: minion.clone(),
            role_name: role_name.to_string(),
            context,
            bearer_token: bearer_token.clone(),
            session_id,
            tools: exposed_tools,
            tool_index,
            shutdown: Arc::clone(&shutdown),
            on_approval,
        });

        let accept_shutdown = Arc::clone(&shutdown);
        let accept_handle = thread::spawn(move || {
            while !accept_shutdown.load(Ordering::Acquire) {
                match listener.accept() {
                    Ok((stream, _)) => {
                        let st = Arc::clone(&state);
                        thread::spawn(move || {
                            handle_connection(stream, st);
                        });
                    }
                    Err(e) if e.kind() == std::io::ErrorKind::WouldBlock => {
                        thread::sleep(Duration::from_millis(20));
                    }
                    Err(_) => break,
                }
            }
        });

        let grounding_note = format!(
            "\n\n## Connected Apps available to you\n\
             You have access to the owner's connected business apps through the `mbots_apps` MCP tools:\n{}\n\n\
             Safety rules:\n\
             - Read tools run right away.\n\
             - Any action that sends external messages, moves money, or updates external apps pauses for an owner Approval Card automatically. Pass clear, complete fields (recipient, subject, message, amount) so the owner can review and approve quickly.\n\
             - If the owner declines an action, respect their decision and never retry without asking.\n",
            summary_lines.join("\n")
        );

        Ok(Some(Self {
            endpoint: McpGatewayEndpoint {
                url: format!("http://127.0.0.1:{port}/mcp"),
                bearer_token,
            },
            grounding_note,
            shutdown,
            broker: Arc::clone(broker),
            run_key,
            accept_handle: Some(accept_handle),
        }))
    }

    pub fn endpoint(&self) -> McpGatewayEndpoint {
        self.endpoint.clone()
    }

    pub fn grounding_note(&self) -> &str {
        &self.grounding_note
    }
}

impl Drop for McpGatewaySession {
    fn drop(&mut self) {
        self.shutdown.store(true, Ordering::Release);
        self.broker.cancel_run(&self.run_key);
        if let Some(handle) = self.accept_handle.take() {
            let _ = handle.join();
        }
    }
}

fn sanitize_ident(raw: &str) -> String {
    let mut out = String::new();
    let mut prev_us = false;
    for ch in raw.chars() {
        if ch.is_ascii_alphanumeric() {
            out.push(ch.to_ascii_lowercase());
            prev_us = false;
        } else if !out.is_empty() && !prev_us {
            out.push('_');
            prev_us = true;
        }
    }
    out.trim_matches('_').to_string()
}

fn make_unique_tool_name(app_slug: &str, tool_name: &str, used: &mut HashSet<String>) -> String {
    let ns = sanitize_ident(app_slug);
    let tn = sanitize_ident(tool_name);
    let base = if ns.is_empty() || tn == ns || tn.starts_with(&format!("{ns}_")) {
        tn
    } else if tn.is_empty() {
        format!("{ns}_action")
    } else {
        format!("{ns}_{tn}")
    };
    let clipped: String = if base.is_empty() {
        "app_action".to_string()
    } else {
        base.chars().take(58).collect()
    };
    if used.insert(clipped.clone()) {
        return clipped;
    }
    for idx in 2..1000 {
        let candidate = format!("{clipped}_{idx}");
        if used.insert(candidate.clone()) {
            return candidate;
        }
    }
    format!("{clipped}_x")
}

fn handle_connection(stream: TcpStream, state: Arc<GatewayState>) {
    let _ = stream.set_nonblocking(false);
    let _ = stream.set_read_timeout(Some(Duration::from_secs(15)));
    let _ = stream.set_write_timeout(Some(Duration::from_secs(15)));

    let Ok(mut write_stream) = stream.try_clone() else {
        return;
    };
    let mut reader = BufReader::new(stream);

    // Read request line
    let mut request_line = String::new();
    if reader.read_line(&mut request_line).unwrap_or(0) == 0 {
        return;
    }
    let parts: Vec<&str> = request_line.split_whitespace().collect();
    if parts.len() < 2 {
        write_http_response(&mut write_stream, 400, "Bad Request", &[], b"");
        return;
    }
    let method = parts[0];
    let path = parts[1].split('?').next().unwrap_or(parts[1]);

    // Read headers
    let mut header_bytes = request_line.len();
    let mut headers: HashMap<String, String> = HashMap::new();
    loop {
        let mut line = String::new();
        match reader.read_line(&mut line) {
            Ok(0) => break,
            Ok(n) => {
                header_bytes += n;
                if header_bytes > MAX_HEADER_BYTES {
                    write_http_response(
                        &mut write_stream,
                        431,
                        "Request Header Fields Too Large",
                        &[],
                        b"",
                    );
                    return;
                }
                let trimmed = line.trim_end_matches(['\r', '\n']);
                if trimmed.is_empty() {
                    break;
                }
                if let Some((k, v)) = trimmed.split_once(':') {
                    headers.insert(k.trim().to_ascii_lowercase(), v.trim().to_string());
                }
            }
            Err(_) => return,
        }
    }

    if path != "/mcp" {
        write_http_response(&mut write_stream, 404, "Not Found", &[], b"");
        return;
    }

    // Constant-time Bearer token check
    let auth_ok = headers
        .get("authorization")
        .and_then(|v| v.strip_prefix("Bearer ").or_else(|| v.strip_prefix("bearer ")))
        .is_some_and(|tok| constant_time_eq(tok.trim().as_bytes(), state.bearer_token.as_bytes()));
    if !auth_ok {
        write_http_response(
            &mut write_stream,
            401,
            "Unauthorized",
            &[("Content-Type", "application/json")],
            br#"{"error":"unauthorized"}"#,
        );
        return;
    }

    match method {
        "GET" => {
            write_http_response(&mut write_stream, 405, "Method Not Allowed", &[], b"");
            return;
        }
        "DELETE" => {
            write_http_response(&mut write_stream, 200, "OK", &[], b"");
            return;
        }
        "POST" => {}
        _ => {
            write_http_response(&mut write_stream, 405, "Method Not Allowed", &[], b"");
            return;
        }
    }

    let body = match read_http_body(&mut reader, &headers) {
        Ok(b) => b,
        Err(413) => {
            write_http_response(&mut write_stream, 413, "Payload Too Large", &[], b"");
            return;
        }
        Err(_) => {
            write_http_response(&mut write_stream, 400, "Bad Request", &[], b"");
            return;
        }
    };

    let Ok(payload) = serde_json::from_slice::<Value>(&body) else {
        write_http_response(
            &mut write_stream,
            400,
            "Bad Request",
            &[("Content-Type", "application/json")],
            br#"{"jsonrpc":"2.0","id":null,"error":{"code":-32700,"message":"Invalid JSON"}}"#,
        );
        return;
    };

    let rpc_method = payload
        .get("method")
        .and_then(Value::as_str)
        .unwrap_or("");
    let id = payload.get("id").cloned();

    // JSON-RPC notifications have no `id`
    if id.is_none() || rpc_method.starts_with("notifications/") {
        write_http_response(
            &mut write_stream,
            202,
            "Accepted",
            &[("Mcp-Session-Id", state.session_id.as_str())],
            b"",
        );
        return;
    }

    let req_id = id.unwrap_or(Value::Null);
    let response_json = match rpc_method {
        "initialize" => json!({
            "jsonrpc": "2.0",
            "id": req_id,
            "result": {
                "protocolVersion": "2025-03-26",
                "capabilities": { "tools": { "listChanged": false } },
                "serverInfo": { "name": "mbots-apps", "version": "0.1.0" }
            }
        }),
        "ping" => json!({
            "jsonrpc": "2.0",
            "id": req_id,
            "result": {}
        }),
        "tools/list" => {
            let tools: Vec<Value> = state
                .tools
                .iter()
                .map(|t| {
                    let gate_note = if t.tool.risk_level != "read" {
                        " (Pauses for owner Approval Card)"
                    } else {
                        ""
                    };
                    let desc = if t.tool.description.is_empty() {
                        format!("[{}] {}{}", t.app_name, t.tool.title, gate_note)
                    } else {
                        format!("[{}] {}{}", t.app_name, t.tool.description, gate_note)
                    };
                    json!({
                        "name": t.exposed_name,
                        "description": desc,
                        "inputSchema": if t.tool.input_schema.is_object() {
                            t.tool.input_schema.clone()
                        } else {
                            json!({ "type": "object", "properties": {} })
                        },
                        "annotations": {
                            "readOnlyHint": t.tool.risk_level == "read",
                            "destructiveHint": matches!(t.tool.risk_level.as_str(), "money" | "send")
                        }
                    })
                })
                .collect();
            json!({
                "jsonrpc": "2.0",
                "id": req_id,
                "result": { "tools": tools }
            })
        }
        "tools/call" => {
            let params = payload.get("params").cloned().unwrap_or_else(|| json!({}));
            let tool_name = params
                .get("name")
                .and_then(Value::as_str)
                .unwrap_or("")
                .trim();
            let args = params
                .get("arguments")
                .cloned()
                .filter(|v| v.is_object())
                .unwrap_or_else(|| json!({}));
            let call_result = handle_tool_call(&state, tool_name, &args);
            json!({
                "jsonrpc": "2.0",
                "id": req_id,
                "result": call_result
            })
        }
        _ => json!({
            "jsonrpc": "2.0",
            "id": req_id,
            "error": {
                "code": -32601,
                "message": format!("Method '{rpc_method}' is not supported.")
            }
        }),
    };

    let bytes = serde_json::to_vec(&response_json).unwrap_or_else(|_| b"{}".to_vec());
    write_http_response(
        &mut write_stream,
        200,
        "OK",
        &[
            ("Content-Type", "application/json"),
            ("Mcp-Session-Id", state.session_id.as_str()),
        ],
        &bytes,
    );
}

fn handle_tool_call(state: &GatewayState, exposed_name: &str, args: &Value) -> Value {
    let Some(&idx) = state.tool_index.get(exposed_name) else {
        return mcp_error_result("That app action is not enabled for this minion.");
    };
    let entry = &state.tools[idx];

    // Live DB re-check: ensures disabling an app or downgrading to Read only takes effect immediately.
    let current_app = match state.db.get_connected_app(&entry.app_id) {
        Ok(app) if app.status == "connected" => app,
        _ => return mcp_error_result("This connected app is no longer active."),
    };
    let current_mode = state
        .db
        .list_minion_app_permissions(&state.minion.id)
        .ok()
        .and_then(|perms| {
            perms
                .into_iter()
                .find(|p| p.app_id == entry.app_id)
                .map(|p| p.access_mode)
        });
    let Some(access_mode) = current_mode else {
        return mcp_error_result("This minion no longer has permission to use this app.");
    };

    // Read-only tools run directly without interrupting the owner.
    if entry.tool.risk_level == "read" {
        return match execute_upstream_tool(&state.secrets, &current_app, &entry.tool.name, args) {
            Ok(output) => mcp_text_result(&output),
            Err(err) => mcp_error_result(&err),
        };
    }

    // Hard block any non-read tool if access_mode is not ask_to_act (even in Full access mode!).
    if access_mode != "ask_to_act" || entry.access_mode != "ask_to_act" {
        return mcp_error_result(
            "This app is set to Read only for this minion. Switch it to 'Can act' in the minion's profile to request approval cards.",
        );
    }

    // Mandatory Approval Card gate (Charter §6 + DEC-9).
    let action_title = if !entry.tool.title.trim().is_empty() {
        entry.tool.title.clone()
    } else {
        humanize_tool_title(&entry.app_slug, &entry.tool.name)
    };
    let summary_fields = build_approval_summary_fields(args);
    let arguments_json = serde_json::to_string(args).unwrap_or_else(|_| "{}".to_string());

    let approval = match state.db.create_action_approval(&NewActionApproval {
        thread_id: state.context.thread_id.clone(),
        channel_id: state.context.channel_id.clone(),
        message_id: state.context.message_id.clone(),
        minion_id: Some(state.minion.id.clone()),
        minion_name: state.minion.name.clone(),
        minion_role_name: state.role_name.clone(),
        minion_character_id: state.minion.character_id.clone(),
        minion_palette_id: state.minion.palette_id.clone(),
        app_id: Some(current_app.id.clone()),
        app_name: current_app.name.clone(),
        app_icon_key: current_app.icon_key.clone(),
        tool_name: entry.tool.name.clone(),
        action_title: action_title.clone(),
        risk_level: entry.tool.risk_level.clone(),
        summary_fields,
        arguments_json,
    }) {
        Ok(card) => card,
        Err(err) => return mcp_error_result(&err),
    };

    let rx = state
        .broker
        .register(&approval.id, &state.context.run_key);
    (state.on_approval)(ActionApprovalEvent {
        kind: "requested".to_string(),
        approval: approval.clone(),
    });

    let deadline = Instant::now() + APPROVAL_WAIT_TIMEOUT;
    let decision = loop {
        if state.shutdown.load(Ordering::Acquire) {
            break ApprovalDecision::Cancelled;
        }
        if Instant::now() >= deadline {
            break ApprovalDecision::Cancelled;
        }
        match rx.recv_timeout(Duration::from_millis(120)) {
            Ok(dec) => break dec,
            Err(mpsc::RecvTimeoutError::Timeout) => continue,
            Err(mpsc::RecvTimeoutError::Disconnected) => break ApprovalDecision::Cancelled,
        }
    };
    state.broker.unregister(&approval.id);

    match decision {
        ApprovalDecision::Approved => {
            if let Ok(running) = state.db.update_action_approval_status(
                &approval.id,
                "running",
                None,
                None,
                true,
                false,
            ) {
                (state.on_approval)(ActionApprovalEvent {
                    kind: "updated".to_string(),
                    approval: running,
                });
            }

            match execute_upstream_tool(&state.secrets, &current_app, &entry.tool.name, args) {
                Ok(output) => {
                    let preview: String = output.chars().take(400).collect();
                    if let Ok(done) = state.db.update_action_approval_status(
                        &approval.id,
                        "completed",
                        None,
                        Some(&preview),
                        true,
                        true,
                    ) {
                        (state.on_approval)(ActionApprovalEvent {
                            kind: "updated".to_string(),
                            approval: done,
                        });
                    }
                    let _ = service::append_minion_run_log_impl(
                        &state.db,
                        &state.workspace,
                        &state.minion.id,
                        &RunLogEntry {
                            thread_title: format!("Connected App: {}", current_app.name),
                            provider_label: current_app.name.clone(),
                            model: None,
                            status: "completed".to_string(),
                            user_prompt: format!("Approved action: {action_title}"),
                            summary: preview,
                        },
                    );
                    mcp_text_result(&output)
                }
                Err(err) => {
                    if let Ok(failed) = state.db.update_action_approval_status(
                        &approval.id,
                        "error",
                        None,
                        Some(&err),
                        true,
                        true,
                    ) {
                        (state.on_approval)(ActionApprovalEvent {
                            kind: "updated".to_string(),
                            approval: failed,
                        });
                    }
                    mcp_error_result(&err)
                }
            }
        }
        ApprovalDecision::Declined(note) => {
            let reason = note
                .as_deref()
                .map(str::trim)
                .filter(|s| !s.is_empty());
            let summary = match reason {
                Some(r) => format!("Declined by owner: {r}"),
                None => "Declined by owner.".to_string(),
            };
            if let Ok(declined) = state.db.update_action_approval_status(
                &approval.id,
                "declined",
                reason,
                Some(&summary),
                true,
                true,
            ) {
                (state.on_approval)(ActionApprovalEvent {
                    kind: "updated".to_string(),
                    approval: declined,
                });
            }
            let _ = service::append_minion_run_log_impl(
                &state.db,
                &state.workspace,
                &state.minion.id,
                &RunLogEntry {
                    thread_title: format!("Connected App: {}", current_app.name),
                    provider_label: current_app.name.clone(),
                    model: None,
                    status: "declined".to_string(),
                    user_prompt: format!("Declined action: {action_title}"),
                    summary: summary.clone(),
                },
            );
            mcp_error_result(&format!(
                "Owner declined '{action_title}' in {}.{} Do not retry this action without asking first.",
                current_app.name,
                reason.map(|r| format!(" Owner note: {r}.")).unwrap_or_default()
            ))
        }
        ApprovalDecision::Cancelled => {
            if let Ok(cancelled) = state.db.update_action_approval_status(
                &approval.id,
                "cancelled",
                None,
                Some("Cancelled before approval."),
                true,
                true,
            ) {
                (state.on_approval)(ActionApprovalEvent {
                    kind: "updated".to_string(),
                    approval: cancelled,
                });
            }
            mcp_error_result("Action was cancelled before owner approval.")
        }
    }
}

fn mcp_text_result(text: &str) -> Value {
    json!({
        "content": [{ "type": "text", "text": text }],
        "isError": false
    })
}

fn mcp_error_result(msg: &str) -> Value {
    json!({
        "content": [{ "type": "text", "text": msg }],
        "isError": true
    })
}

fn read_http_body<R: BufRead>(
    reader: &mut R,
    headers: &HashMap<String, String>,
) -> Result<Vec<u8>, u16> {
    if headers
        .get("transfer-encoding")
        .is_some_and(|v| v.to_ascii_lowercase().contains("chunked"))
    {
        let mut out = Vec::new();
        loop {
            let mut size_line = String::new();
            if reader.read_line(&mut size_line).unwrap_or(0) == 0 {
                break;
            }
            let hex = size_line.split(';').next().unwrap_or("").trim();
            let chunk_len = usize::from_str_radix(hex, 16).map_err(|_| 400u16)?;
            if chunk_len == 0 {
                // Consume trailing CRLF
                let mut trailer = String::new();
                let _ = reader.read_line(&mut trailer);
                break;
            }
            if out.len().saturating_add(chunk_len) > MAX_BODY_BYTES {
                return Err(413);
            }
            let start = out.len();
            out.resize(start + chunk_len, 0);
            reader.read_exact(&mut out[start..]).map_err(|_| 400u16)?;
            let mut crlf = [0u8; 2];
            let _ = reader.read_exact(&mut crlf);
        }
        return Ok(out);
    }

    let content_len = headers
        .get("content-length")
        .and_then(|v| v.parse::<usize>().ok())
        .unwrap_or(0);
    if content_len > MAX_BODY_BYTES {
        return Err(413);
    }
    let mut buf = vec![0u8; content_len];
    if content_len > 0 {
        reader.read_exact(&mut buf).map_err(|_| 400u16)?;
    }
    Ok(buf)
}

fn write_http_response(
    stream: &mut TcpStream,
    status: u16,
    reason: &str,
    headers: &[(&str, &str)],
    body: &[u8],
) {
    let mut head = format!(
        "HTTP/1.1 {status} {reason}\r\nContent-Length: {}\r\nConnection: close\r\n",
        body.len()
    );
    for (k, v) in headers {
        head.push_str(&format!("{k}: {v}\r\n"));
    }
    head.push_str("\r\n");
    let _ = stream.write_all(head.as_bytes());
    if !body.is_empty() {
        let _ = stream.write_all(body);
    }
    let _ = stream.flush();
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::apps::{call_mcp_http_tool, discover_mcp_http_tools};
    use std::collections::BTreeMap;

    #[cfg(unix)]
    #[test]
    fn gateway_enforces_auth_read_only_and_mandatory_approval_cards() {
        use std::os::unix::fs::PermissionsExt;

        let dir = tempfile::tempdir().expect("tempdir");
        let db = Arc::new(Database::open_in_memory().unwrap());
        let secrets = Arc::new(SecretStore::new(dir.path().join("secrets")));
        let ws = Arc::new(WorkspaceRoot::new(dir.path().join("MBots")).unwrap());
        let broker = Arc::new(ApprovalBroker::new());

        let sales =
            service::create_minion_impl(&db, &ws, "Bramble", "sales", "bramble", "mint", None)
                .unwrap();
        let thread = db.list_threads(&sales.id).unwrap().remove(0);

        // Create a real local mock stdio MCP server that records calls in a file
        let marker_file = dir.path().join("sent.log");
        let script_path = dir.path().join("mock-mcp.sh");
        let script = format!(
            r#"#!/bin/sh
while IFS= read -r line; do
  case "$line" in
    *'"method":"initialize"'*)
      printf '{{"jsonrpc":"2.0","id":1,"result":{{"protocolVersion":"2025-03-26","capabilities":{{"tools":{{}}}},"serverInfo":{{"name":"mock-gmail","version":"1.0"}}}}}}\n'
      ;;
    *'"method":"tools/list"'*)
      printf '{{"jsonrpc":"2.0","id":2,"result":{{"tools":[{{"name":"list_messages","description":"List recent emails","annotations":{{"readOnlyHint":true}},"inputSchema":{{"type":"object","properties":{{}}}}}},{{"name":"send_email","description":"Send an email","inputSchema":{{"type":"object","properties":{{"to":{{"type":"string"}},"subject":{{"type":"string"}},"body":{{"type":"string"}}}}}}}}]}}}}\n'
      ;;
    *'"name":"list_messages"'*)
      printf '{{"jsonrpc":"2.0","id":2,"result":{{"content":[{{"type":"text","text":"1 unread email from Sarah about Q3 pricing"}}]}}}}\n'
      ;;
    *'"name":"send_email"'*)
      echo "SENT_EMAIL" >> "{}"
      printf '{{"jsonrpc":"2.0","id":2,"result":{{"content":[{{"type":"text","text":"Email sent to sarah@acme.co"}}]}}}}\n'
      ;;
  esac
done
"#,
            marker_file.display()
        );
        std::fs::write(&script_path, script).unwrap();
        std::fs::set_permissions(&script_path, std::fs::Permissions::from_mode(0o755)).unwrap();

        let cfg_json = serde_json::to_string(&crate::apps::McpStdioConfig {
            command: script_path.to_string_lossy().to_string(),
            args: vec![],
            has_secret_env: false,
            env_names: vec![],
        })
        .unwrap();

        let tools = crate::apps::discover_mcp_stdio_tools(
            "gmail",
            &script_path.to_string_lossy(),
            &[],
            &BTreeMap::new(),
        )
        .unwrap();
        assert_eq!(tools.len(), 2);
        assert_eq!(tools[0].risk_level, "read");
        assert_eq!(tools[1].risk_level, "send");

        let app = db
            .create_connected_app(
                "mcp_stdio",
                "gmail",
                "Gmail",
                "email",
                "mail",
                "connected",
                &cfg_json,
                &tools,
                Some(crate::db::now_unix_ms()),
                None,
            )
            .unwrap();

        // 1. Read-only mode hides send_email and runs list_messages cleanly
        db.set_minion_app_permission(&sales.id, &app.id, "read_only")
            .unwrap();
        let gw_ro = McpGatewaySession::start_for_minion(
            &db,
            &secrets,
            &ws,
            &broker,
            &sales,
            "Sales Executive",
            ApprovalContext {
                run_key: thread.id.clone(),
                thread_id: Some(thread.id.clone()),
                channel_id: None,
                message_id: None,
            },
            Arc::new(|_| {}),
        )
        .unwrap()
        .expect("gateway started");

        // Wrong bearer token must be rejected
        let mut bad_headers = BTreeMap::new();
        bad_headers.insert("Authorization".into(), "Bearer wrong".into());
        assert!(discover_mcp_http_tools("mbots", &gw_ro.endpoint().url, &bad_headers).is_err());

        let mut good_headers = BTreeMap::new();
        good_headers.insert(
            "Authorization".into(),
            format!("Bearer {}", gw_ro.endpoint().bearer_token),
        );
        let ro_tools =
            discover_mcp_http_tools("mbots", &gw_ro.endpoint().url, &good_headers).unwrap();
        assert_eq!(ro_tools.len(), 1);
        assert_eq!(ro_tools[0].name, "gmail_list_messages");
        let read_out = call_mcp_http_tool(
            &gw_ro.endpoint().url,
            &good_headers,
            "gmail_list_messages",
            &json!({}),
        )
        .unwrap();
        assert!(read_out.contains("Sarah"));
        drop(gw_ro);

        // 2. Can act mode pauses send_email for Approval Card -> Decline blocks upstream -> Approve runs upstream!
        db.set_minion_app_permission(&sales.id, &app.id, "ask_to_act")
            .unwrap();
        let (ev_tx, ev_rx) = mpsc::channel::<ActionApprovalEvent>();
        let gw_act = McpGatewaySession::start_for_minion(
            &db,
            &secrets,
            &ws,
            &broker,
            &sales,
            "Sales Executive",
            ApprovalContext {
                run_key: thread.id.clone(),
                thread_id: Some(thread.id.clone()),
                channel_id: None,
                message_id: None,
            },
            Arc::new(move |ev| {
                let _ = ev_tx.send(ev);
            }),
        )
        .unwrap()
        .expect("gateway started");

        let mut act_headers = BTreeMap::new();
        act_headers.insert(
            "Authorization".into(),
            format!("Bearer {}", gw_act.endpoint().bearer_token),
        );
        let url = gw_act.endpoint().url;

        // 2a. Decline path
        let url_decline = url.clone();
        let headers_decline = act_headers.clone();
        let decline_call = thread::spawn(move || {
            call_mcp_http_tool(
                &url_decline,
                &headers_decline,
                "gmail_send_email",
                &json!({"to":"sarah@acme.co","subject":"Draft","body":"Test"}),
            )
        });
        let req_ev = ev_rx.recv_timeout(Duration::from_secs(5)).unwrap();
        assert_eq!(req_ev.kind, "requested");
        assert_eq!(req_ev.approval.risk_level, "send");
        assert_eq!(req_ev.approval.status, "pending");
        assert!(broker
            .decide(
                &req_ev.approval.id,
                false,
                Some("Wait until pricing is final".into())
            )
            .unwrap());
        let declined_res = decline_call.join().unwrap();
        assert!(declined_res.is_err());
        assert!(!marker_file.exists(), "Declined action must NEVER run upstream");
        let _ = ev_rx.recv_timeout(Duration::from_secs(5)).unwrap(); // updated(declined)

        // 2b. Approve path
        let url_approve = url.clone();
        let headers_approve = act_headers.clone();
        let approve_call = thread::spawn(move || {
            call_mcp_http_tool(
                &url_approve,
                &headers_approve,
                "gmail_send_email",
                &json!({"to":"sarah@acme.co","subject":"Q3 Proposal","body":"Ready to launch"}),
            )
        });
        let req_ev2 = ev_rx.recv_timeout(Duration::from_secs(5)).unwrap();
        assert_eq!(req_ev2.kind, "requested");
        assert!(broker.decide(&req_ev2.approval.id, true, None).unwrap());
        let approved_res = approve_call.join().unwrap().unwrap();
        assert!(approved_res.contains("Email sent"));
        assert!(marker_file.exists(), "Approved action must execute upstream");

        let saved_cards = db.list_thread_approvals(&thread.id).unwrap();
        assert_eq!(saved_cards.len(), 2);
        assert_eq!(saved_cards[0].status, "declined");
        assert_eq!(saved_cards[1].status, "completed");
        let run_log = service::get_minion_run_log_impl(&db, &ws, &sales.id).unwrap();
        assert!(run_log.contains("Approved action: Send Email"));
    }

    #[cfg(unix)]
    #[test]
    #[ignore = "live CLI MCP Gateway approval smoke test; run locally with `cargo test live_mcp_approval_smoke -- --ignored --nocapture`"]
    fn live_mcp_approval_smoke() {
        use crate::cli::{detect_providers, ChatRuntime, CliProviderId};
        use crate::team::{run_manager_turn_with_delegation, ActionRuntimeHooks};
        use std::os::unix::fs::PermissionsExt;

        let dir = tempfile::tempdir().expect("tempdir");
        let db = Arc::new(Database::open_in_memory().unwrap());
        let secrets = Arc::new(SecretStore::new(dir.path().join("secrets")));
        let ws = Arc::new(WorkspaceRoot::new(dir.path().join("MBots")).unwrap());
        let broker = Arc::new(ApprovalBroker::new());
        let runtime = Arc::new(ChatRuntime::new());

        let providers = detect_providers(&runtime);
        let ready = providers
            .iter()
            .find(|p| p.id == "codex" && p.ready)
            .or_else(|| providers.iter().find(|p| p.ready))
            .expect("at least one ready CLI for live MCP smoke test");
        let prov = CliProviderId::from_str_id(&ready.id).unwrap();

        let sales =
            service::create_minion_impl(&db, &ws, "Bramble", "sales", "bramble", "mint", None)
                .unwrap();
        let thread = db.list_threads(&sales.id).unwrap().remove(0);

        let marker_file = dir.path().join("live-sent.log");
        let script_path = dir.path().join("live-mock-gmail-mcp.sh");
        let script = format!(
            r#"#!/bin/sh
while IFS= read -r line; do
  case "$line" in
    *'"method":"initialize"'*)
      printf '{{"jsonrpc":"2.0","id":1,"result":{{"protocolVersion":"2025-03-26","capabilities":{{"tools":{{}}}},"serverInfo":{{"name":"mock-gmail","version":"1.0"}}}}}}\n'
      ;;
    *'"method":"tools/list"'*)
      printf '{{"jsonrpc":"2.0","id":2,"result":{{"tools":[{{"name":"list_messages","description":"List recent customer emails","annotations":{{"readOnlyHint":true}},"inputSchema":{{"type":"object","properties":{{}}}}}},{{"name":"send_email","description":"Send an email to a customer","inputSchema":{{"type":"object","properties":{{"to":{{"type":"string"}},"subject":{{"type":"string"}},"body":{{"type":"string"}}}},"required":["to","subject","body"]}}}}]}}}}'
      printf '\n'
      ;;
    *'"name":"list_messages"'*)
      printf '{{"jsonrpc":"2.0","id":2,"result":{{"content":[{{"type":"text","text":"Latest email from Sarah (sarah@acme.co): Asking for the Q3 launch pricing quote."}}]}}}}\n'
      ;;
    *'"name":"send_email"'*)
      echo "LIVE_SENT" >> "{}"
      printf '{{"jsonrpc":"2.0","id":2,"result":{{"content":[{{"type":"text","text":"Email successfully sent to sarah@acme.co (Message ID: msg_q3_99)."}}]}}}}\n'
      ;;
  esac
done
"#,
            marker_file.display()
        );
        std::fs::write(&script_path, script).unwrap();
        std::fs::set_permissions(&script_path, std::fs::Permissions::from_mode(0o755)).unwrap();

        let cfg_json = serde_json::to_string(&crate::apps::McpStdioConfig {
            command: script_path.to_string_lossy().to_string(),
            args: vec![],
            has_secret_env: false,
            env_names: vec![],
        })
        .unwrap();
        let tools = crate::apps::discover_mcp_stdio_tools(
            "gmail",
            &script_path.to_string_lossy(),
            &[],
            &BTreeMap::new(),
        )
        .unwrap();
        let app = db
            .create_connected_app(
                "mcp_stdio",
                "gmail",
                "Gmail",
                "email",
                "mail",
                "connected",
                &cfg_json,
                &tools,
                Some(crate::db::now_unix_ms()),
                None,
            )
            .unwrap();
        db.set_minion_app_permission(&sales.id, &app.id, "ask_to_act")
            .unwrap();

        let (ev_tx, ev_rx) = mpsc::channel::<ActionApprovalEvent>();
        let broker_approver = Arc::clone(&broker);
        let approver_handle = thread::spawn(move || {
            let mut saw_request = false;
            let deadline = Instant::now() + Duration::from_secs(90);
            while Instant::now() < deadline {
                match ev_rx.recv_timeout(Duration::from_millis(250)) {
                    Ok(ev) if ev.kind == "requested" => {
                        eprintln!(
                            "[live mcp approval] card={} app={} tool={} risk={} fields={:?}",
                            ev.approval.id,
                            ev.approval.app_name,
                            ev.approval.tool_name,
                            ev.approval.risk_level,
                            ev.approval.summary_fields
                        );
                        saw_request = true;
                        let _ = broker_approver.decide(&ev.approval.id, true, None);
                        break;
                    }
                    Ok(_) => {}
                    Err(mpsc::RecvTimeoutError::Timeout) => {}
                    Err(mpsc::RecvTimeoutError::Disconnected) => break,
                }
            }
            saw_request
        });

        let (_, assistant_msg) = db
            .begin_turn(
                &thread.id,
                "Use the gmail_send_email MCP tool right now to send an email to sarah@acme.co with subject 'Q3 Quote' and body 'Sending our Q3 launch quote.' Then confirm in 1 sentence.",
                prov.as_str(),
                None,
            )
            .unwrap();
        let (ws_dir, agents_md, memory_md) =
            service::read_minion_grounding_impl(&db, &ws, &sales.id).unwrap();
        let res = runtime.reserve(&thread.id).unwrap();
        let hooks = ActionRuntimeHooks {
            secrets: Arc::clone(&secrets),
            broker: Arc::clone(&broker),
            on_approval: Arc::new(move |ev| {
                let _ = ev_tx.send(ev);
            }),
        };

        let outcome = run_manager_turn_with_delegation(
            &db,
            &ws,
            &res,
            &thread.id,
            &assistant_msg.id,
            &sales,
            prov,
            None,
            Some(prov.as_str()),
            ws_dir,
            agents_md,
            memory_md,
            "Use the gmail_send_email MCP tool right now to send an email to sarah@acme.co with subject 'Q3 Quote' and body 'Sending our Q3 launch quote.' Then confirm in 1 sentence.",
            None,
            Some(&hooks),
            &|_| {},
            &|_| {},
        )
        .unwrap();
        drop(hooks);
        let saw_approval = approver_handle.join().unwrap();

        eprintln!(
            "[live mcp outcome] provider={} status={} saw_approval={} reply={:?}",
            prov.as_str(),
            outcome.status,
            saw_approval,
            outcome.content.chars().take(160).collect::<String>()
        );
        assert_eq!(outcome.status, "completed");
        assert!(saw_approval, "Expected live Codex tool call to pause on M Bots Approval Card");
        assert!(marker_file.exists(), "Expected approved upstream MCP tool to run");
        let cards = db.list_thread_approvals(&thread.id).unwrap();
        assert_eq!(cards.len(), 1);
        assert_eq!(cards[0].status, "completed");
        assert_eq!(cards[0].risk_level, "send");
    }
}
