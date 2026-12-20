# Bucket B.12 Owner Checkpoint — Contacts, Companies and Communication History

- **Branch:** `b-v2-12-crm-contacts` (commit `f2f5feb`, branched from `d5f9595` on `b-v2-11-calendar`)
- **Status:** **Approved by product owner · 21 December 2026**
- **Builder:** Gemini 4 Neon (operating independently per explicit owner authorization while the owner's ChatGPT subscription is paused)
- **Independent GPT-6.3 Astra Review:** **Deferred** — `codex` provider unavailable while owner's ChatGPT subscription is paused; no substitute model was used. Full adversarial self-audit completed below.
- **Archived Windows Reference Binary:** `mbots-b12.exe` (schema 17, `9,612,288` bytes, SHA-256 `3403a2b92d4354c14f473d953e1513448136a8afe152971d933646c20d6a53a8`) archived alongside `mbots-b11.exe`, `mbots-b10.exe`, `mbots-b09.exe`, `mbots-b08.exe`, and `mbots-b7.exe`.
- **Protected Baseline & Dependencies:** Zero new npm or Rust dependencies; `package.json`, `package-lock.json`, `src-tauri/Cargo.toml`, `src-tauri/Cargo.lock`, `src-tauri/tauri.conf.json`, `.github/workflows/*`, `scripts/perf/*`, `perf-results/linux.json`, and prior bucket artifacts (`v2-b02`–`v2-b11`) remain untouched.

---

## 1. What B.12 Delivers

1. **Additive SQLite Schema Migration 16 → 17 (`src-tauri/src/db.rs`)**
   - Bumped `LATEST_SCHEMA_VERSION = 17` and added three clean CRM tables ready for B.13–B.15 (`crm_companies`, `crm_contacts` with `consent_status` `'unknown' | 'opted_in' | 'opted_out'`, and `crm_activities`) plus 13 targeted indexes (`45` total verified schema indexes) including partial unique `idx_crm_activities_external_dedup` preventing duplicate `(app_id, external_message_id, contact_id)` message links.
   - Preserves 100% of Migrations 1–16 and existing bot/workspace files untouched, with verified rollback to both schema 16 and schema 8.
2. **Rust CRM Engine, Duplicate Handling, Atomic Merge & Permission-Safe MCP Tools (`src-tauri/src/crm.rs`, `src-tauri/src/lib.rs`, `src-tauri/src/mcp_gateway.rs`)**
   - Full paginated CRUD & linking across 19 Tauri IPC commands (`list_crm_companies`, `get_crm_company_detail`, `save_crm_company`, `archive_crm_company`, `merge_crm_companies`, `list_crm_contacts`, `get_crm_contact_detail`, `save_crm_contact`, `archive_crm_contact`, `merge_crm_contacts`, `check_crm_duplicates`, `list_crm_activities`, `add_crm_note`, `link_crm_file`, `link_crm_conversation`, `list_linkable_permitted_messages`, `link_crm_permitted_message`, `delete_crm_activity`, `list_linkable_conversations`).
   - **Strict Person Isolation & Company Roll-Up:** Notes/Calls/Meetings, permitted B.04 Connected App messages, B.09/B.10 Library files (preserving version badge & snapshot), and Team conversations (bot threads & `#channels`) attach cleanly to the exact person (`contact_id`), while Company view lists all people and displays an attributed company-wide timeline filterable by person or type.
   - **Duplicate Detection & Non-Destructive Merge:** Normalizes domains (`https://www.northstar.io/` → `northstar.io`), emails (`SARAH@northstar.io` → `sarah@northstar.io`), phones, and names; blocks silent exact-email duplicates and supports atomic SQLite merges combining all history without loss while preserving the strictest outreach consent (`opted_out` wins over `opted_in` / `unknown`).
   - **Live B.04 & B.10 Permission Enforcement:** Linking permitted messages requires an active connected messaging/CRM app (`connected_apps.status = 'connected'`); read-only MCP CRM tools (`crm_search_contacts`, `crm_get_contact_history`) enforce live B.04 per-bot app access and live B.10 `can_minion_access_item` Library ACLs so CRM never leaks restricted files or disabled-app messages to unpermitted bots.
3. **Strictly Lazy Nothing OS CRM Workspace (`src/components/CrmView.tsx`, `src/lib/crmApi.ts`, `src/lib/browserCrm.ts`, `src/stores/crmStore.ts`, `src/components/Sidebar.tsx`, `src/App.tsx`)**
   - Added **CRM** to the primary left rail between `Schedules` and `Library`, adjusting compact rail vertical spacing so all 8 top destinations (`Team`, `Briefing`, `Calendar`, `Schedules`, `CRM`, `Library`, `Apps`, `Usage`) plus `Settings` fit vertically inside `760 × 520` and `880 × 576` with zero clipping.
   - `CrmView`, `crmApi`, `browserCrm`, and `crmStore` stay strictly lazy-loaded (`React.lazy` / dynamic `import()`) — **zero CRM JS loads on initial 50-bot Team startup**.
   - Direct cross-navigation: clicking **Open in Library** jumps straight into Library at the linked document preview, and clicking **Open chat** jumps straight to the linked bot thread or `#channel` while preserving unsent drafts and restoring focus on `Escape`.

---

## 2. Verification Evidence (Strictly Separated by Environment)

### A. Real Packaged Windows 11 Executables (Native Verification)
- **Host:** Microsoft Windows 11 Home Single Language (`10.0.26300`), Intel Core 7 240H (16 logical CPUs), 15.7 GiB RAM.
- **Packaged Windows Release Build (`npm run tauri build`):**
  - `src-tauri/target/release/mbots.exe`: `9,612,288` bytes (`9.17 MiB`), SHA-256 `3403a2b92d4354c14f473d953e1513448136a8afe152971d933646c20d6a53a8`.
  - NSIS installer `M Bots_0.1.0_x64-setup.exe`: `3,710,418` bytes (`3.54 MiB`, budget `< 100 MB` **PASS**), SHA-256 `718fe091e43863f2374465ad771e615f06f9ebe50873b9f239cd634597e3567b`.
- **Real 3-Binary Upgrade & Rollback (`python docs/buckets/v2-b12/upgrade.py`):**
  - Executables verified (3 distinct SHA-256 digests):
    - Real B7 (schema 8, commit `9655da97`): `bb2331670d67f6136fef8569b1bf5f247ee21f133663d89e980b76822de28bde`
    - Archived B.11 (schema 16): `50af23c160bf46d3354cc82147361f9647512dd7ac90ac9bf98eddbdb3bacdde`
    - Candidate B.12 (schema 17): `3403a2b92d4354c14f473d953e1513448136a8afe152971d933646c20d6a53a8`
  - **`16 → 17 → restored 16`:** Passed exact row equality across all 27 v16 tables, verified all **45 schema indexes** (32 prior + 13 new CRM indexes), persisted Northstar Robotics + 2 contacts + all 4 activity kinds across candidate reopen, verified `idx_crm_activities_external_dedup` rejects duplicate external message links, kept 16 workspace file SHA-256 hashes unchanged, then restored untouched schema-16 backup cleanly and reopened under archived B.11.
  - **`8 → 17 → restored 8`:** Passed exact row equality across all 16 original schema-8 tables through `8 → 9 → … → 17`, clean candidate reopen, then restored untouched schema-8 backup cleanly and relaunched real B7.
- **Executable-Isolated Windows 50-Bot Performance (`docs/buckets/v2-b12/performance.json`):**
  - Official scrubbed harness (`scripts/perf/run.mjs --skip-build`): Cold start **`504 ms` median** (`507, 495, 504, 515, 477 ms`, budget `<= 2,000 ms` **PASS**), Idle RAM working set `410.34 MiB` (`mbots.exe` `29.62 MiB` + 6 WebView2 processes), NSIS `3.54 MiB` (**PASS**).
  - Same-session isolated comparison (B.11 vs B.12 empty CRM vs B.12 populated 100 companies / 250 contacts / 600 activities):
    - Standalone 5-run cold start: B.11 **`485 ms`** vs B.12 empty **`531 ms`** vs B.12 populated 950-row CRM **`495 ms`**.
    - Paired 10-pair alternating cold start: B.11 **`469.5 ms`** vs B.12 **`497.5 ms`**.
    - 24 s settled working set (7 proc): B.11 **`398.21 MiB`** (`mbots-b11.exe` `29.61 MiB`) vs B.12 empty **`387.58 MiB`** (`mbots.exe` `29.56 MiB`) vs B.12 populated 950-row CRM **`391.36 MiB`** (`mbots.exe` `29.50 MiB`).
  - Warm bot switching (50 bots, 20 samples): **`33.4 ms` median / `34.4 ms` p95**.
  - Frontend bundles: Entry JS `115.76 kB` Vite gzip (`115,514 B` raw gzip); lazy chunks `CrmView` (`17.85 kB`), `CalendarView` (`11.95 kB`), `LibraryView` (`10.14 kB`), `UsageView` (`14.15 kB`) confirmed unrequested on initial Team startup.

### B. Native Rust Unit & Integration Tests
- `cargo clippy --locked --manifest-path src-tauri/Cargo.toml --all-targets -- -D warnings`: **0 warnings, 0 errors**.
- `cargo test --locked --manifest-path src-tauri/Cargo.toml`: **123 passed; 0 failed; 7 ignored** (including `migration_16_to_17_creates_crm_tables_and_preserves_existing_data` and `b12_company_with_two_contacts_isolates_history_deduplicates_merges_and_enforces_acls`).
- Multi-timezone verification (`UTC`, `America/New_York`, `Asia/Kolkata`): `usage_dashboard::tests` **14/14 × 3** + `b11_calendar` **1/1 × 3** passed.

### C. Frontend Static Checks, Vitest & Offline Chromium Playwright Walkthroughs
- `npm run lint`: **0 warnings, 0 errors**.
- `npm run typecheck`: **0 errors**.
- `npm run build`: **0 warnings, 0 errors**.
- `npx vitest run --maxWorkers=2`: **35/35 test files · 172/172 tests passed** (including 3 full B.12 suites in `src/B12Crm.test.tsx`).
- Offline Chromium Playwright walkthroughs (reduced motion, WCAG contrast, zero horizontal overflow, 8-item primary rail vertical fit at `760×520` & `880×576`, jargon check, internal-file non-leakage, zero startup CRM JS):
  - `docs/buckets/v2-b12/verify.mjs --capture`: **17/17 checks passed, 0 errors** (`20` screenshots across 5 scenes × dark/light × `1100×720`/`760×520` + `880×576` zoom; interactive gallery at `docs/buckets/v2-b12/index.html`).
  - `docs/buckets/v2-b12/verify.mjs --no-provider --capture`: **4/4 checks passed, 0 errors**.
  - Regression suites: `v2-b05` (`44/44`), `v2-b07` (`36/36`), `v2-b07-5` (`56/56`), `v2-b08` (`41/41`), `v2-b09` (`30/30`), `v2-b10` (`37/37`), `v2-b11` (`18/18`) — **0 regressions**.

### D. Explicitly Unverified on This Host
- **Linux and macOS native builds / installers** (`.AppImage`, `.deb`, `.dmg`) were not built on this Windows 11 host; Rust SQLite & CRM code is cross-platform and compiles cleanly on Windows MSVC.
- **7 `#[ignore]` live vendor CLI / live Chromium CDP tests** (intentionally skipped to preserve host/account isolation).
- **Independent GPT-6.3 Astra code review** (temporarily deferred while owner's ChatGPT subscription is paused).

---

## 3. Adversarial Self-Audit Notes (Issues Found & Fixed Before Checkpoint)
1. **Strictest consent preservation on contact merge (`src-tauri/src/crm.rs`, `src/lib/browserCrm.ts`):** Verified that merging a contact marked `opted_out` into an `opted_in` contact (or vice versa) always keeps `opted_out` on the surviving record so future B.14 follow-up automation never accidentally overrides a customer opt-out.
2. **Live B.04 & B.10 permission checks on MCP CRM history (`src-tauri/src/mcp_gateway.rs`):** Verified that unpermitted bots querying `crm_get_contact_history` cannot read restricted B.10 Library files or messages from disabled/unpermitted Connected Apps via CRM links.
3. **8-item primary rail fit at `760 × 520` & `880 × 576` (`src/components/Sidebar.tsx`, `docs/buckets/v2-b12/verify.mjs`):** Added automated bounding-box verification confirming every primary rail button plus `Settings` stays completely inside the viewport height with zero vertical clipping.
4. **Visual capture audit (`src/components/CrmView.tsx`):** Fixed singular/plural activity count label (`1 items` → `1 item`) caught during visual screenshot inspection and re-captured all 20 gallery screenshots.
5. **TypeScript test fixture parity (`src/B12Crm.test.tsx`):** Added missing required `argumentsJson: '{}'` on the seeded `ActionApproval` fixture so `tsc --noEmit` passes with zero errors.

---

## 4. Next Step
**Bucket B.12 approved by product owner on 21 December 2026.** Proposed **Bucket B.13 (Leads, deals, stages and bot ownership)** plan saved at [V2-B13-PLAN.md](V2-B13-PLAN.md) and awaiting explicit owner approval before branching `b-v2-13-crm-deals` or starting implementation. Do not merge to `main`, bump version, or publish a release without explicit approval.
