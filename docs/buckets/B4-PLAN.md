# Bucket B4: Team at work — Plan

**Status:** Pending owner approval
**Branch (once approved):** `b4-teamwork`
**Signature Moment #2 (Charter D12):** *Team at work* — Org chart with manager delegation & synthesis, plus Channels with stacked avatars and `@mention` handoffs.
**Core Decisions Applied:** Charter D8, D12, D13; DEC-3 (minimize RAM, no hard cap); DEC-8 (minimal delegation limits, focus on performance, lightweight cycle protection only).

---

## 1. Goal & Demo Story (Charter §2 Test)

When a small-business owner, partner, or investor sees M Bots for the first time, B4 proves that M Bots is not "five isolated chatbot tabs" — it is a **coordinated AI team**:

1. **Org Chart & Manager Delegation:** Ask your CEO minion *"Prepare our Q3 launch plan with budget numbers and a sales outreach sequence."* The CEO delegates sub-tasks in parallel to the CFO and Sales Executive (each working inside their own workspace, instructions, and memory), shows live collapsible teammate progress cards inside the chat, and merges everyone's findings into one clear executive answer.
2. **Channels & `@mention` Handoffs:** Open a group channel (e.g., `# Team HQ` with stacked pixel avatars in the sidebar), type `@Mochi` to ask a question, and watch Mochi answer and hand off to `@Bramble` automatically in the same shared thread — with instant Stop control and zero runaway loops.

---

## 2. Scope & Architecture

### A. Database & Workspace Layer (`src-tauri/src/db.rs`, `service.rs`)
- **SQLite Migration 4 (`PRAGMA user_version = 4`):**
  - `minions.manager_id` (`TEXT NULL REFERENCES minions(id) ON DELETE SET NULL`) + index `idx_minions_manager_id`.
  - `delegations` table linked to `(parent_thread_id, parent_message_id)` storing `from_minion_id`, `to_minion_id`, `task`, `result`, `thinking`, `status`, `provider_id`, `model_id`, `error_text`, `depth`, `created_at`, `completed_at` so delegation cards persist cleanly across restarts.
  - `channels` table (`id`, `name`, `description`, `last_message_preview`, `last_message_at`, `created_at`, `updated_at`).
  - `channel_members` table (`channel_id`, `minion_id`, `added_at`, `ON DELETE CASCADE`).
  - `channel_messages` table (`id`, `channel_id`, `sender_type`, `sender_minion_id`, snapshot metadata `sender_name` / `sender_role_name` / `sender_character_id` / `sender_palette_id` so history stays intact if a minion is later let go, `handoff_from_minion_id`, `content`, `thinking`, `tool_events_json`, `status`, `provider_id`, `model_id`, `error_text`, `created_at`, `completed_at`) with `rowid` keyset pagination (50 messages/page).
- **Org Chart integrity:**
  - `set_minion_manager(minion_id, manager_id)` validates strictly acyclic reporting chains (rejects self-reporting and direct/transitive cycles).
  - `auto_organize_team()` helper lets owners set the lead/CEO minion as manager of unassigned teammates in one click.
  - Letting go of a manager clears `manager_id` on direct reports (`ON DELETE SET NULL`) cleanly.
- **Team Architect integration:**
  - When hiring 2+ minions via Team Architect, the lead minion becomes the default manager for the rest of the newly hired batch (editable anytime in Org Chart), with an optional checked box in Step 3 (*"Create a Team HQ group channel for this team"* when no channels exist yet).

### B. Rust Team Orchestrator (`src-tauri/src/team.rs`, `cli.rs`, `lib.rs`)
- **Unified across all 4 CLIs (`opencode`, `claude`, `codex`, `agy`):**
  - Zero new Rust crates, zero provider-specific lock-in.
- **Manager Delegation Engine (inside 1:1 manager chat):**
  - When a minion has direct reports, its session prompt includes its direct-report roster (names, roles, purposes) and lightweight structured delegation instructions.
  - If the manager delegates one or more tasks:
    1. Delegation blocks are parsed and stripped cleanly so raw markers never appear in owner-facing chat.
    2. Direct reports run **in parallel** (up to 4 concurrent CLI subprocesses via a lightweight semaphore to keep 8 GB machines responsive) inside each report's own `~/MBots/<folder>/` with their own `AGENTS.md`, `MEMORY.md`, `RUN-LOG.md`, provider/model, and permission level.
    3. Real-time Tauri events (`team:delegation`) stream each report's status (`queued` → `running` → `completed`/`stopped`/`error`), thinking, and result directly into the manager's chat bubble.
    4. Multi-level delegation is supported (if a report is itself a manager) with lightweight **visited-ancestor cycle protection** (DEC-8 — no artificial 1-level restriction).
    5. Once reports finish, the manager runs a focused synthesis turn combining all results into one unified response.
    6. Clicking **Stop** cancels the manager AND every active delegated child process tree immediately.
