# Bucket B.17 Checkpoint — Assign a Bot to a Computer and Run Remotely

- **Status:** Approved by product owner (22 December 2026) — approved schema-22 reference binary `mbots-b17.exe` archived (`10,826,752` bytes, SHA-256 `ba34be7d77c6a28a5283588541b877ff225490c9a1c15650e46a352efd125e31`).
- **Branch:** `b-v2-17-remote-execution` (`b59df1c`)
- **Plan:** [V2-B17-PLAN.md](V2-B17-PLAN.md)
- **Review Gallery:** [v2-b17/index.html](v2-b17/index.html) (`6` scenes × light/dark × `1100 × 720` & `760 × 520`, plus `880 × 576` reduced motion and `--no-provider` default-off state)
- **Performance Record:** [v2-b17/performance.json](v2-b17/performance.json)
- **Upgrade/Rollback Script:** [v2-b17/upgrade.py](v2-b17/upgrade.py)
- **Playwright Walkthrough:** [v2-b17/verify.mjs](v2-b17/verify.mjs)
- **Owner Checkpoint Goal:** *"Send work to a named computer, see its account and live progress, stop it, and reconcile per-computer usage with the combined total. Disconnect during approval and check the outcome on return."*

---

## 1. What Was Built

### Additive Schema Migration 21 → 22 & Durable Remote Job Engine (`src-tauri/src/db.rs`, `src-tauri/src/remote_jobs.rs`)
- **Schema v22 (45 tables, 78 verified schema indexes):**
  - Additive columns `minions.assigned_computer_id`, `minions.remote_account_id`, `local_device_identity.allow_remote_runs` (defaults strictly to `0` / OFF), and `usage_records.remote_job_id`.
  - New tables `remote_computer_accounts`, `remote_jobs`, and `remote_job_events`, plus 7 new indexes (`idx_usage_records_remote_job`, `idx_remote_accounts_computer`, `idx_remote_jobs_computer_status`, `idx_remote_jobs_thread`, `idx_remote_jobs_minion`, `idx_remote_jobs_idempotency`, `idx_remote_job_events_job`).
  - Clean reversible rollback helper `drop_v22_tables_and_columns` chained from v21.
- **Zero-Extra-Port Encrypted Worker Transport (`src-tauri/src/lan_service.rs`, `src-tauri/src/lib.rs`):**
  - Extended Home's existing X25519 + ChaCha20-HMAC-SHA256 encrypted TCP service with 6 authenticated `worker.*` RPC methods (`worker.register_capabilities`, `worker.claim_job`, `worker.report_event`, `worker.poll_control`, `worker.reconcile_jobs`, `worker.report_usage`), all requiring `workspace_read_write` scope and active non-revoked pairing.
  - Zero extra firewall ports opened on workers; session disconnect automatically invokes `mark_remote_computer_disconnected` so in-flight runs and pending approvals transition immediately to `disconnected` without silent retry.
  - Registered 10 Tauri IPC commands (`set_minion_assigned_computer`, `list_remote_computer_accounts`, `sync_local_capabilities_to_home`, `dispatch_remote_job`, `list_remote_jobs`, `get_remote_job_detail`, `stop_remote_job`, `decide_remote_job_approval`, `resolve_remote_job_review`, `reconcile_remote_computer_jobs`).
- **Single-Executor Idempotency, Disconnect Reconciliation & B.10 Isolation:**
  - Every remote job receives a durable ID, atomic single-executor claim (`executor_device_id`), optional `idempotency_key`, and structured live progress/tool/approval event log.
  - Stopping a run records `stop_requested = 1` and transitions cleanly to `stopped` (never celebrating).
  - Disconnecting during remote approval never silently retries side-effecting work; on return, `reconcile_worker_jobs` records authoritative worker outcomes (`approved_executed` → `completed`, `declined_blocked` → `stopped`, `pending` → `awaiting_approval`, or `uncertain` → explicit **`Needs review`** requiring manual owner confirmation via `resolve_remote_job_review`).
  - Pre-execution B.10 Protected Knowledge Isolation check blocks unrestricted remote providers (`codex`, `antigravity`) before dispatching when restricted Library knowledge is active.
