# Bucket B.15 Owner Checkpoint — AI Research, Lead Scoring, Forecasts and Sales Reports

- **Branch:** `b-v2-15-crm-reports` (commit `8bd3ec6`, branched from `0dd7df0` on `b-v2-14-follow-ups`)
- **Status:** **Approved by product owner · 21 December 2026**
- **Builder:** Gemini 4 Neon (operating independently per explicit owner authorization while the owner's ChatGPT subscription is paused)
- **Independent GPT-6.3 Astra Review:** **Deferred** — `codex` provider unavailable while owner's ChatGPT subscription is paused; no substitute model was used. Full adversarial self-audit completed below.
- **Archived Windows Reference Binary:** `mbots-b15.exe` (schema 20, `10,163,200` bytes, SHA-256 `4601fa4a82ebbd75bc6d81d0b5df3557effda7534ba681ada91999665fbd5e55`) archived alongside `mbots-b14.exe`, `mbots-b13.exe`, `mbots-b12.exe`, `mbots-b11.exe`, `mbots-b10.exe`, `mbots-b09.exe`, `mbots-b08.exe`, and `mbots-b7.exe`.
- **Protected Baseline & Dependencies:** Zero new npm or Rust dependencies; `package.json`, `package-lock.json`, `src-tauri/Cargo.toml`, `src-tauri/Cargo.lock`, `src-tauri/tauri.conf.json`, `.github/workflows/*`, `scripts/perf/*`, `perf-results/linux.json`, and prior bucket artifacts (`v2-b02`–`v2-b14`) remain untouched.

---

## 1. What B.15 Delivers

1. **Additive SQLite Schema Migration 19 → 20 (`src-tauri/src/db.rs`)**
   - Bumped `LATEST_SCHEMA_VERSION = 20` and added three linked tables plus 6 targeted indexes (`65` total verified schema indexes; `38` tables total):
     - `crm_research_notes`: source-backed facts per deal/company/contact with `category` (`company_profile | budget_signal | stakeholder | timeline | risk | competitor | custom`), `confidence`, `source_kind` (`crm_activity | library_file | conversation | connected_app | web_url | owner_input`), `source_label`, `source_ref`, `source_version_number`, and `verified_by_owner`.
     - `crm_lead_scores`: explainable 5-factor `suggested_score` (`0..=100`), `score_band` (`high | medium | low`), serialized `factors_json`, and strictly separate `owner_override_score`, `owner_override_reason`, and `owner_override_at`.
     - `crm_score_audit_events`: durable history of research additions, owner input corrections, score recomputations, overrides, and override clears.
   - Updated `merge_crm_contacts` and `merge_crm_companies` in `src-tauri/src/crm.rs` so linked research notes reparent cleanly without loss during non-destructive merges.
2. **Rust Source-Backed Research, Explainable Scoring & Exact Multi-Currency Reports (`src-tauri/src/crm_reports.rs`, `src-tauri/src/mcp_gateway.rs`, `src-tauri/src/lib.rs`)**
   - **Explainable 5-Factor Lead Scoring (0–100):** Deterministically sums `Buyer & consent readiness` (0–20), `Verified research & signals` (0–25, applying explicit risk penalties `-10/-6/-3` and verified-signal bonuses), `Communication & evidence depth` (0–20), `Follow-up momentum` (0–15), and `Execution & close readiness` (0–20) with per-factor plain-English evidence.
   - **Strict Separation from Stage Probabilities:** Manual or default stage probability (`COALESCE(deal.manual_probability, stage.default_probability)`) is NEVER overwritten by `suggested_score` or `owner_override_score`.
   - **Exact Integer Multi-Currency Forecasts & Separate Actual Wins:** `get_crm_sales_report` computes `weighted_minor = floor((amount_minor * effective_stage_probability + 50) / 100)` strictly per currency (never mixing USD, EUR, GBP, etc.), groups open deals by stage, expected close period (`month` or `quarter`, plus an explicit `unscheduled` bucket), and assigned bot, reports actual closed-won revenue & win rate strictly separately from open pipeline, and attaches every contributing deal ID for 100% cent-accurate traceability.
   - **IPC & Live B.10 ACL-Safe MCP Tools:** Exposed 6 Tauri IPC commands (`get_crm_deal_intelligence`, `refresh_crm_deal_research`, `save_crm_research_note`, `delete_crm_research_note`, `set_crm_deal_score_override`, `get_crm_sales_report`) and 2 read-only MCP tools (`crm_get_deal_research_and_score` with live `check_library_access_for_minion_with_conn` redaction on Library-backed research notes, and `crm_get_sales_report`).
3. **Strictly Lazy Nothing OS Deal Intelligence & Sales Reports UI (`src/components/CrmReportsSection.tsx`, `src/components/CrmDealsSection.tsx`, `src/components/CrmView.tsx`, `src/lib/crmApi.ts`, `src/lib/browserCrm.ts`, `src/stores/crmStore.ts`)**
   - **Deal Inspector Intelligence Panel (`CrmDealIntelligencePanel`):** Displays **Lead Score** side-by-side with **Stage Probability** (showing exact weighted value and stating forecasts use stage probability only), 5-factor breakdown bars, inline **Override score** / **Reset**, **Refresh from CRM & Library**, **Add input**, inline **Inspect source** (opening Library files directly or revealing provenance details inline), inline **Correct input** (immediately recalculating `suggestedScore` and logging to audit history), and recent **Score & input history**.
   - **Sales Reports Tab (`CrmReportsSection`):** Added **Reports** inside the lazy `CrmView` chunk (`0` bytes added to Team startup JS) with **Monthly / Quarterly** toggle, currency & bot filters, one-click **Save to Library** (Markdown snapshot), primary-currency-first ordering, separate per-currency KPI cards (**Open Pipeline Gross**, **Weighted Forecast**, **Actual Won Separate**, **Win Rate & Closed Lost**), clickable Stage / Period / Won / Bot rows, and the inline **Underlying Deals** trace panel displaying exact `Value × Stage % = Weighted` arithmetic, separate lead score badge, verified sum footer, and one-click **Inspect deal**.

---

## 2. Verification Evidence (Strictly Separated by Environment)

### A. Real Packaged Windows 11 Executables (Native Verification)
- **Host:** Microsoft Windows 11 Home Single Language (`10.0.26300`), Intel Core 7 240H (16 logical CPUs), 15.7 GiB RAM.
- **Packaged Windows Release Build (`npm run tauri build`):**
  - `src-tauri/target/release/mbots.exe`: `10,163,200` bytes (`9.69 MiB`), SHA-256 `4601fa4a82ebbd75bc6d81d0b5df3557effda7534ba681ada91999665fbd5e55`.
  - NSIS installer `M Bots_0.1.0_x64-setup.exe`: `3,897,267` bytes (`3.72 MiB`, budget `< 100 MB` **PASS**), SHA-256 `6ba297ba99a89321fc48af2abe926e8c6d73121ecf881da394efea89f3f92a43`.
- **Real 3-Binary Upgrade & Rollback (`python docs/buckets/v2-b15/upgrade.py`):**
  - Executables verified (3 distinct SHA-256 digests):
    - Real B7 (schema 8, commit `9655da97`): `bb2331670d67f6136fef8569b1bf5f247ee21f133663d89e980b76822de28bde`
    - Archived B.14 (schema 19): `897ecfd7f53fd28e8f3021cc632b679bceb4d39f0ef3e20b3dea88ac629de53e`
    - Candidate B.15 (schema 20): `4601fa4a82ebbd75bc6d81d0b5df3557effda7534ba681ada91999665fbd5e55`
  - **`19 → 20 → restored 19`:** Passed exact row equality across all 35 v19 tables, verified all **38 tables** and **65 schema indexes** (59 prior + 6 new research/scoring indexes), persisted B.15 research note + overridden lead score (`78` suggested / `92` override) + score audit event with `manual_probability = 65` untouched across candidate reopen, kept 16 workspace file SHA-256 hashes unchanged, then restored untouched schema-19 backup cleanly and reopened under archived B.14.
  - **`8 → 20 → restored 8`:** Passed exact row equality across all 16 original schema-8 tables through `8 → 9 → … → 20`, clean candidate reopen, then restored untouched schema-8 backup cleanly and relaunched real B7.
- **Executable-Isolated Windows 50-Bot Performance (`docs/buckets/v2-b15/performance.json`):**
  - Official scrubbed harness (`scripts/perf/run.mjs --skip-build`): Cold start **`478 ms` median** (`478, 453, 443, 492, 485 ms`, budget `<= 2,000 ms` **PASS**), Idle RAM working set `410.80 MiB` (`mbots.exe` `30.04 MiB` + 6 WebView2 processes), NSIS `3.72 MiB` (**PASS**).
  - Same-session isolated comparison (B.14 vs B.15 empty CRM vs B.15 populated 100 companies / 250 contacts / 150 deals / 120 follow-ups / 300 research notes / 150 lead scores / 150 score audits / 600 activities):
    - Standalone 5-run cold start: B.14 **`495 ms`** vs B.15 empty **`492 ms`** vs B.15 populated **`502 ms`**.
    - Paired 10-pair alternating cold start: B.14 **`477 ms`** vs B.15 **`484 ms`**.
    - 24 s settled working set (7 proc): B.14 **`394.61 MiB`** (`mbots-b14.exe` `29.49 MiB`) vs B.15 empty **`390.31 MiB`** (`mbots.exe` `29.69 MiB`) vs B.15 populated **`387.22 MiB`** (`mbots.exe` `29.69 MiB`).
  - Warm bot switching (50 bots, 20 samples): **`33.3 ms` median / `34.4 ms` p95**.
  - Frontend bundles: Entry JS `115.76 kB` raw gzip (`116.00 kB` Vite); lazy chunks `CrmView` (`43.34 kB`), `crmApi` (`21.72 kB`), `CalendarView` (`12.93 kB`), `LibraryView` (`10.06 kB`), `UsageView` (`14.16 kB`) confirmed unrequested on initial Team startup.

### B. Native Rust Unit & Integration Tests
- `cargo clippy --locked --manifest-path src-tauri/Cargo.toml --all-targets -- -D warnings`: **0 warnings, 0 errors**.
- `cargo test --locked --manifest-path src-tauri/Cargo.toml`: **129 passed; 0 failed; 7 ignored** (including `migration_19_to_20_creates_research_score_tables_and_preserves_followups` and `b15_research_sources_correction_override_separation_acl_and_exact_multicurrency_traceability`).
- Multi-timezone verification (`UTC`, `America/New_York`, `Asia/Kolkata`): `usage_dashboard::tests` **14/14 × 3** + `b11_calendar` **1/1 × 3** + `b15_research` **1/1 × 3** passed.

### C. Frontend Static Checks, Vitest & Offline Chromium Playwright Walkthroughs
- `npm run lint`: **0 warnings, 0 errors**.
- `npm run typecheck`: **0 errors**.
- `npm run build`: **0 warnings, 0 errors**.
- `npx vitest run --maxWorkers=2`: **38/38 test files · 179/179 tests passed** (including `src/B15Reports.test.tsx`).
- Offline Chromium Playwright walkthroughs (reduced motion, WCAG contrast, zero document horizontal overflow, 8-item primary rail vertical fit at `760×520` & `880×576`, jargon check, internal-file non-leakage, zero startup CRM/Reports JS):
  - `docs/buckets/v2-b15/verify.mjs --capture`: **20/20 checks passed, 0 errors** (`20` screenshots across 5 scenes × dark/light × `1100×720`/`760×520` + `880×576` zoom; interactive gallery at `docs/buckets/v2-b15/index.html`).
  - `docs/buckets/v2-b15/verify.mjs --no-provider --capture`: **4/4 checks passed, 0 errors**.
  - Regression suites: `v2-b05` (`44/44`), `v2-b07` (`36/36`), `v2-b07-5` (`56/56`), `v2-b08` (`41/41`), `v2-b09` (`30/30`), `v2-b10` (`37/37`), `v2-b11` (`18/18`), `v2-b12` (`17/17`), `v2-b13` (`17/17`), `v2-b14` (`17/17`) — **0 regressions**.

### D. Explicitly Unverified on This Host
- **Linux and macOS native builds / installers** (`.AppImage`, `.deb`, `.dmg`) were not built on this Windows 11 host; Rust SQLite & reporting code is cross-platform and compiles cleanly on Windows MSVC.
- **7 `#[ignore]` live vendor CLI / live Chromium CDP tests** (intentionally skipped to preserve host/account isolation).
- **Independent GPT-6.3 Astra code review** (temporarily deferred while owner's ChatGPT subscription is paused).

---

## 3. Adversarial Self-Audit Notes (Issues Found & Fixed Before Checkpoint)
1. **Preview Storage Shape Defensive Guard (`src/lib/browserCrm.ts`):** End-to-end Playwright reload testing caught that `typeof [] === 'object'` allowed an array-typed `leadScores` field from legacy/seeded JSON to drop string deal-ID keys upon `JSON.stringify`; hardened `readState()` with `!Array.isArray(parsed.leadScores)` so overrides always persist cleanly across reloads.
2. **Primary-Currency-First Ordering (`src-tauri/src/crm_reports.rs`, `src/lib/browserCrm.ts`):** Visual inspection of the multi-currency Reports capture showed alphabetical sorting placed a smaller `EUR` pipeline ahead of the primary `USD` pipeline; switched both Rust and browser fallback to sort currencies by total volume (`openGross + wonTotal`) descending (tie-breaking by deal count, then ISO code) while keeping every currency strictly separate.
3. **Source Version Label & Disabled KPI Copy Polish (`src/components/CrmReportsSection.tsx`):** Deduplicated `Library · ` and `(v1) · v1` suffixes on Library research cards, hid `· Click to trace` on zero-won KPI cards when disabled, and guarded `scrollIntoView?.()` safely for non-DOM test environments.
4. **Live B.10 Library ACL Enforcement (`src-tauri/src/crm_reports.rs`):** Verified in Rust tests that `crm_get_deal_research_and_score` checks live `check_library_access_for_minion_with_conn` per Library-backed research note so unauthorized bots receive redacted notes (`redactedLibraryNoteCount`) and never leak restricted document summaries via CRM.

---

## 4. Next Step
**Bucket B.15 approved by product owner on 21 December 2026.** Proposed **Bucket B.16 (Pair computers on the local network)** plan saved at [V2-B16-PLAN.md](V2-B16-PLAN.md) and awaiting explicit owner approval before branching `b-v2-16-lan-pairing` or starting implementation. Do not merge to `main`, bump version, or publish a release without explicit approval.
