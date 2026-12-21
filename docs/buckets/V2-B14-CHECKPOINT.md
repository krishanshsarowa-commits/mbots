# Bucket B.14 Owner Checkpoint — Automated Customer Follow-Ups

- **Branch:** `b-v2-14-follow-ups` (commit `87d09de`, branched from `a4147f8` on `b-v2-13-crm-deals`)
- **Status:** **Approved by product owner · 21 December 2026**
- **Builder:** Gemini 4 Neon (operating independently per explicit owner authorization while the owner's ChatGPT subscription is paused)
- **Independent GPT-6.3 Astra Review:** **Deferred** — `codex` provider unavailable while owner's ChatGPT subscription is paused; no substitute model was used. Full adversarial self-audit completed below.
- **Archived Windows Reference Binary:** `mbots-b14.exe` (schema 19, `9,964,032` bytes, SHA-256 `897ecfd7f53fd28e8f3021cc632b679bceb4d39f0ef3e20b3dea88ac629de53e`) archived alongside `mbots-b13.exe`, `mbots-b12.exe`, `mbots-b11.exe`, `mbots-b10.exe`, `mbots-b09.exe`, `mbots-b08.exe`, and `mbots-b7.exe`.
- **Protected Baseline & Dependencies:** Zero new npm or Rust dependencies; `package.json`, `package-lock.json`, `src-tauri/Cargo.toml`, `src-tauri/Cargo.lock`, `src-tauri/tauri.conf.json`, `.github/workflows/*`, `scripts/perf/*`, `perf-results/linux.json`, and prior bucket artifacts (`v2-b02`–`v2-b13`) remain untouched.

---

## 1. What B.14 Delivers

1. **Additive SQLite Schema Migration 18 → 19 (`src-tauri/src/db.rs`)**
   - Bumped `LATEST_SCHEMA_VERSION = 19` and added three linked tables plus 7 targeted indexes (`59` total verified schema indexes):
     - `crm_followups` with canonical unique `occurrence_key` (`followup:<id>`), `draft_revision`, SHA-256 `draft_hash`, separate `approved_revision`/`approved_hash`/`approved_at`, `channel_kind` (`'test_inbox' | 'connected_app'`), `attachments_json`, `stopped_reason`/`stopped_at`, and `delivered_at`.
     - `crm_followup_decisions` recording every explicit review decision (`'approved' | 'rejected' | 'invalidated' | 'stopped'`) separately from drafts and deliveries.
     - `crm_followup_deliveries` recording Local Test Inbox and approved connected-app deliveries with partial unique index `idx_crm_followup_one_delivery ON crm_followup_deliveries(followup_id) WHERE status = 'delivered'` enforcing at most **one** confirmed delivery per follow-up at the SQLite layer.
   - Updated `delete_minion_and_archive_library` to preserve `minion_name_snapshot` and `minion_role_snapshot` on follow-ups before deleting a bot.
2. **Rust Follow-Up Engine, Live Pre-Send Rechecks, Auto-Stop & Unified Calendar/Scheduler (`src-tauri/src/crm_followups.rs`, `src-tauri/src/crm.rs`, `src-tauri/src/scheduler.rs`, `src-tauri/src/mcp_gateway.rs`, `src-tauri/src/lib.rs`)**
   - **Single Schedule Identity:** Rescheduling updates `due_at` in place on the same `occurrence_key = followup:<id>`, so Calendar Day/Week/Month/Upcoming show exactly **one** occurrence on the new date and zero on the old date. B7's scheduler loop runs `process_due_crm_followups` to auto-stop opted-out/closed items and promote valid due drafts to `'pending_approval'` — **never auto-sending without explicit human approval**.
   - **Edits Invalidate Prior Approval:** Editing subject, body, recipient, destination, or attachments computes a new canonical SHA-256 `draft_hash`, bumps `draft_revision`, clears prior `approved_revision`/`approved_hash`, and logs an `'invalidated'` decision plus a customer history entry.
   - **Live Pre-Send Recheck & Safe Local Test Inbox:** Before any approval or delivery, Rust rechecks live contact `consent_status`, linked deal open/archived status, live contact email drift, `expected_draft_hash`, B.10 Library ACL + attachment version freshness (`current_version` match), connected-app status, and single-delivery uniqueness. New follow-ups default safely to the built-in **Local Test Inbox** (`test_inbox`, never sends real mail).
   - **Automatic Stop Hooks:** Marking a contact `opted_out`, merging an opted-out contact, closing a deal (`won` or `lost`), or archiving a deal atomically stops all active follow-ups for that contact/deal and records the reason in both decisions and unified customer history.
   - **IPC & Permission-Safe MCP:** Exposed 7 new Tauri IPC commands (`list_crm_followups`, `get_crm_followup_detail`, `save_crm_followup`, `reschedule_crm_followup`, `decide_crm_followup`, `stop_crm_followup`, `list_crm_test_inbox`) and read-only MCP tool `crm_list_followups` with live B.10 ACL attachment filtering.
3. **Strictly Lazy Nothing OS Follow-Ups Queue, Review Inspector, Local Test Inbox & Cross-Links (`src/components/CrmFollowupsSection.tsx`, `src/components/CrmView.tsx`, `src/components/CrmDealsSection.tsx`, `src/components/CalendarView.tsx`, `src/components/MorningBriefingView.tsx`, `src/App.tsx`, `src/lib/calendarProjection.ts`, `src/lib/crmApi.ts`, `src/lib/browserCrm.ts`, `src/stores/crmStore.ts`)**
   - Added **Follow-ups** tab inside the lazy `CrmView` chunk (`0` bytes added to Team startup JS), plus quick **`Schedule follow-up`** buttons on open Deal Inspectors and eligible Contact profiles.
   - Built **Follow-up Review Inspector** with in-place **Change date**, draft editor with live drift/stale-attachment banners and one-click refresh, **Reject draft** / **Approve only** / **Approve & send to Test Inbox** / **Stop follow-up**, separate **Decisions** and **Confirmed deliveries** ledgers lifted above locked drafts once delivered or stopped, and the **Local Test Inbox** modal.
   - Wired deep links across **Calendar** (`Review follow-up in CRM`, `Open deal`), **Morning Briefing** (`Customer follow-ups waiting for review` lazy section), and **CRM** (`View on Calendar`, linked Deal/Contact/Company chips) while keeping unsent drafts and `Escape` focus recovery intact.

---

## 2. Verification Evidence (Strictly Separated by Environment)

### A. Real Packaged Windows 11 Executables (Native Verification)
- **Host:** Microsoft Windows 11 Home Single Language (`10.0.26300`), Intel Core 7 240H (16 logical CPUs), 15.7 GiB RAM.
- **Packaged Windows Release Build (`npm run tauri build`):**
  - `src-tauri/target/release/mbots.exe`: `9,964,032` bytes (`9.50 MiB`), SHA-256 `897ecfd7f53fd28e8f3021cc632b679bceb4d39f0ef3e20b3dea88ac629de53e`.
  - NSIS installer `M Bots_0.1.0_x64-setup.exe`: `3,827,571` bytes (`3.65 MiB`, budget `< 100 MB` **PASS**), SHA-256 `59753d8b2eae8f8d0e93b762ef7f31fdcaead03ea9d6ea9f97fcf5702d975033`.
- **Real 3-Binary Upgrade & Rollback (`python docs/buckets/v2-b14/upgrade.py`):**
  - Executables verified (3 distinct SHA-256 digests):
    - Real B7 (schema 8, commit `9655da97`): `bb2331670d67f6136fef8569b1bf5f247ee21f133663d89e980b76822de28bde`
    - Archived B.13 (schema 18): `9494b8a46f166c2d5bf70828154252a6c70ae73b363273752ac228266baab350`
    - Candidate B.14 (schema 19): `897ecfd7f53fd28e8f3021cc632b679bceb4d39f0ef3e20b3dea88ac629de53e`
  - **`18 → 19 → restored 18`:** Passed exact row equality across all 32 v18 tables, verified all **35 tables** and **59 schema indexes** (52 prior + 7 new follow-up indexes), confirmed partial unique index `idx_crm_followup_one_delivery` rejects a second `'delivered'` row with `sqlite3.IntegrityError`, persisted follow-up + decisions + 1 Local Test Inbox delivery across candidate reopen, kept 16 workspace file SHA-256 hashes unchanged, then restored untouched schema-18 backup cleanly and reopened under archived B.13.
  - **`8 → 19 → restored 8`:** Passed exact row equality across all 16 original schema-8 tables through `8 → 9 → … → 19`, clean candidate reopen, then restored untouched schema-8 backup cleanly and relaunched real B7.
- **Executable-Isolated Windows 50-Bot Performance (`docs/buckets/v2-b14/performance.json`):**
  - Official scrubbed harness (`scripts/perf/run.mjs --skip-build`): Cold start **`466 ms` median** (`466, 465, 462, 519, 546 ms`, budget `<= 2,000 ms` **PASS**), Idle RAM working set `411.96 MiB` (`mbots.exe` `29.74 MiB` + 6 WebView2 processes), NSIS `3.65 MiB` (**PASS**).
  - Same-session isolated comparison (B.13 vs B.14 empty CRM vs B.14 populated 100 companies / 250 contacts / 150 deals / 120 follow-ups / 600 activities):
    - Standalone 5-run cold start: B.13 **`495 ms`** vs B.14 empty **`511 ms`** vs B.14 populated 120 follow-ups **`488 ms`**.
    - Paired 10-pair alternating cold start: B.13 **`487 ms`** vs B.14 **`478 ms`**.
    - 24 s settled working set (7 proc): B.13 **`394.68 MiB`** (`mbots-b13.exe` `29.59 MiB`) vs B.14 empty **`387.95 MiB`** (`mbots.exe` `29.71 MiB`) vs B.14 populated 120 follow-ups **`388.48 MiB`** (`mbots.exe` `29.66 MiB`).
  - Warm bot switching (50 bots, 20 samples): **`33.3 ms` median / `34.7 ms` p95**.
  - Frontend bundles: Entry JS `115.70 kB` raw gzip (`115.95 kB` Vite — **0 bytes added to startup**); lazy chunks `CrmView` (`34.33 kB`), `crmApi` (`15.61 kB`), `CalendarView` (`12.94 kB`), `LibraryView` (`10.07 kB`), `UsageView` (`14.16 kB`) confirmed unrequested on initial Team startup.

### B. Native Rust Unit & Integration Tests
- `cargo clippy --locked --manifest-path src-tauri/Cargo.toml --all-targets -- -D warnings`: **0 warnings, 0 errors**.
- `cargo test --locked --manifest-path src-tauri/Cargo.toml`: **127 passed; 0 failed; 7 ignored** (including `migration_18_to_19_creates_followup_tables_and_preserves_deals` and `b14_schedule_reschedule_reject_revise_invalidate_approve_one_delivery_and_auto_stop`).
- Multi-timezone verification (`UTC`, `America/New_York`, `Asia/Kolkata`): `usage_dashboard::tests` **14/14 × 3** + `b11_calendar` **1/1 × 3** + `b14_schedule` **1/1 × 3** passed.

### C. Frontend Static Checks, Vitest & Offline Chromium Playwright Walkthroughs
- `npm run lint`: **0 warnings, 0 errors**.
- `npm run typecheck`: **0 errors**.
- `npm run build`: **0 warnings, 0 errors**.
- `npx vitest run --maxWorkers=2`: **37/37 test files · 177/177 tests passed** (including `src/B14Followups.test.tsx`).
- Offline Chromium Playwright walkthroughs (reduced motion, WCAG contrast, zero document horizontal overflow, 8-item primary rail vertical fit at `760×520` & `880×576`, jargon check, internal-file non-leakage, zero startup CRM/Calendar JS):
  - `docs/buckets/v2-b14/verify.mjs --capture`: **17/17 checks passed, 0 errors** (`20` screenshots across 5 scenes × dark/light × `1100×720`/`760×520` + `880×576` zoom; interactive gallery at `docs/buckets/v2-b14/index.html`).
  - `docs/buckets/v2-b14/verify.mjs --no-provider --capture`: **4/4 checks passed, 0 errors**.
  - Regression suites: `v2-b05` (`44/44`), `v2-b07` (`36/36`), `v2-b07-5` (`56/56`), `v2-b08` (`41/41`), `v2-b09` (`30/30`), `v2-b10` (`37/37`), `v2-b11` (`18/18`), `v2-b12` (`17/17`), `v2-b13` (`17/17`) — **0 regressions**.

### D. Explicitly Unverified on This Host
- **Linux and macOS native builds / installers** (`.AppImage`, `.deb`, `.dmg`) were not built on this Windows 11 host; Rust SQLite & follow-up code is cross-platform and compiles cleanly on Windows MSVC.
- **7 `#[ignore]` live vendor CLI / live Chromium CDP tests** (intentionally skipped to preserve host/account isolation).
- **Independent GPT-6.3 Astra code review** (temporarily deferred while owner's ChatGPT subscription is paused).

---

## 3. Adversarial Self-Audit Notes (Issues Found & Fixed Before Checkpoint)
1. **Follow-Up Modal Async Reset Guard (`src/components/CrmFollowupsSection.tsx`):** Vitest caught that `FollowupFormModal`'s initialization effect depended on `[contacts, deals, open, preset]`, causing in-flight `loadDirectory`/`loadPipeline` refreshes to clear user inputs mid-typing; scoped initialization strictly to `[open, preset]` reading snapshots from `useCrmStore.getState()`.
2. **Browser Library ACL & Version Schema Parity (`src/lib/browserCrm.ts`, `docs/buckets/v2-b14/verify.mjs`):** Aligned preview Library attachment checks with `BrowserLibraryState`'s flat `grants` (`grantKind`) and `versions` arrays so live B.10 role/bot ACL and version-freshness enforcement matches Rust identically.
3. **Visual Screenshot Polish (`src/components/CrmFollowupsSection.tsx`, `src/components/CrmView.tsx`):** Visual inspection of the captured screenshots caught three UX refinements: lifting the separate **Decisions** and **Confirmed deliveries** ledgers above the locked draft form once delivered or stopped so outcomes are immediately visible above the fold; formatting `consentSnapshot` in plain English (`Opted in` / `Opted out` / `Consent unknown`) instead of raw snake_case; and removing a redundant header `Test Inbox` chip while inside the Follow-ups tab.
4. **Calendar Chunk Isolation (`src/lib/calendarProjection.ts`):** Read follow-up occurrences cleanly from the local preview store without importing `browserCrm.ts`, keeping `CalendarView` and `CrmView` strictly lazy-split and zero-cost on Team startup (`index-*.js` gzip `115.70 kB`).

---

## 4. Next Step
**Bucket B.14 approved by product owner on 21 December 2026.** Proposed **Bucket B.15 (AI research, lead scoring, forecasts and sales reports)** plan saved at [V2-B15-PLAN.md](V2-B15-PLAN.md) and awaiting explicit owner approval before branching `b-v2-15-crm-reports` or starting implementation. Do not merge to `main`, bump version, or publish a release without explicit approval.
