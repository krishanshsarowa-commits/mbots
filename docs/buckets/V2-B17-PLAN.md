# Bucket B.17 Plan — Assign a Bot to a Computer and Run Remotely

- **Status:** Proposed — awaiting explicit product owner approval before branching `b-v2-17-remote-execution` or editing application code.
- **Base Branch / Commit:** `b-v2-16-lan-pairing` (`d9d643a`, B.16 approved 21 December 2026)
- **Archived Reference Binaries (Windows 11):**
  - B.16 (schema 21): `mbots-b16.exe` (`10,562,560` bytes / `10.07 MiB`, SHA-256 `260784acefac4a73578962ba63f3962ddc9f34a8fefc8632880d92c9fbeb25ce`)
  - B7 (schema 8, commit `9655da97`): `mbots-b7.exe` (SHA-256 `bb2331670d67f6136fef8569b1bf5f247ee21f133663d89e980b76822de28bde`)
- **Governance Note:** Operating independently as Gemini 4 Neon while the owner's ChatGPT subscription is paused (independent GPT-6.3 Astra review remains explicitly marked deferred; no substitute reviewer used). **Zero new npm or Rust dependencies**; zero modifications to protected baseline files.

---

## 1. Goal & Owner Checkpoint

**Owner checkpoint (verbatim from `docs/SECTION-B.md`):**
> *"Send work to a named computer, see its account and live progress, stop it, and reconcile per-computer usage with the combined total. Disconnect during approval and check the outcome on return."*

**Core invariants carried forward from `docs/SECTION-B.md`:**
1. **Single-owner Home model & strict host isolation:** Credentials, AI provider sign-ins, connected-app tokens, browser control, and approval gateways stay strictly on the computer that owns them. Home never copies secrets or CLI profiles to a remote computer.
2. **Explicit opt-in for remote execution:** Accepting remote runs on a paired computer stays **OFF by default** (`allow_remote_runs = 0`), requiring explicit owner opt-in in **Settings → Paired Computers**. Zero extra listening ports are required on remote workers (workers pull jobs and push live events over the existing B.16 X25519 + ChaCha20-HMAC-SHA256 encrypted LAN session).
3. **Durable job ID & single active executor:** Every remote job has a durable ID (`job-...`) and at most one active executor (`executor_device_id`). On a lost connection or lost response, Home checks the executor's authoritative outcome on reconnect before allowing any follow-up — never retrying uncertain external actions, approvals, delegations, or payments automatically, and surfacing **`Needs review`** when an outcome cannot be proved.
4. **Live B.08 & B.10 enforcement:** Remote execution respects B.08's fixed/Auto selection and side-effect fence on the target computer's accounts, and enforces B.10 protected knowledge isolation (authorizing only permitted files live from Home without writing restricted files to remote disk, and blocking unisolated `codex` / `antigravity` providers on protected tasks).
5. **Auditable, exact cross-computer usage:** Remote runs record idempotent usage tagged with the executing computer's `computer_id` (`device_id`), resolved account, and model so **per-computer usage sums cleanly to the combined total**, and a shared subscription account used on two computers collapses to **one subscription limit** via `account_fingerprint`.

---

## 2. Scope & Architecture

