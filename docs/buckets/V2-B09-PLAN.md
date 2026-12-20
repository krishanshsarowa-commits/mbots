# Bucket B.09 Plan — Library for Uploads and Bot Outputs

- **Roadmap reference:** [Section B](../SECTION-B.md) (Phase 3 · Find and reuse the team's work)
- **Baseline:** Approved B.08 on `b-v2-08-auto-model-fallback` (schema 13; archived Windows reference binary `mbots-b08.exe`, SHA-256 `6d9af598fd810f5c9b679a09f7f68c687fea0eaf6f80991cbbe4222eadc6da3f`)
- **Planned feature branch:** `b-v2-09-library` (created only after owner approval of this plan)
- **Builder:** Gemini 4 Neon (operating independently per owner authorization while ChatGPT subscription is paused; independent GPT-6.3 Astra review remains deferred until renewed)
- **Dependency constraint:** **Zero new npm or Rust dependencies.** Zero external fonts, CDNs, or cloud storage.

---

## 1. Owner Checkpoint Goal

From `docs/SECTION-B.md`:

> *"Find a generated proposal and an uploaded sheet by search, folder, file type, bot, recent activity or workflow. Switch grid/list, preview, open the originating chat and find work from an archived bot."*

---

## 2. Scope & Architecture

### A. Primary Rail Navigation & Nothing OS Workspace (Lazy-Loaded)
- Add **Library** to the primary left rail (`Team`, `Briefing`, `Schedules`, `Library`, `Apps`, `Usage`, `Settings`), preserving unsent drafts and restoring focus on `Escape` (matching `Apps` and `Usage`).
- Load `LibraryView`, `LibraryPreviewPane`, and browser preview module `browserLibrary` strictly via `React.lazy` / dynamic `import()` so **zero Library JS loads at Team startup**.
- Match the approved Nothing OS design: monochrome ceramic light / graphite dark surfaces, `DotText` heading (`LIBRARY`), red primary `+ Upload` CTA, collapsible left filter/folder rail on wide viewports, responsive drawer/pills at `760 × 520`, and **full original color for real image/media previews**.

### B. Owner-Controlled Local Storage & SQLite Schema Migration 13 → 14
- **Managed uploads folder:** `MBots/.library/uploads/<item-id>/<safe-filename>` inside the workspace root (`MBOTS_MINIONS_ROOT` / `~/MBots`). Never touches app-data secrets, provider credentials, or browser profiles.
- **Migration 14 (`LATEST_SCHEMA_VERSION = 14`):**
  1. `library_folders`:
     - `id TEXT PRIMARY KEY`, `name TEXT NOT NULL`, `parent_id TEXT REFERENCES library_folders(id) ON DELETE SET NULL`, `created_at INTEGER NOT NULL`, `updated_at INTEGER NOT NULL`.
  2. `library_items`:
     - `id TEXT PRIMARY KEY`, `title TEXT NOT NULL`, `filename TEXT NOT NULL`, `ext TEXT NOT NULL DEFAULT ''`, `file_category TEXT NOT NULL` (`'document' | 'spreadsheet' | 'image' | 'code' | 'media' | 'other'`), `mime_type TEXT NOT NULL DEFAULT 'application/octet-stream'`, `byte_size INTEGER NOT NULL DEFAULT 0`, `sha256 TEXT`, `source_kind TEXT NOT NULL` (`'upload' | 'bot_output'`), `storage_kind TEXT NOT NULL` (`'managed_upload' | 'minion_workspace' | 'archived_workspace'`), `rel_path TEXT NOT NULL`, `folder_id TEXT REFERENCES library_folders(id) ON DELETE SET NULL`, `minion_id TEXT REFERENCES minions(id) ON DELETE SET NULL`, `minion_name_snapshot TEXT`, `minion_role_snapshot TEXT`, `minion_archived INTEGER NOT NULL DEFAULT 0`, `thread_id TEXT`, `message_id TEXT`, `channel_id TEXT`, `automation_id TEXT`, `automation_name_snapshot TEXT`, `automation_run_id TEXT`, `workflow_id TEXT`, `workflow_name_snapshot TEXT`, `snippet TEXT NOT NULL DEFAULT ''`, `missing_on_disk INTEGER NOT NULL DEFAULT 0`, `created_at INTEGER NOT NULL`, `updated_at INTEGER NOT NULL`, `modified_at INTEGER NOT NULL`.
  3. Indexes for fast filtering & idempotent workspace sync:
     - `UNIQUE INDEX idx_library_items_storage_rel ON library_items(storage_kind, rel_path)`
     - `idx_library_items_updated`, `idx_library_items_category`, `idx_library_items_folder`, `idx_library_items_minion`, `idx_library_items_source`, `idx_library_items_workflow`, `idx_library_items_automation`, `idx_library_items_archived`.
- **Hard Exclusion & Security Boundary (Rust + Browser Parity):**
  - Strictly exclude internal instructions and system files: `AGENTS.md`, `MEMORY.md`, `RUN-LOG.md`, `minion.json`, any hidden dot-files/dot-directories (except controlled scanning of `.let-go/` archived bot deliverables and `.library/uploads/`), credentials/secrets, `.env*`, provider configs, and browser profiles.
  - Reject symlinks, `..` traversal, absolute path escapes, and files larger than `50 MiB` on upload. Every disk read/write verifies canonical containment within `WorkspaceRoot`.

### C. Bot Outputs, One-Click Save & Archived Bot Preservation
1. **Automatic & On-Demand Deliverable Indexing:**
   - After a bot completes a Chat turn, Channel reply, Delegation, or Scheduled Automation (and on explicit Library Refresh / first Library open — never blocking cold start!), scan the bot's workspace folder for non-excluded deliverable files and upsert into `library_items` with exact provenance (`minion_id`, `minion_name_snapshot`, `minion_role_snapshot`, `thread_id`, `message_id`, `channel_id`, `automation_id`, `automation_name_snapshot`, `automation_run_id`, `workflow_id`, `workflow_name_snapshot`).
   - Add a clean **"Save to Library"** action on bot Chat messages and Morning Briefing run cards that saves a markdown deliverable (`MBots/<folder>/deliverables/<slug>.md`) and indexes it immediately with full chat/schedule provenance.
2. **Archived Bot Preservation (`let_go_minion`):**
   - When a bot is Let Go and `workspace.archive_minion_folder` moves `MBots/<folder>` to `MBots/.let-go/<folder>-<timestamp>`, update its `library_items` in the same operation (`minion_id = NULL`, `minion_archived = 1`, `storage_kind = 'archived_workspace'`, `rel_path` updated to `.let-go/<folder>-<timestamp>/...`, retaining `minion_name_snapshot`, `minion_role_snapshot`, and workflow/schedule snapshots).
   - Library Refresh also indexes pre-existing deliverables inside `.let-go/` folders (excluding `AGENTS.md`, `MEMORY.md`, `RUN-LOG.md`, `minion.json`) so work from already-archived bots is discoverable immediately.

### D. Uploads, Folders, Search, Multi-Facet Filtering & Grid/List Switching
- **Uploads:** Upload one or more local files (file picker button or drag-and-drop onto Library), assigning optional folder, validating size (`<= 50 MiB`), computing SHA-256, extracting safe bounded text/CSV snippets for search, and persisting atomically.
- **Folders:** Create, rename, and delete owner folders; move any file between folders (deleting a folder unfiles its items without deleting files on disk).
- **Search & Multi-Facet Filters (combinable):**
  - Search bar across title, filename, text snippet, bot name, folder name, and workflow/automation name.
  - Views / Folders: `All files`, `Uploads`, `Bot outputs`, `Archived bots`, plus user folders.
  - File type: `All types`, `Documents`, `Spreadsheets`, `Images`, `Code`, `Media`, `Other`.
  - Bot filter: all active bots plus archived bot snapshots (`<Name> (Archived)`).
  - Recent activity: `Any time`, `Last 24h`, `Last 7d`, `Last 30d`.
  - Workflow / Schedule filter: filter outputs by linked automation or Show Me workflow.
- **Grid / List toggle:** Instant switch between Nothing OS card Grid (showing crisp preview thumbnails / file-type marks, title, bot avatar/badge, timestamp) and dense tabular List view, persisted in `settings` (`library_view_mode`). Paginated (`50` per page) for large libraries.

### E. Safe Built-In Previews & Originating Chat Navigation
- **Documents (`.md`, `.txt`, `.log`):** Sanitized `MarkdownContent` (reusing existing lazy component) or plain monospace text (bounded read `<= 512 KiB`, truncated cleanly with notice).
- **Spreadsheets (`.csv`, `.tsv`):** Zero-dependency RFC-4180 parser rendered as an accessible scrollable table (capped at first 200 rows × 50 columns with exact row/column summary). Binary `.xlsx`/`.xls`/`.ods` display clean metadata + **"Open in default app"** fallback (zero fabricated values).
- **Images (`.png`, `.jpg`, `.jpeg`, `.webp`, `.gif`, `.bmp`):** Rendered in **full original color** via bounded data URL (`<= 10 MiB`). `.svg` rendered strictly as non-executing `<img src="data:image/svg+xml;base64,...">` (or escaped source code toggle) — never inline DOM `<svg>` injection.
- **Code & Structured (`.json`, `.yaml`, `.toml`, `.ts`, `.tsx`, `.js`, `.py`, `.rs`, `.sql`, `.html`, `.css`, `.xml`):** Escaped monospace `<pre>` view (never executed).
- **Media & Other / PDF (`.pdf`, `.docx`, `.zip`, audio/video):** Safe bounded audio/video playback when under `10 MiB` or crisp metadata fallback card with **"Open in default app"** and **"Show in folder"** buttons.
- **Originating Chat Jump:** Clicking **"Open originating chat"** navigates straight to the exact bot + thread (or channel) while preserving drafts; if the bot was archived or the thread was deleted, displays a calm inline notice confirming the file itself remains safe in Library.

---

## 3. Explicit Exclusions (Deferred to Later Buckets)
- **B.10 (Versions & shared company knowledge):** File version history, replace-with-new-version, restore prior version, publishing to specific roles/bots, per-bot file read permissions, and CLI execution isolation for private files.
- **B.12 (CRM):** Linking Library items to Contacts, Companies, or Deals.
- **B.16–B.17 (Remote):** Cross-computer file sync or remote file serving.
- **No new dependencies:** No `pdf.js`, no `sheetjs`/`xlsx` npm package, no new Rust crates.

---

## 4. Verification & Acceptance Plan
1. **Rust tests & lint:** `cargo clippy --locked --all-targets -- -D warnings`, `cargo test --locked`, 3-TZ `usage_dashboard::tests` — including Migration 13 → 14, internal-file exclusion & symlink/path-escape rejection, RFC-4180 CSV parser bounds, SVG safety, and `let_go_minion` archived-bot deliverable preservation across SQLite reopen.
2. **Frontend checks & Vitest:** `npm run lint`, `npm run typecheck`, `npx vitest run --maxWorkers=2` including new `src/B09Library.test.tsx` covering every B.09 Owner Checkpoint step (generated proposal + uploaded sheet found by search, folder, file type, bot, recent activity, workflow; grid/list switch; safe previews; open originating chat; archived bot deliverables).
3. **Offline Chromium Playwright (`docs/buckets/v2-b09/verify.mjs` + `--no-provider` + `docs/buckets/v2-b09/index.html`):** Light & dark × `1100×720` & `760×520` + `880×576` (125% zoom), WCAG contrast, keyboard operation, reduced motion, lazy startup chunk proof (`LibraryView` / `LibraryPreviewPane` / `browserLibrary` unrequested on initial Team load), plus prior bucket regressions (`v2-b05`, `v2-b07`, `v2-b07-5`, `v2-b08`).
4. **Real Packaged Windows 3-Binary Upgrade & Rollback (`docs/buckets/v2-b09/upgrade.py`):**
   - `13 → 14 → restored 13` (archived `mbots-b08.exe` → candidate B.09 `mbots.exe` → `mbots-b08.exe`).
   - `8 → 14 → restored 8` (real B7 `mbots-b7.exe` → candidate B.09 `mbots.exe` → `mbots-b7.exe`).
5. **Packaged Windows 50-Bot Performance (`docs/buckets/v2-b09/performance.json`):** Cold start `<= 2,000 ms` (both empty and populated Library with 100+ items), NSIS `< 100 MB`, settled 24 s working-set RAM and warm bot switch compared same-session against archived `mbots-b08.exe`.
6. **Stop at B.09 Owner Checkpoint:** Commit cleanly on `b-v2-09-library`, run full adversarial self-audit, document honest Windows vs unverified Linux/macOS/live-CLI/deferred-Astra boundaries, and stop awaiting explicit owner acceptance before B.10.
