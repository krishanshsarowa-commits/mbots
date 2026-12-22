# Bucket B.19 Owner Checkpoint — Automatic Workload Distribution

- **Status:** Approved by product owner (archived Windows schema-24 reference binary `mbots-b19.exe`, SHA-256 `204e50d82a2c1c8f13e44d88569268a29e26226673dc9dd3a5b68d9760b3ae73`)
- **Branch:** `b-v2-19-workload-distribution`
- **Approved Plan:** [V2-B19-PLAN.md](V2-B19-PLAN.md)
- **Interactive Gallery:** [v2-b19/index.html](v2-b19/index.html) (`5` scenes × dark/light × `1100×720` and `760×520`)
- **Performance Record:** [v2-b19/performance.json](v2-b19/performance.json)

## Owner Checkpoint Criteria

> *Distribute independent tasks across two eligible machines. Take one offline. Respect pinned assignments, permissions, budgets and uncertain outcomes without repeating an action.*

## What Was Delivered

### 1. Additive Schema Migration `23 → 24` (`src-tauri/src/db.rs`)
- Wrapped strictly in `BEGIN IMMEDIATE` (`TransactionBehavior::Immediate`), bringing the schema to **47 tables and 83 verified schema indexes** cleanly reversible to schema 23 and schema 8:
  - `minions.computer_assignment_mode TEXT NOT NULL DEFAULT 'pinned' CHECK (computer_assignment_mode IN ('pinned', 'auto'))` — existing bots default strictly to `'pinned'` on upgrade so no bot ever switches computers silently.
  - `local_device_identity.auto_distribute_enabled INTEGER NOT NULL DEFAULT 0` — automatic workload distribution starts **OFF** by default (opt-in only, zero startup overhead) — and `local_device_identity.max_concurrent_jobs INTEGER NOT NULL DEFAULT 2`.
  - `paired_computers.auto_eligible INTEGER NOT NULL DEFAULT 1` and `paired_computers.max_concurrent_jobs INTEGER NOT NULL DEFAULT 2`.
  - Durable `workload_queue_items` table with `idempotency_key`, `placement_mode`, `has_side_effect_risk`, `requires_browser`, `requires_connected_app_id`, `requires_protected_knowledge`, `decision_reason`, `excluded_candidates_json`, `single_executor_lease_id`, `attempt_count`, and `reassigned_from_computer_id`, plus 3 indexes (`idx_workload_queue_status`, `idx_workload_queue_computer`, `idx_workload_queue_idempotency`).