- **Per-Computer Usage Reconciliation & Shared Subscription Quota Collapse (`src-tauri/src/usage_dashboard.rs`, `src/lib/browserUsage.ts`):**
  - Added `"computer"` to Usage Breakdown dimensions (`Model | Day | Bot | Account | Computer`) resolving paired computer display names (`This computer`, `Studio Linux`) across breakdowns, ledger rows, facets, and collapsed quota cards.
  - Idempotent remote usage ingestion (`usage_records.remote_job_id` unique index / `dedupKey`) ensures remote runs never double-count across reconnects, while non-local read-only mirror rows (`auto_eligible = 0`) let `collapse_quota_windows_with_conn` collapse local + remote accounts with matching `vendor_account_fingerprint` into **one** shared subscription limit card without affecting local Auto/Fixed routing.

### Strictly Lazy Frontend Experience & Browser Parity
- **Bot Assignment & Remote Accounts:** [MinionProfile.tsx](../../src/components/MinionProfile.tsx) adds **Assigned computer** (`This computer` vs paired computers) and **Remote AI account** selectors; [ProvidersView.tsx](../../src/components/ProvidersView.tsx) populates its left **Computer** switcher with paired computers showing read-only synced accounts and explicit *"Sign-in and credentials stay strictly on <Computer>"* guidance.
- **Chat Dispatch, Live Progress, Stop & Approval Reconciliation:** [ChatWorkspace.tsx](../../src/components/ChatWorkspace.tsx) displays a compact header target badge and composer target footer for remotely assigned bots, dispatches via `dispatchRemoteJob`, refreshes persisted user/assistant thread messages via `refreshScheduledMessages`, and strictly lazy-loads [RemoteJobCard.tsx](../../src/components/RemoteJobCard.tsx) (`2.75 kB` gzip) for live progress, **Stop**, inline remote **Approve / Decline**, **Disconnected during approval** + **Reconnect & check outcome**, and **`Needs review`** resolution.
- **Paired Computers Opt-In & Recent Remote Runs:** [ComputersView.tsx](../../src/components/ComputersView.tsx) adds the default-OFF **"Accept remote bot runs on this computer"** toggle, displays ready synced account counts per paired computer, and lists **Recent remote runs** with one-click jump back to Chat.
- **Usage By Computer:** [UsageDashboardPanel.tsx](../../src/components/UsageDashboardPanel.tsx), [UsageView.tsx](../../src/components/UsageView.tsx), [usageApi.ts](../../src/lib/usageApi.ts), and [browserUsage.ts](../../src/lib/browserUsage.ts) add the **Computer** breakdown tab with drill-down filtering.
- **Strict Lazy Loading & Zero New Dependencies:** `package.json`, `package-lock.json`, `src-tauri/Cargo.toml`, `src-tauri/Cargo.lock`, `src-tauri/tauri.conf.json`, `.github/workflows/*`, `scripts/perf/*`, `perf-results/linux.json`, and `docs/buckets/v2-b02..v2-b16` remain completely untouched.

---

## 2. Verification Summary (Native Windows 11)

