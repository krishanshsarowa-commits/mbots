# Bucket B.13 Owner Checkpoint — Leads, Deals, Stages and Bot Ownership

- **Branch:** `b-v2-13-crm-deals` (commit `c2b6ac5`, branched from `68127e8` on `b-v2-12-crm-contacts`)
- **Status:** **Approved by product owner · 21 December 2026**
- **Builder:** Gemini 4 Neon (operating independently per explicit owner authorization while the owner's ChatGPT subscription is paused)
- **Independent GPT-6.3 Astra Review:** **Deferred** — `codex` provider unavailable while owner's ChatGPT subscription is paused; no substitute model was used. Full adversarial self-audit completed below.
- **Archived Windows Reference Binary:** `mbots-b13.exe` (schema 18, `9,764,352` bytes, SHA-256 `9494b8a46f166c2d5bf70828154252a6c70ae73b363273752ac228266baab350`) archived alongside `mbots-b12.exe`, `mbots-b11.exe`, `mbots-b10.exe`, `mbots-b09.exe`, `mbots-b08.exe`, and `mbots-b7.exe`.
- **Protected Baseline & Dependencies:** Zero new npm or Rust dependencies; `package.json`, `package-lock.json`, `src-tauri/Cargo.toml`, `src-tauri/Cargo.lock`, `src-tauri/tauri.conf.json`, `.github/workflows/*`, `scripts/perf/*`, `perf-results/linux.json`, and prior bucket artifacts (`v2-b02`–`v2-b12`) remain untouched.

---

## 1. What B.13 Delivers

1. **Additive SQLite Schema Migration 17 → 18 (`src-tauri/src/db.rs`)**
   - Bumped `LATEST_SCHEMA_VERSION = 18`, added `crm_stages` (idempotently seeded with 6 default stages: `Lead` 10%, `Qualified` 25%, `Proposal` 50%, `Negotiation` 75%, `Won` 100% `outcome='won'`, `Lost` 0% `outcome='lost'`), added `crm_deals` (integer minor-unit values `amount_minor` + 3-letter `currency`, separate nullable `manual_probability` distinct from future B.15 AI scores, validated `YYYY-MM-DD` `expected_close_date`, `closed_at`, `close_reason`, `owner_minion_id` + preserved `owner_minion_name_snapshot` / `owner_minion_role_snapshot`), and additively appended `deal_id` to `crm_activities` plus 7 targeted indexes (`52` total verified schema indexes).
   - Preserves 100% of Migrations 1–17 and existing bot/workspace files untouched, with verified rollback to both schema 17 and schema 8.
2. **Rust Pipeline, Bot Ownership, Merge Reparenting & ACL-Safe MCP Tools (`src-tauri/src/crm.rs`, `src-tauri/src/lib.rs`, `src-tauri/src/mcp_gateway.rs`)**
   - Exposed 9 new Tauri IPC commands (`list_crm_stages`, `save_crm_stage`, `reorder_crm_stages`, `delete_crm_stage`, `list_crm_deals`, `get_crm_deal_detail`, `save_crm_deal`, `move_crm_deal_stage`, `archive_crm_deal`) and extended activity/link commands with `deal_id` so deal notes, permitted messages, Library files, and chats roll up cleanly onto linked Contacts and Companies.
   - **Data Safety Hooks:** Atomic `merge_crm_contacts` and `merge_crm_companies` reparent `crm_deals` onto the surviving record without orphaning deals; `delete_minion_and_archive_library` snapshots the assigned bot's name and role onto owned deals before deletion so archived bot ownership stays visible.
   - **Stage Invariants & Audit Trail:** Moving a deal across stages logs a `stage_change` timeline item (`Moved from Lead to Proposal`), sets `closed_at` when entering `Won`/`Lost`, and clears `closed_at`/`close_reason` if reopened. Stage deletion requires reassigning any non-empty stage's deals and guarantees at least one `open`, one `won`, and one `lost` stage remain.
   - **Permission-Safe Read-Only MCP Tools:** Added `crm_list_deals` and `crm_get_deal` enforcing live B.04 per-bot Connected App access and live B.10 `can_minion_access_item` Library ACL filtering on deal timelines so bots inspecting deals can never bypass Library or Connected App permissions.
3. **Strictly Lazy Nothing OS Kanban Board, List View & Deal Inspector (`src/components/CrmDealsSection.tsx`, `src/components/CrmView.tsx`, `src/stores/crmStore.ts`, `src/lib/crmApi.ts`, `src/lib/browserCrm.ts`)**
   - Added **Deals** tab inside the lazy `CrmView` chunk (`0` bytes added to initial Team startup JS) with a persisted **`Board | List`** view switch (`settings.crm_deals_view_mode`), multi-filter bar (assigned bot, status, currency, search), separate per-currency gross stage/open totals keeping actual **Won** totals strictly separate from open pipeline, and customizable **Stages** modal.
   - **Drag-and-Drop + Full Keyboard Kanban:** Move deals across columns via native HTML5 drag-and-drop **or** keyboard (`Alt+ArrowLeft`/`Alt+ArrowRight`, `[` / `]`, accessible Move Left/Right controls, and inline Stage selectors) with `aria-live="polite"` announcements and zero document-level horizontal overflow across `1100×720`, `760×520`, and `880×576`.
   - **Deal Inspector & Cross-Links:** Inline editing of title, stage, assigned bot (with B.03 pixel face + one-click **Chat with `<Bot>`**), value/currency, expected close date, manual probability override, next step, and unified deal history, plus **Linked Deals** summaries inside B.12 Company and Contact cards.

---

## 2. Verification Evidence (Strictly Separated by Environment)

### A. Real Packaged Windows 11 Executables (Native Verification)
- **Host:** Microsoft Windows 11 Home Single Language (`10.0.26300`), Intel Core 7 240H (16 logical CPUs), 15.7 GiB RAM.
- **Packaged Windows Release Build (`npm run tauri build`):**
  - `src-tauri/target/release/mbots.exe`: `9,764,352` bytes (`9.31 MiB`), SHA-256 `9494b8a46f166c2d5bf70828154252a6c70ae73b363273752ac228266baab350`.
  - NSIS installer `M Bots_0.1.0_x64-setup.exe`: `3,761,586` bytes (`3.59 MiB`, budget `< 100 MB` **PASS**), SHA-256 `7e509a6e150b755902642d59b512d2e9d8a3f15ad7163ff9aa8fd4fc562905d0`.
- **Real 3-Binary Upgrade & Rollback (`python docs/buckets/v2-b13/upgrade.py`):**
  - Executables verified (3 distinct SHA-256 digests):
    - Real B7 (schema 8, commit `9655da97`): `bb2331670d67f6136fef8569b1bf5f247ee21f133663d89e980b76822de28bde`
    - Archived B.12 (schema 17): `3403a2b92d4354c14f473d953e1513448136a8afe152971d933646c20d6a53a8`
    - Candidate B.13 (schema 18): `9494b8a46f166c2d5bf70828154252a6c70ae73b363273752ac228266baab350`
  - **`17 → 18 → restored 17`:** Passed exact row equality across all 30 v17 tables, verified all **52 schema indexes** (45 prior + 7 new pipeline indexes) and all 6 seeded default stages, persisted Northstar 50-Seat Expansion deal + `stage_change` activity + `crm_deals_view_mode = 'list'` across candidate reopen, kept 16 workspace file SHA-256 hashes unchanged, then restored untouched schema-17 backup cleanly and reopened under archived B.12.
  - **`8 → 18 → restored 8`:** Passed exact row equality across all 16 original schema-8 tables through `8 → 9 → … → 18`, clean candidate reopen, then restored untouched schema-8 backup cleanly and relaunched real B7.
- **Executable-Isolated Windows 50-Bot Performance (`docs/buckets/v2-b13/performance.json`):**
  - Official scrubbed harness (`scripts/perf/run.mjs --skip-build`): Cold start **`483 ms` median** (`478, 483, 461, 512, 488 ms`, budget `<= 2,000 ms` **PASS**), Idle RAM working set `411.32 MiB` (`mbots.exe` `29.73 MiB` + 6 WebView2 processes), NSIS `3.59 MiB` (**PASS**).
  - Same-session isolated comparison (B.12 vs B.13 empty CRM vs B.13 populated 100 companies / 250 contacts / 150 deals / 600 activities):
    - Standalone 5-run cold start: B.12 **`502 ms`** vs B.13 empty **`499 ms`** vs B.13 populated 150-deal pipeline **`488 ms`**.
    - Paired 10-pair alternating cold start: B.12 **`484.0 ms`** vs B.13 **`486.5 ms`**.
    - 24 s settled working set (7 proc): B.12 **`394.88 MiB`** (`mbots-b12.exe` `29.54 MiB`) vs B.13 empty **`387.25 MiB`** (`mbots.exe` `29.51 MiB`) vs B.13 populated 150-deal pipeline **`386.78 MiB`** (`mbots.exe` `29.45 MiB`).
  - Warm bot switching (50 bots, 20 samples): **`33.2 ms` median / `34.0 ms` p95**.
  - Frontend bundles: Entry JS `115.76 kB` Vite gzip (`115,512 B` raw gzip — **0 bytes added at startup**); lazy chunks `CrmView` (`34.43 kB`), `CalendarView` (`11.90 kB`), `LibraryView` (`10.07 kB`), `UsageView` (`14.15 kB`) confirmed unrequested on initial Team startup.

### B. Native Rust Unit & Integration Tests
- `cargo clippy --locked --manifest-path src-tauri/Cargo.toml --all-targets -- -D warnings`: **0 warnings, 0 errors**.
- `cargo test --locked --manifest-path src-tauri/Cargo.toml`: **125 passed; 0 failed; 7 ignored** (including `migration_17_to_18_creates_deals_stages_and_preserves_crm_data`, `b13_deals_pipeline_ownership_stage_moves_merge_archive_and_acls`, and live MCP HTTP roundtrip verification of `crm_list_deals` and `crm_get_deal` ACL enforcement).
- Multi-timezone verification (`UTC`, `America/New_York`, `Asia/Kolkata`): `usage_dashboard::tests` **14/14 × 3** + `b11_calendar` **1/1 × 3** passed.

### C. Frontend Static Checks, Vitest & Offline Chromium Playwright Walkthroughs
- `npm run lint`: **0 warnings, 0 errors**.
- `npm run typecheck`: **0 errors**.
- `npm run build`: **0 warnings, 0 errors**.
- `npx vitest run --maxWorkers=2`: **36/36 test files · 175/175 tests passed** (including 3 full B.13 suites in `src/B13Deals.test.tsx`).
- Offline Chromium Playwright walkthroughs (reduced motion, WCAG contrast, zero document horizontal overflow, 8-item primary rail vertical fit at `760×520` & `880×576`, jargon check, internal-file non-leakage, zero startup CRM JS):
  - `docs/buckets/v2-b13/verify.mjs --capture`: **17/17 checks passed, 0 errors** (`20` screenshots across 5 scenes × dark/light × `1100×720`/`760×520` + `880×576` zoom; interactive gallery at `docs/buckets/v2-b13/index.html`).
  - `docs/buckets/v2-b13/verify.mjs --no-provider --capture`: **4/4 checks passed, 0 errors**.
  - Regression suites: `v2-b05` (`44/44`), `v2-b07` (`36/36`), `v2-b07-5` (`56/56`), `v2-b08` (`41/41`), `v2-b09` (`30/30`), `v2-b10` (`37/37`), `v2-b11` (`18/18`), `v2-b12` (`17/17`) — **0 regressions**.

### D. Explicitly Unverified on This Host
- **Linux and macOS native builds / installers** (`.AppImage`, `.deb`, `.dmg`) were not built on this Windows 11 host; Rust SQLite & CRM code is cross-platform and compiles cleanly on Windows MSVC.
- **7 `#[ignore]` live vendor CLI / live Chromium CDP tests** (intentionally skipped to preserve host/account isolation).
- **Independent GPT-6.3 Astra code review** (temporarily deferred while owner's ChatGPT subscription is paused).

---

## 3. Adversarial Self-Audit Notes (Issues Found & Fixed Before Checkpoint)
1. **B.12 Backwards Compatibility Preserved (`src/stores/crmStore.ts`, `src/components/CrmView.tsx`):** Kept `Contacts` as the initial CRM tab and preserved the primary rail accessible label while adding `Deals` + persisted `crm_deals_view_mode`, ensuring 100% zero regression across all B.12 Vitest and Playwright checks.
2. **Deal Inspector Scroll-to-Top Polish (`src/components/CrmDealsSection.tsx`):** Visual screenshot inspection revealed the Deal Inspector stayed scrolled down near the save button after saving changes; added `inspectorRef.current.scrollTop = 0` on save and deal switch so the updated stage badge, value, close date, and linked chips are immediately visible.
3. **Multi-Bot Ownership Capture Audit (`docs/buckets/v2-b13/verify.mjs`):** Visual screenshot inspection caught a fixture filter comparing `m.name !== bramble.id` instead of `m.id !== bramble.id`; fixed so the board and list visibly exercise distinct bots (`Bramble · Sales Executive` and `Cobalt · CFO`) and re-captured all 20 gallery screenshots.
4. **Live B.04 & B.10 ACL Parity on Deals (`src-tauri/src/crm.rs`, `src-tauri/src/mcp_gateway.rs`):** Unified B.04 per-bot Connected App and B.10 Library ACL filtering in `filter_activities_for_minion_with_conn` shared by both `crm_get_contact_history` and `crm_get_deal`, verified by live loopback MCP HTTP tests.

---

## 4. Next Step
**Bucket B.13 approved by product owner on 21 December 2026.** Proposed **Bucket B.14 (Automated customer follow-ups)** plan saved at [V2-B14-PLAN.md](V2-B14-PLAN.md) and awaiting explicit owner approval before branching `b-v2-14-follow-ups` or starting implementation. Do not merge to `main`, bump version, or publish a release without explicit approval.
