//! Bucket MU.02: Dynamic Declarative Spaces & Proactive Background Heartbeats for M Muse.
//!
//! Safety & architectural invariants:
//! - Spaces are 100% declarative typed widgets (`kpi_strip`, `crm_deals`, `pending_approvals`,
//!   `upcoming_schedules`, `library_recent`, `team_roster`, `checklist`) hydrated live from
//!   M Bots' SQLite tables. Zero arbitrary JS/HTML/code execution and zero raw user SQL.
//! - Heartbeats are strictly opt-in (OFF by default on fresh and upgraded workspaces) and
//!   honor `quiet_when_calm` so calm checks never create noisy unread alerts.
//! - Due background Heartbeat evaluation runs inside the existing `scheduler.rs` ticker with
//!   a single indexed query (`WHERE enabled = 1 AND next_run_at <= ?1`), adding zero extra
//!   threads and zero startup overhead.

use crate::db::{now_unix_ms, Database};
use crate::lan_crypto::hex_encode;
use crate::secrets::fill_os_random;
use rusqlite::{params, OptionalExtension};
use serde::{Deserialize, Serialize};
use serde_json::{json, Value as JsonValue};

fn new_id(prefix: &str) -> Result<String, String> {
    let mut bytes = [0u8; 12];
    fill_os_random(&mut bytes)?;
    Ok(format!("{prefix}-{}", hex_encode(&bytes)))
}

