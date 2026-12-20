# M Bots 2.0 · Bucket B.11 Plan — Day, Week and Month Calendar with Upcoming Runs

**Proposal for owner review · 20 December 2026**
- **Reference:** [SECTION-B.md](../SECTION-B.md) · [V2-B10-CHECKPOINT.md](V2-B10-CHECKPOINT.md)
- **Base branch / commit:** `b-v2-10-versions-knowledge` (`d9733b0`, schema 15, archived Windows reference `mbots-b10.exe` SHA-256 `b038664c5979c48939fdb5471948b449422aa4f36d8777fbbe97c1fd20dc3f4b`)
- **Planned implementation branch (after approval):** `b-v2-11-calendar`
- **Owner checkpoint (verbatim from `SECTION-B.md`):**
  > *"Edit a recurring schedule from Week. Verify all views agree with the next real run, including month boundaries, missed runs and clock changes."*
- **Engineering principle (verbatim from `SECTION-B.md`):**
  > *"Keep one schedule and one customer history. Use B7's scheduler for recurring work and add linked, one-time CRM reminders. Store a single occurrence identity across Calendar, Briefing and CRM."*

---

## 1. Owner Experience & What You Will See

1. **Dedicated Calendar Workspace on the Primary Rail (Strictly Lazy-Loaded)**
   - Add **Calendar** to the primary left rail between **Briefing** and **Schedules** (preserving the existing `Schedules` button and all B.07.5 six mini-flow starters with zero regressions, while linking `Calendar ↔ Schedules ↔ Briefing` cleanly).
   - `CalendarView`, `calendarApi`, and `calendarProjection` load strictly on demand via `React.lazy` / dynamic `import()` — **zero Calendar JS loads on initial Team startup**.
   - Nothing OS ceramic light & graphite dark surfaces with `CALENDAR` dot-matrix heading, active date-range label, `Today` / `Previous` / `Next` controls, active local timezone pill (e.g., `Asia/Kolkata · IST` or `America/New_York · EDT`), persisted **`Day | Week | Month`** view switcher (`settings.calendar_view_mode`), bot & status filters, and `+ New schedule`.
2. **Three Synchronized Calendar Views + Upcoming Runs Panel**
   - **Day view:** 24-hour chronological timeline with current-time marker, occurrence cards showing bot avatar, schedule name, exact local time, status pill (`Next run`, `Scheduled`, `Running`, `Needs approval`, `Completed`, `Catch-up`, `Missed`, `Failed`, `Paused`), and DST adjustment badge when a spring-forward gap shifted a wall-clock run.
   - **Week view:** 7-day grid (Mon–Sun) spanning month and year boundaries seamlessly (e.g., Dec 28 – Jan 3 or Jan 26 – Feb 1). Clicking any occurrence opens an **Occurrence Inspector** with **"Edit schedule"** (launching the existing `AutomationEditorModal`), **"Run now"**, **"Pause / Resume"**, **"Open in chat"**, and **"Open in Briefing"**.
   - **Month view:** 6-row calendar grid covering leading/trailing month-boundary days, compact occurrence pills with `+N more` overflow jumping directly to Day view, and full keyboard grid navigation (`ArrowLeft/Right/Up/Down`, `Home/End`, `Enter`, `Escape`).
   - **Upcoming runs rail (collapsible / inline on `760 × 520`):** Chronological list of the next real scheduled runs matching `automations.next_run_at` to the exact timestamp, plus any missed or needs-approval runs requiring owner review.
3. **Single Source of Truth Across Views, Scheduler & Briefing**
   - Editing a recurring schedule directly from **Week** (e.g., changing time, weekdays, monthly day, catch-up setting, or pausing/resuming) saves through B7's existing `save_automation` / `set_automation_enabled` commands, recomputes `automations.next_run_at` through the shared projection engine, and immediately updates **Day**, **Week**, **Month**, **Upcoming**, **Schedules**, and the real background scheduler in unison.

---

## 2. Architecture, Timezone / DST Safety & Schema Migration 15 → 16

