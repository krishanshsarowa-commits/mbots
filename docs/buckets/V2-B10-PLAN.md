# Bucket B.10 Plan — Versions and Shared Company Knowledge

- **Roadmap reference:** [Section B](../SECTION-B.md) (Phase 3 · Find and reuse the team's work)
- **Baseline:** Approved B.09 on `b-v2-09-library` (commit `a8be682`, schema 14; archived Windows reference binary `mbots-b09.exe`, SHA-256 `d6944776d79487d7b9954a92f5dcdbc6af2f51861646777544a1e59b343dcf37`)
- **Planned feature branch:** `b-v2-10-versions-knowledge` (created only after owner approval of this plan)
- **Builder:** Gemini 4 Neon (operating independently per owner authorization while ChatGPT subscription is paused; independent GPT-6.3 Astra review remains deferred until renewed)
- **Dependency constraint:** **Zero new npm or Rust dependencies.** Zero external fonts, CDNs, vector servers, or cloud storage.

---

## 1. Owner Checkpoint Goal

From `docs/SECTION-B.md`:

> *"Publish a price sheet to Sales only. Verify a permitted answer identifies the file and version. Test a denied read, replace the sheet, restore a version and revoke access."*

And from Section B's engineering decisions:

> *"Check permissions when searching, previewing, answering and transferring. An unrestricted local CLI can read beyond an app-level filter. Verify execution isolation before promising private access. Block protected tasks on providers that cannot enforce the required scope."*

---

## 2. Scope & Architecture

### A. Immutable File Versioning (`library_item_versions`)
- **Append-only version history:** Every Library item tracks immutable version snapshots (`v1`, `v2`, `v3`, …) stored atomically inside `MBots/.library/versions/<item-id>/v<N>/<safe-filename>`.
- **Migration 14 → 15 backfill:** Existing B.09 `library_items` receive an automatic `v1` row in `library_item_versions` referencing their existing `storage_kind` + `rel_path` without copying or moving existing files. When an existing item is later replaced, its original `v1` is snapshotted cleanly into `.library/versions/<item-id>/v1/...` before writing `v2` so `v1` remains permanently restorable.
- **Replace file (new version):** Upload a replacement file with an optional short change note (e.g., *"Q1 2027 rate update"*), enforcing the same B.09 security boundary (`<= 50 MiB`, no symlinks/hard links/traversal/excluded internal files). Advances `current_version` to `N + 1`, updates filename/category/mime/size/SHA-256/snippet, keeps all prior versions untouched on disk, and **invalidates cached CLI sessions** on threads that previously cited an older version of that item so bots never answer from stale context.
- **Preview & Restore historical version:** Owners can preview any prior version (`v1`, `v2`, …) safely inside `LibraryPreviewPane` (with an unmistakable *"Viewing historical version v1 — current is v3"* banner) and click **Restore** to append a new immutable current version `v(N+1)` copied from `vK` (`restored_from_version = K`, note `"Restored from vK"`). Restoring never erases `v2` or rewrites history.

### B. Shared Company Knowledge & Live Permission Checks (Search, Preview, Answer, Transfer)
- **Three explicit publication scopes per Library item:**
  1. **`private` (Owner only — default):** Not shared as company knowledge. Never returned to bots via Knowledge tools. Supports an explicit **Protected from unrestricted CLIs** flag (`requires_isolation`), automatically kept **ON** whenever access is revoked from a restricted file so revoking access never silently exposes the file on disk.
  2. **`selected` (Restricted to specific roles and/or bots):** E.g., *"Sales role only"* (`grant_kind = 'role'`) or individual bots (`grant_kind = 'minion'`). Automatically enforces `requires_isolation = 1`. Role grants evaluate live against each bot's current role (automatically applying to newly hired Sales bots and stopping immediately if a bot changes role).
  3. **`team` (All active bots):** Shared company-wide via read-only Knowledge MCP tools with exact version citations.
- **Unified permission guard across all four operations (`check_library_access_for_minion`):**
  1. **Search (`knowledge_list`, `knowledge_search`):** Filters strictly by live SQLite role + bot grants; unpermitted items never appear in results, counts, or error text.
  2. **Preview / Read (`knowledge_read`):** Re-checks permissions live at tool-call time (never trusting a stale turn-start snapshot). Permitted calls return bounded safe text/CSV/Markdown for the **current** version only and record an `allowed` audit event + turn citation; denied calls record a `denied` audit event and return a uniform `"Access denied"` response without confirming secret titles.
  3. **Answer (Chat, Channels, Delegations, Schedules):** Every turn that reads company knowledge persists verified `KnowledgeCitation` records (`itemId`, `title`, `filename`, `versionNumber`, `restoredFromVersion`, `sha256Prefix`) on `chat_messages` / `automation_runs` and displays clickable **"Sources used"** chips (`Northstar Price Sheet · v2`, `v3 (from v1)`) alongside the bot's own cited answer.
  4. **Transfer (Delegations & Channel handoffs):** Delegated and mentioned teammates always run with **their own** identity and permissions (never inheriting the manager's access). Any explicit Library transfer or restricted-item reference to an unpermitted target bot is blocked and logged (`action = 'transfer'`, `outcome = 'denied'`).
- **Immediate revocation:** Removing a role/bot grant or clicking **Revoke all access** updates SQLite immediately, keeps `requires_isolation = 1` on the now-private file, records a `revoke` audit event, and clears `cli_session_id` on threads that previously accessed that item so revoked bots cannot answer from vendor-cached session history.

### C. Verified Execution Isolation vs. Unrestricted Local CLIs
Whenever **any** Library item in the workspace requires isolation (`knowledge_scope = 'selected'` or `requires_isolation = 1`), bot turns enter **Protected Knowledge Isolation**:

| Provider | Isolation status | Runtime enforcement on protected tasks |
|---|---|---|
| **Claude Code (`claude`)** | **Supported (Verified Isolated MCP-Only Mode)** | Spawns in an empty ephemeral scratch `cwd` outside `MBots/` with `--tools ""`, `--mcp-config <ephemeral>`, `--strict-mcp-config`, `--disable-slash-commands`, `--setting-sources ""`, and **never** `--dangerously-skip-permissions`. Zero local shell/file tools; only authenticated `mbots_apps` MCP tools (`knowledge_*`, permitted Connected Apps, Minion Browser) can execute. |
| **OpenCode (`opencode`)** | **Supported (Verified Restricted Agent Mode)** | Spawns in an empty ephemeral scratch `cwd` outside `MBots/` with `--standalone --agent mbots-knowledge-isolated` and **never** `--auto`. `OPENCODE_CONFIG_CONTENT` denies `*` (all file, shell, glob, grep, edit, external-directory tools) and allows strictly `mbots_apps*`. |
| **Codex (`codex`)** | **Unsupported — Blocked on Protected Tasks** | `codex exec` retains built-in local read/shell capability without a verified MCP-only tool-removal flag. Protected turns are **blocked pre-execution** (zero process spawned) with plain-English guidance and a one-click switch to an isolated provider. |
| **Antigravity (`agy`)** | **Unsupported — Blocked on Protected Tasks** | `agy --print` lacks a verified built-in-tool removal / strict MCP-only jail preventing reads of sibling local files. Protected turns are **blocked pre-execution** with the same clear guidance. |

- **B.08 Auto Router & Backup Failover integration (`routing.rs`):**
  - `TurnRoutingRequest` gains `require_knowledge_isolation: bool`.
  - **Auto mode** filters candidates strictly to verified isolated providers (`claude`, `opencode`) and explains *"isolated knowledge mode required"* in `selection_reason`; if none is ready, blocks cleanly without falling back to Codex or Antigravity.
  - **Fixed mode** blocks if the pinned account's provider is unisolated and refuses backup failover onto an unisolated backup account.
- **No disruption when no restricted/protected knowledge exists:** Workspaces without restricted/protected Library items keep all four providers working identically to B.01–B.09.

### D. SQLite Schema Migration 14 → 15 (`LATEST_SCHEMA_VERSION = 15`)
- Additive columns on `library_items`: `current_version INTEGER NOT NULL DEFAULT 1`, `knowledge_scope TEXT NOT NULL DEFAULT 'private'`, `requires_isolation INTEGER NOT NULL DEFAULT 0`.
- New tables:
  - `library_item_versions` (`id`, `item_id`, `version_number`, `filename`, `ext`, `file_category`, `mime_type`, `byte_size`, `sha256`, `storage_kind`, `rel_path`, `snippet`, `change_note`, `restored_from_version`, `created_by`, `created_at`; `UNIQUE(item_id, version_number)`).
  - `library_item_grants` (`id`, `item_id`, `grant_kind`, `target_id`, `created_at`; `UNIQUE(item_id, grant_kind, target_id)`).
  - `library_access_events` (`id`, `item_id`, `item_title_snapshot`, `version_number`, `minion_id`, `minion_name_snapshot`, `role_name_snapshot`, `action`, `outcome`, `provider_id`, `reason`, `thread_id`, `message_id`, `created_at`).
- Additive nullable column on `chat_messages` and `automation_runs`: `knowledge_citations_json TEXT`.
- Six new indexes: `idx_library_items_scope`, `idx_library_versions_item`, `idx_library_grants_item`, `idx_library_grants_target`, `idx_library_access_events_item`, `idx_library_access_events_minion`.

### E. UI Surfaces (Nothing OS, Strictly Lazy-Loaded)
- **`LibraryView.tsx` & `LibraryPreviewPane.tsx`** (lazy-loaded):
  - Access filter views (`Shared knowledge`, `Restricted`, `Owner only`) and crisp version + access badges (`v2`, `Sales only`, `All bots`, `Protected`).
  - **Version bar & History panel** inside Preview: current version pill, **Replace file** upload with change note, clickable historical version preview with clear historical-version banner, and one-click **Restore**.
  - **Shared Company Knowledge panel** inside Preview: scope selector (`Owner only` / `Selected roles & bots` / `All bots`), role & bot grant chips, **Protect from unrestricted CLIs** toggle, one-click **Revoke all access**, honest provider isolation status summary, and compact **Recent Access Log** (`Allowed` / `Denied` / `Blocked` / `Revoked`).
- **`ChatWorkspace.tsx`, `ChannelWorkspace.tsx`, `MorningBriefingView.tsx`:**
  - Verified clickable **"Sources used"** citation chips (`Northstar Price Sheet · v2`, `v3 (from v1)`) linking directly back to Library.
  - Calm **"Isolated knowledge mode"** badge on isolated runs and clear **"Protected knowledge blocked on `<Provider>`"** notice with one-click account switch when an unisolated provider is blocked.
- **`ProvidersView.tsx` & `ModelPickerPopover.tsx`:**
  - Honest `supportsKnowledgeIsolation` capability indicator on provider cards and picker rows so owners know upfront which providers support restricted company knowledge.

---

## 3. Explicit Exclusions (Deferred to Later Buckets)
- **B.11 (Calendar):** Day/Week/Month calendar views and recurring schedule editing.
- **B.12–B.15 (CRM & Sales):** Linking files to Contacts, Companies, Deals, or automated follow-ups (B.10 exposes the clean `check_library_access_for_minion` / version pinning primitives B.14 will reuse).
- **B.16–B.19 (Multi-computer):** Remote file synchronization or cross-computer knowledge transfer.
- **No new dependencies:** Zero external embeddings, vector stores, diff libraries, or new Rust/npm crates.

---

## 4. Verification & Acceptance Plan
1. **Rust clippy & tests (`cargo clippy --all-targets -D warnings`, `cargo test --locked`, 3-TZ `usage_dashboard::tests`):**
   - Migration 14 → 15 backfill & rollback, immutable version replace/restore (`v1 → v2 → v3 (restored from v1)`), path-escape/symlink rejection on version snapshots.
   - Live MCP gateway `knowledge_list`/`knowledge_search`/`knowledge_read` allow vs deny, immediate revocation + `cli_session_id` invalidation, non-inherited delegation transfer check.
   - Mock-CLI execution isolation proofs: exact Claude (`--tools ""`, `--strict-mcp-config`, `--disable-slash-commands`, `--setting-sources ""`, empty `cwd`) and OpenCode (`--agent mbots-knowledge-isolated`, `OPENCODE_CONFIG_CONTENT` denying `*`, empty `cwd`) invocations; pre-execution blocking on Codex and Antigravity; Auto routing filtering out unisolated providers and Fixed backup refusing unisolated failover.
   - Add an opt-in `#[ignore]` live vendor CLI isolation smoke test (`live_knowledge_isolation_smoke`) for manual verification with signed-in Claude/OpenCode against a canary file outside `cwd`.
2. **Frontend static checks & Vitest (`npm run lint`, `npm run typecheck`, `npx vitest run --maxWorkers=2`):**
   - New `src/B10Knowledge.test.tsx` walking the entire B.10 Owner Checkpoint end-to-end: publish price sheet to **Sales only** → Sales answers citing exact file & `v1` → Finance read is **denied** → Codex turn is **blocked** → replace sheet to `v2` (Sales cites `v2`) → preview `v1` & restore `v1` as `v3 (restored from v1)` (Sales cites `v3`) → revoke access (Sales read now **denied** and file stays protected).
3. **Offline Chromium Playwright (`docs/buckets/v2-b10/verify.mjs` + `--no-provider` + `docs/buckets/v2-b10/index.html`):**
   - Light & dark × `1100×720` & `760×520` + `880×576` (125% zoom), keyboard operation, reduced motion, zero startup Library JS regression, plus regressions across `v2-b05`, `v2-b07`, `v2-b07-5`, `v2-b08`, `v2-b09`.
4. **Real Packaged Windows 3-Binary Upgrade & Rollback (`docs/buckets/v2-b10/upgrade.py`):**
   - `14 → 15 → restored 14` (archived `mbots-b09.exe` → candidate B.10 `mbots.exe` → `mbots-b09.exe`), verifying `v1` backfill, version history, grants, citations, audit events, and clean rollback.
   - `8 → 15 → restored 8` (real B7 `mbots-b7.exe` → candidate B.10 `mbots.exe` → `mbots-b7.exe`).
5. **Packaged Windows 50-Bot Performance (`docs/buckets/v2-b10/performance.json`):**
   - Cold start `<= 2,000 ms` (both empty and populated versioned/shared Library), NSIS `< 100 MB`, settled 24 s working-set RAM and warm bot switch compared same-session against archived `mbots-b09.exe`.
6. **Stop at B.10 Owner Checkpoint:** Commit cleanly on `b-v2-10-versions-knowledge`, run full adversarial self-audit, document honest verified vs unverified boundaries, and stop awaiting explicit owner approval before B.11.