| Suite / Check | Result | Details |
|---|---|---|
| Rust Clippy (`cargo clippy --locked --all-targets -- -D warnings`) | **PASS** | `0` warnings |
| Rust Tests (`cargo test --locked`) | **PASS** | **138 passed; 0 failed; 7 ignored** — includes `migration_21_to_22_creates_remote_job_tables_and_preserves_b16_pairing` and live dual-instance encrypted loopback TCP `b17_remote_assign_live_progress_stop_disconnect_approval_isolation_and_usage_reconcile` |
| 3-Timezone Rust Verification (`UTC`, `America/New_York`, `Asia/Kolkata`) | **PASS** | `usage_dashboard::tests` `14/14 × 3`, `b11_calendar` `1/1 × 3`, `b16_lan` `1/1 × 3`, `b17_remote` `1/1 × 3` |
| ESLint & TypeScript (`npm run lint`, `npm run typecheck`) | **PASS** | `0` errors, `0` warnings |
| Production Vite Build (`npm run build`) | **PASS** | `0` warnings; `index` `119.14 kB` Vite gzip (`118,917` B level-9 gzip); strictly lazy `RemoteJobCard` (`2.75 kB`), `ComputersView` (`8.02 kB`), `RemoteWorkspaceView` (`3.64 kB`), `computersApi` (`9.19 kB`) |
| Full Vitest Suite (`npx vitest run --maxWorkers=1`) | **PASS** | **40/40 files · 185/185 tests passed** (including `B17RemoteRuns.test.tsx` `4/4` and `B08AutoFallback.test.tsx`) |
| B.17 Offline Chromium Playwright (`v2-b17/verify.mjs`) | **PASS** | `30` checks across dark/light × `1100×720` / `760×520` / `880×576` (125% zoom + reduced motion) + `1` `--no-provider` empty check, `0` console/page errors, `0` startup remote chunks requested |
| Prior-Bucket Playwright Regressions | **11/12 PASS (1 fixture expiry noted)** | Passed: `v2-b05` (`44`), `v2-b07` (`36`), `v2-b07-5` (`56`), `v2-b09` (`30`), `v2-b10` (`37`), `v2-b11` (`18`), `v2-b12` (`17`), `v2-b13` (`17`), `v2-b14` (`17`), `v2-b15` (`20`), `v2-b16` (`25`). Note on `v2-b08`: protected `docs/buckets/v2-b08/verify.mjs` hardcodes `ANCHOR_MS = 2026-12-20T10:30:00Z` with a 24-hour Claude quota `resetsAt` (`2026-12-21T10:30:00Z`), which naturally expired against real wall-clock `Date.now()` after `2026-12-21T10:30Z`; `docs/buckets/v2-b08` was left untouched and all B.08 Auto/fallback logic passed `100%` in `B08AutoFallback.test.tsx`. |
| Packaged Windows Release (`npm run tauri build`) | **PASS** | `mbots.exe` `10,826,752 B` (`10.33 MiB`, SHA-256 `ba34be7d…`), NSIS `M Bots_0.1.0_x64-setup.exe` `4,114,392 B` (`3.92 MiB`, `< 100 MB` **PASS**) |
| Real 3-Binary Upgrade & Rollback (`v2-b17/upgrade.py`) | **PASS** | `21 → 22 → restored 21` (`mbots-b16.exe` → B.17 `mbots.exe` → `mbots-b16.exe`) across all 42 prior tables, 45 total tables, 78 verified schema indexes, `allow_remote_runs=0` default, B.17 reopen persistence, and 16 workspace files unchanged; `8 → 22 → restored 8` (`mbots-b7.exe` → B.17 `mbots.exe` → `mbots-b7.exe`) across all 16 original B7 tables |
| 50-Bot Windows 11 Performance (`performance.json`) | **PASS** | Official scrubbed `scripts/perf/run.mjs`: **`904 ms`** median (`<= 2,000 ms` **PASS**). Executable-isolated 10-pair cold start: B.16 **`887 ms`** vs B.17 **`889.5 ms`** (`+2.5 ms`). Populated remote workspace (`15` peers, `30` accounts, `120` jobs & usage rows): **`881 ms`** cold start median, 24 s settled working set **`389.32 MiB`** (`mbots.exe` `30.17 MiB`, vs `389.39 MiB` default-off and `403.46 MiB` B.16 same-session). Warm 50-bot switch: **`32.8 ms`** median (`p95 = 40.7 ms`). |

---

## 3. Live vs. Simulated & Explicitly Deferred

- **Verified live natively on Windows 11:** Dual-instance encrypted X25519 + ChaCha20-HMAC-SHA256 loopback TCP capability sync (`worker.register_capabilities`), atomic job claim (`worker.claim_job`), live progress & stop (`worker.report_event`, `worker.poll_control`), real TCP socket drop mid-approval → `disconnected` → reconnect outcome reconciliation (`approved_executed`, `declined_blocked`, `pending`, `uncertain` → `needs_review`), B.10 protected-knowledge isolation blocking, idempotent remote usage ingestion + shared vendor-fingerprint quota collapse, real packaged 3-binary `21 → 22 → 21` & `8 → 22 → 8` upgrade/rollback, and idle 50-bot benchmarks.
- **Simulated in browser preview / Playwright:** `browserComputers.ts` simulates worker progress ticks, remote approval prompts, and disconnect/reconnect outcomes over localStorage for deterministic offline UI inspection and Vitest parity.
- **Explicitly deferred (not executed on this single Windows 11 host):**
  1. Physical two-machine Windows ↔ Linux LAN remote-execution pass (deferred to Linux peer / B.20 cross-OS acceptance pass).
  2. Native Linux/macOS binary builds and the 7 `#[ignore]` live vendor CLI / Chromium CDP smoke tests.
  3. Independent GPT-6.3 Astra review (deferred per explicit owner authorization while the ChatGPT subscription is paused; no substitute reviewer used).
