# Bucket B.19 Plan — Automatic Workload Distribution

- **Status:** Proposed (awaiting explicit owner approval before branching `b-v2-19-workload-distribution`)
- **Depends on:** B.07 (usage budgets & quotas), B.08 (Auto routing & no-retry after side effects), B.10 (protected knowledge isolation), B.16–B.18 (paired computers, remote execution & optional routes)
- **Owner Checkpoint (verbatim from `docs/SECTION-B.md`):**
  > *Distribute independent tasks across two eligible machines. Take one offline. Respect pinned assignments, permissions, budgets and uncertain outcomes without repeating an action.*

## 1. Scope & Architecture

### A. Schema Migration `23 → 24` (`src-tauri/src/db.rs`)
- Keep all existing bots and computers strictly unchanged on upgrade:
  - `minions.computer_assignment_mode TEXT NOT NULL DEFAULT 'pinned' CHECK (computer_assignment_mode IN ('pinned', 'auto'))` — existing bots default to `'pinned'` so no bot ever moves computers silently.
  - `local_device_identity.auto_distribute_enabled INTEGER NOT NULL DEFAULT 0` — automatic workload distribution starts **OFF** by default (strictly opt-in, zero startup overhead).
  - `local_device_identity.max_concurrent_jobs INTEGER NOT NULL DEFAULT 2`
  - `paired_computers.auto_eligible INTEGER NOT NULL DEFAULT 1`
  - `paired_computers.max_concurrent_jobs INTEGER NOT NULL DEFAULT 2`
- Add durable table `workload_queue_items` storing every queued, distributed, pinned, blocked, paused, or uncertain task with:
  - `id`, `idempotency_key` (unique when non-null), `minion_id`, `minion_name_snapshot`, `thread_id`, `prompt_text`, `has_side_effect_risk`, `requires_browser`, `requires_connected_app_id`, `requires_protected_knowledge`, `placement_mode` (`pinned | auto`), `pinned_computer_id`, `selected_computer_id`, `selected_computer_name`, `selected_account_id`, `selected_provider_id`, `selected_model_id`, `remote_job_id`, `status` (`queued | assigned | running | completed | paused_offline | blocked | needs_review | stopped`), `decision_reason`, `excluded_candidates_json`, `single_executor_lease_id`, `attempt_count`, `reassigned_from_computer_id`, `created_at`, `updated_at`, `completed_at`.
- Add 3 indexes (`idx_workload_queue_status`, `idx_workload_queue_computer`, `idx_workload_queue_idempotency`) → **47 tables, 83 verified schema indexes** total, wrapped in `BEGIN IMMEDIATE`.

### B. Deterministic Workload Distributor & Single-Executor Safety Engine (`src-tauri/src/workload.rs`, `src-tauri/src/lib.rs`)
Every task passes through an explicit, auditable eligibility evaluator before acquiring a single-executor lease:
1. **Pinned Assignments Always Win:** Bots with `computer_assignment_mode = 'pinned'` (pinned to *This computer* or to a specific paired computer) are **never** rerouted to another machine. If the pinned machine is offline, revoked, or over budget, the task becomes visibly `paused_offline` or `blocked` with a plain-English reason and never silently jumps hosts.
2. **Host-Bound Permissions Respected:** Browser control (`requires_browser = true`), approval gateways, and Connected App credentials (`requires_connected_app_id`) never leave their host computer. Machines that do not hold the required permission/session are excluded with a clear reason in `excluded_candidates`.
3. **B.10 Protected-Knowledge Isolation Respected:** When protected Library knowledge is active (`requires_protected_knowledge = true`), only machines with a ready isolated provider (`claude` or `opencode`) are eligible; machines with only `codex` / `antigravity` are excluded.
4. **Budgets & Quotas Respected:** Evaluates active `usage_budgets` (workspace, bot, provider, and account scopes) and latest `provider_quota_snapshots` before selecting a computer/account. Any machine whose candidate accounts have reached 100% of an active budget limit or exhausted quota is excluded with a plain-English reason (e.g., *"Budget limit reached"* or *"Quota exhausted"*).
5. **Availability & Balanced Least-Loaded Spread:** Online, non-revoked, `auto_eligible = 1` machines with available concurrency slots (`active_jobs < max_concurrent_jobs`) are ranked by least active load (then quota headroom, then deterministic order) so independent `Auto` tasks distribute cleanly across two or more eligible machines. Taking one machine offline routes new independent `Auto` tasks automatically to the remaining online eligible machine(s).
6. **Uncertain Outcomes Never Repeat an Action:**
   - Each task holds a durable ID and a single active executor lease (`single_executor_lease_id`).
   - If a worker disconnects **before** executing a pre-start queued `Auto` task (no lease acknowledged / zero side-effect risk), the owner or scheduler may cleanly reassign it to an online eligible machine (recording `reassigned_from_computer_id`).
   - If a worker goes offline while a **side-effecting or approval-gated task is in flight**, the distributor **never** automatically reassigns or retries it on another machine. It transitions immediately to **`needs_review`** (*"Outcome uncertain on <computer> — check outcome when it returns before retrying so no action is repeated"*), integrates directly with B.17's outcome reconciliation (`approved_executed` / `declined_blocked` / `uncertain`), and blocks duplicate execution unless explicitly resolved by the owner.