1. **SQLite Migration 15 → 16 (Additive, Reversible, Zero Startup Joins)**
   - Adds two nullable columns to `automation_runs`:
     - `occurrence_key TEXT` — canonical single occurrence identity (`auto:<automation_id>:<scheduled_for_ms>`), ready to be reused by Briefing and B.14 CRM follow-ups.
     - `scheduled_for_at INTEGER` — exact planned Unix ms timestamp for scheduled, caught-up, or missed runs.
   - Adds two targeted indexes: `idx_automation_runs_occurrence` on `automation_runs(occurrence_key)` and `idx_automation_runs_scheduled_for` on `automation_runs(scheduled_for_at DESC)`.
   - Preserves 100% of Migrations 1–15, existing `automations`, `automation_runs`, and workspace files untouched.
2. **Authoritative Local-Wall-Clock Recurrence & Projection Engine (`src-tauri/src/scheduler.rs` + mirrored `src/lib/calendarProjection.ts`)**
   - **Unified function:** `project_automation_occurrences(auto, range_start_ms, range_end_ms, now_ms)` shares the exact same date/time stepping primitives as `compute_next_run_at(...)` so Day, Week, Month, Upcoming, and the live B7 scheduler **cannot disagree**.
   - **Month boundaries & leap years:** Extend monthly day selection from `1..=28` to **`1..=31`** with deterministic end-of-month clamping (`min(target_day, days_in_month(year, month))`, so day 31 runs Jan 31 → Feb 28 / Feb 29 on leap years → Mar 31 → Apr 30), while preserving existing `1..=28` schedules identically.
   - **DST & clock-change correctness:**
     - Always step local calendar dates (`NaiveDate` + `NaiveTime` → local timezone) rather than adding `86,400,000 ms`, keeping wall-clock schedules anchored across 23-hour spring-forward and 25-hour fall-back days.
     - Spring-forward non-existent local times shift deterministically to the first valid local instant after the gap and annotate `clock_adjusted = true` with a plain-English note.
     - Fall-back ambiguous local times resolve deterministically to the earliest occurrence once (never double-firing).
     - **Clock-change / timezone-shift reconciliation:** Detect system timezone/offset shifts or wall-clock jumps in `reconcile_schedule_clock_changes` (called on scheduler tick and `get_calendar_range`), recomputing future `next_run_at` cleanly without silently dropping valid catch-up runs within `CATCH_UP_WINDOW_MS` (12 hours).
   - **Durable Missed-Run Recording & Reconciliation:**
     - When `claim_due_automations` encounters an overdue run (`lag_ms > 5 min`) that is skipped (`!catch_up_missed` or `lag_ms > CATCH_UP_WINDOW_MS`), record a lightweight durable `automation_runs` row with `status = 'missed'`, `trigger_kind = 'missed'`, `occurrence_key`, and `scheduled_for_at` (with idempotent uniqueness per `occurrence_key` so it can never duplicate).
     - When an overdue run triggers `"catch_up"` within 12 hours, stamp the exact `occurrence_key` and `scheduled_for_at` so Calendar reconciles that slot to its real outcome (`catch_up` → `running` / `completed` / `needs_approval` / `failed`) instead of duplicating it.
     - Keep `MorningBriefingSnapshot` metrics (`completed_count`, `failed_count`, `needs_approval_count`) strictly backwards-compatible with B7 while surfacing missed runs honestly in Calendar (and linking smoothly to Briefing / Chat).
3. **New Tauri IPC Commands (`src-tauri/src/lib.rs`)**
   - `get_calendar_range(start_ms, end_ms, now_override_ms_for_tests_none)` — reconciles clock shifts, queries `automations` + `automation_runs` in `[start_ms, end_ms]`, projects recurring occurrences, merges actual runs by `occurrence_key`, and returns `{ occurrences, upcoming, timezoneLabel, utcOffsetMinutes, clockReconciledCount }`.
   - `reconcile_calendar_clock()` — explicit clock-change / timezone refresh hook invoked when the window regains focus or detects a local timezone offset change.

---

## 3. Scope, Exclusions & Governance Constraints

