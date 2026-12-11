# Bucket B0: Foundation — Results

## Summary

Bucket B0 establishes the standalone **M Bots** desktop application foundation on branch `b0-foundation` using **Tauri 2 (Rust)** + **React 18 + TypeScript (strict) + Vite + Tailwind CSS + Zustand** + bundled **SQLite (`rusqlite`)**.

## What was built

1. **Tauri 2 + React 18 skeleton (`src-tauri/`, `src/`)**
   - `productName`: `"M Bots"`, `identifier`: `"com.mbots.app"`.
   - Release profile optimized for size: `lto = true`, `codegen-units = 1`, `strip = true`, `panic = "abort"`, `opt-level = "s"`.
   - Platform bundle configs: Linux `deb` + `appimage` (`src-tauri/tauri.linux.conf.json`), Windows `nsis` with WebView2 `downloadBootstrapper` (`src-tauri/tauri.windows.conf.json`).
   - Generated original pixel-art M Bots app icons in `src-tauri/icons/`.
2. **No-flash window startup & startup timing (`src-tauri/src/lib.rs`, `src/App.tsx`)**
   - Main window starts hidden (`visible: false`, 1100×720 default, 760×520 minimum) and is shown once React mounts.
   - After `show()` + two `requestAnimationFrame`s, the frontend invokes `report_ready`, which computes elapsed `startup_ms` from process start (`Instant::now()`).
   - Supports `MBOTS_PERF_OUT=<path>` (writes `{ "startup_ms": n }`) and `MBOTS_PERF_EXIT=1` (exits after writing).
3. **Messaging app shell (`src/components/`, `src/dev/placeholder.ts`)**
   - Left sidebar (320 px): top bar with profile button (Light / Dark / System theme menu), expandable search filter, and `+` button; **Pinned** row of 3 minions (one with online status dot); **Chats** list with 50 generated placeholder rows including 6 group channels with 2–3 stacked mini avatars and arrow-key navigation.
   - Right panel: calm empty state with large pixel minion, `"Hire your first minion"`, one-line subtitle, and primary button triggering a `"Coming in the next bucket"` toast.
   - Placeholder data is isolated in `src/dev/placeholder.ts` for clean removal in B1.
4. **Design system & 12 original pixel-art minions (`src/styles/tokens.css`, `src/ui/`, `src/minions/`)**
   - CSS variable tokens for light (default) and dark themes, spacing, radii, shadows, system UI font stack, 120–160 ms transitions, `prefers-reduced-motion`, and visible focus rings.
   - Base UI components in `src/ui/`: `Button`, `IconButton`, `Input`, `Avatar` (plus `AvatarGroup`), `ListItem`, `RoleBadge`, `Modal`, `ToastViewport`.
   - 12 original 12×12 pixel-art minion characters rendered to crisp inline SVG (`shape-rendering="crispEdges"`) across 8 color palettes: **Bramble**, **Kip**, **Mochi**, **Cobalt**, **Zinnia**, **Pebble**, **Tango**, **Fennel**, **Opal**, **Wren**, **Clover**, and **Saffron**.
5. **Data foundation (`src-tauri/src/db.rs`)**
   - SQLite database `mbots.db` in Tauri's app data dir (`~/.local/share/com.mbots.app/mbots.db` on Linux, `%APPDATA%\com.mbots.app\mbots.db` on Windows) with WAL mode and `PRAGMA user_version` migrations.
   - Migration 1 creates `settings(key TEXT PRIMARY KEY, value TEXT NOT NULL)`.
   - Tauri commands `get_setting` / `set_setting` persist the theme choice (defaulting to `light`).
   - Creates `~/MBots/` on first run for future minion workspaces.
6. **Performance harness & CI (`scripts/perf/`, `.github/workflows/ci.yml`)**
   - `scripts/perf/budgets.json`: installer `< 100 MB`, cold start `<= 2000 ms`, idle RAM `<= 250 MB`.
   - `npm run perf` measures installer sizes, median cold start across 5 launches, and full process-tree idle RAM after 5 s; writes `perf-results/<platform>.json` and exits 1 if any budget fails.
   - `npm run perf:size` runs installer size checks for CI.
   - GitHub Actions workflow `.github/workflows/ci.yml` targets `ubuntu-22.04` and `windows-latest` on `main`, `b*` branches, and pull requests.

## Measured Performance (Linux local release build)

