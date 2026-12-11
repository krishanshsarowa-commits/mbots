# Bucket B1: Minions & roles — Results

## Summary

Bucket B1 replaces the B0 placeholder shell on branch `b1-minions` with real persistent **roles**, **minions**, **workspace folders**, a **3-step Hire flow**, a **Minion profile** with live `AGENTS.md` editing, and a **Role library** manager — while keeping all performance budgets passing with **50 real seeded minions**.

## What was built

1. **SQLite Migration 2 & built-in role library (`src-tauri/src/db.rs`, `src-tauri/src/roles.rs`)**
   - Keeps Migration 1 (`settings`) untouched and upgrades `PRAGMA user_version` to `2` with `roles` and `minions` tables.
   - Seeds the 8 built-in business roles with stable IDs (`ceo`, `cfo`, `sales`, `marketing`, `hr`, `support`, `ops`, `analyst`) from a single Rust source file (`src-tauri/src/roles.rs`) so **Reset to default** restores any edited built-in role accurately.
   - Random 16-hex-character URL-safe IDs and Unix-millisecond timestamps.
   - Enforces the 3-minion pin limit (`"You can pin up to 3 minions. Unpin one first."`) and refuses deleting built-in roles or custom roles currently assigned to any minion.
2. **Atomic, path-safe workspace folders (`src-tauri/src/workspace.rs`, `src-tauri/src/service.rs`)**
   - Default root `~/MBots/`, overridable via `MBOTS_MINIONS_ROOT`; app data directory overridable via `MBOTS_DATA_DIR`.
   - Hiring creates `<root>/<folder>/` (lowercase ASCII `a-z0-9-`, max 40 chars, de-duplicated with `-2`, `-3`…) containing:
     - `AGENTS.md`: source of truth for instructions, initialized with `# <Name>`, role name, purpose, and role/custom instructions.
     - `MEMORY.md`: starter headings (`## About the business`, `## Ongoing work`, `## Things to remember`).
     - `minion.json`: name, role ID + role name, character, palette, and `createdAt` (kept updated on edits).
   - All writes are atomic (write temp file in the same directory + rename). All filesystem paths are resolved strictly from the minion ID in Rust, rejecting path traversal and symbolic links.
   - Renaming or changing a minion's role keeps its folder unchanged (B1-4) and does not overwrite `AGENTS.md`.
   - Missing `AGENTS.md` files are automatically recreated from the minion's role template, surfacing a toast in the UI.
   - **Let go** removes the database row and moves the folder to `<root>/.let-go/<folder>-<YYYYMMDD-HHMMSS>/` (never hard-deleted).
3. **Tauri commands & native folder opener (`src-tauri/src/lib.rs`, `src-tauri/Cargo.toml`)**
   - Added 13 typed commands: `list_roles`, `create_role`, `update_role`, `reset_role`, `delete_role`, `list_minions`, `create_minion`, `update_minion`, `get_minion_instructions`, `set_minion_instructions`, `set_minion_pinned`, `let_go_minion`, `open_minion_folder`.
   - New Rust crate: **`tauri-plugin-opener = "2"`**, invoked exclusively from Rust (`app.opener().open_path(...)`) after resolving the minion's directory by ID. `src-tauri/capabilities/default.json` remains minimal and unchanged.
4. **Frontend client, Zustand stores & UI (`src/lib/api.ts`, `src/stores/`, `src/components/`, `src/ui/`)**
   - Removed `src/dev/placeholder.ts` and `src/dev/placeholder.test.ts`; group channel rows are hidden until B4.
   - Typed `src/lib/api.ts` wrapping every command with an in-memory/`localStorage` browser fallback containing the same 8 built-in roles so `vite preview`, screenshots, and Vitest run without Tauri.
   - Zustand stores (`rolesStore.ts`, `minionsStore.ts`) with memoized sidebar rows (`MinionRow`, `PinnedTile`) for instant selection without full-list re-renders.
   - **Sidebar:** Pinned section (0–3 real pinned minions, hidden when empty), **Team** list sorted by most recently created with role purpose preview, search filtering by minion name or role name, and arrow-key navigation.
   - **Hire flow (`HireMinionModal.tsx`):** 3-step modal with step indicator, Back/Next, Esc to close, Enter to continue, inline custom role creation in Step 1, shared 12-character × 8-palette picker with live preview and required-name validation in Step 2, editable instructions review in Step 3, and zero technical jargon.
   - **Minion profile (`MinionProfile.tsx`, `EditMinionModal.tsx`):** Large avatar, name, role badge, purpose, `AGENTS.md` instructions editor (Save enabled only when dirty, `Ctrl/Cmd+S` shortcut), Pin/Unpin, Edit (reusing `MinionLookPicker`), Open workspace folder, and Let go confirmation dialog.
   - **Role library (`RolesModal.tsx`, reachable via Profile menu → Roles):** Edit templates, Reset to default for edited built-ins, delete unused custom roles, create new custom roles, with one-line hints explaining template/role scope.
   - Upgraded `Modal` with keyboard focus trapping and added 3 `RoleBadge` tones (`violet`, `sky`, `teal`) so all 8 built-in roles are visually distinct in light and dark themes.