- **Channel Orchestrator & `@mention` Handoffs:**
  - `create_channel`, `update_channel`, `delete_channel`, `list_channels`, `list_channel_messages`, `send_channel_message`, `stop_channel_generation`.
  - When the owner sends a message in a channel:
    - Explicit `@Name` mentions run those member minions **in parallel** (or `@team` coordinates via the channel's highest manager / lead member).
    - No `@mention`: routes to the channel's top manager (if one manages other members in the channel) or the channel's first member.
  - **Automatic Minion-to-Minion Handoffs:**
    - After a minion completes its channel reply, if it explicitly `@mentions` another member of the channel (outside code blocks), the orchestrator records the handoff (`handoff_from_minion_id`), emits a live handoff indicator, and triggers that teammate automatically with the recent shared channel transcript (last 20 messages).
    - **Lightweight loop protection (DEC-8):** ignores self-mentions, skips minions already activated in the same user-message wave (prevents A ↔ B ping-pong), and caps automatic chain length cleanly (up to 8 handoffs per owner turn).
    - **Stop** halts all running minion subprocesses and pending handoffs in the channel immediately.

### C. Frontend UI & UX (`src/components/`, `src/stores/`)
- **Zero new npm dependencies**; lazy-load `OrgChartModal`, `ChannelModal`, and `ChannelWorkspace` to preserve fast cold start (~1.2 s) and lean entry bundle (< 90 kB gzip).
- **Sidebar (`Sidebar.tsx`):**
  - **Pinned** (top 3 minions)
  - **Channels** section with `+` button, **stacked pixel-art avatars** (2–3 overlapping mini sprites per channel, matching Charter D13), member count / last message preview, relative timestamp, and busy dot when teammates are replying.
  - **Team** section (direct 1:1 chats) + clean **Org chart** entry in the header/profile menu.
- **Org Chart (`OrgChartModal.tsx`, plus `Reports to` picker in `MinionProfile.tsx` & `EditMinionModal.tsx`):**
  - Clean visual tree showing reporting lines with pixel avatars, role badges, direct-report badges, inline **"Reports to"** reassignment dropdown, **"Auto-organize team"** button, and one-click **"Open chat"**.
  - Pure Tailwind/CSS connectors (no heavy charting libs); scales smoothly from 1 to 50 minions.
- **Delegation Cards inside `ChatWorkspace.tsx`:**
  - Compact, warm **"Team at work"** card attached to manager replies showing each delegated teammate's pixel avatar, role badge, live working/done status, brief task summary, and collapsible full contribution.
- **Channel Workspace (`ChannelWorkspace.tsx` & `ChannelModal.tsx`):**
  - Header showing stacked avatars, channel name, member pills, **Edit channel** button, and **Stop** control while active.
  - Message stream clearly distinguishing owner messages vs each minion's avatar + name + role badge + crisp **"Handed off from [Name]"** pill when triggered by a teammate.
  - Composer with keyboard-accessible **`@mention` autocomplete popover** (ArrowUp/Down, Enter/Tab, Escape) listing channel members + `@team`.
  - Complete browser-preview fallback (`src/lib/api.ts`) so Vitest tests and Playwright screenshots exercise real delegation, org chart, and `@mention` handoff flows end to end.

---

## 3. Verification & Quality Gates

1. **Automated tests:**
   - Rust (`cargo clippy -- -D warnings`, `cargo test`): Migration 3 → 4, org chart cycle rejection, manager deletion cleanup, delegation directive parsing/stripping, mock-CLI parallel delegation + synthesis + Stop cancellation, mock-CLI Channel `@mention` routing + minion-to-minion handoff + loop guard.
   - Live CLI smoke test (`live_team_delegation_and_handoff_smoke -- --ignored --nocapture`) against signed-in Codex in isolated temp dir.
   - Frontend (`npm run lint`, `npm run typecheck`, `npm test`): Org Chart CRUD & cycle protection, delegation cards in manager chat, Channel create/edit/delete, `@mention` popover keyboard flow, automatic handoff rendering, zero jargon/filenames.
2. **Screenshots & responsive checks (`docs/buckets/b4/`):**
   - `org-chart-light.png`, `delegation-chat-light.png`, `channel-handoff-light.png`, `channel-handoff-dark.png`, `channel-mention-popover-light.png`.
   - Automated layout/footer checks at both `1100×720` and `760×520`.
3. **Performance & CI:**
   - Local `.deb` release build + 50-minion `npm run perf` benchmark (cold start `<= 2000 ms`, idle RAM tracked & minimized, zero leftover processes, real `~/MBots` untouched).
   - GitHub Actions CI green on both `ubuntu-22.04` and `windows-latest` (`< 100 MB` bundle gate).
4. **GPT 6.3 Astra Review & UI/UX Polish:**
   - Full code, concurrency, security, cross-platform review + visual UI/UX polish on `b4-teamwork` before presenting the B4 Checkpoint.

---

## 4. Non-Goals (Deferred to Later Buckets)

- External app integrations / MCP servers / approval cards → **B5: Real actions**
- Per-minion browser & Show Me recorder → **B6: Minion browser**
- Scheduled automations & morning briefings → **B7: Runs while you sleep**
- Automatic weekly org-chart checkups → Post-v1 per Charter §5