### A. Additive SQLite Schema Migration 21 → 22 (`src-tauri/src/db.rs`)
- Bump `LATEST_SCHEMA_VERSION = 22`, keeping Migrations 1–21 and existing workspace files untouched (cleanly reversible to schema 21 and schema 8).
- **Additive nullable/default columns:**
  - `minions.assigned_computer_id TEXT` (`NULL` = local `"local"`; or a paired computer's `device_id`)
  - `minions.remote_account_id TEXT` (`NULL` = use target computer's Auto / default account; or a specific synced `account_id` on that computer)
  - `local_device_identity.allow_remote_runs INTEGER NOT NULL DEFAULT 0`
  - `usage_records.remote_job_id TEXT` (with unique partial index `idx_usage_records_remote_job` for idempotent cross-computer usage ingestion)
- **Three new additive tables + 7 targeted indexes (`45` tables, `78` verified schema indexes total):**
  1. **`remote_computer_accounts`**: Sanitized, read-only metadata cache of each paired computer's AI accounts (`computer_id`, `account_id`, `provider_id`, `name`, `state`, `default_model`, `models_json`, `account_fingerprint`, `supports_isolation`, `auto_eligible`, `synced_at`; PK `(computer_id, account_id)`). Never stores tokens, cookies, or keys.
  2. **`remote_jobs`**: Durable remote execution ledger (`id` PK, `minion_id`, `thread_id`, `user_message_id`, `assistant_message_id`, `assigned_computer_id`, `executor_device_id`, `requested_account_id`, `resolved_account_id`, `resolved_account_name`, `resolved_provider_id`, `resolved_model_id`, `prompt_text`, `status` (`queued | running | awaiting_approval | disconnected | needs_review | completed | stopped | error`), `connection_state` (`online | disconnected | reconciled`), `stop_requested`, `approval_id`, `approval_summary`, `approval_decision`, `approval_outcome` (`none | pending | approved_executed | declined_blocked | uncertain`), `progress_stage`, `progress_text`, `partial_content`, `tool_events_json`, `error_text`, `usage_record_id`, `idempotency_key`, `created_at`, `started_at`, `updated_at`, `completed_at`).
  3. **`remote_job_events`**: Durable append-only progress & reconciliation timeline (`id`, `job_id`, `seq`, `event_kind`, `detail`, `created_at`).

### B. Encrypted Remote Execution Protocol, Stop, Disconnect-During-Approval & Usage Reconciliation (`src-tauri/src/remote_jobs.rs` [NEW], `src-tauri/src/lan_service.rs`, `src-tauri/src/usage_dashboard.rs`, `src-tauri/src/team.rs`, `src-tauri/src/lib.rs`)
1. **Remote Account Capability Sync (`worker.register_capabilities`):**
   - When a paired Peer has `allow_remote_runs = 1` and connects to Home over the B.16 encrypted LAN session, it advertises its local provider account metadata (account ID, provider, display name, ready state, models, isolation support, and opaque `account_fingerprint` for shared-limit collapse) without exposing any secrets.
   - Revoking a computer immediately clears its active execution eligibility and rejects all `worker.*` RPC calls.
2. **Durable Job Dispatch, Single Executor & Live Progress (`worker.claim_job`, `worker.report_event`):**
   - Sending a chat message to a bot with `assigned_computer_id` set creates the user/assistant messages plus a durable `remote_jobs` record (`status = 'queued'`), checking that the target computer is paired (not revoked) and recording any B.10 protected-knowledge requirement.
   - The named remote computer atomically claims the job (`WHERE id = ? AND status = 'queued' AND assigned_computer_id = ?` → sets `executor_device_id`, `status = 'running'`), resolves its local account (honoring pinned `remote_account_id` or Auto, and blocking unisolated providers if B.10 protection is active), and streams progress events (`started`, `account_resolved`, `thinking`, `tool`, `delta`, `approval_requested`, `completed`, `stopped`, `error`) back to Home.
   - Home persists every milestone in `remote_jobs` / `remote_job_events`, updates the live chat message, and emits live Tauri UI events (`remote-job-event`) so the owner sees the remote computer, its exact account & model, and live progress in real time.
3. **Immediate Remote Stop (`stop_remote_job` + `worker.poll_control`):**
   - Clicking **Stop** sets `stop_requested = 1` on Home immediately, delivers the stop signal on the worker's next control/event ack, interrupts the active CLI child process via the worker's `ActiveRuns` cancellation token, and finalizes the job & assistant message as **`stopped`** (never celebrating or auto-retrying).
4. **Disconnect During Approval & Outcome Reconciliation (`decide_remote_job_approval`, `worker.reconcile_jobs`, `resolve_remote_job_review`):**
   - When a remote turn requests approval for an external action, the approval gate remains strictly on the executing host while Home mirrors a pending approval card (`status = 'awaiting_approval'`, `approval_outcome = 'pending'`).
   - If the LAN connection drops while approval is pending or while a decision is in flight:
     - Home marks `connection_state = 'disconnected'` (or `status = 'needs_review'` if an Approve/Decline decision was sent without acknowledgment) and **refuses any automatic retry or reassignment**.
     - The remote worker holds its local durable outcome (`pending | approved_executed | declined_blocked | uncertain`).
   - On reconnect, `worker.reconcile_jobs` compares every open/disconnected/`needs_review` `job_id` against the worker's authoritative outcome:
     - **`approved_executed`**: finalizes approval as completed, updates the message, ingests usage idempotently, and marks job `completed`.
     - **`declined_blocked`**: finalizes approval as declined and stops the action cleanly.
     - **`pending`**: restores the live pending approval card so the owner can approve or decline cleanly.
     - **`uncertain`** (e.g., remote host crashed mid-action): keeps the job in **`needs_review`** with explicit plain-English guidance and a manual **Mark resolved** action — zero automatic replay.
5. **Exact Cross-Computer Usage Reconciliation (`worker.report_usage`, `usage_dashboard.rs`):**
   - Remote worker submits measured usage + optional quota snapshot tagged with `computer_id = <worker_device_id>` and `remote_job_id = <job_id>`.
   - Home inserts into `usage_records` idempotently (`ON CONFLICT` / partial unique index on `remote_job_id`), preventing duplicate records even across disconnect/reconnect retries.
   - `usage_dashboard.rs` resolves `computer_id` display labels against `paired_computers` (`"Studio Linux"`) and `local_device_identity` (`"This computer"`), adds **`groupBy = "computer"`** alongside `model | day | bot | account`, ensures `sum(per-computer usage) == combined total`, and collapses shared-subscription quota snapshots across computers by `account_fingerprint`.

### C. Strictly Lazy Nothing OS UI (`src/components/MinionProfile.tsx`, `src/components/ChatWorkspace.tsx`, `src/components/RemoteJobCard.tsx` [NEW, lazy], `src/components/ComputersView.tsx`, `src/components/ProvidersView.tsx`, `src/components/UsageView.tsx`, `src/components/UsageDashboardPanel.tsx`, `src/lib/computersApi.ts`, `src/lib/browserComputers.ts`, `src/stores/computersStore.ts`)
- **Zero startup cost:** Keep `RemoteJobCard`, `ComputersView`, `ProvidersView`, `UsageView`, and `computersApi` strictly lazy-loaded (`0` bytes of B.17 remote-execution code loaded on initial 50-bot Team startup).
- **Bot Profile (`MinionProfile.tsx`):** Add a clean **Assigned computer** selector (**This computer** or any paired computer, plus optional remote account choice) clearly separated from AI Providers and Connected Apps.
- **Chat Workspace (`ChatWorkspace.tsx` + lazy `RemoteJobCard.tsx`):**
  - Shows a calm header badge when a bot is assigned remotely (e.g., `Studio Linux · Claude Code · Studio Pro`).
  - Displays live remote progress, resolved account/model, **Stop** button, inline **Approve / Decline** card during remote approval, calm **Disconnected during approval — checking outcome on return** banner with **Reconnect & check outcome**, and explicit **`Needs review`** resolution when an outcome is uncertain.
- **Computers Workspace (`ComputersView.tsx`):** Adds **Accept remote runs on this computer (OFF by default)** toggle, synced ready-account counts per paired computer, and a **Recent remote jobs** section (highlighting any `Needs review` job with one-click jump to chat).
- **AI Providers (`ProvidersView.tsx`):** Populates the existing computer picker with paired computers so the owner can inspect each computer's synced accounts (with a clear read-only note that credentials stay on that host).
- **Usage (`UsageView.tsx` / `UsageDashboardPanel.tsx`):** Adds **By computer** breakdown + named computer labels in filters and ledger rows, showing per-computer usage reconciling exactly to the combined total and single collapsed subscription limit cards for accounts shared across computers.

---

## 3. Explicit Exclusions (Deferred)
- Tailscale grants and Cloudflare Tunnel/Access remote routes (**B.18**).
- Automatic workload distribution / load balancing across multiple eligible computers (**B.19**).
- Full 2.0 cross-OS acceptance, installer integrity audit, and release readiness review (**B.20**).
- Any new npm or Rust dependencies, merge to `main`, version bump, or public release.

---

## 4. Verification Plan
1. **Native Rust (`cargo clippy --locked --all-targets -- -D warnings`, `cargo test --locked`, 3-TZ check):**
   - Migration `21 → 22` preserving all 42 v21 tables and verifying all 78 schema indexes (`45` tables total).
   - **Live encrypted loopback TCP remote-execution integration tests (`remote_jobs::tests`):**
     - Assign bot to named computer → sync remote accounts (verifying zero secrets transmitted) → dispatch durable job → verify single active executor & live progress events → **Stop** active remote job cleanly without celebrating.
     - **Disconnect during approval:** pause on remote approval → sever encrypted TCP link → verify Home marks `disconnected` / `needs_review` with zero automatic retry → reconnect → verify authoritative outcome reconciliation across all four paths (`approved_executed`, `declined_blocked`, `pending`, and `uncertain` → `needs_review` with manual resolve).
     - **B.10 isolation on remote computer:** verify protected knowledge blocks unisolated `codex`/`antigravity` remote accounts pre-execution and allows isolated `claude`/`opencode`.
     - **Usage reconciliation:** verify remote usage ingests idempotently (re-sending after reconnect produces `0` duplicates), `sum(This computer + Studio Linux) == combined total` to the exact token & micro-dollar, and one shared `account_fingerprint` across two computers renders one collapsed subscription limit.
2. **Frontend & Offline Chromium Playwright:**
   - `npm run lint` (`0`), `npm run typecheck` (`0`), `npm run build` (`0` warnings), full **40-file Vitest** suite including `src/B17RemoteRuns.test.tsx`.
   - `docs/buckets/v2-b17/verify.mjs` (`--capture` & `--no-provider --capture`, dark/light × `1100×720`/`760×520` + `880×576` 125% zoom/reduced-motion + WCAG contrast + zero overflow + zero jargon + zero startup remote-job/Computers JS), plus zero regressions across `v2-b05` through `v2-b16`.
3. **Real Windows 11 Packaged Verification:**
   - `npm run tauri build` (`M Bots_0.1.0_x64-setup.exe < 100 MB`), archive `mbots-b17.exe`.
   - Real 3-binary upgrade & rollback (`docs/buckets/v2-b17/upgrade.py`): `21 → 22 → 21` (`mbots-b16.exe` → B.17 → `mbots-b16.exe`) and `8 → 22 → 8` (`mbots-b7.exe` → B.17 → `mbots-b7.exe`).
   - Executable-isolated Windows 50-bot performance (`scripts/perf/run.mjs --skip-build` + `b17-win-perf.mjs` comparing `mbots-b16.exe` vs B.17 default-off vs B.17 populated remote jobs/usage + warm switching).
   - **Honest cross-OS disclosure:** Live encrypted TCP remote execution, stop, disconnect-during-approval reconciliation, and usage reconciliation will be verified natively on Windows 11 across independent local Home + Worker runtimes (with physical two-machine Windows ↔ Linux testing explicitly tracked for a Linux peer / B.20 cross-OS pass).