fn format_dollars(minor: i64) -> String {
    let dollars = minor / 100;
    let s = dollars.to_string();
    let mut out = String::new();
    for (idx, ch) in s.chars().rev().enumerate() {
        if idx > 0 && idx % 3 == 0 && ch != '-' {
            out.push(',');
        }
        out.push(ch);
    }
    format!("${}", out.chars().rev().collect::<String>())
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct MuseSpaceMetric {
    pub label: String,
    pub value: String,
    pub tone: String,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct MuseSpaceWidgetItem {
    pub id: String,
    pub title: String,
    pub subtitle: String,
    pub badge: String,
    pub done: Option<bool>,
    pub target_kind: Option<String>,
    pub target_id: Option<String>,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct MuseSpaceWidgetView {
    pub id: String,
    pub space_id: String,
    pub widget_order: i64,
    pub widget_kind: String,
    pub title: String,
    pub metrics: Vec<MuseSpaceMetric>,
    pub items: Vec<MuseSpaceWidgetItem>,
    pub empty_text: String,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct MuseSpaceView {
    pub id: String,
    pub title: String,
    pub description: String,
    pub icon_key: String,
    pub template_kind: String,
    pub pinned: bool,
    pub sort_order: i64,
    pub badge_count: i64,
    pub widgets: Vec<MuseSpaceWidgetView>,
    pub created_at: i64,
    pub updated_at: i64,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct MuseHeartbeat {
    pub id: String,
    pub name: String,
    pub kind: String,
    pub description: String,
    pub interval_minutes: i64,
    pub quiet_when_calm: bool,
    pub enabled: bool,
    pub last_run_at: Option<i64>,
    pub last_status: String,
    pub last_summary: String,
    pub next_run_at: Option<i64>,
    pub created_at: i64,
    pub updated_at: i64,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct MuseHeartbeatRun {
    pub id: String,
    pub heartbeat_id: String,
    pub heartbeat_name: String,
    pub status: String,
    pub headline: String,
    pub detail: String,
    pub action_prompt: String,
    pub target_kind: Option<String>,
    pub unread: bool,
    pub created_at: i64,
    pub acknowledged_at: Option<i64>,
}

#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct SaveMuseHeartbeatInput {
    pub id: Option<String>,
    pub name: String,
    pub kind: String,
    #[serde(default)]
    pub description: Option<String>,
    #[serde(default)]
    pub interval_minutes: Option<i64>,
    #[serde(default)]
    pub quiet_when_calm: Option<bool>,
    #[serde(default)]
    pub enabled: Option<bool>,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct RunMuseHeartbeatResult {
    pub heartbeat: MuseHeartbeat,
    pub run: Option<MuseHeartbeatRun>,
    pub stayed_quiet: bool,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
struct ChecklistItemConfig {
    id: String,
    text: String,
    done: bool,
}

#[derive(Debug, Clone, Default, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
struct WidgetConfig {
    #[serde(default)]
    limit: Option<usize>,
    #[serde(default)]
    checklist_items: Vec<ChecklistItemConfig>,
}

fn hydrate_widget(
    conn: &rusqlite::Connection,
    id: String,
    space_id: String,
    widget_order: i64,
    widget_kind: String,
    title: String,
    config_json: &str,
) -> (MuseSpaceWidgetView, i64) {
    let cfg: WidgetConfig = serde_json::from_str(config_json).unwrap_or_default();
    let limit = cfg.limit.unwrap_or(5).clamp(1, 12);
    let mut metrics = Vec::new();
    let mut items = Vec::new();
    let mut badge_contrib: i64 = 0;
    let mut empty_text = String::from("Everything looks clear right now.");

    match widget_kind.as_str() {
        "kpi_strip" => {
            let (open_deals, open_val): (i64, i64) = conn
                .query_row(
                    "SELECT COUNT(*), COALESCE(SUM(d.amount_minor), 0)
                     FROM crm_deals d
                     JOIN crm_stages s ON s.id = d.stage_id
                     WHERE d.archived = 0 AND s.outcome = 'open'",
                    [],
                    |r| Ok((r.get(0)?, r.get(1)?)),
                )
                .unwrap_or((0, 0));
            let pending_approvals: i64 = conn
                .query_row(
                    "SELECT COUNT(*) FROM action_approvals WHERE status = 'pending'",
                    [],
                    |r| r.get(0),
                )
                .unwrap_or(0);
            let active_schedules: i64 = conn
                .query_row(
                    "SELECT COUNT(*) FROM automations WHERE enabled = 1",
                    [],
                    |r| r.get(0),
                )
                .unwrap_or(0);
            let team_count: i64 = conn
                .query_row("SELECT COUNT(*) FROM minions", [], |r| r.get(0))
                .unwrap_or(0);

            metrics.push(MuseSpaceMetric {
                label: "Open pipeline".to_string(),
                value: if open_deals > 0 {
                    format!("{open_deals} · {}", format_dollars(open_val))
                } else {
                    "0 deals".to_string()
                },
                tone: "neutral".to_string(),
            });
            metrics.push(MuseSpaceMetric {
                label: "Waiting on you".to_string(),
                value: format!("{pending_approvals} pending"),
                tone: if pending_approvals > 0 {
                    "attention".to_string()
                } else {
                    "neutral".to_string()
                },
            });
            metrics.push(MuseSpaceMetric {
                label: "Schedules".to_string(),
                value: format!("{active_schedules} active"),
                tone: "neutral".to_string(),
            });
            metrics.push(MuseSpaceMetric {
                label: "Team".to_string(),
                value: format!("{team_count} {}", if team_count == 1 { "bot" } else { "bots" }),
                tone: "neutral".to_string(),
            });
        }
        "crm_deals" => {
            empty_text = "No open deals tracked in CRM yet.".to_string();
            if let Ok(mut stmt) = conn.prepare(
                "SELECT d.id, d.title, d.amount_minor, s.name
                 FROM crm_deals d
                 JOIN crm_stages s ON s.id = d.stage_id
                 WHERE d.archived = 0 AND s.outcome = 'open'
                 ORDER BY d.updated_at DESC
                 LIMIT ?1",
            ) {
                if let Ok(rows) = stmt.query_map(params![limit as i64], |r| {
                    Ok((
                        r.get::<_, String>(0)?,
                        r.get::<_, String>(1)?,
                        r.get::<_, i64>(2)?,
                        r.get::<_, String>(3)?,
                    ))
                }) {
                    for row in rows.flatten() {
                        badge_contrib += 1;
                        items.push(MuseSpaceWidgetItem {
                            id: row.0.clone(),
                            title: row.1,
                            subtitle: format!("Stage: {}", row.3),
                            badge: format_dollars(row.2),
                            done: None,
                            target_kind: Some("crm".to_string()),
                            target_id: Some(row.0),
                        });
                    }
                }
            }
        }
        "pending_approvals" => {
            empty_text = "No external actions waiting for approval.".to_string();
            if let Ok(mut stmt) = conn.prepare(
                "SELECT id, action_title, app_name, minion_name, risk_level
                 FROM action_approvals
                 WHERE status = 'pending'
                 ORDER BY created_at DESC
                 LIMIT ?1",
            ) {
                if let Ok(rows) = stmt.query_map(params![limit as i64], |r| {
                    Ok((
                        r.get::<_, String>(0)?,
                        r.get::<_, String>(1)?,
                        r.get::<_, String>(2)?,
                        r.get::<_, String>(3)?,
                        r.get::<_, String>(4)?,
                    ))
                }) {
                    for row in rows.flatten() {
                        badge_contrib += 1;
                        let risk_label = match row.4.as_str() {
                            "money" => "Money",
                            "send" => "External",
                            _ => "Update",
                        };
                        items.push(MuseSpaceWidgetItem {
                            id: row.0.clone(),
                            title: row.1,
                            subtitle: format!("{} via {}", row.3, row.2),
                            badge: risk_label.to_string(),
                            done: None,
                            target_kind: Some("apps".to_string()),
                            target_id: Some(row.0),
                        });
                    }
                }
            }
        }
        "upcoming_schedules" => {
            empty_text = "No active schedules running yet.".to_string();
            if let Ok(mut stmt) = conn.prepare(
                "SELECT a.id, a.name, a.schedule_kind, a.schedule_time, COALESCE(m.name, 'Bot')
                 FROM automations a
                 LEFT JOIN minions m ON m.id = a.minion_id
                 WHERE a.enabled = 1
                 ORDER BY COALESCE(a.next_run_at, 9223372036854775807) ASC
                 LIMIT ?1",
            ) {
                if let Ok(rows) = stmt.query_map(params![limit as i64], |r| {
                    Ok((
                        r.get::<_, String>(0)?,
                        r.get::<_, String>(1)?,
                        r.get::<_, String>(2)?,
                        r.get::<_, String>(3)?,
                        r.get::<_, String>(4)?,
                    ))
                }) {
                    for row in rows.flatten() {
                        items.push(MuseSpaceWidgetItem {
                            id: row.0.clone(),
                            title: row.1,
                            subtitle: format!("Run by {} · {}", row.4, row.2),
                            badge: row.3,
                            done: None,
                            target_kind: Some("automations".to_string()),
                            target_id: Some(row.0),
                        });
                    }
                }
            }
        }
        "library_recent" => {
            empty_text = "No files saved in Library yet.".to_string();
            if let Ok(mut stmt) = conn.prepare(
                "SELECT id, title, filename, category
                 FROM library_items
                 WHERE archived = 0
                 ORDER BY updated_at DESC
                 LIMIT ?1",
            ) {
                if let Ok(rows) = stmt.query_map(params![limit as i64], |r| {
                    Ok((
                        r.get::<_, String>(0)?,
                        r.get::<_, String>(1)?,
                        r.get::<_, String>(2)?,
                        r.get::<_, String>(3)?,
                    ))
                }) {
                    for row in rows.flatten() {
                        items.push(MuseSpaceWidgetItem {
                            id: row.0.clone(),
                            title: row.1,
                            subtitle: row.2,
                            badge: row.3,
                            done: None,
                            target_kind: Some("library".to_string()),
                            target_id: Some(row.0),
                        });
                    }
                }
            }
        }
        "team_roster" => {
            empty_text = "No bots hired yet.".to_string();
            if let Ok(mut stmt) = conn.prepare(
                "SELECT m.id, m.name, COALESCE(r.name, m.role_id), COALESCE(pc.display_name, 'This computer')
                 FROM minions m
                 LEFT JOIN roles r ON r.id = m.role_id
                 LEFT JOIN paired_computers pc ON pc.device_id = m.assigned_computer_id
                 ORDER BY m.pinned_at DESC, m.name ASC
                 LIMIT ?1",
            ) {
                if let Ok(rows) = stmt.query_map(params![limit as i64], |r| {
                    Ok((
                        r.get::<_, String>(0)?,
                        r.get::<_, String>(1)?,
                        r.get::<_, String>(2)?,
                        r.get::<_, String>(3)?,
                    ))
                }) {
                    for row in rows.flatten() {
                        items.push(MuseSpaceWidgetItem {
                            id: row.0.clone(),
                            title: row.1,
                            subtitle: row.2,
                            badge: row.3,
                            done: None,
                            target_kind: Some("team".to_string()),
                            target_id: Some(row.0),
                        });
                    }
                }
            }
        }
        "checklist" => {
            empty_text = "No checklist steps yet.".to_string();
            for item in cfg.checklist_items {
                if !item.done {
                    badge_contrib += 1;
                }
                items.push(MuseSpaceWidgetItem {
                    id: item.id,
                    title: item.text,
                    subtitle: if item.done {
                        "Completed".to_string()
                    } else {
                        "Open step".to_string()
                    },
                    badge: if item.done {
                        "Done".to_string()
                    } else {
                        "To do".to_string()
                    },
                    done: Some(item.done),
                    target_kind: None,
                    target_id: None,
                });
            }
        }
        _ => {}
    }

    (
        MuseSpaceWidgetView {
            id,
            space_id,
            widget_order,
            widget_kind,
            title,
            metrics,
            items,
            empty_text,
        },
        badge_contrib,
    )
}

pub fn load_space_by_id_conn(
    conn: &rusqlite::Connection,
    space_id: &str,
) -> Result<Option<MuseSpaceView>, String> {
    let row = conn
        .query_row(
            "SELECT id, title, description, icon_key, template_kind, pinned, sort_order, created_at, updated_at
             FROM muse_spaces
             WHERE id = ?1",
            params![space_id],
            |r| {
                Ok((
                    r.get::<_, String>(0)?,
                    r.get::<_, String>(1)?,
                    r.get::<_, String>(2)?,
                    r.get::<_, String>(3)?,
                    r.get::<_, String>(4)?,
                    r.get::<_, i64>(5)? != 0,
                    r.get::<_, i64>(6)?,
                    r.get::<_, i64>(7)?,
                    r.get::<_, i64>(8)?,
                ))
            },
        )
        .optional()
        .map_err(|e| format!("Failed to load Space: {e}"))?;

    let Some((id, title, description, icon_key, template_kind, pinned, sort_order, created_at, updated_at)) = row else {
        return Ok(None);
    };

    let mut w_stmt = conn
        .prepare(
            "SELECT id, widget_order, widget_kind, title, config_json
             FROM muse_space_widgets
             WHERE space_id = ?1
             ORDER BY widget_order ASC",
        )
        .map_err(|e| format!("Failed to list Space widgets: {e}"))?;
    let raw_widgets = w_stmt
        .query_map(params![id], |r| {
            Ok((
                r.get::<_, String>(0)?,
                r.get::<_, i64>(1)?,
                r.get::<_, String>(2)?,
                r.get::<_, String>(3)?,
                r.get::<_, String>(4)?,
            ))
        })
        .map_err(|e| e.to_string())?
        .collect::<Result<Vec<_>, _>>()
        .map_err(|e| e.to_string())?;

    let mut widgets = Vec::with_capacity(raw_widgets.len());
    let mut badge_count = 0;
    for (wid, order, kind, wtitle, cfg_json) in raw_widgets {
        let (view, contrib) = hydrate_widget(conn, wid, id.clone(), order, kind, wtitle, &cfg_json);
        badge_count += contrib;
        widgets.push(view);
    }

    Ok(Some(MuseSpaceView {
        id,
        title,
        description,
        icon_key,
        template_kind,
        pinned,
        sort_order,
        badge_count,
        widgets,
        created_at,
        updated_at,
    }))
}

pub fn list_muse_spaces(db: &Database) -> Result<Vec<MuseSpaceView>, String> {
    let conn = db.lock_conn()?;
    list_muse_spaces_conn(&conn)
}

pub fn list_muse_spaces_conn(conn: &rusqlite::Connection) -> Result<Vec<MuseSpaceView>, String> {
    let mut stmt = conn
        .prepare(
            "SELECT id FROM muse_spaces
             ORDER BY pinned DESC, sort_order ASC, updated_at DESC
             LIMIT 30",
        )
        .map_err(|e| format!("Failed to list M Muse Spaces: {e}"))?;
    let ids = stmt
        .query_map([], |r| r.get::<_, String>(0))
        .map_err(|e| e.to_string())?
        .collect::<Result<Vec<_>, _>>()
        .map_err(|e| e.to_string())?;
    let mut out = Vec::with_capacity(ids.len());
    for id in ids {
        if let Some(space) = load_space_by_id_conn(conn, &id)? {
            out.push(space);
        }
    }
    Ok(out)
}

struct PlannedSpace {
    title: String,
    description: String,
    icon_key: &'static str,
    template_kind: &'static str,
    widgets: Vec<(&'static str, String, JsonValue)>,
}

fn plan_space_from_prompt(prompt: &str) -> PlannedSpace {
    let clean = prompt.trim();
    let lower = clean.to_ascii_lowercase();

    let wants_sales = lower.contains("sales")
        || lower.contains("deal")
        || lower.contains("pipeline")
        || lower.contains("revenue")
        || lower.contains("crm");
    let wants_approvals = lower.contains("approval")
        || lower.contains("review")
        || lower.contains("safety")
        || lower.contains("pending");
    let wants_schedules = lower.contains("schedule")
        || lower.contains("morning")
        || lower.contains("ops")
        || lower.contains("daily")
        || lower.contains("routine");
    let wants_library = lower.contains("library")
        || lower.contains("file")
        || lower.contains("document")
        || lower.contains("pricing")
        || lower.contains("deck");
    let wants_team = lower.contains("team") || lower.contains("bot") || lower.contains("roster");

    let (title, description, icon_key, template_kind) = if wants_sales && wants_approvals {
        (
            "Sales & Approvals Tracker".to_string(),
            "Live open CRM deals alongside actions waiting for your review.".to_string(),
            "briefcase",
            "pipeline",
        )
    } else if wants_sales {
        (
            "Sales Pipeline Space".to_string(),
            "Live CRM deal progress, key metrics, and follow-up checklist.".to_string(),
            "briefcase",
            "pipeline",
        )
    } else if wants_approvals {
        (
            "Owner Approvals Hub".to_string(),
            "Everything waiting for your sign-off before running.".to_string(),
            "shield",
            "approvals",
        )
    } else if wants_library {
        (
            "Knowledge & Files Space".to_string(),
            "Recent Library deliverables, specs, and team roster.".to_string(),
            "folder",
            "library_watch",
        )
    } else if wants_schedules {
        (
            "Daily Operations Space".to_string(),
            "Live active schedules, team roster, and daily review checklist.".to_string(),
            "calendar",
            "daily_ops",
        )
    } else {
        let short_title: String = clean.chars().take(42).collect();
        (
            if short_title.is_empty() {
                "Executive Command Space".to_string()
            } else {
                short_title
            },
            "Custom live workspace tracker built by M Muse.".to_string(),
            "sparkles",
            "custom",
        )
    };

    let mut widgets: Vec<(&'static str, String, JsonValue)> = vec![(
        "kpi_strip",
        "Live Pulse".to_string(),
        json!({}),
    )];

    if wants_sales || (!wants_approvals && !wants_schedules && !wants_library && !wants_team) {
        widgets.push(("crm_deals", "Open Deals".to_string(), json!({ "limit": 5 })));
    }
    if wants_approvals || wants_sales || (!wants_schedules && !wants_library) {
        widgets.push((
            "pending_approvals",
            "Waiting for Your Approval".to_string(),
            json!({ "limit": 5 }),
        ));
    }
    if wants_schedules || (!wants_sales && !wants_approvals && !wants_library) {
        widgets.push((
            "upcoming_schedules",
            "Active Schedules".to_string(),
            json!({ "limit": 5 }),
        ));
    }
    if wants_library {
        widgets.push((
            "library_recent",
            "Recent Library Files".to_string(),
            json!({ "limit": 5 }),
        ));
    }
    if wants_team || wants_schedules {
        widgets.push((
            "team_roster",
            "Assigned Bots".to_string(),
            json!({ "limit": 6 }),
        ));
    }

    let checklist_items = if wants_sales {
        vec![
            ChecklistItemConfig {
                id: "chk-1".to_string(),
                text: "Review top open proposal values".to_string(),
                done: false,
            },
            ChecklistItemConfig {
                id: "chk-2".to_string(),
                text: "Approve or decline outbound customer drafts".to_string(),
                done: false,
            },
        ]
    } else {
        vec![
            ChecklistItemConfig {
                id: "chk-1".to_string(),
                text: "Check pending approvals and schedules".to_string(),
                done: false,
            },
            ChecklistItemConfig {
                id: "chk-2".to_string(),
                text: "Confirm next steps with your bots".to_string(),
                done: false,
            },
        ]
    };

    widgets.push((
        "checklist",
        "Action Checklist".to_string(),
        json!({ "checklistItems": checklist_items }),
    ));

    PlannedSpace {
        title,
        description,
        icon_key,
        template_kind,
        widgets,
    }
}

pub fn create_muse_space_from_prompt(
    db: &Database,
    prompt: &str,
) -> Result<MuseSpaceView, String> {
    let conn = db.lock_conn()?;
    create_muse_space_from_prompt_conn(&conn, prompt)
}

pub(crate) fn create_muse_space_from_prompt_conn(
    conn: &rusqlite::Connection,
    prompt: &str,
) -> Result<MuseSpaceView, String> {
    let clean = prompt.trim();
    if clean.is_empty() {
        return Err("Describe what you want this Space to track.".to_string());
    }
    let planned = plan_space_from_prompt(clean);
    let space_id = new_id("mspace")?;
    let now = now_unix_ms();

    let next_order: i64 = conn
        .query_row("SELECT COALESCE(MAX(sort_order), 0) + 1 FROM muse_spaces", [], |r| r.get(0))
        .unwrap_or(1);

    conn.execute(
        "INSERT INTO muse_spaces
         (id, title, description, icon_key, template_kind, pinned, sort_order, created_at, updated_at)
         VALUES (?1, ?2, ?3, ?4, ?5, 1, ?6, ?7, ?7)",
        params![
            space_id,
            planned.title,
            planned.description,
            planned.icon_key,
            planned.template_kind,
            next_order,
            now
        ],
    )
    .map_err(|e| format!("Failed to save Space: {e}"))?;

    for (idx, (kind, wtitle, cfg)) in planned.widgets.into_iter().enumerate() {
        let wid = new_id("msw")?;
        let cfg_str = serde_json::to_string(&cfg).unwrap_or_else(|_| "{}".to_string());
        conn.execute(
            "INSERT INTO muse_space_widgets
             (id, space_id, widget_order, widget_kind, title, config_json, created_at, updated_at)
             VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?7)",
            params![wid, space_id, (idx + 1) as i64, kind, wtitle, cfg_str, now],
        )
        .map_err(|e| format!("Failed to save Space widget: {e}"))?;
    }

    load_space_by_id_conn(conn, &space_id)?
        .ok_or_else(|| "Created Space could not be reloaded.".to_string())
}

pub fn toggle_muse_space_pin(db: &Database, space_id: &str) -> Result<MuseSpaceView, String> {
    let conn = db.lock_conn()?;
    let now = now_unix_ms();
    let updated = conn
        .execute(
            "UPDATE muse_spaces SET pinned = CASE WHEN pinned = 0 THEN 1 ELSE 0 END, updated_at = ?2 WHERE id = ?1",
            params![space_id, now],
        )
        .map_err(|e| format!("Failed to pin Space: {e}"))?;
    if updated == 0 {
        return Err("Space not found.".to_string());
    }
    load_space_by_id_conn(&conn, space_id)?.ok_or_else(|| "Space not found.".to_string())
}

pub fn delete_muse_space(db: &Database, space_id: &str) -> Result<(), String> {
    let conn = db.lock_conn()?;
    conn.execute("DELETE FROM muse_spaces WHERE id = ?1", params![space_id])
        .map_err(|e| format!("Failed to delete Space: {e}"))?;
    Ok(())
}

pub fn toggle_muse_checklist_item(
    db: &Database,
    widget_id: &str,
    item_id: &str,
) -> Result<MuseSpaceView, String> {
    let conn = db.lock_conn()?;
    let row: Option<(String, String)> = conn
        .query_row(
            "SELECT space_id, config_json FROM muse_space_widgets WHERE id = ?1 AND widget_kind = 'checklist'",
            params![widget_id],
            |r| Ok((r.get(0)?, r.get(1)?)),
        )
        .optional()
        .map_err(|e| format!("Failed to load checklist widget: {e}"))?;
    let Some((space_id, cfg_raw)) = row else {
        return Err("Checklist widget not found.".to_string());
    };
    let mut cfg: WidgetConfig = serde_json::from_str(&cfg_raw).unwrap_or_default();
    let mut found = false;
    for item in &mut cfg.checklist_items {
        if item.id == item_id {
            item.done = !item.done;
            found = true;
            break;
        }
    }
    if !found {
        return Err("Checklist item not found.".to_string());
    }
    let now = now_unix_ms();
    let next_json = serde_json::to_string(&cfg).map_err(|e| e.to_string())?;
    conn.execute(
        "UPDATE muse_space_widgets SET config_json = ?2, updated_at = ?3 WHERE id = ?1",
        params![widget_id, next_json, now],
    )
    .map_err(|e| format!("Failed to update checklist item: {e}"))?;
    conn.execute(
        "UPDATE muse_spaces SET updated_at = ?2 WHERE id = ?1",
        params![space_id, now],
    )
    .map_err(|e| e.to_string())?;

    load_space_by_id_conn(&conn, &space_id)?.ok_or_else(|| "Space vanished.".to_string())
}

// ---------------------------------------------------------------------------
// Proactive Background Heartbeats (strictly opt-in, quiet when calm)
// ---------------------------------------------------------------------------

fn read_heartbeat_row(row: &rusqlite::Row<'_>) -> rusqlite::Result<MuseHeartbeat> {
    Ok(MuseHeartbeat {
        id: row.get(0)?,
        name: row.get(1)?,
        kind: row.get(2)?,
        description: row.get(3)?,
        interval_minutes: row.get(4)?,
        quiet_when_calm: row.get::<_, i64>(5)? != 0,
        enabled: row.get::<_, i64>(6)? != 0,
        last_run_at: row.get(7)?,
        last_status: row.get(8)?,
        last_summary: row.get(9)?,
        next_run_at: row.get(10)?,
        created_at: row.get(11)?,
        updated_at: row.get(12)?,
    })
}

fn read_heartbeat_run_row(row: &rusqlite::Row<'_>) -> rusqlite::Result<MuseHeartbeatRun> {
    Ok(MuseHeartbeatRun {
        id: row.get(0)?,
        heartbeat_id: row.get(1)?,
        heartbeat_name: row.get(2)?,
        status: row.get(3)?,
        headline: row.get(4)?,
        detail: row.get(5)?,
        action_prompt: row.get(6)?,
        target_kind: row.get(7)?,
        unread: row.get::<_, i64>(8)? != 0,
        created_at: row.get(9)?,
        acknowledged_at: row.get(10)?,
    })
}

fn load_heartbeat_by_id_conn(
    conn: &rusqlite::Connection,
    id: &str,
) -> Result<Option<MuseHeartbeat>, String> {
    conn.query_row(
        "SELECT id, name, kind, description, interval_minutes, quiet_when_calm, enabled,
                last_run_at, last_status, last_summary, next_run_at, created_at, updated_at
         FROM muse_heartbeats WHERE id = ?1",
        params![id],
        read_heartbeat_row,
    )
    .optional()
    .map_err(|e| format!("Failed to load Heartbeat: {e}"))
}

pub fn list_muse_heartbeats_conn(conn: &rusqlite::Connection) -> Result<Vec<MuseHeartbeat>, String> {
    let mut stmt = conn
        .prepare(
            "SELECT id, name, kind, description, interval_minutes, quiet_when_calm, enabled,
                    last_run_at, last_status, last_summary, next_run_at, created_at, updated_at
             FROM muse_heartbeats
             ORDER BY enabled DESC, updated_at DESC",
        )
        .map_err(|e| format!("Failed to list Heartbeats: {e}"))?;
    let rows = stmt
        .query_map([], read_heartbeat_row)
        .map_err(|e| e.to_string())?
        .collect::<Result<Vec<_>, _>>()
        .map_err(|e| e.to_string())?;
    Ok(rows)
}

pub fn list_muse_heartbeats(db: &Database) -> Result<Vec<MuseHeartbeat>, String> {
    let conn = db.lock_conn()?;
    list_muse_heartbeats_conn(&conn)
}

pub fn list_unread_heartbeat_runs_conn(
    conn: &rusqlite::Connection,
    limit: usize,
) -> Result<Vec<MuseHeartbeatRun>, String> {
    let mut stmt = conn
        .prepare(
            "SELECT id, heartbeat_id, heartbeat_name_snapshot, status, headline, detail,
                    action_prompt, target_kind, unread, created_at, acknowledged_at
             FROM muse_heartbeat_runs
             WHERE unread = 1 AND status = 'attention'
             ORDER BY created_at DESC
             LIMIT ?1",
        )
        .map_err(|e| format!("Failed to list Heartbeat alerts: {e}"))?;
    let rows = stmt
        .query_map(params![limit.clamp(1, 50) as i64], read_heartbeat_run_row)
        .map_err(|e| e.to_string())?
        .collect::<Result<Vec<_>, _>>()
        .map_err(|e| e.to_string())?;
    Ok(rows)
}

pub fn get_muse_heartbeat_runs(
    db: &Database,
    limit: usize,
) -> Result<Vec<MuseHeartbeatRun>, String> {
    let conn = db.lock_conn()?;
    let mut stmt = conn
        .prepare(
            "SELECT id, heartbeat_id, heartbeat_name_snapshot, status, headline, detail,
                    action_prompt, target_kind, unread, created_at, acknowledged_at
             FROM muse_heartbeat_runs
             ORDER BY created_at DESC
             LIMIT ?1",
        )
        .map_err(|e| format!("Failed to list Heartbeat history: {e}"))?;
    let rows = stmt
        .query_map(params![limit.clamp(1, 50) as i64], read_heartbeat_run_row)
        .map_err(|e| e.to_string())?
        .collect::<Result<Vec<_>, _>>()
        .map_err(|e| e.to_string())?;
    Ok(rows)
}

pub fn save_muse_heartbeat(
    db: &Database,
    input: SaveMuseHeartbeatInput,
) -> Result<MuseHeartbeat, String> {
    let clean_name = input.name.trim();
    if clean_name.is_empty() {
        return Err("Enter a name for this Heartbeat.".to_string());
    }
    let clean_kind = match input.kind.trim() {
        "morning_pulse" | "stale_deals" | "approval_nudge" | "budget_watch" | "schedule_digest" | "custom" => {
            input.kind.trim().to_string()
        }
        _ => return Err("Choose a supported Heartbeat type.".to_string()),
    };
    let interval_minutes = input.interval_minutes.unwrap_or(60).clamp(15, 1440);
    let quiet_when_calm = input.quiet_when_calm.unwrap_or(true);
    let enabled = input.enabled.unwrap_or(false);
    let description = input
        .description
        .as_deref()
        .map(str::trim)
        .unwrap_or("")
        .chars()
        .take(240)
        .collect::<String>();
    let now = now_unix_ms();
    let next_run_at = if enabled {
        Some(now + interval_minutes * 60_000)
    } else {
        None
    };

    let conn = db.lock_conn()?;
    if let Some(existing_id) = input.id.as_deref().map(str::trim).filter(|s| !s.is_empty()) {
        let updated = conn
            .execute(
                "UPDATE muse_heartbeats
                 SET name = ?2, kind = ?3, description = ?4, interval_minutes = ?5,
                     quiet_when_calm = ?6, enabled = ?7, next_run_at = ?8, updated_at = ?9
                 WHERE id = ?1",
                params![
                    existing_id,
                    clean_name.chars().take(80).collect::<String>(),
                    clean_kind,
                    description,
                    interval_minutes,
                    i64::from(quiet_when_calm),
                    i64::from(enabled),
                    next_run_at,
                    now
                ],
            )
            .map_err(|e| format!("Failed to update Heartbeat: {e}"))?;
        if updated == 0 {
            return Err("Heartbeat not found.".to_string());
        }
        load_heartbeat_by_id_conn(&conn, existing_id)?
            .ok_or_else(|| "Heartbeat vanished.".to_string())
    } else {
        let id = new_id("mhb")?;
        conn.execute(
            "INSERT INTO muse_heartbeats
             (id, name, kind, description, interval_minutes, quiet_when_calm, enabled,
              last_run_at, last_status, last_summary, next_run_at, created_at, updated_at)
             VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, NULL, 'idle', '', ?8, ?9, ?9)",
            params![
                id,
                clean_name.chars().take(80).collect::<String>(),
                clean_kind,
                description,
                interval_minutes,
                i64::from(quiet_when_calm),
                i64::from(enabled),
                next_run_at,
                now
            ],
        )
        .map_err(|e| format!("Failed to create Heartbeat: {e}"))?;
        load_heartbeat_by_id_conn(&conn, &id)?
            .ok_or_else(|| "Created Heartbeat could not be loaded.".to_string())
    }
}

pub fn set_muse_heartbeat_enabled(
    db: &Database,
    heartbeat_id: &str,
    enabled: bool,
) -> Result<MuseHeartbeat, String> {
    let conn = db.lock_conn()?;
    let existing = load_heartbeat_by_id_conn(&conn, heartbeat_id)?
        .ok_or_else(|| "Heartbeat not found.".to_string())?;
    let now = now_unix_ms();
    let next_run = if enabled {
        Some(now + existing.interval_minutes * 60_000)
    } else {
        None
    };
    conn.execute(
        "UPDATE muse_heartbeats SET enabled = ?2, next_run_at = ?3, updated_at = ?4 WHERE id = ?1",
        params![heartbeat_id, i64::from(enabled), next_run, now],
    )
    .map_err(|e| format!("Failed to update Heartbeat: {e}"))?;
    load_heartbeat_by_id_conn(&conn, heartbeat_id)?
        .ok_or_else(|| "Heartbeat not found.".to_string())
}

pub fn delete_muse_heartbeat(db: &Database, heartbeat_id: &str) -> Result<(), String> {
    let conn = db.lock_conn()?;
    conn.execute("DELETE FROM muse_heartbeats WHERE id = ?1", params![heartbeat_id])
        .map_err(|e| format!("Failed to remove Heartbeat: {e}"))?;
    Ok(())
}

struct EvaluatedHeartbeat {
    needs_attention: bool,
    headline: String,
    detail: String,
    action_prompt: String,
    target_kind: Option<String>,
}

fn evaluate_heartbeat_conn(conn: &rusqlite::Connection, hb: &MuseHeartbeat) -> EvaluatedHeartbeat {
    match hb.kind.as_str() {
        "approval_nudge" => {
            let pending_apps: i64 = conn
                .query_row(
                    "SELECT COUNT(*) FROM action_approvals WHERE status = 'pending'",
                    [],
                    |r| r.get(0),
                )
                .unwrap_or(0);
            let pending_proposals: i64 = conn
                .query_row(
                    "SELECT COUNT(*) FROM muse_tasks WHERE status = 'awaiting_approval' AND proposal_status = 'pending'",
                    [],
                    |r| r.get(0),
                )
                .unwrap_or(0);
            let total = pending_apps + pending_proposals;
            if total > 0 {
                EvaluatedHeartbeat {
                    needs_attention: true,
                    headline: format!(
                        "{total} {} waiting for your review",
                        if total == 1 { "item is" } else { "items are" }
                    ),
                    detail: format!(
                        "{pending_apps} external app {} and {pending_proposals} M Muse {}.",
                        if pending_apps == 1 { "action" } else { "actions" },
                        if pending_proposals == 1 { "proposal" } else { "proposals" }
                    ),
                    action_prompt: "Summarize everything waiting for my approval right now.".to_string(),
                    target_kind: Some("apps".to_string()),
                }
            } else {
                EvaluatedHeartbeat {
                    needs_attention: false,
                    headline: "All approvals are clear.".to_string(),
                    detail: "No pending external actions or proposals.".to_string(),
                    action_prompt: String::new(),
                    target_kind: None,
                }
            }
        }
        "stale_deals" => {
            let (open_deals, open_val): (i64, i64) = conn
                .query_row(
                    "SELECT COUNT(*), COALESCE(SUM(d.amount_minor), 0)
                     FROM crm_deals d
                     JOIN crm_stages s ON s.id = d.stage_id
                     WHERE d.archived = 0 AND s.outcome = 'open'",
                    [],
                    |r| Ok((r.get(0)?, r.get(1)?)),
                )
                .unwrap_or((0, 0));
            let followups: i64 = conn
                .query_row(
                    "SELECT COUNT(*) FROM crm_followups WHERE status IN ('scheduled', 'pending_approval', 'approved')",
                    [],
                    |r| r.get(0),
                )
                .unwrap_or(0);
            if open_deals > 0 {
                EvaluatedHeartbeat {
                    needs_attention: true,
                    headline: format!(
                        "{open_deals} open {} ({}) in pipeline",
                        if open_deals == 1 { "deal" } else { "deals" },
                        format_dollars(open_val)
                    ),
                    detail: format!(
                        "{followups} active {} tracked in CRM — review next moves with your team.",
                        if followups == 1 { "follow-up" } else { "follow-ups" }
                    ),
                    action_prompt: "Coordinate my team to review open deals and prepare today's follow-up plan.".to_string(),
                    target_kind: Some("crm".to_string()),
                }
            } else {
                EvaluatedHeartbeat {
                    needs_attention: false,
                    headline: "Pipeline is quiet.".to_string(),
                    detail: "No open CRM deals require attention right now.".to_string(),
                    action_prompt: String::new(),
                    target_kind: None,
                }
            }
        }
        "budget_watch" => {
            let open_alerts: i64 = conn
                .query_row(
                    "SELECT COUNT(*) FROM usage_budget_alerts WHERE acknowledged_at IS NULL",
                    [],
                    |r| r.get(0),
                )
                .unwrap_or(0);
            if open_alerts > 0 {
                EvaluatedHeartbeat {
                    needs_attention: true,
                    headline: format!(
                        "{open_alerts} usage budget {} need attention",
                        if open_alerts == 1 { "alert" } else { "alerts" }
                    ),
                    detail: "One or more monthly or daily usage thresholds crossed your limit.".to_string(),
                    action_prompt: "Give me a live summary of my business across CRM, schedules, and files.".to_string(),
                    target_kind: Some("usage".to_string()),
                }
            } else {
                EvaluatedHeartbeat {
                    needs_attention: false,
                    headline: "Usage budgets are within limits.".to_string(),
                    detail: "No active budget alerts.".to_string(),
                    action_prompt: String::new(),
                    target_kind: None,
                }
            }
        }
        "schedule_digest" => {
            let active_sched: i64 = conn
                .query_row(
                    "SELECT COUNT(*) FROM automations WHERE enabled = 1",
                    [],
                    |r| r.get(0),
                )
                .unwrap_or(0);
            let failed_runs: i64 = conn
                .query_row(
                    "SELECT COUNT(*) FROM automation_runs WHERE status IN ('failed', 'missed')",
                    [],
                    |r| r.get(0),
                )
                .unwrap_or(0);
            if failed_runs > 0 {
                EvaluatedHeartbeat {
                    needs_attention: true,
                    headline: format!(
                        "{failed_runs} scheduled {} need a look",
                        if failed_runs == 1 { "run" } else { "runs" }
                    ),
                    detail: format!("{active_sched} active schedules configured."),
                    action_prompt: "Give me a live summary of my business across CRM, schedules, and files.".to_string(),
                    target_kind: Some("automations".to_string()),
                }
            } else {
                EvaluatedHeartbeat {
                    needs_attention: false,
                    headline: format!("{active_sched} schedules running smoothly."),
                    detail: "No missed or failed schedule runs.".to_string(),
                    action_prompt: String::new(),
                    target_kind: None,
                }
            }
        }
        _ => {
            // morning_pulse / custom
            let pending_apps: i64 = conn
                .query_row(
                    "SELECT COUNT(*) FROM action_approvals WHERE status = 'pending'",
                    [],
                    |r| r.get(0),
                )
                .unwrap_or(0);
            let open_deals: i64 = conn
                .query_row(
                    "SELECT COUNT(*) FROM crm_deals d JOIN crm_stages s ON s.id = d.stage_id WHERE d.archived = 0 AND s.outcome = 'open'",
                    [],
                    |r| r.get(0),
                )
                .unwrap_or(0);
            let active_sched: i64 = conn
                .query_row(
                    "SELECT COUNT(*) FROM automations WHERE enabled = 1",
                    [],
                    |r| r.get(0),
                )
                .unwrap_or(0);
            if pending_apps > 0 || open_deals > 0 {
                EvaluatedHeartbeat {
                    needs_attention: true,
                    headline: format!(
                        "Morning pulse: {open_deals} open {}, {pending_apps} pending {}",
                        if open_deals == 1 { "deal" } else { "deals" },
                        if pending_apps == 1 { "approval" } else { "approvals" }
                    ),
                    detail: format!("{active_sched} active schedules tracked across your workspace."),
                    action_prompt: "Give me a live summary of my business across CRM, schedules, and files.".to_string(),
                    target_kind: Some("briefing".to_string()),
                }
            } else {
                EvaluatedHeartbeat {
                    needs_attention: false,
                    headline: "Workspace is calm.".to_string(),
                    detail: format!("{active_sched} active schedules; no pending approvals or open deals."),
                    action_prompt: String::new(),
                    target_kind: None,
                }
            }
        }
    }
}

fn execute_heartbeat_conn(
    conn: &rusqlite::Connection,
    hb: &MuseHeartbeat,
    now: i64,
) -> Result<RunMuseHeartbeatResult, String> {
    let eval = evaluate_heartbeat_conn(conn, hb);
    let next_run = if hb.enabled {
        Some(now + hb.interval_minutes * 60_000)
    } else {
        None
    };

    if !eval.needs_attention && hb.quiet_when_calm {
        // Stay completely quiet when calm — update last_status='calm' without creating noisy unread alerts.
        conn.execute(
            "UPDATE muse_heartbeats
             SET last_run_at = ?2, last_status = 'calm', last_summary = ?3, next_run_at = ?4, updated_at = ?2
             WHERE id = ?1",
            params![hb.id, now, eval.headline, next_run],
        )
        .map_err(|e| format!("Failed to update calm Heartbeat: {e}"))?;
        let updated = load_heartbeat_by_id_conn(conn, &hb.id)?
            .ok_or_else(|| "Heartbeat vanished.".to_string())?;
        return Ok(RunMuseHeartbeatResult {
            heartbeat: updated,
            run: None,
            stayed_quiet: true,
        });
    }

    let status = if eval.needs_attention {
        "attention"
    } else {
        "calm"
    };
    let unread = eval.needs_attention;
    let run_id = new_id("mhbr")?;
    conn.execute(
        "INSERT INTO muse_heartbeat_runs
         (id, heartbeat_id, heartbeat_name_snapshot, status, headline, detail, action_prompt,
          target_kind, unread, created_at, acknowledged_at)
         VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, NULL)",
        params![
            run_id,
            hb.id,
            hb.name,
            status,
            eval.headline,
            eval.detail,
            eval.action_prompt,
            eval.target_kind,
            i64::from(unread),
            now
        ],
    )
    .map_err(|e| format!("Failed to save Heartbeat alert: {e}"))?;

    conn.execute(
        "UPDATE muse_heartbeats
         SET last_run_at = ?2, last_status = ?3, last_summary = ?4, next_run_at = ?5, updated_at = ?2
         WHERE id = ?1",
        params![hb.id, now, status, eval.headline, next_run],
    )
    .map_err(|e| format!("Failed to update Heartbeat status: {e}"))?;

    let updated = load_heartbeat_by_id_conn(conn, &hb.id)?
        .ok_or_else(|| "Heartbeat vanished.".to_string())?;
    let run = MuseHeartbeatRun {
        id: run_id,
        heartbeat_id: hb.id.clone(),
        heartbeat_name: hb.name.clone(),
        status: status.to_string(),
        headline: eval.headline,
        detail: eval.detail,
        action_prompt: eval.action_prompt,
        target_kind: eval.target_kind,
        unread,
        created_at: now,
        acknowledged_at: None,
    };

    Ok(RunMuseHeartbeatResult {
        heartbeat: updated,
        run: Some(run),
        stayed_quiet: false,
    })
}

pub fn run_muse_heartbeat_now(
    db: &Database,
    heartbeat_id: &str,
) -> Result<RunMuseHeartbeatResult, String> {
    let conn = db.lock_conn()?;
    let hb = load_heartbeat_by_id_conn(&conn, heartbeat_id)?
        .ok_or_else(|| "Heartbeat not found.".to_string())?;
    let now = now_unix_ms();
    execute_heartbeat_conn(&conn, &hb, now)
}

pub fn acknowledge_muse_heartbeat_run(
    db: &Database,
    run_id: &str,
) -> Result<(), String> {
    let conn = db.lock_conn()?;
    let now = now_unix_ms();
    conn.execute(
        "UPDATE muse_heartbeat_runs
         SET unread = 0, status = CASE WHEN status = 'attention' THEN 'dismissed' ELSE status END, acknowledged_at = ?2
         WHERE id = ?1",
        params![run_id, now],
    )
    .map_err(|e| format!("Failed to dismiss Heartbeat update: {e}"))?;
    Ok(())
}

/// Called periodically from the existing `scheduler.rs` background loop.
/// Fast-paths immediately when no Heartbeats are enabled & due.
pub fn run_due_muse_heartbeats(db: &Database, now_ms: i64) -> Result<bool, String> {
    let conn = db.lock_conn()?;
    let mut stmt = conn
        .prepare(
            "SELECT id, name, kind, description, interval_minutes, quiet_when_calm, enabled,
                    last_run_at, last_status, last_summary, next_run_at, created_at, updated_at
             FROM muse_heartbeats
             WHERE enabled = 1 AND next_run_at IS NOT NULL AND next_run_at <= ?1
             ORDER BY next_run_at ASC
             LIMIT 10",
        )
        .map_err(|e| format!("Failed to check due Heartbeats: {e}"))?;
    let due = stmt
        .query_map(params![now_ms], read_heartbeat_row)
        .map_err(|e| e.to_string())?
        .collect::<Result<Vec<_>, _>>()
        .map_err(|e| e.to_string())?;
    if due.is_empty() {
        return Ok(false);
    }
    let mut emitted_any = false;
    for hb in due {
        let res = execute_heartbeat_conn(&conn, &hb, now_ms)?;
        if res.run.is_some() {
            emitted_any = true;
        }
    }
    Ok(emitted_any)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn mu02_spaces_declarative_hydration_checklist_and_quiet_vs_attention_heartbeats() {
        let db = Database::open_in_memory().unwrap();
        let now = now_unix_ms();

        // 1. Fresh DB starts with zero Spaces and zero Heartbeats (quiet, opt-in)
        assert!(list_muse_spaces(&db).unwrap().is_empty());
        assert!(list_muse_heartbeats(&db).unwrap().is_empty());

        // 2. Seed a live CRM deal so declarative Space hydrates real data
        {
            let conn = db.lock_conn().unwrap();
            conn.execute(
                "INSERT INTO crm_stages (id, name, normalized_name, sort_order, default_probability, outcome, is_default, created_at, updated_at)
                 VALUES ('stg-mu02', 'Proposal', 'proposal', 1, 60, 'open', 1, ?1, ?1)",
                params![now],
            )
            .unwrap();
            conn.execute(
                "INSERT INTO crm_deals (id, title, normalized_title, stage_id, amount_minor, currency, stage_position, archived, created_at, updated_at)
                 VALUES ('deal-mu02', 'Apex Cloud Expansion', 'apex cloud expansion', 'stg-mu02', 2400000, 'USD', 0, 0, ?1, ?1)",
                params![now],
            )
            .unwrap();
        }

        // 3. Build a Space from plain English & verify declarative widgets hydrate live deal
        let space = create_muse_space_from_prompt(
            &db,
            "Build a sales pipeline and approvals tracker",
        )
        .unwrap();
        assert!(space.pinned);
        assert_eq!(space.template_kind, "pipeline");
        let deals_widget = space
            .widgets
            .iter()
            .find(|w| w.widget_kind == "crm_deals")
            .expect("crm_deals widget");
        assert_eq!(deals_widget.items.len(), 1);
        assert_eq!(deals_widget.items[0].title, "Apex Cloud Expansion");
        assert_eq!(deals_widget.items[0].badge, "$24,000");

        // 4. Toggle interactive checklist item & verify persistence
        let checklist_widget = space
            .widgets
            .iter()
            .find(|w| w.widget_kind == "checklist")
            .expect("checklist widget");
        let first_item_id = checklist_widget.items[0].id.clone();
        assert_eq!(checklist_widget.items[0].done, Some(false));
        let toggled = toggle_muse_checklist_item(&db, &checklist_widget.id, &first_item_id).unwrap();
        let reloaded_chk = toggled
            .widgets
            .iter()
            .find(|w| w.id == checklist_widget.id)
            .unwrap();
        assert_eq!(reloaded_chk.items[0].done, Some(true));

        // 5. Toggle Space pin & verify reload
        let unpinned = toggle_muse_space_pin(&db, &space.id).unwrap();
        assert!(!unpinned.pinned);

        // 6. Heartbeat quiet_when_calm: Approval nudge with 0 pending approvals stays silent!
        let hb_appr = save_muse_heartbeat(
            &db,
            SaveMuseHeartbeatInput {
                id: None,
                name: "Approval Nudge".to_string(),
                kind: "approval_nudge".to_string(),
                description: Some("Ping only when an action needs approval.".to_string()),
                interval_minutes: Some(30),
                quiet_when_calm: Some(true),
                enabled: Some(true),
            },
        )
        .unwrap();
        let calm_res = run_muse_heartbeat_now(&db, &hb_appr.id).unwrap();
        assert!(calm_res.stayed_quiet);
        assert!(calm_res.run.is_none());
        assert_eq!(calm_res.heartbeat.last_status, "calm");
        assert!(get_muse_heartbeat_runs(&db, 10).unwrap().is_empty());

        // 7. Heartbeat attention: Sales pipeline watch sees the open $24,000 deal -> creates unread alert!
        let hb_deals = save_muse_heartbeat(
            &db,
            SaveMuseHeartbeatInput {
                id: None,
                name: "Pipeline Watch".to_string(),
                kind: "stale_deals".to_string(),
                description: None,
                interval_minutes: Some(60),
                quiet_when_calm: Some(true),
                enabled: Some(true),
            },
        )
        .unwrap();
        let alert_res = run_muse_heartbeat_now(&db, &hb_deals.id).unwrap();
        assert!(!alert_res.stayed_quiet);
        let run = alert_res.run.expect("attention run");
        assert_eq!(run.status, "attention");
        assert!(run.unread);
        assert!(run.headline.contains("$24,000"));

        // 8. Dismiss / acknowledge clears unread status cleanly
        acknowledge_muse_heartbeat_run(&db, &run.id).unwrap();
        let conn = db.lock_conn().unwrap();
        assert!(list_unread_heartbeat_runs_conn(&conn, 10).unwrap().is_empty());
        drop(conn);

        // 9. Due background ticker executes only due enabled Heartbeats
        {
            let conn = db.lock_conn().unwrap();
            conn.execute(
                "UPDATE muse_heartbeats SET next_run_at = ?2 WHERE id = ?1",
                params![hb_deals.id, now - 5_000],
            )
            .unwrap();
        }
        assert!(run_due_muse_heartbeats(&db, now).unwrap());
    }
}
