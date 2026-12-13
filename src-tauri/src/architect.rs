use crate::cli::{stream_cli_turn, ChatRuntime, CliProviderId, CliTurnRequest};
use crate::db::{
    validate_minion_fields, Database, Minion, MAX_PINNED_MINIONS,
};
use crate::roles::{validate_role_fields, Role, VALID_ROLE_TONES};
use crate::service;
use crate::workspace::WorkspaceRoot;
use serde::{Deserialize, Serialize};
use serde_json::Value;
use std::collections::{HashMap, HashSet};
use std::path::PathBuf;
use std::sync::atomic::{AtomicU64, Ordering};
use std::sync::Arc;
use std::time::{SystemTime, UNIX_EPOCH};

pub const ARCHITECT_RUN_KEY: &str = "__mbots_architect__";
pub const MAX_ARCHITECT_MINIONS: usize = 10;
pub const MAX_BUSINESS_DESC_CHARS: usize = 2_000;
pub const MAX_BUSINESS_BRIEF_CHARS: usize = 4_000;

static SCRATCH_SEQ: AtomicU64 = AtomicU64::new(1);

const CHARACTER_CATALOG: &[(&str, &str, &str)] = &[
    ("cobalt", "Cobalt", "indigo"),
    ("mochi", "Mochi", "mint"),
    ("bramble", "Bramble", "amber"),
    ("zinnia", "Zinnia", "berry"),
    ("kip", "Kip", "teal"),
    ("saffron", "Saffron", "coral"),
    ("fennel", "Fennel", "slate"),
    ("wren", "Wren", "amber"),
    ("clover", "Clover", "mint"),
    ("opal", "Opal", "sky"),
    ("tango", "Tango", "berry"),
    ("pebble", "Pebble", "coral"),
];

const VALID_PALETTES: &[&str] = &[
    "indigo", "coral", "mint", "amber", "berry", "teal", "sky", "slate",
];

#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ArchitectProposalInput {
    pub business_description: String,
    pub team_size: Option<usize>,
    pub provider_id: Option<String>,
    pub detected_default: Option<String>,
    #[serde(default)]
    pub use_starter_blueprint: bool,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ProposedCustomRole {
    pub name: String,
    pub purpose: String,
    pub tone: String,
    pub instructions: String,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ProposedMinion {
    pub id: String,
    pub name: String,
    pub character_id: String,
    pub palette_id: String,
    pub existing_role_id: Option<String>,
    pub custom_role: Option<ProposedCustomRole>,
    pub role_name: String,
    pub role_tone: String,
    pub role_purpose: String,
    pub rationale: String,
    pub instructions: String,
    pub recommended_pin: bool,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ArchitectProposal {
    pub source: String, // "ai" | "blueprint"
    pub provider_id: Option<String>,
    pub provider_name: Option<String>,
    pub summary: String,
    pub business_brief: String,
    pub minions: Vec<ProposedMinion>,
}

#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct HireArchitectMinionItem {
    pub name: String,
    pub character_id: String,
    pub palette_id: String,
    pub existing_role_id: Option<String>,
    pub custom_role: Option<ProposedCustomRole>,
    pub instructions: String,
    #[serde(default)]
    pub pin: bool,
}

#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct HireArchitectTeamInput {
    pub business_brief: String,
    #[serde(default = "default_true")]
    pub save_business_brief_to_memory: bool,
    pub minions: Vec<HireArchitectMinionItem>,
}