Environment: Linux x86_64, 8 GB RAM / 4 cores, WebKitGTK `2.52.6` (`webkit2gtk-4.1`), Rust `1.100.1`, Node `24.22.2`.
Built via `CARGO_BUILD_JOBS=2 npm run tauri build` (stripped `mbots` binary: **4.6 MB**).

Real output from `npm run perf` (saved in [perf-results/linux.json](../../perf-results/linux.json)):

| Metric | Measured | Budget | Status |
|---|---|---|---|
| Bundle (`M Bots_0.1.0_amd64.AppImage`) | 79.75 MB | < 100 MB | PASS |
| Bundle (`M Bots_0.1.0_amd64.deb`) | 2.16 MB | < 100 MB | PASS |
| Cold start (median of 5) | 1207 ms | <= 2000 ms | PASS |
| Idle RAM (3 proc, summed VmRSS) | 422.71 MB | <= 250 MB | **FAIL** |

- **Startup runs (ms):** `1207, 1231, 1094, 1194, 1350` (median: `1207 ms`).
- **Idle RAM process breakdown (5 s after launch):**
  - `mbots`: RSS `144.76 MB` | PSS `67.36 MB` | Private `24.59 MB`
  - `WebKitNetworkProcess`: RSS `51.63 MB` | PSS `19.01 MB` | Private `7.42 MB`
  - `WebKitWebProcess`: RSS `226.32 MB` | PSS `155.48 MB` | Private `74.29 MB`
  - **Totals:** Summed `VmRSS` = **`422.71 MB`** | Summed **`PSS` = `241.85 MB`** | **Private dirty = `106.30 MB`**

### Why summed VmRSS fails while physical RAM (PSS) is under budget

Inspecting `/proc/<pid>/smaps` shows why naive `VmRSS` summation across the 3 WebKitGTK processes reports `422.71 MB` even though actual physical RAM (`Pss`) is **`241.85 MB`** (`<= 250 MB`):
- Read-only shared libraries (`libwebkit2gtk-4.1.so` ~60.5 MB, `libLLVM.so.20.1` ~40.2 MB via Mesa Gallium, `libjavascriptcoregtk-4.1.so` ~23.6 MB, `libgallium` ~11.7 MB, GTK/glibc) are mapped simultaneously into `mbots`, `WebKitNetworkProcess`, and `WebKitWebProcess` and therefore counted 2–3× when summing `VmRSS`.
- Actual proportional physical memory (`Pss` from `/proc/<pid>/smaps_rollup`) is **241.85 MB**, and unique private dirty memory is **106.30 MB**.
- Per the B0 brief, `scripts/perf/run.mjs` still enforces the approved `sum(VmRSS) <= 250 MB` rule (so `npm run perf` exits `1` rather than weakening the budget unilaterally) and additionally records `PSS` and `Private_Dirty` for the Orchestrator/Owner checkpoint decision.

## Screenshots

Captured via `npm run screenshots` (`vite preview` + Playwright driving `/usr/bin/google-chrome` at `1100×720`, `deviceScaleFactor: 2`, switching to dark mode via the profile theme menu):

### Light theme (default)
![M Bots Light Theme](b0/light.png)

### Dark theme
![M Bots Dark Theme](b0/dark.png)

## Not verified locally / Open issues

1. **Linux Idle RAM (summed VmRSS vs PSS):** `npm run perf` currently exits `1` because summed `VmRSS` across `mbots` + `WebKitNetworkProcess` + `WebKitWebProcess` is `422.71 MB` (exceeding `250 MB`), whereas true physical RAM (`PSS`) is `241.85 MB` (`<= 250 MB`). Decision needed at checkpoint: switch the Linux multi-process budget metric from naive `VmRSS` sum to `PSS` (recommended on Linux), or raise the summed-RSS ceiling for WebKitGTK 2.52.
2. **Windows build & runtime performance:** Not built or measured locally (Linux host). Verified via GitHub Actions CI (`windows-latest` job in `.github/workflows/ci.yml`) and owner testing on Windows per B0-PLAN decision `B0-4`.
3. **CI run status:** GitHub Actions CI triggers upon pushing `b0-foundation`; monitor the workflow run on GitHub after push.
4. **Bundle identifier warning:** Tauri CLI prints a non-fatal warning that `com.mbots.app` ends with `.app` (macOS bundle extension convention). Kept exact per `B0-BRIEF.md`; macOS is out of scope per Charter D3.
