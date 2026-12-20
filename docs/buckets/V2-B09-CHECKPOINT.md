# Bucket B.09 Owner Checkpoint — Library for Uploads & Bot Outputs

- **Branch:** `b-v2-09-library` (commit `a8be682`, branched from `959fb5d` on `b-v2-08-auto-model-fallback`)
- **Status:** **Approved by product owner · 20 December 2026**
- **Builder:** Gemini 4 Neon (operating independently per explicit owner authorization while the owner's ChatGPT subscription is paused)
- **Independent GPT-6.3 Astra Review:** **Deferred** — `codex` provider unavailable while owner's ChatGPT subscription is paused; no substitute model was used. Full adversarial self-audit completed below.
- **Archived Windows Reference Binary:** `mbots-b09.exe` (schema 14, `9,101,312` bytes, SHA-256 `d6944776d79487d7b9954a92f5dcdbc6af2f51861646777544a1e59b343dcf37`) archived alongside `mbots-b08.exe` and `mbots-b7.exe`.
- **Protected Baseline & Dependencies:** Zero new npm or Rust dependencies; `package.json`, `package-lock.json`, `src-tauri/Cargo.toml`, `src-tauri/Cargo.lock`, `src-tauri/tauri.conf.json`, `.github/workflows/*`, and prior bucket artifacts (`v2-b02`–`v2-b08`) remain untouched.

---

## 1. What B.09 Delivers

1. **Primary Rail Library Workspace (Nothing OS, Strictly Lazy-Loaded)**
   - Added **Library** to the primary left rail between `Schedules` and `Apps`, preserving unsent chat drafts and restoring focus on `Escape`.
   - `LibraryView`, `LibraryPreviewPane`, `libraryApi`, and `browserLibrary` load strictly on demand via `React.lazy` / dynamic `import()` — **zero Library JS loads on Team startup**.
   - Nothing OS ceramic light & graphite dark design with `LIBRARY` dot-matrix header, signature red `+ Upload` button (supporting file picker & drag-and-drop), collapsible left views/folders rail, responsive narrow layout (`760 × 520` and `880 × 576`), and **full original color** for real image previews.
2. **Owner-Controlled Local Storage & SQLite Schema Migration 13 → 14**
   - Managed uploads stored atomically inside `MBots/.library/uploads/<item-id>/<safe-filename>` (`<= 50 MiB` cap, SHA-256 hashed, bounded snippet indexed for search).
   - Added `library_folders`, `library_items`, and 9 indexes in Migration 14 (`LATEST_SCHEMA_VERSION = 14`).
   - **Hard security & exclusion boundary:** Never indexes or allows uploading `AGENTS.md`, `MEMORY.md`, `RUN-LOG.md`, `minion.json`, hidden dot-files/dot-directories (outside controlled `.let-go/` deliverable scans and `.library/uploads/`), `.env*`, credentials/keys, SQLite DB files, or browser profiles. Rejects symlinks/reparse points, hard links, `..` traversal, and workspace root escapes on every read/write/open.
3. **Bot Deliverables, One-Click Save & Archived Bot Preservation**
   - Automatically indexes bot workspace deliverables after Chat (`lib.rs`), Delegation & Channel (`team.rs`), and Scheduled Automation (`scheduler.rs`) turns, preserving exact provenance (`minion_id`, `thread_id`, `message_id`, `channel_id`, `automation_id`, `workflow_id`).
   - Added one-click **"Save to Library"** buttons on completed Chat replies (`ChatWorkspace.tsx`) and Morning Briefing runs (`MorningBriefingView.tsx`), saving markdown files into `MBots/<folder>/deliverables/<slug>.md` without pulling Library code into startup chunks.
   - Updated `let_go_minion_impl` (`service.rs`) + `delete_minion_and_archive_library` (`db.rs`) so archiving a bot syncs any unindexed deliverables, moves its workspace folder to `.let-go/<folder>-<timestamp>`, and atomically updates `library_items` (`minion_id = NULL`, `minion_archived = 1`, `storage_kind = 'archived_workspace'`, remapped `rel_path`, retaining `minion_name_snapshot` and `minion_role_snapshot`). Library Refresh also discovers pre-existing `.let-go/` deliverables.
4. **Search, Multi-Facet Filtering, Folders & Persisted Grid/List Views**
   - Combinable search (across title, filename, text snippet, bot, role, folder, workflow, and schedule), built-in views (`All files`, `Uploads`, `Bot outputs`, `Archived bots`), owner folders (create, rename, delete without deleting disk files, move files), file type (`Documents`, `Spreadsheets`, `Images`, `Code`, `Media`, `Other`), bot (active + `<Name> (Archived)` + `Uploaded by you`), recent activity (`24h`, `7d`, `30d`), workflow/schedule, and sort (`Recently updated`, `Name A–Z`, `Largest first`).
   - Instant **Grid / List** toggle persisted in SQLite `settings.library_view_mode` and paginated at `50` items per page.
5. **Safe Built-In Previews & Originating Chat Jump**
   - Sanitized Markdown (`MarkdownContent`), plain text (`<= 512 KiB`), zero-dependency RFC-4180 CSV/TSV table (`<= 200 rows × 50 cols`), **full original-color raster images** (`<= 10 MiB`), isolated static `<img src="data:image/svg+xml;base64,...">` for `.svg` (never raw inline `<svg>` DOM injection), escaped code `<pre>`, bounded audio/video (`<= 10 MiB`), and honest metadata + **"Open in default app"** / **"Show in folder"** fallbacks for PDF, Office, and binary files.
   - **"Open originating chat"** jumps straight to the exact bot thread or channel preserving unsent drafts; if the bot was archived or thread deleted, shows a calm inline notice confirming the file remains safely preserved in Library.

---

## 2. Verification Evidence (Strictly Separated by Environment)

### A. Real Packaged Windows 11 Executables (Native Verification)
- **Host:** Microsoft Windows 11 Home Single Language (`10.0.26300`), Intel Core 7 240H (16 logical CPUs), 15.7 GiB RAM.
- **Packaged Windows Release Build (`npm run tauri build`):**
  - `src-tauri/target/release/mbots.exe`: `9,101,312` bytes (`8.68 MiB`), SHA-256 `d6944776d79487d7b9954a92f5dcdbc6af2f51861646777544a1e59b343dcf37`.
  - NSIS installer `M Bots_0.1.0_x64-setup.exe`: `3,540,368` bytes (`3.38 MiB`, budget `< 100 MB` **PASS**), SHA-256 `c4f50e67d8173aec9600e23ee37dbb68f3104bf21375b3d2e589fa3a1c2caec0`.
- **Real 3-Binary Upgrade & Rollback (`python docs/buckets/v2-b09/upgrade.py`):**
  - Executables verified (3 distinct SHA-256 digests):
    - Real B7 (schema 8, commit `9655da97`): `bb2331670d67f6136fef8569b1bf5f247ee21f133663d89e980b76822de28bde`
    - Archived B.08 (schema 13): `6d9af598fd810f5c9b679a09f7f68c687fea0eaf6f80991cbbe4222eadc6da3f`
    - Candidate B.09 (schema 14): `d6944776d79487d7b9954a92f5dcdbc6af2f51861646777544a1e59b343dcf37`
  - **`13 → 14 → restored 13`:** Passed exact row equality across all 22 v13 tables, verified all 24 schema indexes (15 prior + 9 new Library indexes), persisted `library_folders`, active & archived `library_items`, and `library_view_mode='list'` across candidate reopen with 16 workspace file SHA-256 hashes unchanged, then restored untouched schema-13 backup cleanly and reopened under archived B.08.
  - **`8 → 14 → restored 8`:** Passed exact row equality across all 16 original schema-8 tables through `8 → 9 → 10 → 11 → 12 → 13 → 14`, clean candidate reopen, then restored untouched schema-8 backup cleanly and relaunched real B7.
- **Executable-Isolated Windows 50-Bot Performance (`docs/buckets/v2-b09/performance.json`):**
  - Official scrubbed harness (`scripts/perf/run.mjs`): Cold start **`520 ms` median** (`520, 508, 496, 525, 530 ms`, budget `<= 2,000 ms` **PASS**), Idle RAM working set `425.48 MiB` (`mbots.exe` `29.62 MiB` + 6 WebView2 processes), NSIS `3.38 MiB` (**PASS**).
  - Same-session isolated comparison (B.08 vs B.09 empty vs B.09 populated 120-item Library):
    - Standalone 5-run cold start: B.08 **`550 ms`** vs B.09 empty **`508 ms`** vs B.09 populated 120 items **`527 ms`**.
    - Paired 10-pair alternating cold start: B.08 **`490.5 ms`** vs B.09 **`501 ms`**.
    - 24 s settled working set (7 proc): B.08 **`408.05 MiB`** (`mbots-b08.exe` `29.39 MiB`) vs B.09 empty **`409.35 MiB`** (`mbots.exe` `29.44 MiB`) vs B.09 populated 120 items **`397.48 MiB`** (`mbots.exe` `29.39 MiB`).
  - Warm bot switching (50 bots, 20 samples): **`33.3 ms` median / `34.4 ms` p95**.
  - Frontend bundles: Entry JS `114.51 kB` gzip (`+1.19 kB` over B.08 `113.32 kB`); lazy chunks `LibraryView` (`9.17 kB`), `LibraryPreviewPane` (`4.67 kB`), `browserLibrary` (`7.41 kB`), `libraryApi` (`1.71 kB`) confirmed unrequested on initial Team startup.

### B. Native Rust Unit & Integration Tests
- `cargo clippy --locked --manifest-path src-tauri/Cargo.toml --all-targets -- -D warnings`: **0 warnings, 0 errors**.
- `cargo test --locked --manifest-path src-tauri/Cargo.toml`: **113 passed; 0 failed; 6 ignored** (including Migration 13→14, RFC-4180 CSV/TSV parser & 200×50 bounds, hard internal/credential/dotfile/path-escape exclusions, symlink rejection, upload + save deliverable + multi-facet filtering + safe SVG/CSV/Markdown preview, atomic `let_go_minion` archived-bot preservation, pre-existing `.let-go/` discovery, and non-reindexing deletion).
- Multi-timezone `usage_dashboard::tests` (`UTC`, `America/New_York`, `Asia/Kolkata`): **14/14 × 3 passed**.

### C. Frontend Static Checks, Vitest & Offline Chromium Playwright Walkthroughs
- `npm run lint`: **0 warnings, 0 errors**.
- `npm run typecheck`: **0 errors**.
- `npx vitest run --maxWorkers=2`: **32/32 test files · 162/162 tests passed** (including 3 comprehensive B.09 suites in `src/B09Library.test.tsx`).
- Offline Chromium Playwright walkthroughs (reduced motion, WCAG contrast, zero horizontal overflow, internal file non-leakage, lazy startup chunk proof):
  - `docs/buckets/v2-b09/verify.mjs --capture`: **30/30 checks passed, 0 errors** (7 scenes × light/dark × `1100×720`/`760×520` + `880×576` 125% zoom; interactive gallery at `docs/buckets/v2-b09/index.html`).
  - `docs/buckets/v2-b09/verify.mjs --no-provider --capture`: **4/4 checks passed, 0 errors**.
  - Regression suites: `v2-b05/verify.mjs` (`44/44`), `v2-b07/verify.mjs` (`36/36`), `v2-b07-5/verify.mjs` (`56/56`), `v2-b08/verify.mjs` (`41/41`) — **0 regressions**.

### D. Explicitly Unverified on This Host
- **Linux and macOS native builds / installers** (`.AppImage`, `.deb`, `.dmg`) were not built on this Windows 11 host; Rust filesystem and SQLite code uses cross-platform `std::fs` + `workspace::open_document` guards and compiles cleanly on Windows MSVC.
- **6 `#[ignore]` live vendor CLI / live Chromium CDP tests** (intentionally skipped to preserve host/account isolation).
- **Independent GPT-6.3 Astra code review** (temporarily deferred while owner's ChatGPT subscription is paused).

---

## 3. Adversarial Self-Audit Notes (Issues Found & Fixed Before Checkpoint)
1. **Double-option JSON patch for clearing a file's folder (`src-tauri/src/lib.rs`):** Added `deserialize_double_option` on `UpdateLibraryItemInput.folder_id` so `{ id, folderId: null }` properly moves an item to **Unfiled** (`Some(None)`) while omitting `folderId` leaves the current folder unchanged (`None`).
2. **Hardcoded schema-14 future-version test (`src-tauri/src/db.rs`):** Caught an older test that hardcoded `PRAGMA user_version = 14` to test rejecting future DB versions; updated it to `LATEST_SCHEMA_VERSION + 1` and wired `drop_v14_tables` into `drop_v13_columns` so every prior migration test downgrades cleanly.
3. **Tailwind CSS false-positive arbitrary rule (`src/lib/browserLibrary.ts`):** Caught a Vite/esbuild CSS minify warning caused by `[-:T]` inside a timestamp regex being scanned as an arbitrary Tailwind property; rewrote to `/[:-]|T/g` resulting in **zero build warnings**.
4. **Split-pane & narrow-viewport visual polish (`src/components/LibraryView.tsx`):** Inspected rendered screenshots and refined the center Grid to single-column when the preview pane is open at `1100 × 720` and moved folder Rename/Delete icons to hover/focus-within overlays so folder names remain completely untruncated at `760 × 520`.
5. **Non-reindexing workspace removal (`src-tauri/src/library.rs`):** Removing a workspace deliverable moves it cleanly into hidden `.library/.removed/<id>/` rather than leaving it in the bot's folder (where Refresh would immediately re-index it) or destructively wiping user files.

---

## 4. Next Step
**B.09 approved on 20 December 2026.** Planning **Bucket B.10 (Versions and shared company knowledge)** in [V2-B10-PLAN.md](V2-B10-PLAN.md); awaiting explicit owner approval of the B.10 plan before branching or starting implementation. Do not merge to `main`, bump version, or publish a release without explicit approval.