- **In B.11:**
  - Calendar primary rail destination + Day, Week, Month & Upcoming runs views (light & dark, `1100 × 720`, `760 × 520`, `880 × 576`, reduced motion, full keyboard nav).
  - SQLite Migration 15 → 16 (`occurrence_key`, `scheduled_for_at`, 2 indexes).
  - Unified recurrence projection engine covering `daily`, `weekdays`, `weekly`, `monthly` (`1..=31` clamped), and `interval_hours`, across month boundaries, leap years, DST spring-forward/fall-back, system clock/timezone shifts, missed runs, and catch-up runs.
  - Edit recurring schedules inline from Week/Day/Month via `AutomationEditorModal` and verify instant agreement across all views and the real B7 scheduler.
  - Full browser preview parity (`src/lib/calendarProjection.ts` + `src/lib/calendarApi.ts` + `src/stores/calendarStore.ts`) with zero Calendar startup JS.
- **Explicitly Outside B.11 (Deferred):**
  - Contacts, Companies & CRM records (**B.12–B.13**) and one-time CRM customer follow-up reminders (**B.14** — though B.11 establishes the canonical `occurrence_key` contract B.14 will reuse).
  - Two-way Google Calendar / external calendar sync.
  - Multi-computer remote schedule execution (**B.17–B.19**).
  - New npm or Rust dependencies (zero added; reuse `chrono`, existing Lucide icons, and existing UI primitives).
  - Merge to `main`, version bump, or release publication.

---

## 4. Verification Plan (Before Stopping at the B.11 Owner Checkpoint)

1. **Native Rust Tests (`cargo clippy --all-targets -D warnings`, `cargo test --locked`, multi-TZ):**
   - Migration `15 → 16` + rollback test.
   - Multi-timezone unit & integration tests across `UTC`, `America/New_York` (spring-forward `2026-03-08` & fall-back `2026-11-01` DST), `Asia/Kolkata` (`UTC+05:30` half-hour offset), and leap/month boundaries (`Jan 31 → Feb 28/29 → Mar 31 → Apr 30`, `Dec 31 → Jan 1`).
   - Missed-run recording (`!catch_up_missed` and `> 12 h`), catch-up reconciliation (single `occurrence_key`, zero duplicate slot), and clock-jump reconciliation proving `get_calendar_range` upcoming first slot equals `automations.next_run_at` to the millisecond.
2. **Frontend Vitest (`src/B11Calendar.test.tsx` + full 34-file suite `--maxWorkers=2`):**
   - Full Owner Checkpoint walkthrough: open Calendar, switch Day / Week / Month, edit a recurring schedule from **Week**, confirm **Day, Week, Month, Upcoming, and Schedules** all agree with the exact next real run, verify month-boundary navigation (Dec→Jan, Jan 31→Feb 28/29), missed run + catch-up status display, and clock-change refresh.
3. **Offline Chromium Playwright (`docs/buckets/v2-b11/verify.mjs` + `--no-provider` + regressions `v2-b05..v2-b10`):**
   - Verify light & dark × `1100 × 720` & `760 × 520` + `880 × 576` (125% zoom), reduced motion, WCAG contrast, zero horizontal overflow, keyboard grid nav, lazy startup chunk proof (`CalendarView`, `calendarApi`, `calendarProjection` unrequested at Team startup), and capture interactive review gallery (`docs/buckets/v2-b11/index.html`).
4. **Real Packaged Windows Build, 3-Binary Upgrade/Rollback & 50-Bot Performance:**
   - Native Windows `npm run tauri build` (`mbots.exe` + NSIS installer `< 100 MB`).
   - Real 3-binary `docs/buckets/v2-b11/upgrade.py` (`15 → 16 → restored 15` against archived `mbots-b10.exe` and `8 → 16 → restored 8` against real B7 `mbots-b7.exe`).
   - Executable-isolated 50-bot Windows performance (`mbots-b10.exe` vs B.11 empty & populated 60-schedule / 200-run Calendar, paired 10-pair cold start, 8 s & 24 s working set RAM, warm bot switching, and scrubbed `scripts/perf/run.mjs`).
5. **Independent Review Governance:** Independent GPT-6.3 Astra review remains deferred per explicit owner authorization while the ChatGPT subscription is paused (no substitute reviewer model used; full adversarial self-audit documented in `V2-B11-CHECKPOINT.md`).
