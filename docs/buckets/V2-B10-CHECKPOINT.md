# Bucket B.10 Owner Checkpoint — Versions & Shared Company Knowledge

- **Branch:** `b-v2-10-versions-knowledge` (commit `d9733b0`, branched from `cabe72c` on `b-v2-09-library`)
- **Status:** **Approved by product owner · 20 December 2026**
- **Builder:** Gemini 4 Neon (operating independently per explicit owner authorization while the owner's ChatGPT subscription is paused)
- **Independent GPT-6.3 Astra Review:** **Deferred** — `codex` provider unavailable while owner's ChatGPT subscription is paused; no substitute model was used. Full adversarial self-audit completed below.
- **Archived Windows Reference Binary:** `mbots-b10.exe` (schema 15, `9,285,120` bytes, SHA-256 `b038664c5979c48939fdb5471948b449422aa4f36d8777fbbe97c1fd20dc3f4b`) archived alongside `mbots-b09.exe`, `mbots-b08.exe`, and `mbots-b7.exe`.
- **Protected Baseline & Dependencies:** Zero new npm or Rust dependencies; `package.json`, `package-lock.json`, `src-tauri/Cargo.toml`, `src-tauri/Cargo.lock`, `src-tauri/tauri.conf.json`, `.github/workflows/*`, `scripts/perf/*`, and prior bucket artifacts (`v2-b02`–`v2-b09`) remain untouched.

---

## 1. What B.10 Delivers

1. **Immutable File Version History, Historical Preview & Non-Destructive Restore (Schema 14 → 15)**
   - Added SQLite Migration 15 (`LATEST_SCHEMA_VERSION = 15`): additive `library_items` columns (`current_version`, `knowledge_scope`, `requires_isolation`), nullable `knowledge_citations_json` on `messages`, `channel_messages`, and `automation_runs`, new tables `library_item_versions`, `library_item_grants`, and `library_access_events`, automatic `v1` backfill for all pre-existing B.09 Library items, and 6 new indexes (30 total verified schema indexes).
   - Versioned uploads and replacements store immutable snapshots under `MBots/.library/versions/<item-id>/v<N>/<safe-filename>`.
   - **Replace file** writes a new `v(N+1)` with an optional change note (snapshotting the prior current version into `.library/versions/` if needed).
   - **Preview historical version** opens any prior version safely inside the preview pane, auto-scrolls to the **"Viewing historical version vN"** banner, and offers one-click **Return to current** or **Restore vN**.
   - **Non-destructive restore** creates a new immutable `v(N+1)` with `restored_from_version = target` while preserving every intermediate version (e.g., restoring `v1` creates `v3 (Restored from v1)` without deleting `v2`).
2. **Per-File Shared Company Knowledge Permissions, Revocation & Audit Log**
   - Every Library file supports three clear scopes: **Owner only** (`private`, default), **Selected roles & teammates** (`selected`, enforcing `requires_isolation = 1`), and **All bots** (`team`).
   - Added **Shared knowledge** and **Restricted** views in Library's left rail, version (`v2`) and access (`Sales Executive only` / `All bots` / `Protected`) pills on Grid cards and List rows, and an expandable **Recent access log** (`allowed`, `denied`, `blocked`, `replace`, `restore`, `publish`, `revoke`) right on the document.
   - **Revoke all access** immediately resets the item to `private` while **keeping `requires_isolation = 1` on by default** so unrestricted local CLIs cannot read newly revoked confidential files off disk (owner may explicitly lower protection if desired).
   - Replacing, restoring, tightening, or revoking access immediately invalidates `threads.cli_session_id` for threads/bots that previously read the file so stale resumed CLI sessions cannot answer from outdated or revoked context.
3. **Live ACL Enforcement Across Search, Preview, Answering & Transfers (`mcp_gateway.rs`, `team.rs`)**
   - Reserved built-in MCP knowledge tools (`knowledge_list`, `knowledge_search`, `knowledge_read`) cannot be shadowed by Connected Apps and check live SQLite ACLs on every call — including mid-session revocation.
   - Denied reads return a uniform `"Access denied."` without leaking existence, filenames, or content, and record a durable `denied` event in `library_access_events`.
   - Every verified `knowledge_read` records a server-side `KnowledgeCitation` (`itemId`, `title`, `filename`, `versionNumber`, `restoredFromVersion`, `sha256Prefix`, `knowledgeScope`) persisted onto `messages`, `channel_messages`, and `automation_runs` and rendered as clickable **"Sources used"** chips across Chat, Channels, and Morning Briefing that jump directly back to the exact file in Library.
   - Delegations and channel `@mention` handoffs perform live `"transfer"` permission checks when a parent/sender cites restricted knowledge before handing work to another teammate.
4. **Verified Execution Isolation & Honest Provider Enforcement (`cli.rs`, `routing.rs`, `scheduler.rs`, `ProvidersView.tsx`, `ModelPickerPopover.tsx`)**
   - Verified host CLI flags and implemented strict execution isolation when protected (`selected` or `requires_isolation = 1`) files exist:
     - **Claude Code (`Isolated knowledge`):** runs inside an ephemeral empty scratch `cwd` outside `MBots/` with `--tools ""`, `--disable-slash-commands`, `--setting-sources ""`, `--permission-mode plan`, `--mcp-config <ephemeral> --strict-mcp-config`, and NEVER `--dangerously-skip-permissions`.
     - **OpenCode (`Isolated knowledge`):** runs inside an ephemeral empty scratch `cwd` outside `MBots/` with `--standalone --agent mbots-knowledge-isolated`, NEVER `--auto`, and `OPENCODE_CONFIG_CONTENT` denying `*` and allowing strictly `mbots_apps*`.
     - **Codex & Antigravity (`Blocked on restricted files`):** blocked **before spawning** whenever protected Library knowledge is active, logging a `blocked_provider` audit event and surfacing a clear pre-execution banner in Chat with a **"Switch AI account"** action. Explicit backups on unisolated providers are dropped during failover, and **Auto** automatically filters strictly to verified isolated providers while disclosing `"isolated knowledge mode"` in its selection reason.

---

## 2. Verification Evidence (Strictly Separated by Environment)

### A. Real Packaged Windows 11 Executables (Native Verification)
- **Host:** Microsoft Windows 11 Home Single Language (`10.0.26300`), Intel Core 7 240H (16 logical CPUs), 15.7 GiB RAM.
- **Packaged Windows Release Build (`npm run tauri build`):**
  - `src-tauri/target/release/mbots.exe`: `9,285,120` bytes (`8.85 MiB`), SHA-256 `b038664c5979c48939fdb5471948b449422aa4f36d8777fbbe97c1fd20dc3f4b`.
  - NSIS installer `M Bots_0.1.0_x64-setup.exe`: `3,597,176` bytes (`3.43 MiB`, budget `< 100 MB` **PASS**), SHA-256 `a4abcc231c858bcc986339c8dd2458a099625411a698ac529f276812eff2ea62`.
- **Real 3-Binary Upgrade & Rollback (`python docs/buckets/v2-b10/upgrade.py`):**
  - Executables verified (3 distinct SHA-256 digests):
    - Real B7 (schema 8, commit `9655da97`): `bb2331670d67f6136fef8569b1bf5f247ee21f133663d89e980b76822de28bde`
    - Archived B.09 (schema 14): `d6944776d79487d7b9954a92f5dcdbc6af2f51861646777544a1e59b343dcf37`
    - Candidate B.10 (schema 15): `b038664c5979c48939fdb5471948b449422aa4f36d8777fbbe97c1fd20dc3f4b`
  - **`14 → 15 → restored 14`:** Passed exact row equality across all 24 v14 tables, verified automatic `v1` backfill in `library_item_versions`, verified all 30 schema indexes (24 prior + 6 new B.10 indexes), persisted B.10 version history (`v2`, `v3 restored from v1`), role grants, access audit log (`allowed` + `blocked_provider`), and `knowledge_citations_json` on `messages`/`automation_runs` across candidate reopen with 16 workspace file SHA-256 hashes unchanged, then restored untouched schema-14 backup cleanly and reopened under archived B.09.
  - **`8 → 15 → restored 8`:** Passed exact row equality across all 16 original schema-8 tables through `8 → 9 → 10 → 11 → 12 → 13 → 14 → 15`, clean candidate reopen, then restored untouched schema-8 backup cleanly and relaunched real B7.
- **Executable-Isolated Windows 50-Bot Performance (`docs/buckets/v2-b10/performance.json`):**
  - Official scrubbed harness (`scripts/perf/run.mjs`): Cold start **`537 ms` median** (`509, 489, 537, 537, 612 ms`, budget `<= 2,000 ms` **PASS**), Idle RAM working set `420.95 MiB` (`mbots.exe` `29.66 MiB` + 6 WebView2 processes), NSIS `3.43 MiB` (**PASS**).
  - Same-session isolated comparison (B.09 vs B.10 empty vs B.10 populated 120-item versioned/shared Library):
    - Standalone 5-run cold start: B.09 **`511 ms`** vs B.10 empty **`510 ms`** vs B.10 populated 120 versioned/shared items (`140` versions, `20` grants, `60` audit events, `10` folders) **`526 ms`**.
    - Paired 10-pair alternating cold start: B.09 **`497.0 ms`** vs B.10 **`504.5 ms`**.
    - 24 s settled working set (7 proc): B.09 **`406.02 MiB`** (`mbots-b09.exe` `29.41 MiB`) vs B.10 empty **`399.19 MiB`** (`mbots.exe` `29.52 MiB`) vs B.10 populated 120 items **`401.35 MiB`** (`mbots.exe` `29.36 MiB`).
  - Warm bot switching (50 bots, 20 samples): **`33.2 ms` median / `34.1 ms` p95**.
  - Frontend bundles: Entry JS `115.13 kB` Vite gzip (`114,899 B` zlib-9); lazy chunks `LibraryView` (`10.19 kB`), `LibraryPreviewPane` (`7.59 kB`), `browserLibrary` (`10.78 kB`), `libraryApi` (`2.34 kB`) confirmed strictly unrequested on initial Team startup.

### B. Native Rust Unit & Integration Tests
- `cargo clippy --locked --manifest-path src-tauri/Cargo.toml --all-targets -- -D warnings`: **0 warnings, 0 errors**.
- `cargo test --locked --manifest-path src-tauri/Cargo.toml`: **118 passed; 0 failed; 7 ignored**, including:
  - `db::tests::migration_14_to_15_backfills_v1_creates_knowledge_tables_and_persists_citations`
  - `library::tests::b10_versions_replace_restore_publish_deny_revoke_and_session_invalidation`
  - `cli::tests::b10_knowledge_isolation_enforces_claude_opencode_and_blocks_codex_antigravity` (including cross-platform mock-CLI isolated-`cwd` spawn verification)
  - `mcp_gateway::tests::b10_company_knowledge_mcp_tools_enforce_live_acl_and_capture_citations` (including mid-session revocation)
  - `routing::tests::b10_protected_knowledge_blocks_unisolated_fixed_backup_and_filters_auto`
- Multi-timezone `usage_dashboard::tests` (`UTC`, `America/New_York`, `Asia/Kolkata`): **14/14 × 3 passed**.

### C. Frontend Static Checks, Vitest & Offline Chromium Playwright Walkthroughs
- `npm run lint`: **0 warnings, 0 errors**.
- `npm run typecheck`: **0 errors**.
- `npx vitest run --maxWorkers=2`: **33/33 test files · 164/164 tests passed** (including 2 end-to-end B.10 Owner Checkpoint suites in `src/B10Knowledge.test.tsx`).
- Offline Chromium Playwright walkthroughs (reduced motion, WCAG contrast, zero horizontal overflow, internal file non-leakage, lazy startup chunk proof):
  - `docs/buckets/v2-b10/verify.mjs --capture`: **37/37 checks passed, 0 errors** (9 main scenes × light/dark × `1100×720`/`760×520` + `880×576` 125% zoom & reduced motion; interactive gallery at `docs/buckets/v2-b10/index.html`).
  - `docs/buckets/v2-b10/verify.mjs --no-provider --capture`: **4/4 checks passed, 0 errors**.
  - Regression suites: `v2-b05/verify.mjs` (`44/44`), `v2-b07/verify.mjs` (`36/36`), `v2-b07-5/verify.mjs` (`56/56`), `v2-b08/verify.mjs` (`41/41`), `v2-b09/verify.mjs` (`30/30`) — **0 regressions**.

### D. Explicitly Unverified on This Host
- **Linux and macOS native builds / installers** (`.AppImage`, `.deb`, `.dmg`) were not built on this Windows 11 host.
- **7 `#[ignore]` live vendor CLI / live Chromium CDP smoke tests** (including `cli::tests::live_knowledge_isolation_smoke`, intentionally skipped to preserve host/account isolation).
- **Independent GPT-6.3 Astra code review** (temporarily deferred while owner's ChatGPT subscription is paused).

---

## 3. Adversarial Self-Audit Notes (Issues Found & Fixed Before Checkpoint)
1. **Plain-English jargon check (`src/components/ProvidersView.tsx`, `ModelPickerPopover.tsx`, `LibraryPreviewPane.tsx`, `library.rs`, `browserLibrary.ts`):** Full Vitest regression (`B05Providers.test.tsx` & `App.test.tsx`) flagged `"CLI"` in the new provider isolation badge; replaced with crisp owner language (`"Isolated knowledge"`, `"Blocked on restricted files"`, `"Direct access"`, `"unrestricted providers"`) across UI and audit logs.
2. **Blocked-provider audit visibility on protected documents (`src-tauri/src/library.rs`, `src/lib/browserLibrary.ts`):** Updated item-level access log queries so protected documents (`selected` or `requires_isolation`) surface workspace-level `blocked_provider` events alongside item-specific `allowed`/`denied`/`replace`/`restore`/`revoke` entries.
3. **Exact-title specificity in browser preview (`src/lib/browserLibrary.ts`):** When both a restricted price sheet (`Sales only`) and a company-wide handbook (`All bots`) exist, asking an unpermitted CFO bot for the price sheet now matches the specific price sheet first and returns `Access denied` instead of falling back to the unrelated handbook.
4. **Historical preview auto-scroll & jsdom safety (`src/components/LibraryPreviewPane.tsx`):** Visual inspection of `historical-preview-v1-light-1100.png` showed the historical version banner scrolled above the fold after clicking `Preview` from the Versions section below; added `scrollBodyRef.current.scrollTop = 0` on item/version changes so the banner and historical table immediately appear at the top (compatible with both Chromium and jsdom).
5. **Filter-safe citation jumps (`src/components/LibraryView.tsx`):** Clicking a **Sources used** citation pill from Chat/Channels/Briefing resets conflicting active Library filters and falls back to `knowledgeDetail.item` so the cited document always opens cleanly even if Library was previously filtered.

---

## 4. Next Step
**B.10 approved on 20 December 2026.** Planning **Bucket B.11 (Day, Week and Month calendar with upcoming runs)** in [V2-B11-PLAN.md](V2-B11-PLAN.md); awaiting explicit owner approval of the B.11 plan before branching or starting implementation. Do not merge to `main`, bump version, or publish a release without explicit approval.
