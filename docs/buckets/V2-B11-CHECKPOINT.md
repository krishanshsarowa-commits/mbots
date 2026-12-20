# Bucket B.11 Owner Checkpoint — Day, Week and Month Calendar with Upcoming Runs

- **Branch:** `b-v2-11-calendar` (commit `59ba3c8`, branched from `6e8de0d` on `b-v2-10-versions-knowledge`)
- **Status:** **Approved by product owner · 21 December 2026**
- **Builder:** Gemini 4 Neon (operating independently per explicit owner authorization while the owner's ChatGPT subscription is paused)
- **Independent GPT-6.3 Astra Review:** **Deferred** — `codex` provider unavailable while owner's ChatGPT subscription is paused; no substitute model was used. Full adversarial self-audit completed below.
- **Archived Windows Reference Binary:** `mbots-b11.exe` (schema 16, `9,347,072` bytes, SHA-256 `50af23c160bf46d3354cc82147361f9647512dd7ac90ac9bf98eddbdb3bacdde`) archived alongside `mbots-b10.exe`, `mbots-b09.exe`, `mbots-b08.exe`, and `mbots-b7.exe`.
- **Protected Baseline & Dependencies:** Zero new npm or Rust dependencies; `package.json`, `package-lock.json`, `src-tauri/Cargo.toml`, `src-tauri/Cargo.lock`, `src-tauri/tauri.conf.json`, `.github/workflows/*`, `scripts/perf/*`, `perf-results/linux.json`, and prior bucket artifacts (`v2-b02`–`v2-b10`) remain untouched.

---

## 1. What B.11 Delivers

1. **Canonical Occurrence Identity & Additive Schema Migration 15 → 16 (`db.rs`)**
   - Bumped `LATEST_SCHEMA_VERSION = 16` with purely additive columns on `automation_runs`: `occurrence_key TEXT` (canonical `"auto:{automation_id}:{scheduled_for_at}"`) and `scheduled_for_at INTEGER`, plus indexes `idx_automation_runs_occurrence` and `idx_automation_runs_scheduled_for` (32 total verified schema indexes) and full rollback support.
   - `claim_due_automations` and `begin_automation_run` stamp canonical `occurrence_key` and `scheduled_for_at` onto `"scheduled"`, `"catch_up"`, and due manual runs so Calendar, Schedules, and Morning Briefing share a single occurrence identity (ready for one-time CRM follow-up reminders in B.14).
   - Overdue runs that are skipped because `catch_up_missed = 0` or because they aged past the 12-hour catch-up window are idempotently recorded as durable `status = 'missed'` / `trigger_kind = 'missed'` rows (excluded from B7 Morning Briefing unread/completed counters so prior Briefing behavior stays intact while Calendar surfaces them cleanly).
2. **Unified Local-Wall-Clock Recurrence, Month Boundaries, DST & Clock-Change Reconciliation (`scheduler.rs`, `calendarProjection.ts`)**
   - Extended monthly schedules from `1..=28` to **`1..=31`** in Rust validation, `AutomationEditorModal`, and browser preview, clamping cleanly to the last day of shorter months (`Jan 31 → Feb 28` or `Feb 29` in leap years → `Mar 31 → Apr 30`).
   - Added DST-safe local wall-clock resolution (`resolve_local_datetime` in Rust and `resolveLocalWallTime` in TypeScript): spring-forward nonexistent wall-clock gaps advance to the next valid local instant with `clock_adjusted = true` and a plain-English note; fall-back ambiguous hours deterministically choose the first occurrence once without double-firing.
   - Added `reconcile_schedule_clock_changes` (called automatically in `SchedulerRuntime::tick_once` before claiming due runs, inside `get_calendar_range`, and on-demand via `reconcile_calendar_clock` / window focus): detects drifted future `next_run_at` timestamps after timezone or system-clock shifts and realigns them back to the schedule's exact local wall-clock time without clobbering overdue catch-up runs.
   - Added `get_calendar_range` and `reconcile_calendar_clock` Tauri IPC commands projecting recurring slots from the exact same calculator used by B7's scheduler, deduplicating against actual `automation_runs` by canonical `occurrence_key`, and guaranteeing the next real run (`is_next_run = true`) matches `automations.next_run_at`.
3. **Nothing OS Day, Week & Month Calendar with Upcoming Runs Rail (`CalendarView.tsx`, `calendarStore.ts`, `calendarApi.ts`, `Sidebar.tsx`, `App.tsx`)**
   - Added **Calendar** to the primary left rail (between Briefing and Schedules) while preserving the existing `Schedules` button and all six B.07.5 starter flows, tightening compact rail vertical spacing so all 7 primary items fit comfortably at `760 × 520` and `880 × 576` with zero clipping.
   - Kept `CalendarView` strictly lazy-loaded (`React.lazy`) with zero static imports from startup or `automationsStore`, proving zero Calendar JS loads on initial 50-bot Team startup.
   - **Week view** (default, Mon–Sun across month & year boundaries), **Day view** (24-hour timeline auto-scrolled to working hours), **Month view** (6×7 keyboard-navigable grid with arrow keys, leading/trailing adjacent months, and `+N more` overflow), persisted view preference (`settings.calendar_view_mode`), teammate & status filters, local timezone pill, and `Clock synced` badge.
   - **Upcoming Runs rail** showing chronological countdowns (`In Xh Ym`, `Tomorrow`, `In Nd`), a highlighted **Missed & Needs attention** section, and **Paused schedules** with quick Edit access.
   - **Occurrence Inspector** opening directly from any Day, Week, Month, or Upcoming card with **"Edit schedule"** launching B7's real `AutomationEditorModal` so editing a recurring schedule from Week immediately updates `automations.next_run_at` across Day, Week, Month, Upcoming Runs, and Schedules — plus **Run now**, **Pause/Resume**, **Open in chat**, **Briefing** jump, and clickable **Sources used** citations.
   - Added quick cross-links to Calendar from both `AutomationsView` and `MorningBriefingView`, with clean `Escape` close/focus recovery preserving unsent chat drafts.

---

## 2. Verification Evidence (Strictly Separated by Environment)

### A. Real Packaged Windows 11 Executables (Native Verification)
- **Host:** Microsoft Windows 11 Home Single Language (`10.0.26300`), Intel Core 7 240H (16 logical CPUs), 15.7 GiB RAM.
- **Packaged Windows Release Build (`npm run tauri build`):**
  - `src-tauri/target/release/mbots.exe`: `9,347,072` bytes (`8.91 MiB`), SHA-256 `50af23c160bf46d3354cc82147361f9647512dd7ac90ac9bf98eddbdb3bacdde`.
  - NSIS installer `M Bots_0.1.0_x64-setup.exe`: `3,625,227` bytes (`3.46 MiB`, budget `< 100 MB` **PASS**), SHA-256 `81c7b3a0c347aa48ce775685ae57192ff9087d9f649cfd9b047a407a8ce3f609`.
- **Real 3-Binary Upgrade & Rollback (`python docs/buckets/v2-b11/upgrade.py`):**
  - Executables verified (3 distinct SHA-256 digests):
    - Real B7 (schema 8, commit `9655da97`): `bb2331670d67f6136fef8569b1bf5f247ee21f133663d89e980b76822de28bde`
    - Archived B.10 (schema 15): `b038664c5979c48939fdb5471948b449422aa4f36d8777fbbe97c1fd20dc3f4b`
    - Candidate B.11 (schema 16): `50af23c160bf46d3354cc82147361f9647512dd7ac90ac9bf98eddbdb3bacdde`
  - **`15 → 16 → restored 15`:** Passed exact row equality across all 27 v15 tables, verified all 32 schema indexes (30 prior + 2 new B.11 indexes `idx_automation_runs_occurrence` and `idx_automation_runs_scheduled_for`), persisted B.11 `calendar_view_mode`, monthly day-31 schedule, canonical `occurrence_key`, and durable `'missed'` run across candidate reopen with 16 workspace file SHA-256 hashes unchanged, then restored untouched schema-15 backup cleanly and reopened under archived B.10.
  - **`8 → 16 → restored 8`:** Passed exact row equality across all 16 original schema-8 tables through `8 → 9 → ... → 16`, clean candidate reopen, then restored untouched schema-8 backup cleanly and relaunched real B7.
- **Executable-Isolated Windows 50-Bot Performance (`docs/buckets/v2-b11/performance.json`):**
  - Official scrubbed harness (`scripts/perf/run.mjs`): Cold start **`492 ms` median** (`489, 501, 529, 467, 492 ms`, budget `<= 2,000 ms` **PASS**), Idle RAM working set `414.01 MiB` (`mbots.exe` `29.67 MiB` + 6 WebView2 processes), NSIS `3.46 MiB` (**PASS**).
  - Same-session isolated comparison (B.10 vs B.11 empty vs B.11 populated 60-schedule / 200-run Calendar):
    - Standalone 5-run cold start: B.10 **`481 ms`** vs B.11 empty **`491 ms`** vs B.11 populated Calendar (`60` recurring schedules across all 5 schedule kinds + `200` historical/missed/caught-up runs) **`459 ms`**.
    - Paired 10-pair alternating cold start: B.10 **`468.0 ms`** vs B.11 **`485.0 ms`**.
    - 24 s settled working set (7 proc): B.10 **`408.14 MiB`** (`mbots-b10.exe` `29.34 MiB`) vs B.11 empty **`396.96 MiB`** (`mbots.exe` `29.54 MiB`) vs B.11 populated Calendar **`394.69 MiB`** (`mbots.exe` `30.01 MiB`).
  - Warm bot switching (50 bots, 20 samples): **`33.2 ms` median / `34.0 ms` p95**.
  - Frontend bundles: Entry JS `115.48 kB` Vite gzip (`115,247 B` zlib-9); lazy chunk `CalendarView` (`11.95 kB` Vite gzip / `11,906 B` zlib-9) confirmed strictly unrequested on initial 50-bot Team startup.

### B. Native Rust Unit & Integration Tests
- `cargo clippy --locked --manifest-path src-tauri/Cargo.toml --all-targets -- -D warnings`: **0 warnings, 0 errors**.
- `cargo test --locked --manifest-path src-tauri/Cargo.toml`: **120 passed; 0 failed; 7 ignored**, including:
  - `db::tests::migration_15_to_16_adds_occurrence_identity_and_records_missed_runs`
  - `scheduler::tests::b11_calendar_month_boundaries_leap_year_dst_clock_reconcile_and_missed_runs`
  - `scheduler::tests::schedule_calculator_handles_daily_weekdays_weekly_interval_and_monthly` (updated for monthly day `31` clamping)
- Multi-timezone verification (`TZ=UTC`, `TZ=America/New_York`, `TZ=Asia/Kolkata`): `usage_dashboard::tests` **14/14 × 3** and `b11_calendar` **1/1 × 3** passed.

### C. Frontend Static Checks, Vitest & Offline Chromium Playwright Walkthroughs
- `npm run lint`: **0 warnings, 0 errors**.
- `npm run typecheck`: **0 errors**.
- `npm run build`: **0 warnings, 0 errors**.
- `npx vitest run --maxWorkers=2`: **34/34 test files · 169/169 tests passed**, including 5 end-to-end B.11 suites in `src/B11Calendar.test.tsx`.
- Offline Chromium Playwright walkthroughs (reduced motion, WCAG contrast, zero horizontal overflow, primary-rail vertical fit at `760 × 520` & `880 × 576`, plain-English jargon check, lazy startup chunk proof):
  - `docs/buckets/v2-b11/verify.mjs --capture`: **18/18 checks passed, 0 errors** (5 scenes × light/dark × `1100 × 720` / `760 × 520` + `880 × 576` 125% zoom & reduced motion; interactive gallery at [docs/buckets/v2-b11/index.html](v2-b11/index.html)).
  - `docs/buckets/v2-b11/verify.mjs --no-provider --capture`: **4/4 checks passed, 0 errors**.
  - Regression suites: `v2-b05/verify.mjs` (`44/44`), `v2-b07/verify.mjs` (`36/36`), `v2-b07-5/verify.mjs` (`56/56`), `v2-b08/verify.mjs` (`41/41`), `v2-b09/verify.mjs` (`30/30`), `v2-b10/verify.mjs` (`37/37`) — **0 regressions**.

### D. Explicitly Unverified on This Host
- **Linux and macOS native builds / installers** (`.AppImage`, `.deb`, `.dmg`) were not built on this Windows 11 host.
- **7 `#[ignore]` live vendor CLI / live Chromium CDP smoke tests** (intentionally skipped to preserve host/account isolation).
- **Independent GPT-6.3 Astra code review** (temporarily deferred while owner's ChatGPT subscription is paused).

---

## 3. Adversarial Self-Audit Notes (Issues Found & Fixed Before Checkpoint)
1. **Vite dynamic/static chunk warning (`src/lib/calendarApi.ts`):** Eliminated Vite's mixed-import warning on `calendarProjection.ts` by switching `calendarApi.ts` to a static import (safe because `calendarApi.ts` lives exclusively inside the lazy `CalendarView` chunk), yielding a zero-warning `vite build`.
2. **Owner-friendly inspector metadata (`src/components/CalendarView.tsx`):** Moved raw canonical `occurrenceKey` (`auto:<uuid>:<ms>`) into `data-occurrence-key` on the inspector element and replaced the visible raw ID string with plain-English copy (`Synced across Calendar, Schedules, and Morning Briefing.`).
3. **Visual polish from screenshot review (`src/components/CalendarView.tsx`, `src/components/Sidebar.tsx`):**
   - Tightened compact primary rail vertical padding so all 7 top rail buttons (`Team`, `Briefing`, `Calendar`, `Schedules`, `Library`, `Apps`, `Usage`) plus `Settings` fit comfortably inside `520 px` height with zero clipping.
   - Added automatic working-hours scroll in **Day view** (scrolling 1 hour before the first event or 7 AM) so daytime runs (`10:30 AM`, `2:30 PM`) appear immediately above the fold.
   - Reduced compact `< 980 px` Upcoming Runs drawer height (`max-h-[156px]`) and hid the redundant Upcoming Runs strip in the completely empty state so `760 × 520` Week and Empty views stay clean and balanced.
4. **Midnight-rollover Vitest flake (`src/stores/usageStore.test.ts`):** Fixed a pre-existing B.07.5 test fixture (`Date.now() - 3_600_000`) that fell into yesterday's bucket when run between 00:00 and 01:00 local time, clamping it to start-of-today cleanly.

---

## 4. Next Step
**B.11 approved on 21 December 2026.** Proposed **Bucket B.12 (Contacts, companies and communication history)** in [V2-B12-PLAN.md](V2-B12-PLAN.md); awaiting explicit owner approval of the B.12 plan before branching `b-v2-12-crm-contacts` or starting implementation. Do not merge to `main`, bump version, or publish a release without explicit approval.