### C. Strictly Lazy UI & Browser Preview Parity (`ComputersView.tsx`, `MinionProfile.tsx`, `computersStore.ts`, `computersApi.ts`, `browserComputers.ts`)
- **Bot Profile (`MinionProfile`):** Add **`Auto (distribute across eligible computers)`** alongside *This computer (Pinned)* and each paired computer (*Pinned*) in **Run on computer**, with clear plain-English copy explaining that pinned bots stay fixed and host-bound browser/app permissions stay on their host.
- **Settings → Paired Computers → Workload distribution panel:**
  - Opt-in **Automatic workload distribution** toggle (OFF by default).
  - Eligible machines strip showing each computer (*This computer* + paired LAN/Tailscale/Cloudflare computers) with **Online / Offline** status, **Active / Max** load (`0 / 2`), **Budget & quota** status, **Eligible for Auto** toggle, and concurrency limit selector (`1–4`).
  - **Distributed workload queue & placement log** showing durable job ID, bot name, placement mode (`Auto` vs `Pinned`), chosen machine + reason, status badge (`Running`, `Completed`, `Paused · pinned offline`, `Blocked · budget`, `Needs review — will not repeat`), expandable per-computer exclusion reasons, and explicit **Reconcile / Resolve outcome** controls for uncertain runs.
- **Zero startup regression:** Zero new npm or Rust dependencies; `ComputersView`, `computersApi`, and workload helpers remain strictly lazy (`0` bytes loaded on initial 50-bot Team startup).

## 2. Exclusions (Out of Scope for B.19)
- Multi-owner / employee-owned device federation or cloud relays.
- Automatic retry or silent reassignment of any uncertain external action, approval, or payment.
- Full two-machine Windows + Linux release sign-off, 5-minute walkthrough repeat, and final 2.0 release checklist (deferred to **Bucket B.20**).

## 3. Acceptance & Verification Plan
1. **Rust (`cargo clippy --locked --all-targets -- -D warnings`, `cargo test --locked`, 3-TZ `UTC` / `America/New_York` / `Asia/Kolkata`):**
   - `migration_23_to_24_adds_workload_distribution_and_preserves_b18_routes` (47 tables, 83 indexes, `'pinned'` default on existing bots, `auto_distribute_enabled = 0`).
   - `b19_auto_distribute_across_two_machines_offline_failover_pinned_permissions_budgets_and_no_duplicate_uncertain_action` exercising live two-machine distribution, taking Machine B offline, verifying pinned assignments stay fixed, browser/Connected App host constraints hold, over-budget machines are excluded, B.10 protected knowledge excludes non-isolated providers, and an in-flight side-effecting task on offline Machine B enters `needs_review` with **zero duplicate dispatches** to Machine A.
2. **Frontend & Offline Chromium:**
   - `src/B19WorkloadDistribution.test.tsx` + full 42-file Vitest regression (`npm run lint`, `npm run typecheck`, `npm run build`).
   - `docs/buckets/v2-b19/verify.mjs` (`--capture` & `--no-provider --capture`, dark/light × `1100×720` / `760×520` + `880×576` reduced motion, WCAG contrast, zero overflow, zero jargon, zero startup Computers/Workload JS) + prior-bucket Playwright regressions (`v2-b05`, `v2-b07`, `v2-b07-5`, `v2-b09`–`v2-b18`).
3. **Real Packaged Windows Upgrade/Rollback & 50-Bot Performance:**
   - `docs/buckets/v2-b19/upgrade.py` (`23 → 24 → restored 23` using archived `mbots-b18.exe`, and `8 → 24 → restored 8` using archived `mbots-b7.exe`).
   - Idle 50-bot Windows performance (`mbots-b18.exe` vs B.19 default-off vs B.19 populated workload queue, 10-pair alternating cold starts, scrubbed `scripts/perf/run.mjs --skip-build`, warm bot switch).
4. **Honest Disclosure:** Clearly distinguish native Windows loopback encrypted TCP / simulated two-worker verification from physical two-machine Windows↔Linux hardware execution (which belongs to B.20 release acceptance) and note independent GPT-6.3 Astra review remains deferred while the ChatGPT subscription is paused.
