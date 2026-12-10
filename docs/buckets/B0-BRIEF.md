# B0 Builder Brief: Foundation

You are the **Builder** for M Bots. The Orchestrator (another agent) reviews everything you do and re-runs every check, so report honestly: say what you did NOT finish or could not verify.

## Context
M Bots is a new, fast, lightweight desktop app for Windows and Linux in which small businesses "hire" a team of AI minions with business roles (CEO, CFO, Sales Exec…). Read `/home/kris/mbots/docs/CHARTER.md` (the approved goal and decisions) and `/home/kris/mbots/docs/buckets/B0-PLAN.md` (this bucket's approved plan) **before you start**. This brief adds technical detail to that plan; if they conflict, the plan wins. Ask (stop and report) rather than change an approved decision.

## Hard rules
- Work **only** inside `/home/kris/mbots`. Never read from, copy from, or modify anything under `/home/kris/universalki*` or `/home/kris/universalki-local-improvements`. M Bots must be completely separate from Universal Ki.
- Create and work on branch **`b0-foundation`**. Make small, logical commits (git identity is already configured in the repo). Push the branch to `origin` when done. **Do not merge to `main`, do not push to `main`.**
- **Never run `sudo`.** System libraries are already installed (libwebkit2gtk-4.1-dev, libssl-dev, librsvg2-dev, libxdo-dev, libayatana-appindicator3-dev, build-essential). If something system-level is missing, stop and report it.
- Toolchain: run `source ~/.cargo/env` first (Rust 1.100 via rustup). Node v24 + npm are at `~/.local/node/bin` (already on PATH). Use **npm**.
- This PC has **8 GB RAM and 4 cores**. If a Rust release build runs out of memory, use `CARGO_BUILD_JOBS=2`.
- No secrets in code or commits.

## Stack
- **Tauri 2** (latest stable 2.x), Rust core in `src-tauri/`. `productName` "M Bots", `identifier` `com.mbots.app`.
- **React 18 + TypeScript (strict) + Vite + Tailwind + Zustand**, frontend in `src/`. Icons: `lucide-react` (tree-shaken imports only). No other UI libraries.
- Rust: `rusqlite` with the `bundled` feature for SQLite. Keep Rust dependencies minimal.
- Release profile in `src-tauri/Cargo.toml`: `lto = true`, `codegen-units = 1`, `strip = true`, `panic = "abort"`, `opt-level = "s"`.
- Bundle targets: Linux `deb` + `appimage`; Windows `nsis`, with WebView2 `downloadBootstrapper`.

## What to build
1. **Window and startup.** Start the main window hidden (`visible: false`) and show it as soon as React has mounted, so there is no white flash. Default size about 1100×720, minimum about 760×520.
2. **Startup timing.** Rust records an `Instant` at process start. After the first real paint (React mounted plus two `requestAnimationFrame`s), the frontend calls a Tauri command `report_ready`. Rust computes `startup_ms`.
   - With env `MBOTS_PERF_OUT=<path>`: write `{ "startup_ms": n }` to that file. If `MBOTS_PERF_EXIT=1` is also set, exit after writing.
   - Make sure this works with the hidden-then-shown window (rAF may not fire in a hidden webview, so show first, then measure).
3. **App shell** in a messaging layout:
   - **Left panel, about 320 px:**
     - a top bar with a profile button (opens a small menu with a theme switch Light / Dark / System), a search button and a **+** button;
     - a **"Pinned"** row of 3 minion avatars with names under them (one has a small status dot);
     - a **"Chats"** list. Each row has an avatar, name, last-message preview (one line, truncated) and time. Use **50 placeholder rows** generated in code, including a few "group" rows that show 2–3 stacked mini avatars.
   - **Right panel:** an empty state with a large pixel minion, the title "Hire your first minion", a one-line subtitle, and a primary button. The button shows a toast "Coming in the next bucket", because real minions come in B1.
   - Placeholder data must be clearly separated (`src/dev/placeholder.ts`) so B1 can remove it.
4. **Design system:**
   - **Tokens:** CSS variables for colour (light and dark), spacing, radius, shadow, typography, wired into Tailwind. Use the system UI font stack (no web-font download).
   - **Style:** clean and calm with a playful touch. Subtle 120–180 ms transitions. Respect `prefers-reduced-motion`. Visible focus rings, keyboard navigation and `aria` labels.
   - **Components** in `src/ui/`: Button, IconButton, Input, Avatar, ListItem, RoleBadge, Modal, Toast.
5. **12 original pixel-art minion characters** (`src/minions/`):
   - each defined as a small pixel grid (e.g. 12×12 or 16×16 strings) and rendered to inline SVG with `shape-rendering="crispEdges"`;
   - colour palettes so each character comes in several colours;
   - distinct silhouettes (ears, antennae, horns, round, boxy, droplet…) with simple two-pixel eyes;
   - give each one an original name.
   - **They must be our own designs.** Do not reproduce the characters or names of other products, such as "dusk bot" or "OpenBot" (Nova, Echo, Pip, Basil, Rivet, Quill, Tally).
6. **Data foundation** (Rust):
   - App data dir via Tauri path APIs (Linux `~/.local/share/mbots` or Tauri's equivalent for the identifier; Windows `%APPDATA%`). SQLite file `mbots.db` there.
   - Migrations versioned with `PRAGMA user_version`. Migration 1 creates a `settings(key TEXT PRIMARY KEY, value TEXT NOT NULL)` table.
   - Commands `get_setting` / `set_setting`. The theme choice persists through them, defaulting to **light**.
   - Create the minions root folder `~/MBots/` on first run (it will hold minion workspaces from B1).
7. **Performance harness** (`scripts/perf/`):
   - `budgets.json`: installer < 100 MB per artifact, `startup_ms` ≤ 2000, idle RAM ≤ 250 MB.
   - `npm run perf`:
     - reads built bundle sizes from `src-tauri/target/release/bundle/**`;
     - launches the release binary 5 times with `MBOTS_PERF_OUT` + `MBOTS_PERF_EXIT=1` and takes the median `startup_ms`;
     - launches it once more without exit, waits 5 s, and sums RSS of the whole process tree (on Linux via `/proc`, including WebKitWebProcess / WebKitNetworkProcess children; on Windows, best effort via PowerShell including `msedgewebview2` children);
     - writes `perf-results/<platform>.json`, prints a table, and **exits 1 if any budget fails**.
   - `npm run perf:size` does only the size check (used in CI).
8. **Quality gates:** `npm run lint` (ESLint), `npm run typecheck`, `npm test` (Vitest: sprite renderer, theme store, placeholder generator), `cargo clippy -- -D warnings`, `cargo test` (migrations).
9. **CI:** `.github/workflows/ci.yml`. Matrix `ubuntu-22.04` + `windows-latest`. Steps: Linux system deps, Node 24, Rust stable with `Swatinem/rust-cache`, `npm ci`, lint/typecheck/test, clippy/test, `npm run tauri build`, `npm run perf:size`, upload installers as artifacts. Trigger on push to `main` and `b*` branches, and on pull requests.
10. **Docs:**
    - Update `README.md` with dev and build commands.
    - Write `docs/buckets/B0-RESULTS.md`: what was built; measured perf numbers from a real local release build on this Linux PC (sizes of .deb and AppImage, median startup, idle RAM); anything not done or not verified; known issues.
    - Screenshots of light and dark themes go in `docs/buckets/b0/`. Capturing the web UI via `vite preview` with Playwright as a devDependency is acceptable; say which method you used.

## Done means
- Branch `b0-foundation` pushed with all of the above.
- A local `npm run tauri build` succeeds on Linux, and `npm run perf` has been run with its real output pasted into B0-RESULTS.md.
- All quality gates pass locally.
- Your final message lists: commits, every command you ran to verify and its result, the perf table, deviations from this brief, and open issues.