5. **Isolated 50-minion perf harness (`scripts/perf/run.mjs`)**
   - Keeps `scripts/perf/budgets.json` unchanged.
   - Seeds 50 real minions (with 3 pinned and 50 workspace folders) into temporary `MBOTS_DATA_DIR` and `MBOTS_MINIONS_ROOT` directories via a Rust dev-seed path (`MBOTS_DEV_SEED_MINIONS=50`, strictly gated on both temp-dir env overrides being set).
   - Runs all 5 timed cold-start launches and the idle-RAM measurement against the seeded temp directories and removes all temp directories afterwards. Never touches `~/MBots` or the real app data dir.

## Measured Performance (Linux local release build, 50 seeded minions)

Environment: Linux x86_64, 8 GB RAM / 4 cores, Rust `1.100.1`, Node `v24.22.2`.
Built via `CARGO_BUILD_JOBS=2 APPIMAGE_EXTRACT_AND_RUN=1 npm run tauri build` (stripped `mbots` binary: **5.7 MB**).

Real output from `npm run perf` (saved in [perf-results/linux.json](../../perf-results/linux.json)):

| Metric | Measured | Budget | Status |
|---|---|---|---|
| Bundle (`M Bots_0.1.0_amd64.AppImage`) | 80.18 MB | < 100 MB | PASS |
| Bundle (`M Bots_0.1.0_amd64.deb`) | 2.64 MB | < 100 MB | PASS |
| Cold start (median of 5, 50 minions) | 1096 ms | <= 2000 ms | PASS |
| Idle RAM PSS (3 proc, 50 minions) | 236.93 MB | <= 250 MB | PASS |

- **Startup runs (ms):** `1013, 1080, 1978, 2163, 1096` (median: `1096 ms`).
- **Idle RAM process breakdown (5 s after launch, 50 minions loaded):**
  - `mbots`: RSS `140.59 MB` | PSS `64.74 MB` | Private `24.65 MB`
  - `WebKitNetworkProcess`: RSS `48.54 MB` | PSS `17.68 MB` | Private `7.42 MB`
  - `WebKitWebProcess`: RSS `223.45 MB` | PSS `154.51 MB` | Private `77.72 MB`
  - **Totals:** RSS `412.59 MB` | **PSS `236.93 MB`** | Private `109.79 MB`

## Verification commands and results

| Command | Result |
|---|---|
| `npm run lint` | PASS (0 errors, 0 warnings) |
| `npm run typecheck` | PASS (`tsc --noEmit`, 0 errors) |
| `npm test` | PASS (4 test files, 12/12 tests passed) |
| `cargo clippy --manifest-path src-tauri/Cargo.toml -- -D warnings` | PASS (clean) |
| `cargo test --manifest-path src-tauri/Cargo.toml` | PASS (15/15 Rust tests passed) |
| `npm run build` | PASS (`dist/assets/index-*.js` 240.33 kB / 73.07 kB gzip) |
| `npm run screenshots` | PASS (7 screenshots generated in `docs/buckets/b1/`) |
| `CARGO_BUILD_JOBS=2 APPIMAGE_EXTRACT_AND_RUN=1 npm run tauri build` | PASS (`.deb` 2.64 MiB, `.AppImage` 80.18 MiB) |
| `npm run perf` | PASS (all 4 budgets PASS with 50 seeded minions) |

## Screenshots

Captured via `npm run screenshots` (`vite preview` + Playwright at `1100×720`, `deviceScaleFactor: 2`):

### Empty state (light)
![Empty state](b1/empty-light.png)

### Hire flow — Step 1: Pick a role (light)
![Hire Step 1](b1/hire-step1-light.png)

### Hire flow — Step 2: Pick a look and name (light)
![Hire Step 2](b1/hire-step2-light.png)

### Hire flow — Step 3: Review (light)
![Hire Step 3](b1/hire-step3-light.png)

### Minion profile with team & pinned row (light)
![Minion profile light](b1/profile-light.png)

### Role library modal (light)
![Role library modal](b1/roles-light.png)

### Minion profile (dark)
![Minion profile dark](b1/profile-dark.png)

## Deviations from B1-BRIEF.md

None. Notes on explicit brief choices:
- Added one Rust crate (`tauri-plugin-opener = "2"`) for `open_minion_folder`, invoked only from Rust with `capabilities/default.json` unchanged.
- Added 3 `RoleBadge` tones (`violet`, `sky`, `teal`) alongside the 5 existing tones so all 8 built-in roles have distinct colors.
- Perf harness seeds 50 minions via Rust `MBOTS_DEV_SEED_MINIONS=50` (strictly gated on both `MBOTS_DATA_DIR` and `MBOTS_MINIONS_ROOT` being set) during a single unmeasured setup launch before the 5 cold-start runs and idle-RAM measurement, so cold-start timings measure startup with 50 existing minions rather than one-time fixture creation.

## Open issues / Not verified locally

1. **Windows build & runtime performance:** Not built or measured locally (Linux host). Verified via GitHub Actions CI (`windows-latest` job) and owner testing on Windows (carried forward from B0 checkpoint).
2. **Real-world desktop file manager launch (`open_minion_folder`):** Verified via `tauri-plugin-opener` compilation and path-resolution unit tests; interactive desktop file-manager launch should be spot-checked by the owner/orchestrator on Linux and Windows.
3. **Bundle identifier warning:** Tauri CLI prints a non-fatal warning that `com.mbots.app` ends with `.app` (macOS convention, unchanged from B0; macOS is out of scope per Charter D3).
