use crate::cli::{
    stream_cli_turn, CliProviderId, CliTurnOutcome, CliTurnRequest, ParsedCliEvent, Reservation,
};
use crate::db::{Channel, ChannelMessage, Database, DelegationRecord, Minion, ToolEvent};
use crate::roles::Role;
use crate::service;
use crate::workspace::{RunLogEntry, WorkspaceRoot};
use serde::Serialize;
use std::collections::{HashMap, HashSet};
use std::sync::Arc;

pub const TEAM_DELEGATION_EVENT_NAME: &str = "team:delegation";
pub const CHANNEL_EVENT_NAME: &str = "channel:event";

const MAX_DELEGATIONS_PER_WAVE: usize = 8;
const MAX_DELEGATION_DEPTH: usize = 4;
const MAX_CHANNEL_HISTORY_MESSAGES: usize = 20;
const MAX_CHANNEL_HANDOFF_HOPS: usize = 8;
const MAX_TASK_CHARS: usize = 2_000;
const MAX_RESULT_IN_PROMPT_CHARS: usize = 6_000;

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct TeamDelegationEvent {
    pub kind: String, // "upsert"
    pub thread_id: String,
    pub parent_message_id: String,
    pub delegation: DelegationRecord,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ChannelStreamEvent {
    pub kind: String, // "start" | "delta" | "snapshot" | "thinking" | "tool" | "done" | "error" | "wave_done"
    pub channel_id: String,
    pub message_id: Option<String>,
    pub minion_id: Option<String>,
    pub delta: Option<String>,
    pub tool_event: Option<ToolEvent>,
    pub message: Option<ChannelMessage>,
    pub error: Option<String>,
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct ParsedDelegation {
    pub target_minion_id: String,
    pub target_name: String,
    pub task: String,
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct ChannelMentions {
    pub mention_all: bool,
    pub target_ids: Vec<String>,
}

pub fn resolve_minion_provider_and_model(
    db: &Database,
    minion: &Minion,
    detected_default: Option<&str>,
) -> Result<(CliProviderId, Option<String>), String> {
    let id = minion
        .provider_id
        .clone()
        .or(db.get_setting("default_provider")?)
        .or_else(|| detected_default.map(str::to_string))
        .ok_or_else(|| "Open AI Providers to connect an AI tool.".to_string())?;
    let chosen_provider = CliProviderId::from_str_id(&id)?;
    let chosen_model = if minion.model_id.is_some() {
        minion.model_id.clone()
    } else {
        let key = format!("default_model:{}", chosen_provider.as_str());
        db.get_setting(&key)?
            .map(|s| s.trim().to_string())
            .filter(|s| !s.is_empty())
    };
    Ok((chosen_provider, chosen_model))
}

pub fn build_delegation_guidance(direct_reports: &[(Minion, Option<Role>)]) -> String {
    if direct_reports.is_empty() {
        return String::new();
    }
    let mut out = String::from(
        "\n\n## Your direct reports (Team Org Chart)\n\
         You manage the following teammates and can delegate focused sub-tasks to them when their specialty helps:\n",
    );
    for (minion, role) in direct_reports {
        let role_name = role.as_ref().map(|r| r.name.as_str()).unwrap_or("Teammate");
        let purpose = role
            .as_ref()
            .map(|r| r.purpose.as_str())
            .unwrap_or("Helps with assigned tasks");
        out.push_str(&format!("- {} ({role_name}): {purpose}\n", minion.name));
    }
    out.push_str(
        "\nWhen a request benefits from real work by one or more direct reports, emit one or more delegation blocks using this exact syntax and stop after the blocks so M Bots can run them and bring their answers back to you:\n\
         [[delegate to=\"TeammateName\"]]\n\
         Clear, self-contained task with the exact context they need.\n\
         [[/delegate]]\n\n\
         Rules:\n\
         - Only delegate to the direct reports listed above.\n\
         - You may emit multiple [[delegate ...]] blocks in one reply to run teammates in parallel.\n\
         - For simple questions you can answer directly, respond normally without any [[delegate]] blocks.\n",
    );
    out
}

fn strip_code_fences(raw: &str) -> String {
    let mut out = String::with_capacity(raw.len());
    let mut in_fence = false;
    for line in raw.lines() {
        let trimmed = line.trim_start();
        if trimmed.starts_with("```") || trimmed.starts_with("~~~") {
            in_fence = !in_fence;
            out.push('\n');
            continue;
        }
        if !in_fence {
            out.push_str(line);
        }
        out.push('\n');
    }
    out
}

fn strip_inline_code(raw: &str) -> String {
    let mut out = String::with_capacity(raw.len());
    let mut in_ticks = false;
    for ch in raw.chars() {
        if ch == '`' {
            in_ticks = !in_ticks;
            out.push(' ');
        } else if !in_ticks {
            out.push(ch);
        }
    }
    out
}

fn find_ascii_ci(haystack: &str, needle_lower: &str, from: usize) -> Option<usize> {
    if from > haystack.len() || !haystack.is_char_boundary(from) {
        return None;
    }
    let slice = &haystack[from..];
    let lower = slice.to_ascii_lowercase();
    lower.find(needle_lower).map(|idx| from + idx)
}

fn extract_delegate_target_name(header_attr: &str) -> Option<String> {
    let trimmed = header_attr.trim();
    let rest = if let Some(pos) = trimmed.to_ascii_lowercase().find("to=") {
        trimmed[pos + 3..].trim()
    } else {
        trimmed
    };
    if rest.is_empty() {
        return None;
    }
    let candidate = if let Some(inner) = rest.strip_prefix('"') {
        inner.split('"').next().unwrap_or("")
    } else if let Some(inner) = rest.strip_prefix('\'') {
        inner.split('\'').next().unwrap_or("")
    } else {
        rest.split_whitespace().next().unwrap_or("")
    };
    let clean = candidate.trim().trim_start_matches('@').trim();
    if clean.is_empty() {
        None
    } else {
        Some(clean.to_string())
    }
}

fn match_minion_by_name<'a>(name: &str, candidates: &'a [Minion]) -> Option<&'a Minion> {
    let target = name.trim().to_lowercase();
    if target.is_empty() {
        return None;
    }
    if let Some(exact) = candidates
        .iter()
        .find(|m| m.name.trim().to_lowercase() == target)
    {
        return Some(exact);
    }
    let mut prefix_matches = candidates
        .iter()
        .filter(|m| m.name.trim().to_lowercase().starts_with(&target));
    let first = prefix_matches.next()?;
    if prefix_matches.next().is_none() {
        Some(first)
    } else {
        None
    }
}

pub fn parse_delegation_directives(
    raw: &str,
    direct_reports: &[Minion],
    visited_minion_ids: &HashSet<String>,
) -> Vec<ParsedDelegation> {
    if direct_reports.is_empty() {
        return Vec::new();
    }
    let cleaned = strip_code_fences(raw);
    let mut results = Vec::new();
    let mut cursor = 0usize;

    while results.len() < MAX_DELEGATIONS_PER_WAVE {
        let Some(open_start) = find_ascii_ci(&cleaned, "[[delegate", cursor) else {
            break;
        };
        let Some(header_end_rel) = cleaned[open_start..].find("]]") else {
            break;
        };
        let header_end = open_start + header_end_rel;
        let attr_part = &cleaned[open_start + "[[delegate".len()..header_end];
        let body_start = header_end + 2;
        let Some(close_start) = find_ascii_ci(&cleaned, "[[/delegate]]", body_start) else {
            break;
        };
        cursor = close_start + "[[/delegate]]".len();

        let Some(target_name) = extract_delegate_target_name(attr_part) else {
            continue;
        };
        let Some(target_minion) = match_minion_by_name(&target_name, direct_reports) else {
            continue;
        };
        if visited_minion_ids.contains(&target_minion.id) {
            continue;
        }
        let task = truncate_chars(cleaned[body_start..close_start].trim(), MAX_TASK_CHARS);
        if task.is_empty() {
            continue;
        }
        results.push(ParsedDelegation {
            target_minion_id: target_minion.id.clone(),
            target_name: target_minion.name.clone(),
            task,
        });
    }

    results
}

pub fn strip_delegation_blocks(raw: &str) -> String {
    let mut out = String::with_capacity(raw.len());
    let mut cursor = 0usize;
    while cursor < raw.len() {
        if let Some(open_start) = find_ascii_ci(raw, "[[delegate", cursor) {
            out.push_str(&raw[cursor..open_start]);
            if let Some(close_start) = find_ascii_ci(raw, "[[/delegate]]", open_start) {
                cursor = close_start + "[[/delegate]]".len();
            } else {
                // Drop incomplete trailing directive marker
                break;
            }
        } else {
            out.push_str(&raw[cursor..]);
            break;
        }
    }

    // Collapse extra blank lines left behind
    let mut collapsed = String::with_capacity(out.len());
    let mut blank_run = 0usize;
    for line in out.trim().lines() {
        if line.trim().is_empty() {
            blank_run += 1;
            if blank_run <= 1 {
                collapsed.push('\n');
            }
        } else {
            blank_run = 0;
            if !collapsed.is_empty() {
                collapsed.push('\n');
            }
            collapsed.push_str(line.trim_end());
        }
    }
    collapsed.trim().to_string()
}

pub fn extract_channel_mentions(raw: &str, members: &[Minion]) -> ChannelMentions {
    let stripped = strip_inline_code(&strip_code_fences(raw));
    let bytes = stripped.as_bytes();
    let lower = stripped.to_lowercase();

    let mut mention_all = false;
    let mut hits: Vec<(usize, String)> = Vec::new();

    // Sort longest names first so multi-word names match before shorter prefixes
    let mut sorted_members: Vec<&Minion> = members.iter().collect();
    sorted_members.sort_by_key(|a| std::cmp::Reverse(a.name.len()));

    let mut idx = 0usize;
    while idx < bytes.len() {
        if bytes[idx] == b'@' {
            let valid_before = idx == 0
                || stripped[..idx]
                    .chars()
                    .next_back()
                    .is_none_or(|c| !c.is_alphanumeric() && c != '_');
            if valid_before {
                let after = &lower[idx + 1..];
                for special in ["team", "everyone", "all"] {
                    if let Some(rest) = after.strip_prefix(special) {
                        if rest
                            .chars()
                            .next()
                            .is_none_or(|c| !c.is_alphanumeric() && c != '_')
                        {
                            mention_all = true;
                        }
                    }
                }
                for member in &sorted_members {
                    let m_lower = member.name.trim().to_lowercase();
                    if m_lower.is_empty() {
                        continue;
                    }
                    if let Some(rest) = after.strip_prefix(&m_lower) {
                        if rest
                            .chars()
                            .next()
                            .is_none_or(|c| !c.is_alphanumeric() && c != '_')
                        {
                            hits.push((idx, member.id.clone()));
                            break;
                        }
                    }
                }
            }
        }
        idx += 1;
        while idx < bytes.len() && !stripped.is_char_boundary(idx) {
            idx += 1;
        }
    }

    hits.sort_by_key(|(pos, _)| *pos);
    let mut target_ids = Vec::new();
    let mut seen = HashSet::new();
    for (_, id) in hits {
        if seen.insert(id.clone()) {
            target_ids.push(id);
        }
    }

    ChannelMentions {
        mention_all,
        target_ids,
    }
}

pub fn pick_initial_channel_responders(text: &str, members: &[Minion]) -> Vec<Minion> {
    if members.is_empty() {
        return Vec::new();
    }
    let mentions = extract_channel_mentions(text, members);
    if mentions.mention_all {
        return members.to_vec();
    }
    if !mentions.target_ids.is_empty() {
        let mut chosen = Vec::new();
        for id in &mentions.target_ids {
            if let Some(m) = members.iter().find(|m| &m.id == id) {
                chosen.push(m.clone());
            }
        }
        if !chosen.is_empty() {
            return chosen;
        }
    }

    // No explicit @mention: prefer the highest manager among channel members, or CEO, or first member.
    let member_ids: HashSet<&str> = members.iter().map(|m| m.id.as_str()).collect();
    let mut report_counts: HashMap<&str, usize> = HashMap::new();
    for m in members {
        if let Some(ref mgr) = m.manager_id {
            if member_ids.contains(mgr.as_str()) {
                *report_counts.entry(mgr.as_str()).or_insert(0) += 1;
            }
        }
    }
    let lead = members
        .iter()
        .max_by_key(|m| {
            let reports = report_counts.get(m.id.as_str()).copied().unwrap_or(0);
            let is_ceo = usize::from(m.role_id == "ceo");
            let is_root = usize::from(
                m.manager_id
                    .as_deref()
                    .is_none_or(|mgr| !member_ids.contains(mgr)),
            );
            (reports, is_ceo, is_root)
        })
        .unwrap_or(&members[0]);
    vec![lead.clone()]
}

#[allow(clippy::too_many_arguments)]
pub fn run_manager_turn_with_delegation(
    db: &Arc<Database>,
    workspace: &Arc<WorkspaceRoot>,
    reservation: &Reservation,
    thread_id: &str,
    parent_message_id: &str,
    minion: &Minion,
    provider: CliProviderId,
    model: Option<&str>,
    detected_default: Option<&str>,
    workspace_dir: std::path::PathBuf,
    agents_md: String,
    memory_md: String,
    user_message: &str,
    resume_session_id: Option<String>,
    on_chat_event: &(dyn Fn(ParsedCliEvent) + Send + Sync),
    on_delegation_event: &(dyn Fn(TeamDelegationEvent) + Send + Sync),
) -> Result<CliTurnOutcome, String> {
    let mut visited = HashSet::new();
    visited.insert(minion.id.clone());

    execute_delegating_minion(
        db,
        workspace,
        reservation,
        thread_id,
        parent_message_id,
        minion,
        provider,
        model,
        detected_default,
        workspace_dir,
        agents_md,
        memory_md,
        user_message,
        resume_session_id,
        0,
        &visited,
        true,
        on_chat_event,
        on_delegation_event,
    )
}

#[allow(clippy::too_many_arguments)]
fn execute_delegating_minion(
    db: &Arc<Database>,
    workspace: &Arc<WorkspaceRoot>,
    reservation: &Reservation,
    thread_id: &str,
    parent_message_id: &str,
    minion: &Minion,
    provider: CliProviderId,
    model: Option<&str>,
    detected_default: Option<&str>,
    workspace_dir: std::path::PathBuf,
    agents_md: String,
    memory_md: String,
    user_message: &str,
    resume_session_id: Option<String>,
    depth: usize,
    visited_ancestors: &HashSet<String>,
    emit_chat_stream: bool,
    on_chat_event: &(dyn Fn(ParsedCliEvent) + Send + Sync),
    on_delegation_event: &(dyn Fn(TeamDelegationEvent) + Send + Sync),
) -> Result<CliTurnOutcome, String> {
    let direct_reports = if depth < MAX_DELEGATION_DEPTH {
        db.list_direct_reports(&minion.id).unwrap_or_default()
    } else {
        Vec::new()
    };
    let eligible_reports: Vec<Minion> = direct_reports
        .into_iter()
        .filter(|m| !visited_ancestors.contains(&m.id))
        .collect();

    let roles_by_id: HashMap<String, Role> = db
        .list_roles()
        .unwrap_or_default()
        .into_iter()
        .map(|r| (r.id.clone(), r))
        .collect();

    let enriched_agents = if eligible_reports.is_empty() {
        agents_md
    } else {
        let pairs: Vec<(Minion, Option<Role>)> = eligible_reports
            .iter()
            .map(|m| (m.clone(), roles_by_id.get(&m.role_id).cloned()))
            .collect();
        format!("{agents_md}{}", build_delegation_guidance(&pairs))
    };

    let req1 = CliTurnRequest {
        provider,
        model: model.map(str::to_string),
        permission_level: minion.permission_level.clone(),
        workspace_dir: workspace_dir.clone(),
        agents_md: enriched_agents.clone(),
        memory_md: memory_md.clone(),
        user_message: user_message.to_string(),
        resume_session_id,
    };

    // Suppress streaming raw [[delegate ...]] tags to the owner once they start appearing
    let mut saw_delegate_marker = false;
    let mut rolling_tail = String::new();
    let outcome1 = stream_cli_turn(reservation, &req1, |ev| {
        if !emit_chat_stream {
            return;
        }
        match ev {
            ParsedCliEvent::TextDelta(delta) => {
                if saw_delegate_marker {
                    return;
                }
                rolling_tail.push_str(delta);
                if rolling_tail.to_ascii_lowercase().contains("[[delegate") {
                    saw_delegate_marker = true;
                    let clean_prefix = strip_delegation_blocks(&rolling_tail);
                    on_chat_event(ParsedCliEvent::TextSnapshot(clean_prefix));
                    return;
                }
                if rolling_tail.len() > 64 {
                    let keep_from = rolling_tail.len() - 32;
                    let boundary = (keep_from..rolling_tail.len())
                        .find(|&i| rolling_tail.is_char_boundary(i))
                        .unwrap_or(rolling_tail.len());
                    rolling_tail.drain(..boundary);
                }
                on_chat_event(ParsedCliEvent::TextDelta(delta.clone()));
            }
            ParsedCliEvent::TextSnapshot(snap) => {
                if snap.to_ascii_lowercase().contains("[[delegate") {
                    saw_delegate_marker = true;
                    on_chat_event(ParsedCliEvent::TextSnapshot(strip_delegation_blocks(snap)));
                } else if !saw_delegate_marker {
                    on_chat_event(ParsedCliEvent::TextSnapshot(snap.clone()));
                }
            }
            other => on_chat_event(other.clone()),
        }
    })?;

    if outcome1.status != "completed" || reservation.is_cancelled() || eligible_reports.is_empty() {
        let mut clean = outcome1;
        clean.content = strip_delegation_blocks(&clean.content);
        return Ok(clean);
    }

    let directives =
        parse_delegation_directives(&outcome1.content, &eligible_reports, visited_ancestors);
    if directives.is_empty() {
        let mut clean = outcome1;
        clean.content = strip_delegation_blocks(&clean.content);
        return Ok(clean);
    }

    // Create DB records for all delegated tasks up front so the UI shows the full plan immediately
    let mut jobs: Vec<(DelegationRecord, Minion, Role)> = Vec::new();
    for dir in &directives {
        let Some(target) = eligible_reports
            .iter()
            .find(|m| m.id == dir.target_minion_id)
            .cloned()
        else {
            continue;
        };
        let role = roles_by_id
            .get(&target.role_id)
            .cloned()
            .unwrap_or(Role {
                id: target.role_id.clone(),
                name: "Teammate".to_string(),
                purpose: String::new(),
                instructions: String::new(),
                tone: "neutral".to_string(),
                builtin: false,
                is_modified: false,
                sort: 0,
                created_at: 0,
                updated_at: 0,
            });
        let (child_prov, child_model) =
            resolve_minion_provider_and_model(db, &target, detected_default)
                .unwrap_or((provider, model.map(str::to_string)));
        let record = db.create_delegation(
            thread_id,
            parent_message_id,
            &minion.id,
            &target,
            &role.name,
            &dir.task,
            (depth + 1) as i64,
            Some(child_prov.as_str()),
            child_model.as_deref(),
        )?;
        on_delegation_event(TeamDelegationEvent {
            kind: "upsert".to_string(),
            thread_id: thread_id.to_string(),
            parent_message_id: parent_message_id.to_string(),
            delegation: record.clone(),
        });
        jobs.push((record, target, role));
    }

    // Execute all delegated tasks concurrently (bounded by ChatRuntime's 4-slot semaphore)
    let completed_records: Vec<DelegationRecord> = std::thread::scope(|scope| {
        let mut handles = Vec::with_capacity(jobs.len());
        for (record, target, _role) in jobs {
            let db_ref = Arc::clone(db);
            let ws_ref = Arc::clone(workspace);
            let mut child_visited = visited_ancestors.clone();
            child_visited.insert(target.id.clone());
            let from_name = minion.name.clone();
            let thread_id_owned = thread_id.to_string();
            let parent_msg_owned = parent_message_id.to_string();

            handles.push(scope.spawn(move || {
                let child_res = match reservation.reserve_child(&format!("del-{}", record.id)) {
                    Ok(r) => r,
                    Err(_) => {
                        let stopped = db_ref
                            .update_delegation(&record.id, "stopped", "", None, None, None, None)
                            .unwrap_or(record);
                        on_delegation_event(TeamDelegationEvent {
                            kind: "upsert".to_string(),
                            thread_id: thread_id_owned,
                            parent_message_id: parent_msg_owned,
                            delegation: stopped.clone(),
                        });
                        return stopped;
                    }
                };

                let _permit = match child_res.acquire_team_slot() {
                    Ok(p) => p,
                    Err(_) => {
                        let stopped = db_ref
                            .update_delegation(&record.id, "stopped", "", None, None, None, None)
                            .unwrap_or(record);
                        on_delegation_event(TeamDelegationEvent {
                            kind: "upsert".to_string(),
                            thread_id: thread_id_owned,
                            parent_message_id: parent_msg_owned,
                            delegation: stopped.clone(),
                        });
                        return stopped;
                    }
                };

                let (child_provider, child_model) = match resolve_minion_provider_and_model(
                    &db_ref,
                    &target,
                    detected_default,
                ) {
                    Ok(pair) => pair,
                    Err(err) => {
                        let failed = db_ref
                            .update_delegation(
                                &record.id,
                                "error",
                                "",
                                None,
                                None,
                                None,
                                Some(&err),
                            )
                            .unwrap_or(record);
                        on_delegation_event(TeamDelegationEvent {
                            kind: "upsert".to_string(),
                            thread_id: thread_id_owned,
                            parent_message_id: parent_msg_owned,
                            delegation: failed.clone(),
                        });
                        return failed;
                    }
                };

                let running = db_ref
                    .update_delegation(
                        &record.id,
                        "running",
                        "",
                        None,
                        Some(child_provider.as_str()),
                        child_model.as_deref(),
                        None,
                    )
                    .unwrap_or(record.clone());
                on_delegation_event(TeamDelegationEvent {
                    kind: "upsert".to_string(),
                    thread_id: thread_id_owned.clone(),
                    parent_message_id: parent_msg_owned.clone(),
                    delegation: running,
                });

                let (child_dir, child_agents, child_memory) =
                    match service::read_minion_grounding_impl(&db_ref, &ws_ref, &target.id) {
                        Ok(g) => g,
                        Err(err) => {
                            let failed = db_ref
                                .update_delegation(
                                    &record.id,
                                    "error",
                                    "",
                                    None,
                                    Some(child_provider.as_str()),
                                    child_model.as_deref(),
                                    Some(&err),
                                )
                                .unwrap_or(record);
                            on_delegation_event(TeamDelegationEvent {
                                kind: "upsert".to_string(),
                                thread_id: thread_id_owned,
                                parent_message_id: parent_msg_owned,
                                delegation: failed.clone(),
                            });
                            return failed;
                        }
                    };

                let delegated_prompt = format!(
                    "Delegated task from your manager {from_name}:\n\n{}\n\n\
                     Provide a crisp, thorough, business-ready response that {from_name} can combine with the rest of the team's work.",
                    record.task
                );

                let child_outcome = execute_delegating_minion(
                    &db_ref,
                    &ws_ref,
                    &child_res,
                    &thread_id_owned,
                    &parent_msg_owned,
                    &target,
                    child_provider,
                    child_model.as_deref(),
                    detected_default,
                    child_dir,
                    child_agents,
                    child_memory,
                    &delegated_prompt,
                    None,
                    depth + 1,
                    &child_visited,
                    false,
                    &|_| {},
                    on_delegation_event,
                );

                let final_rec = match child_outcome {
                    Ok(out) => {
                        let summary = if !out.content.trim().is_empty() {
                            out.content.clone()
                        } else if let Some(ref e) = out.error_text {
                            format!("Error: {e}")
                        } else {
                            format!("Delegated task {}", out.status)
                        };
                        let _ = service::append_minion_run_log_impl(
                            &db_ref,
                            &ws_ref,
                            &target.id,
                            &RunLogEntry {
                                thread_title: format!("Delegated by {from_name}"),
                                provider_label: child_provider.display_name().to_string(),
                                model: child_model.clone(),
                                status: out.status.clone(),
                                user_prompt: record.task.clone(),
                                summary,
                            },
                        );
                        db_ref
                            .update_delegation(
                                &record.id,
                                &out.status,
                                &out.content,
                                out.thinking.as_deref(),
                                Some(child_provider.as_str()),
                                child_model.as_deref(),
                                out.error_text.as_deref(),
                            )
                            .unwrap_or(record)
                    }
                    Err(err) => {
                        let status = if child_res.is_cancelled() {
                            "stopped"
                        } else {
                            "error"
                        };
                        db_ref
                            .update_delegation(
                                &record.id,
                                status,
                                "",
                                None,
                                Some(child_provider.as_str()),
                                child_model.as_deref(),
                                if status == "stopped" { None } else { Some(&err) },
                            )
                            .unwrap_or(record)
                    }
                };

                on_delegation_event(TeamDelegationEvent {
                    kind: "upsert".to_string(),
                    thread_id: thread_id_owned,
                    parent_message_id: parent_msg_owned,
                    delegation: final_rec.clone(),
                });
                final_rec
            }));
        }

        handles
            .into_iter()
            .filter_map(|h| h.join().ok())
            .collect()
    });

    if reservation.is_cancelled() {
        return Ok(CliTurnOutcome {
            content: strip_delegation_blocks(&outcome1.content),
            thinking: outcome1.thinking,
            tool_events: outcome1.tool_events,
            session_id: outcome1.session_id,
            status: "stopped".to_string(),
            error_text: None,
        });
    }

    // Pass 2: Synthesis turn on the manager minion combining everyone's contributions
    let mut synthesis_prompt = format!(
        "Your direct reports have finished the delegated tasks for the owner's request:\n\"{}\"\n\n\
         Here are their contributions:\n",
        truncate_chars(user_message, 1_000)
    );
    for rec in &completed_records {
        synthesis_prompt.push_str(&format!(
            "\n### {} ({}) — {}\nTask: {}\n",
            rec.to_minion_name, rec.to_role_name, rec.status, rec.task
        ));
        if !rec.result.trim().is_empty() {
            synthesis_prompt.push_str(&format!(
                "Response:\n{}\n",
                truncate_chars(&rec.result, MAX_RESULT_IN_PROMPT_CHARS)
            ));
        } else if let Some(ref err) = rec.error_text {
            synthesis_prompt.push_str(&format!("Note: Could not finish ({err})\n"));
        } else {
            synthesis_prompt.push_str("Note: Stopped before finishing.\n");
        }
    }
    synthesis_prompt.push_str(
        "\nNow synthesize these teammate contributions into one clear, cohesive, action-ready executive response for the business owner. \
         Give concise credit where helpful, highlight any decisions needed from the owner, and do NOT emit any [[delegate]] blocks.",
    );

    if emit_chat_stream {
        on_chat_event(ParsedCliEvent::TextSnapshot(String::new()));
    }

    let req2 = CliTurnRequest {
        provider,
        model: model.map(str::to_string),
        permission_level: minion.permission_level.clone(),
        workspace_dir,
        agents_md: enriched_agents,
        memory_md,
        user_message: synthesis_prompt,
        resume_session_id: outcome1.session_id.clone(),
    };

    let mut outcome2 = stream_cli_turn(reservation, &req2, |ev| {
        if emit_chat_stream {
            on_chat_event(ev.clone());
        }
    })?;
    outcome2.content = strip_delegation_blocks(&outcome2.content);
    if outcome2.session_id.is_none() {
        outcome2.session_id = outcome1.session_id;
    }
    Ok(outcome2)
}

fn build_channel_prompt(
    channel: &Channel,
    speaker: &Minion,
    members: &[Minion],
    roles_by_id: &HashMap<String, Role>,
    recent_messages: &[ChannelMessage],
    handoff_from: Option<&str>,
) -> String {
    let mut prompt = format!(
        "You are replying in the shared M Bots team channel \"#{}\".\n",
        channel.name
    );
    if !channel.description.trim().is_empty() {
        prompt.push_str(&format!("Channel topic: {}\n", channel.description.trim()));
    }
    prompt.push_str("Teammates in this channel:\n");
    for m in members {
        let role_name = roles_by_id
            .get(&m.role_id)
            .map(|r| r.name.as_str())
            .unwrap_or("Teammate");
        let marker = if m.id == speaker.id { " (you)" } else { "" };
        prompt.push_str(&format!("- @{} — {role_name}{marker}\n", m.name));
    }

    prompt.push_str("\nRecent conversation in this channel:\n");
    for msg in recent_messages {
        if msg.content.trim().is_empty() {
            continue;
        }
        let who = if msg.sender_type == "user" {
            "Owner".to_string()
        } else if let Some(ref r) = msg.sender_role_name {
            format!("{} ({r})", msg.sender_name)
        } else {
            msg.sender_name.clone()
        };
        prompt.push_str(&format!(
            "{who}: {}\n\n",
            truncate_chars(msg.content.trim(), 1_600)
        ));
    }

    if let Some(from_name) = handoff_from {
        prompt.push_str(&format!(
            "{from_name} just handed off to you above. Build directly on what they wrote without repeating it.\n"
        ));
    }

    prompt.push_str(
        "\nReply concisely as yourself in this team channel. \
         If another teammate in this channel should chime in next, @mention them by exact name (for example, \"@Mochi, can you check the numbers?\") and they will automatically reply right after you. \
         Only @mention another teammate when you genuinely need them to respond next.",
    );
    prompt
}

#[allow(clippy::too_many_arguments)]
pub fn run_channel_turn<FEvent>(
    db: &Arc<Database>,
    workspace: &Arc<WorkspaceRoot>,
    reservation: &Reservation,
    channel: &Channel,
    user_message: &ChannelMessage,
    members: &[Minion],
    detected_default: Option<&str>,
    on_event: &FEvent,
) where
    FEvent: Fn(ChannelStreamEvent) + Send + Sync,
{
    let initial = pick_initial_channel_responders(&user_message.content, members);
    if initial.is_empty() {
        on_event(ChannelStreamEvent {
            kind: "wave_done".to_string(),
            channel_id: channel.id.clone(),
            message_id: None,
            minion_id: None,
            delta: None,
            tool_event: None,
            message: None,
            error: None,
        });
        return;
    }

    let roles_by_id: HashMap<String, Role> = db
        .list_roles()
        .unwrap_or_default()
        .into_iter()
        .map(|r| (r.id.clone(), r))
        .collect();

    let mut activated: HashSet<String> = initial.iter().map(|m| m.id.clone()).collect();
    let mut wave: Vec<(Minion, Option<(String, String)>)> =
        initial.into_iter().map(|m| (m, None)).collect();
    let mut total_handoffs = 0usize;

    while !wave.is_empty() && !reservation.is_cancelled() {
        let recent_snapshot = db
            .list_recent_channel_messages(&channel.id, MAX_CHANNEL_HISTORY_MESSAGES)
            .unwrap_or_default();

        let completed_wave: Vec<(Minion, ChannelMessage)> = std::thread::scope(|scope| {
            let mut handles = Vec::with_capacity(wave.len());

            for (minion, handoff_from) in wave.drain(..) {
                let db_ref = Arc::clone(db);
                let ws_ref = Arc::clone(workspace);
                let channel_ref = channel.clone();
                let members_ref = members.to_vec();
                let roles_ref = roles_by_id.clone();
                let recent_ref = recent_snapshot.clone();
                let user_prompt_preview = user_message.content.clone();

                handles.push(scope.spawn(move || {
                    let role_name = roles_ref
                        .get(&minion.role_id)
                        .map(|r| r.name.clone())
                        .unwrap_or_else(|| "Teammate".to_string());

                    let (provider, model) = match resolve_minion_provider_and_model(
                        &db_ref,
                        &minion,
                        detected_default,
                    ) {
                        Ok(pair) => pair,
                        Err(err) => {
                            let started = db_ref.begin_channel_minion_message(
                                &channel_ref.id,
                                &minion,
                                &role_name,
                                handoff_from
                                    .as_ref()
                                    .map(|(id, name)| (id.as_str(), name.as_str())),
                                "codex",
                                None,
                            );
                            if let Ok(msg) = started {
                                let final_msg = db_ref
                                    .finalize_channel_message(
                                        &msg.id,
                                        "",
                                        None,
                                        &[],
                                        "error",
                                        None,
                                        None,
                                        Some(&err),
                                    )
                                    .unwrap_or(msg);
                                on_event(ChannelStreamEvent {
                                    kind: "error".to_string(),
                                    channel_id: channel_ref.id.clone(),
                                    message_id: Some(final_msg.id.clone()),
                                    minion_id: Some(minion.id.clone()),
                                    delta: None,
                                    tool_event: None,
                                    message: Some(final_msg.clone()),
                                    error: Some(err),
                                });
                                return Some((minion, final_msg));
                            }
                            return None;
                        }
                    };

                    let msg = match db_ref.begin_channel_minion_message(
                        &channel_ref.id,
                        &minion,
                        &role_name,
                        handoff_from
                            .as_ref()
                            .map(|(id, name)| (id.as_str(), name.as_str())),
                        provider.as_str(),
                        model.as_deref(),
                    ) {
                        Ok(m) => m,
                        Err(_) => return None,
                    };

                    on_event(ChannelStreamEvent {
                        kind: "start".to_string(),
                        channel_id: channel_ref.id.clone(),
                        message_id: Some(msg.id.clone()),
                        minion_id: Some(minion.id.clone()),
                        delta: None,
                        tool_event: None,
                        message: Some(msg.clone()),
                        error: None,
                    });

                    let child_res = match reservation.reserve_child(&format!("ch-{}", msg.id)) {
                        Ok(r) => r,
                        Err(_) => {
                            let stopped = db_ref
                                .finalize_channel_message(
                                    &msg.id,
                                    "",
                                    None,
                                    &[],
                                    "stopped",
                                    Some(provider.as_str()),
                                    model.as_deref(),
                                    None,
                                )
                                .unwrap_or(msg);
                            on_event(ChannelStreamEvent {
                                kind: "done".to_string(),
                                channel_id: channel_ref.id.clone(),
                                message_id: Some(stopped.id.clone()),
                                minion_id: Some(minion.id.clone()),
                                delta: None,
                                tool_event: None,
                                message: Some(stopped.clone()),
                                error: None,
                            });
                            return Some((minion, stopped));
                        }
                    };

                    let _permit = match child_res.acquire_team_slot() {
                        Ok(p) => p,
                        Err(_) => {
                            let stopped = db_ref
                                .finalize_channel_message(
                                    &msg.id,
                                    "",
                                    None,
                                    &[],
                                    "stopped",
                                    Some(provider.as_str()),
                                    model.as_deref(),
                                    None,
                                )
                                .unwrap_or(msg);
                            on_event(ChannelStreamEvent {
                                kind: "done".to_string(),
                                channel_id: channel_ref.id.clone(),
                                message_id: Some(stopped.id.clone()),
                                minion_id: Some(minion.id.clone()),
                                delta: None,
                                tool_event: None,
                                message: Some(stopped.clone()),
                                error: None,
                            });
                            return Some((minion, stopped));
                        }
                    };

                    let (workspace_dir, agents_md, memory_md) =
                        match service::read_minion_grounding_impl(&db_ref, &ws_ref, &minion.id) {
                            Ok(g) => g,
                            Err(err) => {
                                let failed = db_ref
                                    .finalize_channel_message(
                                        &msg.id,
                                        "",
                                        None,
                                        &[],
                                        "error",
                                        Some(provider.as_str()),
                                        model.as_deref(),
                                        Some(&err),
                                    )
                                    .unwrap_or(msg);
                                on_event(ChannelStreamEvent {
                                    kind: "error".to_string(),
                                    channel_id: channel_ref.id.clone(),
                                    message_id: Some(failed.id.clone()),
                                    minion_id: Some(minion.id.clone()),
                                    delta: None,
                                    tool_event: None,
                                    message: Some(failed.clone()),
                                    error: Some(err),
                                });
                                return Some((minion, failed));
                            }
                        };

                    let channel_prompt = build_channel_prompt(
                        &channel_ref,
                        &minion,
                        &members_ref,
                        &roles_ref,
                        &recent_ref,
                        handoff_from.as_ref().map(|(_, n)| n.as_str()),
                    );

                    let req = CliTurnRequest {
                        provider,
                        model: model.clone(),
                        permission_level: minion.permission_level.clone(),
                        workspace_dir,
                        agents_md,
                        memory_md,
                        user_message: channel_prompt,
                        resume_session_id: None,
                    };

                    let msg_id_for_ev = msg.id.clone();
                    let ch_id_for_ev = channel_ref.id.clone();
                    let min_id_for_ev = minion.id.clone();
                    let outcome_res = stream_cli_turn(&child_res, &req, |ev| match ev {
                        ParsedCliEvent::TextDelta(delta) => on_event(ChannelStreamEvent {
                            kind: "delta".to_string(),
                            channel_id: ch_id_for_ev.clone(),
                            message_id: Some(msg_id_for_ev.clone()),
                            minion_id: Some(min_id_for_ev.clone()),
                            delta: Some(delta.clone()),
                            tool_event: None,
                            message: None,
                            error: None,
                        }),
                        ParsedCliEvent::TextSnapshot(snap) => on_event(ChannelStreamEvent {
                            kind: "snapshot".to_string(),
                            channel_id: ch_id_for_ev.clone(),
                            message_id: Some(msg_id_for_ev.clone()),
                            minion_id: Some(min_id_for_ev.clone()),
                            delta: Some(snap.clone()),
                            tool_event: None,
                            message: None,
                            error: None,
                        }),
                        ParsedCliEvent::ThinkingDelta(delta) => on_event(ChannelStreamEvent {
                            kind: "thinking".to_string(),
                            channel_id: ch_id_for_ev.clone(),
                            message_id: Some(msg_id_for_ev.clone()),
                            minion_id: Some(min_id_for_ev.clone()),
                            delta: Some(delta.clone()),
                            tool_event: None,
                            message: None,
                            error: None,
                        }),
                        ParsedCliEvent::ToolUpdate(te) => on_event(ChannelStreamEvent {
                            kind: "tool".to_string(),
                            channel_id: ch_id_for_ev.clone(),
                            message_id: Some(msg_id_for_ev.clone()),
                            minion_id: Some(min_id_for_ev.clone()),
                            delta: None,
                            tool_event: Some(te.clone()),
                            message: None,
                            error: None,
                        }),
                        ParsedCliEvent::SessionId(_) | ParsedCliEvent::Error(_) => {}
                    });

                    let final_msg = match outcome_res {
                        Ok(out) => {
                            let summary = if !out.content.trim().is_empty() {
                                out.content.clone()
                            } else if let Some(ref e) = out.error_text {
                                format!("Error: {e}")
                            } else {
                                format!("Channel turn {}", out.status)
                            };
                            let _ = service::append_minion_run_log_impl(
                                &db_ref,
                                &ws_ref,
                                &minion.id,
                                &RunLogEntry {
                                    thread_title: format!("#{}", channel_ref.name),
                                    provider_label: provider.display_name().to_string(),
                                    model: model.clone(),
                                    status: out.status.clone(),
                                    user_prompt: user_prompt_preview,
                                    summary,
                                },
                            );
                            db_ref
                                .finalize_channel_message(
                                    &msg.id,
                                    &out.content,
                                    out.thinking.as_deref(),
                                    &out.tool_events,
                                    &out.status,
                                    Some(provider.as_str()),
                                    model.as_deref(),
                                    out.error_text.as_deref(),
                                )
                                .unwrap_or(msg)
                        }
                        Err(err) => {
                            let status = if child_res.is_cancelled() {
                                "stopped"
                            } else {
                                "error"
                            };
                            db_ref
                                .finalize_channel_message(
                                    &msg.id,
                                    "",
                                    None,
                                    &[],
                                    status,
                                    Some(provider.as_str()),
                                    model.as_deref(),
                                    if status == "stopped" { None } else { Some(&err) },
                                )
                                .unwrap_or(msg)
                        }
                    };

                    let kind = if final_msg.status == "error" {
                        "error"
                    } else {
                        "done"
                    };
                    on_event(ChannelStreamEvent {
                        kind: kind.to_string(),
                        channel_id: channel_ref.id.clone(),
                        message_id: Some(final_msg.id.clone()),
                        minion_id: Some(minion.id.clone()),
                        delta: None,
                        tool_event: None,
                        error: final_msg.error_text.clone(),
                        message: Some(final_msg.clone()),
                    });
                    Some((minion, final_msg))
                }));
            }

            handles
                .into_iter()
                .filter_map(|h| h.join().ok().flatten())
                .collect()
        });

        if reservation.is_cancelled() || total_handoffs >= MAX_CHANNEL_HANDOFF_HOPS {
            break;
        }

        // Queue next wave from explicit @mentions emitted by teammates in this wave
        for (speaker, msg) in completed_wave {
            if msg.status != "completed" || msg.content.trim().is_empty() {
                continue;
            }
            let mentions = extract_channel_mentions(&msg.content, members);
            for target_id in mentions.target_ids {
                if total_handoffs >= MAX_CHANNEL_HANDOFF_HOPS {
                    break;
                }
                if target_id == speaker.id || !activated.insert(target_id.clone()) {
                    continue;
                }
                if let Some(target_minion) = members.iter().find(|m| m.id == target_id) {
                    total_handoffs += 1;
                    wave.push((
                        target_minion.clone(),
                        Some((speaker.id.clone(), speaker.name.clone())),
                    ));
                }
            }
        }
    }

    on_event(ChannelStreamEvent {
        kind: "wave_done".to_string(),
        channel_id: channel.id.clone(),
        message_id: None,
        minion_id: None,
        delta: None,
        tool_event: None,
        message: None,
        error: None,
    });
}

fn truncate_chars(input: &str, max_chars: usize) -> String {
    let trimmed = input.trim();
    if trimmed.chars().count() <= max_chars {
        trimmed.to_string()
    } else {
        trimmed.chars().take(max_chars).collect()
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::cli::ChatRuntime;
    use std::path::PathBuf;
    use std::sync::Mutex;

    fn make_test_env(label: &str) -> (PathBuf, Arc<Database>, Arc<WorkspaceRoot>) {
        let root = tempfile::Builder::new()
            .prefix(label)
            .tempdir()
            .unwrap()
            .keep();
        let db = Arc::new(Database::open(&root.join("data/mbots.db")).unwrap());
        let ws = Arc::new(WorkspaceRoot::new(root.join("minions")).unwrap());
        (root, db, ws)
    }

    #[test]
    fn parses_and_strips_delegation_directives_and_blocks_cycles() {
        let (_root, db, ws) = make_test_env("del-parse");
        let mochi = service::create_minion_impl(&db, &ws, "Mochi", "cfo", "mochi", "mint", None).unwrap();
        let bramble =
            service::create_minion_impl(&db, &ws, "Bramble", "sales", "bramble", "amber", None).unwrap();

        let raw = r#"Let me pull in finance and sales.
[[delegate to="Mochi"]]
Calculate our 6-month runway assuming $18k MRR.
[[/delegate]]
```
[[delegate to="Bramble"]]
Inside code fence — must be ignored
[[/delegate]]
```
[[delegate to='Bramble']]
Draft a 3-step outreach plan for agencies.
[[/delegate]]
[[delegate to="Ghost"]]
Unknown target ignored.
[[/delegate]]"#;

        let visited = HashSet::new();
        let parsed = parse_delegation_directives(raw, &[mochi.clone(), bramble.clone()], &visited);
        assert_eq!(parsed.len(), 2);
        assert_eq!(parsed[0].target_minion_id, mochi.id);
        assert!(parsed[0].task.contains("6-month runway"));
        assert_eq!(parsed[1].target_minion_id, bramble.id);

        // Visited ancestor is skipped (cycle guard)
        let mut visited_mochi = HashSet::new();
        visited_mochi.insert(mochi.id.clone());
        let no_cycle =
            parse_delegation_directives(raw, &[mochi.clone(), bramble.clone()], &visited_mochi);
        assert_eq!(no_cycle.len(), 1);
        assert_eq!(no_cycle[0].target_minion_id, bramble.id);

        let stripped = strip_delegation_blocks(raw);
        assert!(!stripped.contains("[[delegate"));
        assert!(!stripped.contains("[[/delegate]]"));
        assert!(stripped.contains("Let me pull in finance and sales."));
        let _ = std::fs::remove_dir_all(_root);
    }

    #[test]
    fn extracts_channel_mentions_longest_first_and_ignores_code_and_emails() {
        let (_root, db, ws) = make_test_env("ch-mentions");
        let nova = service::create_minion_impl(&db, &ws, "Nova", "ceo", "cobalt", "indigo", None).unwrap();
        let nova_crew =
            service::create_minion_impl(&db, &ws, "Nova Crew", "ops", "mochi", "mint", None).unwrap();
        let members = vec![nova.clone(), nova_crew.clone()];

        let m1 = extract_channel_mentions(
            "Email help@nova.io or `@Nova` won't trigger, but @Nova Crew and @Nova please check!",
            &members,
        );
        assert!(!m1.mention_all);
        assert_eq!(m1.target_ids, vec![nova_crew.id.clone(), nova.id.clone()]);

        let m2 = extract_channel_mentions("@team weekly standup!", &members);
        assert!(m2.mention_all);
        let _ = std::fs::remove_dir_all(_root);
    }

    #[cfg(unix)]
    #[test]
    fn mock_cli_manager_delegates_in_parallel_and_synthesizes() {
        use std::os::unix::fs::PermissionsExt;

        let _lock = crate::cli::MOCK_ENV.lock().unwrap();
        let (root, db, ws) = make_test_env("mock-del");

        let ceo = service::create_minion_impl(&db, &ws, "Cobalt", "ceo", "cobalt", "indigo", None).unwrap();
        let cfo = service::create_minion_impl(&db, &ws, "Mochi", "cfo", "mochi", "mint", None).unwrap();
        let sales =
            service::create_minion_impl(&db, &ws, "Bramble", "sales", "bramble", "amber", None).unwrap();
        db.set_minion_manager(&cfo.id, Some(&ceo.id)).unwrap();
        db.set_minion_manager(&sales.id, Some(&ceo.id)).unwrap();

        let script_path = root.join("mock-team-cli.sh");
        let script = r#"#!/bin/sh
input=$(cat)
printf '{"type":"system","conversation_id":"mock-sess-1"}\n'
case "$input" in
  *"Your direct reports have finished"*)
    printf '{"type":"text_delta","text":"Executive Launch Plan: Mochi confirmed 14 months runway and Bramble prepared 25 agency leads."}\n'
    ;;
  *"Delegated task from your manager"*)
    case "$PWD" in
      *mochi*)
        printf '{"type":"text_delta","text":"Budget check: 14 months runway available."}\n'
        ;;
      *)
        printf '{"type":"text_delta","text":"Sales plan: 25 warm agency leads ready."}\n'
        ;;
    esac
    ;;
  *)
    printf '{"type":"text_delta","text":"[[delegate to=\\"Mochi\\"]]Check launch budget[[/delegate]]\\n[[delegate to=\\"Bramble\\"]]Prepare outreach list[[/delegate]]"}\n'
    ;;