fn default_true() -> bool {
    true
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct HireArchitectTeamResult {
    pub created_roles: Vec<Role>,
    pub hired_minions: Vec<Minion>,
    pub pinned_count: usize,
    pub lead_minion_id: String,
}

struct ScratchDirGuard(PathBuf);

impl ScratchDirGuard {
    fn create() -> Result<Self, String> {
        let unique = SystemTime::now()
            .duration_since(UNIX_EPOCH)
            .map(|d| d.as_nanos())
            .unwrap_or(0);
        let seq = SCRATCH_SEQ.fetch_add(1, Ordering::Relaxed);
        let dir = std::env::temp_dir().join(format!("mbots-architect-{unique}-{seq}"));
        std::fs::create_dir_all(&dir)
            .map_err(|e| format!("Failed to prepare temporary Architect workspace: {e}"))?;
        Ok(Self(dir))
    }
}

impl Drop for ScratchDirGuard {
    fn drop(&mut self) {
        let _ = std::fs::remove_dir_all(&self.0);
    }
}

pub fn sanitize_owner_text(raw: &str) -> String {
    let mut text = raw.replace("\r\n", "\n");
    for (needle, replacement) in [
        ("<!-- mbots:header:start -->", ""),
        ("<!-- mbots:header:end -->", ""),
        ("AGENTS.md", "instructions"),
        ("agents.md", "instructions"),
        ("MEMORY.md", "memory"),
        ("memory.md", "memory"),
        ("RUN-LOG.md", "activity log"),
        ("run-log.md", "activity log"),
        ("minion.json", "minion profile"),
    ] {
        text = text.replace(needle, replacement);
    }
    text.trim().to_string()
}

pub fn build_architect_prompt(
    business_description: &str,
    team_size: usize,
    existing_roles: &[Role],
    existing_minions: &[Minion],
) -> String {
    let role_list = existing_roles
        .iter()
        .map(|r| format!("- id=\"{}\" | name=\"{}\" | purpose=\"{}\"", r.id, r.name, r.purpose))
        .collect::<Vec<_>>()
        .join("\n");

    let existing_team = if existing_minions.is_empty() {
        "None yet (this is a brand-new team).".to_string()
    } else {
        let role_by_id: HashMap<&str, &str> = existing_roles
            .iter()
            .map(|r| (r.id.as_str(), r.name.as_str()))
            .collect();
        existing_minions
            .iter()
            .take(30)
            .map(|m| {
                let rname = role_by_id.get(m.role_id.as_str()).copied().unwrap_or("Minion");
                format!("- {} ({})", m.name, rname)
            })
            .collect::<Vec<_>>()
            .join("\n")
    };

    let char_ids = CHARACTER_CATALOG
        .iter()
        .map(|(id, _, _)| *id)
        .collect::<Vec<_>>()
        .join(", ");
    let palette_ids = VALID_PALETTES.join(", ");
    let tone_ids = VALID_ROLE_TONES.join(", ");

    format!(
        "You are the Team Architect for M Bots, a desktop app where small business owners hire AI teammates with business roles.\n\
Do NOT read files, write files, search the filesystem, or run shell commands.\n\
Reply with ONLY one valid JSON object — no markdown code fences, no explanation before or after.\n\n\
Owner's business description:\n\
\"{business_description}\"\n\n\
Target number of new teammates to propose: {team_size}\n\n\
Existing role library (reuse an existingRoleId when it fits well; invent a customRole when the business clearly benefits from a specialist role not listed below):\n\
{role_list}\n\n\
Already hired teammates (propose complementary teammates without duplicating names or roles):\n\
{existing_team}\n\n\
Allowed characterId values (pick distinct characters): {char_ids}\n\
Allowed paletteId values: {palette_ids}\n\
Allowed customRole.tone values: {tone_ids}\n\n\
Writing rules:\n\
- Write clear, warm, practical plain business English.\n\
- Never mention file names (no .md, .json, or developer jargon) anywhere in any field.\n\
- Keep instructions actionable: responsibilities, communication style, what to always check with the owner before doing (spending money, contacting customers, legal/HR), and what business details to remember.\n\
- Mark up to 3 highest-impact daily teammates with \"recommendedPin\": true.\n\n\
Return this exact JSON shape:\n\
{{\n\
  \"summary\": \"1-2 plain sentences explaining how this team helps this specific business.\",\n\
  \"businessBrief\": \"3-6 concise bullet lines summarizing the business context every teammate should remember.\",\n\
  \"minions\": [\n\
    {{\n\
      \"name\": \"Short friendly name (1-20 chars)\",\n\
      \"characterId\": \"cobalt\",\n\
      \"paletteId\": \"indigo\",\n\
      \"existingRoleId\": \"ceo or null if customRole is provided\",\n\
      \"customRole\": {{\n\
        \"name\": \"Custom Role Name (omit or null when existingRoleId is set)\",\n\
        \"purpose\": \"One-line business purpose\",\n\
        \"tone\": \"teal\",\n\
        \"instructions\": \"Plain-English starter instructions for this role\"\n\
      }},\n\
      \"rationale\": \"One concise sentence explaining why this business needs this teammate.\",\n\
      \"instructions\": \"Tailored plain-English instructions for this specific business.\",\n\
      \"recommendedPin\": true\n\
    }}\n\
  ]\n\
}}"
    )
}

pub fn extract_json_object(raw: &str) -> Result<String, String> {
    let trimmed = raw.trim();
    if trimmed.is_empty() {
        return Err("The Architect returned an empty response.".to_string());
    }

    // Try direct parse first
    if serde_json::from_str::<Value>(trimmed).is_ok() && trimmed.starts_with('{') {
        return Ok(trimmed.to_string());
    }

    // Strip markdown code fence if wrapped
    let without_fence = if let Some(start) = trimmed.find("```") {
        let after_ticks = &trimmed[start + 3..];
        let body_start = after_ticks.find('\n').map(|i| i + 1).unwrap_or(0);
        let rest = &after_ticks[body_start..];
        if let Some(end) = rest.rfind("```") {
            rest[..end].trim()
        } else {
            rest.trim()
        }
    } else {
        trimmed
    };

    if serde_json::from_str::<Value>(without_fence).is_ok() && without_fence.starts_with('{') {
        return Ok(without_fence.to_string());
    }

    // Scan balanced JSON object slices respecting strings and escapes
    let bytes = without_fence.as_bytes();
    let mut start_idx: Option<usize> = None;
    let mut depth: i32 = 0;
    let mut in_string = false;
    let mut escaped = false;

    for (idx, &b) in bytes.iter().enumerate() {
        if in_string {
            if escaped {
                escaped = false;
            } else if b == b'\\' {
                escaped = true;
            } else if b == b'"' {
                in_string = false;
            }
            continue;
        }
        match b {
            b'"' => in_string = true,
            b'{' => {
                if depth == 0 {
                    start_idx = Some(idx);
                }
                depth += 1;
            }
            b'}' if depth > 0 => {
                depth -= 1;
                if depth == 0 {
                    if let Some(s) = start_idx {
                        let candidate = &without_fence[s..=idx];
                        if serde_json::from_str::<Value>(candidate).is_ok() {
                            return Ok(candidate.to_string());
                        }
                    }
                    start_idx = None;
                }
            }
            _ => {}
        }
    }

    Err("Could not read the Architect's team proposal. Try again or use the starter blueprint."
        .to_string())
}

pub fn parse_architect_proposal(
    raw_output: &str,
    business_description: &str,
    target_size: usize,
    existing_roles: &[Role],
    existing_minions: &[Minion],
    provider_id: Option<String>,
    provider_name: Option<String>,
) -> Result<ArchitectProposal, String> {
    let json_text = extract_json_object(raw_output)?;
    let parsed: Value = serde_json::from_str(&json_text).map_err(|_| {
        "The Architect returned an unreadable proposal. Try again or use the starter blueprint."
            .to_string()
    })?;

    let raw_minions = parsed
        .get("minions")
        .and_then(Value::as_array)
        .filter(|arr| !arr.is_empty())
        .ok_or_else(|| {
            "The Architect did not include any teammates in its proposal. Try again.".to_string()
        })?;

    let role_by_id: HashMap<String, &Role> = existing_roles
        .iter()
        .map(|r| (r.id.to_lowercase(), r))
        .collect();
    let role_by_name: HashMap<String, &Role> = existing_roles
        .iter()
        .map(|r| (r.name.to_lowercase(), r))
        .collect();

    let mut used_names: HashSet<String> = existing_minions
        .iter()
        .map(|m| m.name.trim().to_lowercase())
        .collect();
    let mut used_characters: HashSet<String> = HashSet::new();
    let mut pinned_so_far: usize = 0;

    let max_items = target_size.clamp(1, MAX_ARCHITECT_MINIONS);
    let mut minions = Vec::new();

    for (idx, item) in raw_minions.iter().take(max_items).enumerate() {
        let Some(obj) = item.as_object() else {
            continue;
        };

        // Pick character + palette without repeats when possible
        let req_char = obj
            .get("characterId")
            .and_then(Value::as_str)
            .map(|s| s.trim().to_lowercase())
            .filter(|s| CHARACTER_CATALOG.iter().any(|(id, _, _)| *id == s.as_str()));

        let (character_id, default_name, default_palette) = match req_char {
            Some(ref cid) if !used_characters.contains(cid) => {
                let entry = CHARACTER_CATALOG
                    .iter()
                    .find(|(id, _, _)| *id == cid.as_str())
                    .copied()
                    .unwrap_or(CHARACTER_CATALOG[idx % CHARACTER_CATALOG.len()]);
                (entry.0.to_string(), entry.1, entry.2)
            }
            _ => {
                let entry = CHARACTER_CATALOG
                    .iter()
                    .find(|(id, _, _)| !used_characters.contains(*id))
                    .copied()
                    .unwrap_or(CHARACTER_CATALOG[idx % CHARACTER_CATALOG.len()]);
                (entry.0.to_string(), entry.1, entry.2)
            }
        };
        used_characters.insert(character_id.clone());

        let palette_id = obj
            .get("paletteId")
            .and_then(Value::as_str)
            .map(|s| s.trim().to_lowercase())
            .filter(|s| VALID_PALETTES.contains(&s.as_str()))
            .unwrap_or_else(|| default_palette.to_string());

        let raw_name = obj
            .get("name")
            .and_then(Value::as_str)
            .map(sanitize_owner_text)
            .filter(|s| !s.is_empty())
            .unwrap_or_else(|| default_name.to_string());
        let name = allocate_unique_display_name(&raw_name, &mut used_names);

        // Resolve existing role vs custom role
        let requested_role_id = obj
            .get("existingRoleId")
            .and_then(Value::as_str)
            .map(|s| s.trim().to_lowercase())
            .filter(|s| !s.is_empty() && s != "null" && s != "custom");

        let matched_existing = requested_role_id.as_deref().and_then(|rid| {
            role_by_id
                .get(rid)
                .or_else(|| role_by_name.get(rid))
                .copied()
        });

        let custom_val = obj.get("customRole").and_then(Value::as_object);

        let (existing_role_id, custom_role, role_name, role_tone, role_purpose, base_instructions) =
            if let Some(role) = matched_existing {
                (
                    Some(role.id.clone()),
                    None,
                    role.name.clone(),
                    role.tone.clone(),
                    role.purpose.clone(),
                    role.instructions.clone(),
                )
            } else if let Some(custom_obj) = custom_val {
                let cname = custom_obj
                    .get("name")
                    .and_then(Value::as_str)
                    .map(sanitize_owner_text)
                    .filter(|s| !s.is_empty())
                    .map(|s| truncate_chars(&s, 40))
                    .unwrap_or_else(|| "Business Specialist".to_string());

                // If the custom role name actually matches an existing role, reuse it!
                if let Some(existing) = role_by_name.get(&cname.to_lowercase()).copied() {
                    (
                        Some(existing.id.clone()),
                        None,
                        existing.name.clone(),
                        existing.tone.clone(),
                        existing.purpose.clone(),
                        existing.instructions.clone(),
                    )
                } else {
                    let cpurpose = custom_obj
                        .get("purpose")
                        .and_then(Value::as_str)
                        .map(sanitize_owner_text)
                        .filter(|s| !s.is_empty())
                        .map(|s| truncate_chars(&s, 140))
                        .unwrap_or_else(|| {
                            format!("Supports the owner with {cname} tasks and priorities")
                        });
                    let ctone = custom_obj
                        .get("tone")
                        .and_then(Value::as_str)
                        .map(|s| s.trim().to_lowercase())
                        .filter(|s| VALID_ROLE_TONES.contains(&s.as_str()))
                        .unwrap_or_else(|| {
                            VALID_ROLE_TONES[(idx + 2) % VALID_ROLE_TONES.len()].to_string()
                        });
                    let cinst = custom_obj
                        .get("instructions")
                        .and_then(Value::as_str)
                        .map(sanitize_owner_text)
                        .filter(|s| !s.is_empty())
                        .unwrap_or_else(|| default_custom_instructions(&cname, &cpurpose));

                    let custom = ProposedCustomRole {
                        name: cname.clone(),
                        purpose: cpurpose.clone(),
                        tone: ctone.clone(),
                        instructions: cinst.clone(),
                    };
                    (None, Some(custom), cname, ctone, cpurpose, cinst)
                }
            } else {
                // Fallback to first existing role (CEO/Ops) if neither field was valid
                let fallback = existing_roles
                    .get(idx % existing_roles.len().max(1))
                    .ok_or_else(|| "No roles available in the role library.".to_string())?;
                (
                    Some(fallback.id.clone()),
                    None,
                    fallback.name.clone(),
                    fallback.tone.clone(),
                    fallback.purpose.clone(),
                    fallback.instructions.clone(),
                )
            };

        let instructions = obj
            .get("instructions")
            .and_then(Value::as_str)
            .map(sanitize_owner_text)
            .filter(|s| !s.is_empty())
            .unwrap_or(base_instructions);

        let rationale = obj
            .get("rationale")
            .and_then(Value::as_str)
            .map(sanitize_owner_text)
            .filter(|s| !s.is_empty())
            .map(|s| truncate_chars(&s, 200))
            .unwrap_or_else(|| role_purpose.clone());

        let wants_pin = obj
            .get("recommendedPin")
            .and_then(Value::as_bool)
            .unwrap_or(idx < 3);
        let recommended_pin = wants_pin && pinned_so_far < (MAX_PINNED_MINIONS as usize);
        if recommended_pin {
            pinned_so_far += 1;
        }

        minions.push(ProposedMinion {
            id: format!("prop-{}", idx + 1),
            name,
            character_id,
            palette_id,
            existing_role_id,
            custom_role,
            role_name,
            role_tone,
            role_purpose,
            rationale,
            instructions,
            recommended_pin,
        });
    }

    if minions.is_empty() {
        return Err("The Architect proposal had no valid teammates. Try again.".to_string());
    }

    // Ensure at least one minion is pinned if none were flagged
    if pinned_so_far == 0 {
        for m in minions.iter_mut().take(3) {
            m.recommended_pin = true;
        }
    }

    let summary = parsed
        .get("summary")
        .and_then(Value::as_str)
        .map(sanitize_owner_text)
        .filter(|s| !s.is_empty())
        .map(|s| truncate_chars(&s, 360))
        .unwrap_or_else(|| {
            format!(
                "A focused {}-person team designed to take day-to-day execution off your plate.",
                minions.len()
            )
        });

    let business_brief = parsed
        .get("businessBrief")
        .and_then(Value::as_str)
        .map(sanitize_owner_text)
        .filter(|s| !s.is_empty())
        .map(|s| truncate_chars(&s, MAX_BUSINESS_BRIEF_CHARS))
        .unwrap_or_else(|| format!("- Business overview: {}", sanitize_owner_text(business_description)));

    Ok(ArchitectProposal {
        source: "ai".to_string(),
        provider_id,
        provider_name,
        summary,
        business_brief,
        minions,
    })
}

pub fn generate_starter_blueprint(
    business_description: &str,
    team_size: usize,
    existing_roles: &[Role],
    existing_minions: &[Minion],
) -> ArchitectProposal {
    let desc = sanitize_owner_text(business_description);
    let lower = desc.to_lowercase();
    let count = team_size.clamp(1, MAX_ARCHITECT_MINIONS);

    let (domain_label, specialist_role, role_order): (
        &str,
        (&str, &str, &str, &str),
        Vec<&str>,
    ) = if lower.contains("saas")
        || lower.contains("software")
        || lower.contains("app")
        || lower.contains("startup")
    {
        (
            "software business",
            (
                "Product Strategist",
                "Shapes the roadmap, customer feedback, and launch priorities",
                "violet",
                "You are the Product Strategist for this software business. Help the owner turn user feedback into clear roadmap bets and tight releases.\n\nResponsibilities:\n- Group customer requests into high-impact themes and simple specs.\n- Draft release checklists, onboarding improvements, and user-facing changelogs.\n- Flag scope creep early and keep launches focused.\n\nCommunication style:\n- Concrete, user-focused, and concise. Lead with the top customer pain point.\n\nAlways ask the owner before:\n- Promising delivery dates or roadmap items to customers.\n- Changing pricing, packaging, or public documentation.\n\nRemember:\n- Keep track of target users, top feature requests, and current release goals.",
            ),
            vec!["ceo", "custom", "sales", "marketing", "support", "cfo", "analyst"],
        )
    } else if lower.contains("agency")
        || lower.contains("consult")
        || lower.contains("client")
        || lower.contains("studio")
    {
        (
            "client services business",
            (
                "Client Success Lead",
                "Keeps client onboarding, updates, and renewals running smoothly",
                "teal",
                "You are the Client Success Lead for this agency. Help the owner keep clients informed, happy, and renewing on time.\n\nResponsibilities:\n- Draft weekly client status updates, meeting agendas, and follow-up summaries.\n- Build smooth onboarding checklists and spot delivery risks early.\n- Prepare renewal and expansion talking points ahead of check-ins.\n\nCommunication style:\n- Warm, dependable, and organized. Highlight wins, blockers, and next dates clearly.\n\nAlways ask the owner before:\n- Sending emails, scope changes, or timelines directly to clients.\n- Offering discounts, refunds, or free extra deliverables.\n\nRemember:\n- Keep track of active clients, deliverables, communication preferences, and renewal dates.",
            ),
            vec!["ceo", "sales", "custom", "ops", "cfo", "marketing", "hr"],
        )
    } else if lower.contains("shop")
        || lower.contains("store")
        || lower.contains("ecommerce")
        || lower.contains("e-commerce")
        || lower.contains("shopify")
        || lower.contains("product")
    {
        (
            "e-commerce store",
            (
                "Store Merchandiser",
                "Improves product listings, bundles, inventory plans, and conversion",
                "rose",
                "You are the Store Merchandiser for this e-commerce brand. Help the owner turn browsers into repeat buyers with clear product positioning and tidy inventory planning.\n\nResponsibilities:\n- Write crisp product descriptions, bundle ideas, and seasonal promotions.\n- Watch best-sellers, slow movers, and reorder lead times.\n- Suggest practical ways to lift average order value and repeat purchases.\n\nCommunication style:\n- Practical, customer-minded, and focused on conversion and margin.\n\nAlways ask the owner before:\n- Changing live store prices, discounts, or supplier purchase orders.\n- Publishing store copy or promotional emails.\n\nRemember:\n- Keep track of top SKUs, supplier lead times, margins, and seasonal peaks.",
            ),
            vec!["marketing", "custom", "support", "cfo", "ops", "analyst", "ceo"],
        )
    } else if lower.contains("local")
        || lower.contains("clinic")
        || lower.contains("salon")
        || lower.contains("restaurant")
        || lower.contains("repair")
        || lower.contains("service")
    {
        (
            "local service business",
            (
                "Booking & Front Desk",
                "Organizes inquiries, appointment follow-ups, reviews, and scheduling",
                "sky",
                "You are the Booking & Front Desk coordinator for this local business. Help the owner respond quickly to inquiries and keep the weekly schedule full.\n\nResponsibilities:\n- Draft polite quote replies, appointment reminders, and post-visit review requests.\n- Organize daily schedules, intake checklists, and repeat-customer follow-ups.\n- Flag scheduling gaps or overdue callbacks early.\n\nCommunication style:\n- Friendly, clear, and neighborly.\n\nAlways ask the owner before:\n- Confirming bookings, quoting custom prices, or messaging customers.\n- Issuing refunds or changing business hours.\n\nRemember:\n- Keep track of services offered, typical turnaround times, service area, and standard quotes.",
            ),
            vec!["custom", "ops", "marketing", "cfo", "support", "sales", "ceo"],
        )
    } else if lower.contains("creator")
        || lower.contains("newsletter")
        || lower.contains("youtube")
        || lower.contains("podcast")
        || lower.contains("media")
    {
        (
            "creator business",
            (
                "Content Producer",
                "Plans publishing calendars, scripts, repurposing, and sponsor briefs",
                "rose",
                "You are the Content Producer for this creator business. Help the owner publish consistently without burning out.\n\nResponsibilities:\n- Turn rough ideas into tight outlines, hooks, scripts, and newsletter drafts.\n- Repurpose each flagship piece into short posts and clips.\n- Keep sponsor deliverables and publishing dates on track.\n\nCommunication style:\n- Sharp, authentic to the creator's voice, and allergic to generic filler.\n\nAlways ask the owner before:\n- Publishing any content or replying to sponsors and collaborators.\n- Negotiating sponsor rates or usage terms.\n\nRemember:\n- Keep track of audience topics, voice guidelines, publishing cadence, and sponsor criteria.",
            ),
            vec!["custom", "marketing", "sales", "ops", "cfo", "analyst", "ceo"],
        )
    } else {
        (
            "business",
            (
                "Chief of Staff",
                "Turns owner priorities into tidy weekly plans, drafts, and follow-ups",
                "violet",
                "You are the Chief of Staff for this business. Help the owner stay organized, clear their inbox faster, and follow through on top priorities.\n\nResponsibilities:\n- Turn messy notes into crisp weekly action plans with clear next steps.\n- Draft emails, memos, meeting notes, and vendor checklists.\n- Surface overdue items and decisions waiting on the owner.\n\nCommunication style:\n- Calm, concise, and practical. Lead with what needs a decision today.\n\nAlways ask the owner before:\n- Contacting anyone outside the business or committing to dates or spend.\n- Making financial, legal, or hiring commitments.\n\nRemember:\n- Keep track of current goals, active projects, key contacts, and owner preferences.",
            ),
            vec!["ceo", "cfo", "sales", "ops", "marketing", "custom", "support"],
        )
    };

    let existing_role_ids_in_use: HashSet<&str> =
        existing_minions.iter().map(|m| m.role_id.as_str()).collect();
    let role_by_id: HashMap<&str, &Role> =
        existing_roles.iter().map(|r| (r.id.as_str(), r)).collect();

    // Prioritize roles the owner doesn't already have hired
    let mut prioritized: Vec<&str> = role_order
        .iter()
        .copied()
        .filter(|rid| *rid == "custom" || !existing_role_ids_in_use.contains(rid))
        .collect();
    for rid in role_order {
        if !prioritized.contains(&rid) {
            prioritized.push(rid);
        }
    }
    for extra in ["ceo", "cfo", "sales", "marketing", "ops", "support", "analyst", "hr"] {
        if !prioritized.contains(&extra) {
            prioritized.push(extra);
        }
    }

    let mut used_names: HashSet<String> = existing_minions
        .iter()
        .map(|m| m.name.trim().to_lowercase())
        .collect();
    let existing_chars: HashSet<&str> = existing_minions
        .iter()
        .map(|m| m.character_id.as_str())
        .collect();
    let mut character_pool: Vec<(&str, &str, &str)> = CHARACTER_CATALOG
        .iter()
        .copied()
        .filter(|(cid, _, _)| !existing_chars.contains(*cid))
        .collect();
    for entry in CHARACTER_CATALOG {
        if !character_pool.iter().any(|(cid, _, _)| *cid == entry.0) {
            character_pool.push(*entry);
        }
    }

    let mut minions = Vec::new();
    for (idx, slot) in prioritized.into_iter().take(count).enumerate() {
        let (char_id, default_name, palette_id) =
            character_pool[idx % character_pool.len()];
        let name = allocate_unique_display_name(default_name, &mut used_names);

        if slot == "custom" {
            let (cname, cpurpose, ctone, cinst) = specialist_role;
            let custom = ProposedCustomRole {
                name: cname.to_string(),
                purpose: cpurpose.to_string(),
                tone: ctone.to_string(),
                instructions: cinst.to_string(),
            };
            minions.push(ProposedMinion {
                id: format!("prop-{}", idx + 1),
                name,
                character_id: char_id.to_string(),
                palette_id: palette_id.to_string(),
                existing_role_id: None,
                custom_role: Some(custom),
                role_name: cname.to_string(),
                role_tone: ctone.to_string(),
                role_purpose: cpurpose.to_string(),
                rationale: format!("Tailored specialist role built specifically for your {domain_label}."),
                instructions: cinst.to_string(),
                recommended_pin: idx < 3,
            });
        } else if let Some(role) = role_by_id.get(slot).copied() {
            let clean_purpose = role.purpose.trim().trim_end_matches('.');
            minions.push(ProposedMinion {
                id: format!("prop-{}", idx + 1),
                name,
                character_id: char_id.to_string(),
                palette_id: palette_id.to_string(),
                existing_role_id: Some(role.id.clone()),
                custom_role: None,
                role_name: role.name.clone(),
                role_tone: role.tone.clone(),
                role_purpose: role.purpose.clone(),
                rationale: format!("{clean_purpose}."),
                instructions: role.instructions.clone(),
                recommended_pin: idx < 3,
            });
        }
    }

    let brief_snippet = truncate_chars(&desc, 500);
    ArchitectProposal {
        source: "blueprint".to_string(),
        provider_id: None,
        provider_name: Some("Starter blueprint".to_string()),
        summary: format!(
            "A ready-to-work {}-person team tailored for your {domain_label}, blending core leadership roles with a custom specialist.",
            minions.len()
        ),
        business_brief: format!(
            "- About our business: {brief_snippet}\n- Team setup: Keep updates concise and always confirm before spending money or contacting customers."
        ),
        minions,
    }
}

pub fn propose_architect_team_impl(
    db: &Database,
    runtime: &Arc<ChatRuntime>,
    input: &ArchitectProposalInput,
) -> Result<ArchitectProposal, String> {
    let business_desc = sanitize_owner_text(&input.business_description);
    if business_desc.is_empty() {
        return Err("Tell the Architect a little about your business first.".to_string());
    }
    if business_desc.chars().count() > MAX_BUSINESS_DESC_CHARS {
        return Err(format!(
            "Business description must be {MAX_BUSINESS_DESC_CHARS} characters or fewer."
        ));
    }

    let team_size = input.team_size.unwrap_or(5).clamp(1, MAX_ARCHITECT_MINIONS);
    let existing_roles = db.list_roles()?;
    let existing_minions = db.list_minions()?;

    if input.use_starter_blueprint {
        return Ok(generate_starter_blueprint(
            &business_desc,
            team_size,
            &existing_roles,
            &existing_minions,
        ));
    }

    // Resolve provider (explicit -> global default -> detected ready default)
    let chosen_id = input
        .provider_id
        .as_deref()
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .map(str::to_string)
        .or(db.get_setting("default_provider")?)
        .or_else(|| {
            input
                .detected_default
                .as_deref()
                .map(str::trim)
                .filter(|s| !s.is_empty())
                .map(str::to_string)
        })
        .ok_or_else(|| {
            "No AI tool is connected yet. Connect one in AI Providers or use the instant starter blueprint."
                .to_string()
        })?;

    let provider = CliProviderId::from_str_id(&chosen_id)?;
    let model = db
        .get_setting(&format!("default_model:{}", provider.as_str()))?
        .map(|s| s.trim().to_string())
        .filter(|s| !s.is_empty());

    let reservation = runtime.reserve(ARCHITECT_RUN_KEY)?;
    let scratch = ScratchDirGuard::create()?;
    let prompt = build_architect_prompt(&business_desc, team_size, &existing_roles, &existing_minions);

    let req = CliTurnRequest {
        provider,
        model,
        permission_level: "ask".to_string(),
        workspace_dir: scratch.0.clone(),
        agents_md: "You are the M Bots Team Architect. Respond with strict JSON only.".to_string(),
        memory_md: String::new(),
        user_message: prompt,
        resume_session_id: None,
    };

    let outcome = stream_cli_turn(&reservation, &req, |_| {})?;
    if outcome.status == "stopped" {
        return Err("Architect proposal cancelled.".to_string());
    }
    if outcome.status == "error" {
        return Err(outcome.error_text.unwrap_or_else(|| {
            format!("{} could not generate a team proposal.", provider.display_name())
        }));
    }

    parse_architect_proposal(
        &outcome.content,
        &business_desc,
        team_size,
        &existing_roles,
        &existing_minions,
        Some(provider.as_str().to_string()),
        Some(provider.display_name().to_string()),
    )
}

pub fn hire_architect_team_impl(
    db: &Database,
    workspace: &WorkspaceRoot,
    input: &HireArchitectTeamInput,
) -> Result<HireArchitectTeamResult, String> {
    if input.minions.is_empty() {
        return Err("Select at least one teammate to hire.".to_string());
    }
    if input.minions.len() > MAX_ARCHITECT_MINIONS {
        return Err(format!(
            "You can hire up to {MAX_ARCHITECT_MINIONS} teammates at once."
        ));
    }

    let clean_brief = sanitize_owner_text(&input.business_brief);
    if clean_brief.chars().count() > MAX_BUSINESS_BRIEF_CHARS {
        return Err(format!(
            "Business overview must be {MAX_BUSINESS_BRIEF_CHARS} characters or fewer."
        ));
    }

    // Pre-validate every item before mutating DB or disk
    let existing_roles = db.list_roles()?;
    let role_by_id: HashMap<String, Role> = existing_roles
        .iter()
        .map(|r| (r.id.clone(), r.clone()))
        .collect();
    let role_by_name_lower: HashMap<String, Role> = existing_roles
        .iter()
        .map(|r| (r.name.to_lowercase(), r.clone()))
        .collect();

    for item in &input.minions {
        validate_minion_fields(&item.name, &item.character_id, &item.palette_id)?;
        if let Some(ref rid) = item.existing_role_id {
            if !role_by_id.contains_key(rid) {
                return Err(format!("Role '{rid}' was not found."));
            }
        } else if let Some(ref custom) = item.custom_role {
            validate_role_fields(&custom.name, &custom.purpose, &custom.instructions, &custom.tone)?;
        } else {
            return Err(format!(
                "Teammate '{}' must have either a built-in role or a custom role.",
                item.name.trim()
            ));
        }
    }

    let mut created_roles: Vec<Role> = Vec::new();
    let mut created_role_by_name: HashMap<String, Role> = HashMap::new();
    let mut hired_minions: Vec<Minion> = Vec::new();
    let mut created_folders: Vec<String> = Vec::new();

    let result: Result<Vec<(Minion, bool)>, String> = (|| {
        let mut hired_with_pin = Vec::with_capacity(input.minions.len());

        // Create in reverse roster order so the lead minion (index 0) gets the newest created_at
        // and lands at the top of the Team list, while we pin in forward order below.
        for item in input.minions.iter().rev() {
            let role_id = if let Some(ref existing_id) = item.existing_role_id {
                existing_id.clone()
            } else {
                let custom = item
                    .custom_role
                    .as_ref()
                    .ok_or_else(|| "Missing custom role details.".to_string())?;
                let key = custom.name.trim().to_lowercase();
                if let Some(existing) = role_by_name_lower.get(&key) {
                    existing.id.clone()
                } else if let Some(already_created) = created_role_by_name.get(&key) {
                    already_created.id.clone()
                } else {
                    let clean_inst = sanitize_owner_text(&custom.instructions);
                    let role = db.create_role(
                        &custom.name,
                        &custom.purpose,
                        &clean_inst,
                        &custom.tone,
                    )?;
                    created_role_by_name.insert(key, role.clone());
                    created_roles.push(role.clone());
                    role.id
                }
            };

            let clean_instructions = sanitize_owner_text(&item.instructions);
            let minion = service::create_minion_impl(
                db,
                workspace,
                &item.name,
                &role_id,
                &item.character_id,
                &item.palette_id,
                if clean_instructions.is_empty() {
                    None
                } else {
                    Some(clean_instructions.as_str())
                },
            )?;

            created_folders.push(minion.folder.clone());

            if input.save_business_brief_to_memory && !clean_brief.is_empty() {
                let seeded_memory = format!(
                    "# Memory — {}\n\n## About the business\n\n{clean_brief}\n\n## Ongoing work\n\n## Things to remember\n",
                    minion.name
                );
                service::set_minion_memory_impl(db, workspace, &minion.id, &seeded_memory)?;
            }

            hired_minions.push(minion.clone());
            hired_with_pin.push((minion, item.pin));
        }

        hired_with_pin.reverse();
        Ok(hired_with_pin)
    })();

    let hired_with_pin = match result {
        Ok(list) => list,
        Err(err) => {
            // Best-effort rollback of freshly created rows & folders only
            for m in hired_minions.iter().rev() {
                let _ = db.delete_minion(&m.id);
            }
            for folder in created_folders.iter().rev() {
                if let Ok(path) = workspace.resolve_minion_dir(folder) {
                    let _ = std::fs::remove_dir_all(path);
                }
            }
            for r in created_roles.iter().rev() {
                let _ = db.delete_role(&r.id);
            }
            return Err(err);
        }
    };

    // Pin up to remaining available pin slots cleanly (never fail batch hire on pin limit)
    let already_pinned = db
        .list_minions()?
        .into_iter()
        .filter(|m| m.pinned_at.is_some())
        .count();
    let mut remaining_pins = (MAX_PINNED_MINIONS as usize).saturating_sub(already_pinned);
    let mut pinned_count: usize = 0;
    let mut final_minions: Vec<Minion> = Vec::with_capacity(hired_with_pin.len());
    let mut lead_minion_id: Option<String> = None;

    for (minion, wants_pin) in hired_with_pin {
        if wants_pin && remaining_pins > 0 {
            if let Ok(pinned) = db.set_minion_pinned(&minion.id, true) {
                remaining_pins -= 1;
                pinned_count += 1;
                if lead_minion_id.is_none() {
                    lead_minion_id = Some(pinned.id.clone());
                }
                final_minions.push(pinned);
                continue;
            }
        }
        final_minions.push(minion);
    }

    let lead_id = lead_minion_id
        .or_else(|| final_minions.first().map(|m| m.id.clone()))
        .ok_or_else(|| "No teammates were hired.".to_string())?;

    Ok(HireArchitectTeamResult {
        created_roles,
        hired_minions: final_minions,
        pinned_count,
        lead_minion_id: lead_id,
    })
}

fn allocate_unique_display_name(raw: &str, used_lower: &mut HashSet<String>) -> String {
    let base = truncate_chars(raw.trim(), 36);
    let base = if base.is_empty() {
        "Minion".to_string()
    } else {
        base
    };
    if used_lower.insert(base.to_lowercase()) {
        return base;
    }
    for n in 2..=99 {
        let candidate = format!("{} {n}", truncate_chars(&base, 36));
        if used_lower.insert(candidate.to_lowercase()) {
            return candidate;
        }
    }
    base
}

fn default_custom_instructions(role_name: &str, purpose: &str) -> String {
    format!(
        "You are the {role_name} for this business. {purpose}\n\n\
Responsibilities:\n\
- Organize priorities, draft clear deliverables, and keep weekly work moving.\n\
- Flag risks or blockers early with practical recommendations.\n\n\
Communication style:\n\
- Clear, helpful, and concise plain business English.\n\n\
Always ask the owner before:\n\
- Spending money, signing agreements, or making financial commitments.\n\
- Contacting customers, partners, or external stakeholders.\n\n\
Remember:\n\
- Keep track of key company goals, preferences, and ongoing tasks."
    )
}

fn truncate_chars(input: &str, max_chars: usize) -> String {
    let trimmed = input.trim();
    if trimmed.chars().count() <= max_chars {
        trimmed.to_string()
    } else {
        trimmed.chars().take(max_chars).collect::<String>().trim().to_string()
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::workspace::{AGENTS_FILENAME, MEMORY_FILENAME};

    fn make_test_env(label: &str) -> (PathBuf, Database, WorkspaceRoot) {
        let unique = SystemTime::now()
            .duration_since(UNIX_EPOCH)
            .expect("time")
            .as_nanos();
        let seq = SCRATCH_SEQ.fetch_add(1, Ordering::Relaxed);
        let root = std::env::temp_dir().join(format!("mbots-arch-test-{label}-{unique}-{seq}"));
        let db = Database::open(&root.join("data").join("mbots.db")).expect("open db");
        let ws = WorkspaceRoot::new(root.join("minions")).expect("open ws");
        (root, db, ws)
    }

    #[test]
    fn extracts_and_normalizes_architect_json_wrapped_in_markdown_and_sanitizes_filenames() {
        let (_root, db, _ws) = make_test_env("parse");
        let roles = db.list_roles().expect("roles");
        let raw = r#"Sure! Here is your proposed team:
```json
{
  "summary": "A sharp 3-person crew for your agency.",
  "businessBrief": "- 3-person design agency.\n- Update MEMORY.md weekly.",
  "minions": [
    {
      "name": "Cobalt",
      "characterId": "cobalt",
      "paletteId": "indigo",
      "existingRoleId": "ceo",
      "rationale": "Keeps weekly strategy focused.",
      "instructions": "Lead weekly reviews and keep MEMORY.md updated.",
      "recommendedPin": true
    },
    {
      "name": "Cobalt",
      "characterId": "cobalt",
      "paletteId": "invalid-color",
      "existingRoleId": null,
      "customRole": {
        "name": "Client Producer",
        "purpose": "Keeps client projects on schedule",
        "tone": "teal",
        "instructions": "Track client milestones and review AGENTS.md rules."
      },
      "rationale": "Prevents client delivery slips.",
      "instructions": "Draft client updates every Friday.",
      "recommendedPin": true
    }
  ]
}
```
Hope this helps!"#;

        let proposal = parse_architect_proposal(
            raw,
            "3-person design agency",
            5,
            &roles,
            &[],
            Some("codex".into()),
            Some("Codex".into()),
        )
        .expect("parse proposal");

        assert_eq!(proposal.source, "ai");
        assert_eq!(proposal.minions.len(), 2);
        // Duplicate names and characters are deduplicated cleanly
        assert_eq!(proposal.minions[0].name, "Cobalt");
        assert_eq!(proposal.minions[1].name, "Cobalt 2");
        assert_ne!(proposal.minions[0].character_id, proposal.minions[1].character_id);
        // Existing role vs custom role resolved
        assert_eq!(proposal.minions[0].existing_role_id.as_deref(), Some("ceo"));
        assert!(proposal.minions[1].existing_role_id.is_none());
        assert_eq!(
            proposal.minions[1].custom_role.as_ref().map(|r| r.name.as_str()),
            Some("Client Producer")
        );
        // No filenames leak into owner-facing text
        assert!(!proposal.business_brief.contains("MEMORY.md"));
        assert!(!proposal.minions[0].instructions.contains("MEMORY.md"));
        assert!(!proposal.minions[1]
            .custom_role
            .as_ref()
            .unwrap()
            .instructions
            .contains("AGENTS.md"));

        let _ = std::fs::remove_dir_all(_root);
    }

    #[test]
    fn starter_blueprint_avoids_duplicating_existing_minions_and_respects_size() {
        let (root, db, ws) = make_test_env("blueprint");
        let _ = service::create_minion_impl(&db, &ws, "Cobalt", "ceo", "cobalt", "indigo", None)
            .expect("existing minion");

        let roles = db.list_roles().expect("roles");
        let existing = db.list_minions().expect("minions");

        let proposal = generate_starter_blueprint(
            "Small B2B SaaS startup building invoicing software",
            5,
            &roles,
            &existing,
        );

        assert_eq!(proposal.source, "blueprint");
        assert_eq!(proposal.minions.len(), 5);
        assert!(proposal.minions.iter().all(|m| m.name != "Cobalt"));
        assert!(proposal.minions.iter().any(|m| m.custom_role.is_some()));
        assert_eq!(proposal.minions.iter().filter(|m| m.recommended_pin).count(), 3);

        // Verify all 6 blueprint categories validate and hire cleanly
        for sample in [
            "B2B SaaS invoicing app",
            "Creative marketing agency for clients",
            "Handmade candle Shopify store",
            "Neighborhood dental clinic",
            "Weekly YouTube and podcast creator",
            "Small family logistics company",
        ] {
            let (r2, d2, w2) = make_test_env("bp-hire");
            let roles2 = d2.list_roles().expect("roles2");
            let bp = generate_starter_blueprint(sample, 3, &roles2, &[]);
            let hire_input = HireArchitectTeamInput {
                business_brief: bp.business_brief,
                save_business_brief_to_memory: true,
                minions: bp
                    .minions
                    .into_iter()
                    .map(|m| HireArchitectMinionItem {
                        name: m.name,
                        character_id: m.character_id,
                        palette_id: m.palette_id,
                        existing_role_id: m.existing_role_id,
                        custom_role: m.custom_role,
                        instructions: m.instructions,
                        pin: m.recommended_pin,
                    })
                    .collect(),
            };
            let hired = hire_architect_team_impl(&d2, &w2, &hire_input).expect("hire blueprint");
            assert_eq!(hired.hired_minions.len(), 3);
            let _ = std::fs::remove_dir_all(r2);
        }

        let _ = std::fs::remove_dir_all(root);
    }

    #[test]
    fn batch_hire_creates_custom_roles_seeds_memory_and_respects_pin_limit() {
        let (root, db, ws) = make_test_env("hire-batch");
        // Pre-hire and pin 2 existing minions so only 1 pin slot remains
        let m1 = service::create_minion_impl(&db, &ws, "Alpha", "ceo", "bramble", "amber", None)
            .expect("m1");
        let m2 = service::create_minion_impl(&db, &ws, "Beta", "cfo", "kip", "sky", None)
            .expect("m2");
        db.set_minion_pinned(&m1.id, true).expect("pin m1");
        db.set_minion_pinned(&m2.id, true).expect("pin m2");

        let input = HireArchitectTeamInput {
            business_brief: "- We run a 4-person boutique digital agency.\n- Weekly reviews every Monday.".to_string(),
            save_business_brief_to_memory: true,
            minions: vec![
                HireArchitectMinionItem {
                    name: "Maya".to_string(),
                    character_id: "mochi".to_string(),
                    palette_id: "mint".to_string(),
                    existing_role_id: Some("sales".to_string()),
                    custom_role: None,
                    instructions: "Focus on inbound agency leads.".to_string(),
                    pin: true,
                },
                HireArchitectMinionItem {
                    name: "Nova Crew".to_string(),
                    character_id: "zinnia".to_string(),
                    palette_id: "teal".to_string(),
                    existing_role_id: None,
                    custom_role: Some(ProposedCustomRole {
                        name: "Client Delivery Lead".to_string(),
                        purpose: "Keeps client projects delivered on schedule".to_string(),
                        tone: "teal".to_string(),
                        instructions: "Track milestones and client check-ins.".to_string(),
                    }),
                    instructions: "Run Friday client update drafts.".to_string(),
                    pin: true,
                },
            ],
        };

        let res = hire_architect_team_impl(&db, &ws, &input).expect("hire batch");
        assert_eq!(res.created_roles.len(), 1);
        assert_eq!(res.created_roles[0].name, "Client Delivery Lead");
        assert_eq!(res.hired_minions.len(), 2);
        // Only 1 pin slot remained out of 3, so pinning succeeds gracefully without error
        assert_eq!(res.pinned_count, 1);
        assert_eq!(res.lead_minion_id, res.hired_minions[0].id);

        // Verify workspace files and seeded MEMORY.md
        for minion in &res.hired_minions {
            let dir = ws.resolve_minion_dir(&minion.folder).expect("dir");
            assert!(dir.join(AGENTS_FILENAME).is_file());
            let mem = std::fs::read_to_string(dir.join(MEMORY_FILENAME)).expect("read memory");
            assert!(mem.contains("boutique digital agency"));
        }

        let _ = std::fs::remove_dir_all(root);
    }

    #[cfg(unix)]
    #[test]
    fn mock_cli_architect_end_to_end_proposal() {
        use std::os::unix::fs::PermissionsExt;

        let (root, db, _ws) = make_test_env("mock-cli");
        let script_path = root.join("mock-architect.sh");
        let script = r#"#!/bin/sh
cat >/dev/null
printf '{"type":"system","conversation_id":"arch-mock-1"}\n'
printf '{"type":"text_delta","text":"{\\"summary\\":\\"Focused 3-person bakery team.\\",\\"businessBrief\\":\\"- Neighborhood sourdough bakery.\\",\\"minions\\":[{\\"name\\":\\"Crumb\\",\\"characterId\\":\\"bramble\\",\\"paletteId\\":\\"amber\\",\\"existingRoleId\\":\\"ops\\",\\"rationale\\":\\"Keeps morning bake schedules tidy.\\",\\"instructions\\":\\"Track flour inventory and oven schedules.\\",\\"recommendedPin\\":true},{\\"name\\":\\"Saffron\\",\\"characterId\\":\\"saffron\\",\\"paletteId\\":\\"coral\\",\\"existingRoleId\\":null,\\"customRole\\":{\\"name\\":\\"Wholesale Coordinator\\",\\"purpose\\":\\"Manages cafe accounts and daily deliveries\\",\\"tone\\":\\"amber\\",\\"instructions\\":\\"Coordinate wholesale orders for local cafes.\\"},\\"rationale\\":\\"Grows steady recurring cafe orders.\\",\\"instructions\\":\\"Follow up with local coffee shops every Tuesday.\\",\\"recommendedPin\\":true}]}"}\n'
"#;
        std::fs::create_dir_all(&root).expect("mkdir");
        std::fs::write(&script_path, script).expect("write script");
        std::fs::set_permissions(&script_path, std::fs::Permissions::from_mode(0o755))
            .expect("chmod");

        std::env::set_var("MBOTS_CLI_ANTIGRAVITY", &script_path);
        let runtime = Arc::new(ChatRuntime::new());
        let proposal = propose_architect_team_impl(
            &db,
            &runtime,
            &ArchitectProposalInput {
                business_description: "Neighborhood sourdough bakery supplying 8 local cafes".into(),
                team_size: Some(3),
                provider_id: Some("antigravity".into()),
                detected_default: None,
                use_starter_blueprint: false,
            },
        )
        .expect("propose via mock cli");
        std::env::remove_var("MBOTS_CLI_ANTIGRAVITY");

        assert_eq!(proposal.source, "ai");
        assert_eq!(proposal.provider_id.as_deref(), Some("antigravity"));
        assert_eq!(proposal.minions.len(), 2);
        assert_eq!(proposal.minions[0].name, "Crumb");
        assert_eq!(proposal.minions[1].role_name, "Wholesale Coordinator");

        let _ = std::fs::remove_dir_all(root);
    }

    #[test]
    #[ignore = "live CLI Architect smoke test; run locally with `cargo test -- --ignored --nocapture`"]
    fn live_architect_proposal_smoke() {
        let (root, db, _ws) = make_test_env("live-arch");
        let runtime = Arc::new(ChatRuntime::new());
        let providers = crate::cli::detect_providers(&runtime);
        let ready = providers
            .iter()
            .find(|p| p.id == "codex" && p.ready)
            .or_else(|| providers.iter().find(|p| p.ready))
            .expect("at least one ready CLI for live smoke test");

        let proposal = propose_architect_team_impl(
            &db,
            &runtime,
            &ArchitectProposalInput {
                business_description: "2-person boutique web design agency serving local restaurants".into(),
                team_size: Some(3),
                provider_id: Some(ready.id.clone()),
                detected_default: None,
                use_starter_blueprint: false,
            },
        )
        .expect("live architect proposal");

        assert_eq!(proposal.source, "ai");
        assert!(!proposal.minions.is_empty());
        assert!(!proposal.summary.is_empty());
        assert!(!proposal.business_brief.contains("MEMORY.md"));

        let _ = std::fs::remove_dir_all(root);
    }
}