### 2. Deterministic Workload Distributor & Single-Executor Safety Engine (`src-tauri/src/workload.rs`, `src-tauri/src/lib.rs`)
- **Balanced Multi-Machine Placement:** Evaluates online, non-revoked, `auto_eligible = 1` computers with available concurrency slots, ranking by least active load, load ratio, quota headroom, and exact-tie local preference (avoiding unnecessary network hops on task #1 while spreading concurrent tasks across eligible machines).
- **Pinned Assignments Always Win:** Bots pinned to *This computer* or a specific paired computer never move automatically; if their pinned machine is offline, revoked, or over budget, the task visibly pauses (`paused_offline`) or blocks (`blocked`) with a plain-English reason.
- **Host-Bound Permissions & B.10 Isolation:** Browser control (`requires_browser`) and Connected App credentials/approvals (`requires_connected_app_id`) stay strictly on their host computer (`local`). Tasks requiring protected Library knowledge (`requires_protected_knowledge`) exclude any machine lacking a ready isolated `claude` or `opencode` account.
- **Budgets & Quotas Respected:** Evaluates active `usage_budgets` (workspace, bot, provider, account) and latest `provider_quota_snapshots` before placement; over-budget or quota-exhausted machines are visibly excluded with clear plain-English reasons.
- **Uncertain Outcomes Never Repeat an Action:**
  - Taking a machine offline (`handle_computer_offline`) moves any in-flight `has_side_effect_risk` task immediately to **`needs_review`** with zero automatic reassignment or retry, pauses pinned tasks (`paused_offline`), and safely moves only pre-start/read-only Auto tasks to remaining online eligible computers (`reassigned_from_computer_id`).
  - Explicit owner reconciliation (`resolve_workload_needs_review`) supports **`Confirm completed`**, **`Close without retry`**, and **`Verified not started · re-run`**.
- Registered 7 Tauri IPC commands (`get_workload_overview`, `set_auto_distribute_enabled`, `update_computer_workload_policy`, `enqueue_workload_task`, `complete_workload_item`, `handle_computer_offline`, `resolve_workload_needs_review`).

### 3. Strictly Lazy UI & Browser Preview Parity (`src/components/ComputersView.tsx`, `src/components/MinionProfile.tsx`, `src/stores/computersStore.ts`, `src/lib/computersApi.ts`, `src/lib/browserComputers.ts`)
- **Bot Profile (`MinionProfile.tsx`):** Added **`Auto (eligible computers)`** alongside `This computer (Pinned)` and `<Peer> · Pinned`, with plain-English help explaining that pinned bots stay fixed and host-bound browser/Connected App permissions stay on their host.
- **Settings → Paired Computers (`ComputersView.tsx`):** Added the **Automatic workload distribution** section (`Off (opt-in)` by default), per-computer capacity cards (online/offline state, `active / max` load, ready & isolated accounts, budget/quota alerts, `Eligible for Auto` toggle, `Max` concurrency cap `1–4`, `Take offline` button), filterable **Workload placement log** with expandable `Excluded computers (N)` audit lists, and inline reconciliation controls for `needs_review` items.
- Added zero new npm or Rust dependencies; `ComputersView` (`12.5 KiB` gzip) and `computersApi` (`15.3 KiB` gzip) remain strictly lazy (`0` bytes loaded on initial 50-bot Team startup).

## Verification Summary (Windows 11 Native)

| Suite / Gate | Command / Artifact | Result |
|---|---|---|
| Rust Clippy | `cargo clippy --locked --all-targets -- -D warnings` | **0 warnings / 0 errors** |
| Rust Tests (Migration `23 → 24` & Workload Engine) | `cargo test --locked` | **142 passed; 0 failed; 7 ignored** (`migration_23_to_24_adds_workload_distribution_and_preserves_b18_routes`, `b19_auto_distribute_across_two_machines_offline_failover_pinned_permissions_budgets_and_no_duplicate_uncertain_action`) |
| 3-Timezone Rust Determinism | `UTC`, `America/New_York`, `Asia/Kolkata` (`usage_dashboard::tests` + `b19_auto_distribute`) | **PASS** (`15 × 3` tests) |
| Frontend Lint & TypeScript | `npm run lint` · `npm run typecheck` | **0 errors / 0 warnings** |
| Frontend Unit & Integration Tests | `npx vitest run --maxWorkers=2` | **42/42 files · 191/191 tests passed** (incl. `src/B19WorkloadDistribution.test.tsx` `3/3` and `src/B08AutoFallback.test.tsx`) |
| B.19 Offline Chromium Walkthrough | `node docs/buckets/v2-b19/verify.mjs --capture` & `--no-provider --capture` | **PASS** (`20 + 4` checks, `0` console/page errors, dark/light × `1100×720` / `760×520` + `880×576` reduced motion, WCAG contrast, zero jargon, `0` startup Computers/Workload JS) |
| Prior-Bucket Playwright Regressions | `v2-b05` (`44`), `v2-b07` (`36`), `v2-b07-5` (`56`), `v2-b09` (`30`), `v2-b10` (`37`), `v2-b11` (`18`), `v2-b12` (`17`), `v2-b13` (`17`), `v2-b14` (`17`), `v2-b15` (`20`), `v2-b16` (`25`), `v2-b17` (`30`), `v2-b18` (`25`) | **PASS (0 errors across all 13 suites)**; protected `docs/buckets/v2-b08/verify.mjs` skipped due to its hardcoded `2026-12-20T10:30:00Z` fixture clock expiry (B.08 covered by `B08AutoFallback.test.tsx`) |
| Real 3-Binary Upgrade & Rollback | `python docs/buckets/v2-b19/upgrade.py mbots-b7.exe mbots-b18.exe mbots.exe` | **PASS** — `23 → 24 → restored 23` (all 46 prior tables exact, 47 total tables, 83 verified schema indexes, all 50 bots default `'pinned'`, `auto_distribute_enabled = 0`, B.19 `workload_queue_items` + `'auto'` assignment persisted across reopen, 16 workspace files unchanged) and `8 → 24 → restored 8` (all 16 B7 tables exact, real B7 relaunch clean) |
| Packaged Windows Release | `npm run tauri build` | `mbots.exe` **`10.54 MiB`** (`11,054,080` B, SHA-256 `204e50d8…`, archived as `mbots-b19.exe`), NSIS `M Bots_0.1.0_x64-setup.exe` **`3.99 MB`** (`4,186,339` B, SHA-256 `2949d92c…`, `< 100 MB` **PASS**) |
| 50-Bot Performance (Idle Host) | `scripts/perf/run.mjs --no-build --json`, `b19-win-perf.mjs`, `v2-b02/verify.mjs --timing-only` | Official scrubbed cold start **`508 ms`** median (`<= 2,000 ms` **PASS**); 10-pair alternating B.18 **`501.0 ms`** vs B.19 **`498.0 ms`**; populated B.19 workload (`50` bots / `25` Auto / `6` paired / `300` queue items) **`500 ms`** cold start & **`390.39 MiB`** 24 s working set (`mbots.exe` `29.96 MiB`); warm bot switch **`33.2 ms`** median (`34.0 ms` p95) |

## Honest Verification Scope & Deferred Items

- **Verified Live Locally (Native Windows 11):** Real SQLite Migration `23 → 24` and packaged 3-binary `23 → 24 → 23` / `8 → 24 → 8` upgrade/rollback, deterministic Rust multi-machine distribution, offline failover, pinned preservation, host-bound browser & Connected App exclusion, B.10 protected-knowledge isolation, budget & quota exclusion, zero-duplicate `needs_review` safeguarding & reconciliation, frontend Vitest (`42/42`) + offline Chromium walkthrough + 13 prior-bucket regressions, and idle 50-bot Windows performance.
- **Not Verified on This Host (Deferred to B.20 Acceptance / Multi-Machine Hardware):**
  - Physical two-machine Windows ↔ Linux multi-computer workload execution across separate hardware hosts (deferred to **Bucket B.20** cross-OS acceptance).
  - Linux and macOS native builds and the 7 `#[ignore]` live vendor CLI / Chromium CDP smoke tests.
  - **Independent GPT-6.3 Astra Review:** Remains explicitly deferred per owner instruction while the owner's ChatGPT subscription is paused (no substitute reviewer model used).