esac
"#;
        std::fs::write(&script_path, script).unwrap();
        std::fs::set_permissions(&script_path, std::fs::Permissions::from_mode(0o755)).unwrap();
        std::env::set_var("MBOTS_CLI_ANTIGRAVITY", &script_path);

        let ceo_thread = db.list_threads(&ceo.id).unwrap().remove(0);
        let (_, assistant_msg) = db
            .begin_turn(&ceo_thread.id, "Prepare launch plan", "antigravity", None)
            .unwrap();
        let (dir, agents, mem) = service::read_minion_grounding_impl(&db, &ws, &ceo.id).unwrap();
        let runtime = Arc::new(ChatRuntime::new());
        let res = runtime.reserve(&ceo_thread.id).unwrap();
        let del_events: Mutex<Vec<TeamDelegationEvent>> = Mutex::new(Vec::new());

        let outcome = run_manager_turn_with_delegation(
            &db,
            &ws,
            &res,
            &ceo_thread.id,
            &assistant_msg.id,
            &ceo,
            CliProviderId::Antigravity,
            None,
            Some("antigravity"),
            dir,
            agents,
            mem,
            "Prepare launch plan",
            None,
            &|_| {},
            &|ev| del_events.lock().unwrap().push(ev),
        )
        .unwrap();
        std::env::remove_var("MBOTS_CLI_ANTIGRAVITY");

        assert_eq!(outcome.status, "completed");
        assert!(outcome.content.contains("Executive Launch Plan"));
        assert!(!outcome.content.contains("[[delegate"));

        let saved_dels = db.list_thread_delegations(&ceo_thread.id).unwrap();
        assert_eq!(saved_dels.len(), 2);
        assert!(saved_dels.iter().all(|d| d.status == "completed"));
        assert!(saved_dels
            .iter()
            .any(|d| d.to_minion_name == "Mochi" && d.result.contains("14 months runway")));
        assert!(saved_dels
            .iter()
            .any(|d| d.to_minion_name == "Bramble" && d.result.contains("25 warm agency leads")));

        // Verify each delegated minion logged its own work in RUN-LOG.md
        let mochi_log = service::get_minion_run_log_impl(&db, &ws, &cfo.id).unwrap();
        assert!(mochi_log.contains("Delegated by Cobalt"));
        assert!(!del_events.lock().unwrap().is_empty());

        let _ = std::fs::remove_dir_all(root);
    }

    #[cfg(unix)]
    #[test]
    fn mock_cli_channel_handoff_runs_and_prevents_ping_pong_loop() {
        use std::os::unix::fs::PermissionsExt;

        let _lock = crate::cli::MOCK_ENV.lock().unwrap();
        let (root, db, ws) = make_test_env("mock-ch");

        let ceo = service::create_minion_impl(&db, &ws, "Cobalt", "ceo", "cobalt", "indigo", None).unwrap();
        let cfo = service::create_minion_impl(&db, &ws, "Mochi", "cfo", "mochi", "mint", None).unwrap();
        let channel = db
            .create_channel("Team HQ", "Leadership sync", &[ceo.id.clone(), cfo.id.clone()])
            .unwrap();

        let script_path = root.join("mock-ch-cli.sh");
        let script = r#"#!/bin/sh
cat >/dev/null
printf '{"type":"system","conversation_id":"ch-sess-1"}\n'
case "$PWD" in
  *cobalt*)
    printf '{"type":"text_delta","text":"Strategy looks solid. @Mochi can you verify the cash impact?"}\n'
    ;;
  *)
    printf '{"type":"text_delta","text":"Cash impact is well within budget, @Cobalt back to you!"}\n'
    ;;
