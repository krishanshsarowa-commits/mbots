# Bucket B7: Runs while you sleep — Plan

**Status:** Pending owner approval
**Branch (once approved):** `b7-sleep`
**Goal (Charter D11, D12, DEC-11):** Deliver **Signature Moment #4 (*Runs while you sleep*)** — plain-English scheduled automations (optionally running B6 Show Me workflows), automatic **backup models**, **finish checks**, and a scannable **Morning Business Briefing** — while keeping zero new Rust crates, zero new npm dependencies, `< 5 MB` installers, and `<= 2 s` cold start.

*(Completing B7 also brings M Bots to the planned **post-B7 full owner end-to-end test checkpoint**.)*

---

## 1. Demo Story (Charter §2 Test)

1. **Plain-English schedules (zero cron syntax):** Open **Automations** in the sidebar (or a minion's **Automations** tab) and schedule a teammate in seconds — e.g., *"Mochi (CFO) — Every weekday at 7:30 AM: Check cash flow and overdue invoices"* or *"Bramble (Sales) — Every Monday at 8:00 AM: Run the saved 'Check weekly supplier orders' Show Me workflow and flag delays"*. Start from 1-click business templates or write your own prompt.
2. **Automatic Backup Models:** Give any minion (or the whole app) a **Backup AI provider & model** (e.g., primary **Codex** → backup **OpenCode** or **Claude Code**). If the primary CLI is busy, rate-limited, or errors out overnight, M Bots fails over smoothly to the backup model and marks the run clearly (*"Finished with backup OpenCode"*).
3. **Finish Checks (Quality Gate):** Turn on plain-English finish checks per automation (e.g., *"Must include cash balance, overdue invoices, and top 3 priorities"*). Before marking a run complete, M Bots checks the output and automatically retries once with targeted guidance if something is missing.
4. **Wake up to a Morning Business Briefing (with Approval Safety intact):** Open M Bots in the morning and click **Morning Briefing** (highlighted with an unread dot whenever overnight runs finish or approvals wait). See every teammate's overnight summary in one crisp digest, one-click **Approve & run** / **Decline** for any sensitive external action that paused overnight (never silently sending emails or spending money while you sleep!), and an optional **Generate Executive Digest** button where your lead minion synthesizes the whole team's overnight work into a 60-second read.

---

## 2. Scope & Architecture (Zero New Rust Crates, Zero New npm Deps)

### A. Database Layer (`src-tauri/src/db.rs` — SQLite Migration 8)
- Extend `minions`: add nullable `backup_provider_id TEXT` and `backup_model_id TEXT` columns.
- `automations`: `id`, `minion_id` (`ON DELETE CASCADE`), `name`, `prompt`, `workflow_id` (nullable `REFERENCES browser_workflows(id) ON DELETE SET NULL`), `schedule_kind` (`'daily' | 'weekdays' | 'weekly' | 'interval_hours' | 'monthly'`), `schedule_time` (`"HH:MM"` local time), `schedule_days_json`, `interval_hours`, `enabled`, `catch_up_missed` (default `1`), `delivery_mode` (`'briefing_and_chat' | 'briefing_only' | 'dedicated_thread'`), `finish_check_json` (`requireNonEmpty`, `requiredTerms`, `checkInstructions`, `maxRetries`), `next_run_at`, `last_run_at`, `last_status`, `created_at`, `updated_at`.
- `automation_runs`: `id`, `automation_id` (`ON DELETE CASCADE`), `minion_id` (`ON DELETE SET NULL`), minion snapshot fields (`minion_name`, `minion_role_name`, `minion_character_id`, `minion_palette_id`), `automation_name`, `trigger_kind` (`'scheduled' | 'manual' | 'catch_up' | 'briefing'`), `status` (`'running' | 'completed' | 'needs_approval' | 'failed' | 'stopped'`), `provider_id`, `model_id`, `used_backup_model`, `backup_reason`, `finish_check_passed`, `finish_check_summary`, `retry_count`, `summary_markdown`, `thread_id`, `message_id`, `error_text`, `acknowledged_at`, `started_at`, `completed_at`.
- On app startup (`mark_interrupted_streams_stopped`), any interrupted `'running'` automation runs are cleanly marked `'stopped'` so history never gets stuck.

### B. Background Scheduler, Backup Model Failover & Finish Checks (`src-tauri/src/scheduler.rs`)
- **Pure-Rust local-time schedule calculator** (using existing `chrono::Local` — no UTC confusion, handles DST, `daily`, `weekdays`, `weekly`, `interval_hours`, `monthly`, and missed-run catch-up within a 12-hour window).
- **`SchedulerRuntime` (managed Tauri state):**
  - Lightweight background ticker waking every 20 seconds via `Condvar` (exits in `< 5 ms` on `RunEvent::Exit`, zero busy polling).
  - Atomic run claiming so `Run now` and scheduled ticks never double-fire the same automation.
  - Respects `ChatRuntime` concurrency limits and cancellation (`stop_automation_run` cancels both CLI execution and any pending approval).
- **Backup model failover (`resolve_backup_provider_and_model`):**
  - Resolves minion backup → global `backup_provider` / `backup_model` setting.
  - When primary CLI fails or is unavailable, retries cleanly on the backup provider/model and records `used_backup_model = true` + sanitized plain-English reason (also available for interactive chat turns as an opt-in fallback!).
- **Finish checks engine:**
  - Always enforces non-empty meaningful output (not blank/error stub).
  - Checks required terms/sections (case-insensitive) and optional finish-check instruction prompt.
  - Automatically performs up to 1 focused retry if a check fails; reports exact pass/fail details on the run card.
- **B5 + B6 integration:**
  - If `workflow_id` is attached, primes the minion's prompt & MCP browser gateway with that saved **Show Me** workflow (and verifies browser access is enabled, surfacing a clear setup note if Off).
  - Any sensitive Connected App or Browser action pauses cleanly on an **Approval Card** (marking the run `needs_approval` in the Morning Briefing so nothing sends or pays unattended!).
- **Opt-in Launch at Sign-in (`autostart` helper):**
  - Pure-Rust opt-in setting (`~/.config/autostart/mbots.desktop` on Linux; standard user Startup entry on Windows) so owners can optionally have M Bots launch quietly at sign-in and catch up overnight schedules automatically (strictly opt-in, never touched in automated tests).

### C. Frontend UI & UX (Lazy-Loaded, Zero New npm Deps)
- **Sidebar shortcuts (`Sidebar.tsx`):**
  - **Morning Briefing** button (with unread indicator badge when overnight runs or pending approvals exist) and **Automations** button — clean, scannable, matching Connected Apps & Org Chart styling.
- **Morning Briefing View (`src/components/MorningBriefingView.tsx` — lazy):**
  - Crisp executive header (*"Good morning"* / *"Good afternoon"* / *"Good evening"* + overnight stats: runs completed, backup recoveries, waiting approvals).
  - **"Needs your approval"** section embedding `ActionApprovalCard` directly so you can approve/decline overnight requests in one click.
  - **Overnight team updates** grouped by teammate with pixel avatar, status pill, finish-check pass badge, backup-model pill (if triggered), summary markdown, and **Open in chat** / **Run again** actions.
  - **Generate executive digest** CTA (asks your lead minion to combine recent runs into one brief) + **Mark all read**.
- **Automations Hub & Editor (`src/components/AutomationsView.tsx`, `src/components/AutomationEditorModal.tsx` — lazy):**
  - Starter business templates (*Morning cash & invoice check*, *Daily sales follow-up brief*, *Weekly supplier portal check*, *End-of-week operations recap*).
  - Plain-English schedule builder (frequency, local time, weekday chips), optional **Show Me** workflow selector, **Finish Checks** builder, delivery preference, **Run now**, Enable/Pause switch, and collapsible run history.
  - Opt-in **"Launch M Bots at sign-in"** toggle with plain-English explanation.
- **Backup Model Pickers (`MinionProfile.tsx`, `ProvidersModal.tsx`):**
  - Clean **Backup AI provider & model** picker in Minion Profile and global fallback setting in AI Providers.
- **Complete browser-preview parity (`src/lib/browserAutomations.ts` — lazy):**
  - Full interactive support for Vitest tests and Playwright screenshots.

---

## 3. Verification & Quality Gates

1. **Automated Rust tests (`cargo clippy --all-targets -- -D warnings`, `cargo test`):**
   - Migration 7 → 8 preserving all B1–B6 data.
   - Local-time schedule calculator tests (`daily`, `weekdays`, `weekly`, `interval_hours`, `monthly`, catch-up window, atomic double-fire prevention).
   - Mock-CLI **Backup Model Failover** end-to-end test (primary fails → backup completes → `used_backup_model: true`).
   - Mock-CLI **Finish Check** end-to-end test (missing term → automatic retry → passes cleanly; persistent failure marked clearly).
   - Live Codex scheduled automation smoke test (`#[ignore]` local run verifying real scheduled run + finish check + Morning Briefing population + zero orphans).
2. **Frontend tests (`npm run lint`, `npm run typecheck`, `npm test`):**
   - Creating/editing/toggling/running an automation with a Show Me workflow & finish checks, setting a backup model, approving an overnight Approval Card inside Morning Briefing, zero jargon/secret leaks.
3. **Screenshots & responsive checks (`docs/buckets/b7/`):**
   - `automations-hub-light.png`, `automation-editor-light.png`, `morning-briefing-light.png`, `minion-backup-model-light.png`, `morning-briefing-dark.png` — verified unclipped at `1100×720` and `760×520`.
4. **Performance, CI & GPT 6.3 Astra Review:**
   - Local `.deb` + 50-minion `npm run perf` (`<= 2000 ms` cold start, idle RAM tracked & minimized, zero stray processes, real `~/MBots` untouched) + green Linux, Windows & macOS CI (`< 100 MB`).
   - Full **GPT 6.3 Astra** security, concurrency, and UI/UX polish pass on `b7-sleep` before presenting the B7 Checkpoint.

---

## 4. Non-Goals (Deferred to B8 & B9)

- Code signing & SHA-verified auto-updates with rollback → **B8: Ship it**
- Phone access (LAN, Tailscale, Cloudflare Tunnel, relay + Android companion) → **B9: Phone access**