esac
"#;
        std::fs::write(&script_path, script).unwrap();
        std::fs::set_permissions(&script_path, std::fs::Permissions::from_mode(0o755)).unwrap();
        std::env::set_var("MBOTS_CLI_ANTIGRAVITY", &script_path);

        let user_msg = db
            .insert_channel_user_message(&channel.id, "@Cobalt let us review the launch budget.")
            .unwrap();
        let runtime = Arc::new(ChatRuntime::new());
        let res = runtime.reserve(&format!("channel:{}", channel.id)).unwrap();
        let events: Mutex<Vec<String>> = Mutex::new(Vec::new());

        run_channel_turn(
            &db,
            &ws,
            &res,
            &channel,
            &user_msg,
            &[ceo.clone(), cfo.clone()],
            Some("antigravity"),
            &|ev| events.lock().unwrap().push(ev.kind),
        );
        std::env::remove_var("MBOTS_CLI_ANTIGRAVITY");

        let page = db.list_channel_messages(&channel.id, 20, None).unwrap();
        // 1 user message + 1 Cobalt reply + 1 Mochi handoff reply = 3 (no ping-pong back to Cobalt!)
        assert_eq!(page.messages.len(), 3);
        assert_eq!(page.messages[1].sender_name, "Cobalt");
        assert!(page.messages[1].handoff_from_name.is_none());
        assert_eq!(page.messages[2].sender_name, "Mochi");
        assert_eq!(page.messages[2].handoff_from_name.as_deref(), Some("Cobalt"));
        assert!(events.lock().unwrap().iter().any(|k| k == "wave_done"));

        let _ = std::fs::remove_dir_all(root);
    }

    #[test]
    #[ignore = "live CLI Team delegation & channel handoff smoke test; run locally with `cargo test -- --ignored --nocapture`"]
    fn live_team_delegation_and_handoff_smoke() {
        let (root, db, ws) = make_test_env("live-team");
        let runtime = Arc::new(ChatRuntime::new());
        let providers = crate::cli::detect_providers(&runtime);
        let ready = providers
            .iter()
            .find(|p| p.id == "codex" && p.ready)
            .or_else(|| providers.iter().find(|p| p.ready))
            .expect("at least one ready CLI for live smoke test");
        let prov = CliProviderId::from_str_id(&ready.id).unwrap();

        let ceo = service::create_minion_impl(&db, &ws, "Cobalt", "ceo", "cobalt", "indigo", None).unwrap();
        let cfo = service::create_minion_impl(&db, &ws, "Mochi", "cfo", "mochi", "mint", None).unwrap();
        db.set_minion_manager(&cfo.id, Some(&ceo.id)).unwrap();

        let channel = db
            .create_channel("Team HQ", "Quick live sync", &[ceo.id.clone(), cfo.id.clone()])
            .unwrap();
        let user_msg = db
            .insert_channel_user_message(
                &channel.id,
                "@Cobalt give a 1-sentence welcome and explicitly hand off to @Mochi to confirm our budget is ready.",
            )
            .unwrap();
        let res = runtime.reserve(&format!("channel:{}", channel.id)).unwrap();
        run_channel_turn(
            &db,
            &ws,
            &res,
            &channel,
            &user_msg,
            &[ceo.clone(), cfo.clone()],
            Some(prov.as_str()),
            &|_| {},
        );

        let page = db.list_channel_messages(&channel.id, 20, None).unwrap();
        assert!(page.messages.len() >= 2);
        assert_eq!(page.messages[1].status, "completed");
        assert!(!page.messages[1].content.trim().is_empty());

        let _ = std::fs::remove_dir_all(root);
    }
}
