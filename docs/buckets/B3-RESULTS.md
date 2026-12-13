# Bucket B3: Architect (*Hire your AI team*) — Results

## Summary

Bucket B3 delivers **Signature Moment #1: Hire your AI team** on branch `b3-architect` (built by Gemini 4 Neon, reviewed and UI/UX-polished by GPT 6.3 Astra). A small-business owner describes their business in plain English once (or picks a starting example and edits it), and the **Team Architect** designs a tailored roster combining core business roles and bespoke custom specialist roles, lets the owner personalize names, looks, pins, instructions, and a shared business overview, and hires the entire team in one atomic step — landing directly in chat with the lead minion.

## What was built

1. **Rust Team Architect Engine & Atomic Batch Hire (`src-tauri/src/architect.rs`, `db.rs`, `service.rs`, `lib.rs`)**
   - **`propose_architect_team` / `cancel_architect_proposal`**: runs the selected ready CLI (**OpenCode**, **Claude Code**, **Codex**, or **Antigravity**) in read-only (`ask`) mode inside a private, randomly allocated RAII temporary directory (zero writes to `~/MBots` until approval). Supports clean cancellation via `ChatRuntime` reservation and stale-result guards.
   - **Hardened structured output parser**: extracts and repairs JSON even inside markdown fences or surrounding prose, enforces strict size/count bounds, deduplicates names/characters/palettes against existing teammates, validates built-in vs bespoke custom roles, and strips all internal filenames (`AGENTS.md`, `MEMORY.md`, `RUN-LOG.md`, `minion.json`).
   - **Instant Starter Blueprint fallback**: works offline or when no AI CLI is connected yet, tailoring teams across 6 business archetypes while picking unused characters and complementary roles when expanding an existing team.
   - **`hire_architect_team`**: pre-validates all items, deduplicates custom roles case-insensitively, creates workspaces and database rows atomically with rollback on failure (preserving any pre-existing roles and folders), seeds each minion's plain-English memory with the approved business overview, respects remaining pin slots (max 3 total), and orders timestamps monotonically so the lead minion sits at the top of both **Pinned** and **Team**.
2. **Team Architect UI & Entry Points (`src/components/TeamArchitectModal.tsx`, `EmptyState.tsx`, `ProfileMenu.tsx`, `Sidebar.tsx`, `App.tsx`, `src/lib/architectBlueprint.ts`)**
   - **Empty state hero**: updated to **"Hire your AI team"** with a 3-minion team cluster illustration, primary **"Build my team with the Architect"** button, and secondary **"Hire a minion"** button.
   - **Always-available entry points**: Sparkles icon button in the sidebar header and **"Team Architect"** in the top-left profile menu so owners can expand their team anytime.
   - **3-step Team Architect modal** (lazy-loaded: `7.37 kB` gzip; starter blueprint helper lazy-loaded: `2.19 kB` gzip):
     - **Step 1 (Your business):** free-text prompt (up to 2,000 chars), 6 selectable starting-point chips with active state, 3 / 5 / 7 team-size cards, AI provider picker with clear privacy reassurance (*"Shares your description and team names. Chats stay private."*), and clear offline fallback (**AI Providers** + **Build starter team**).
     - **Step 2 (Team design):** reassuring progress screen with clean cancellation.
     - **Step 3 (Review & hire):** scannable teammate cards with include checkbox, clickable portrait look/color customizer, inline name editing with validation, `New custom role` badges, explicit pin-slot availability banner & pin swap support, expandable plain-English instructions editor, editable **Shared business overview** saved to each minion's memory, and pinned footer (`Hire N minions`) that fits unclipped at both `1100×720` and `760×520`.
   - **Post-hire landing:** drops straight into chat with the lead minion, with the success toast positioned cleanly above the chat composer so controls stay unobstructed.
3. **GPT 6.3 Astra Review & UI/UX Polish (`9974c11`, `02a65f5`, `69155be`)**
   - Fixed 3 High and 7 Medium findings: transactional batch hiring & targeted rollback cleanup, private random temporary scratch directories, bounded/validated proposal parsing, concurrent DB timestamp & pin-slot safety, case-insensitive custom role deduplication & unrecognized-role rejection, early reservation/cancellation races, modal state preservation across provider refreshes & double-submit locking, browser fallback parity, owner-text filename sanitization, and small-window/nested-dialog focus & keyboard accessibility.
   - Visually elevated all 5 screens and verified both `1100×720` and `760×520` layouts automatically.

## Verification commands and results

| Check | Result |
|---|---|
| `npm run lint` | **PASS** (0 errors, 0 warnings) |
| `npm run typecheck` | **PASS** (`tsc --noEmit`, 0 errors) |
| `npm test` | **PASS** (9 test files, 32/32 Vitest tests in `7.67 s`) |
| `npm run build` | **PASS** (entry chunk `82.90 kB` gzip; Team Architect `7.37 kB` gzip & blueprint `2.19 kB` gzip lazy-loaded; zero new dependencies) |
| `npm run screenshots` | **PASS** (5 B3 PNGs generated; both `1100×720` and `760×520` layout checks passed) |
| `cargo clippy --manifest-path src-tauri/Cargo.toml -- -D warnings` | **PASS** (clean on Linux and Windows) |
| `cargo test --manifest-path src-tauri/Cargo.toml` | **PASS** (42/42 Rust unit tests; 2 ignored live tests) |
| `cargo test live_architect_proposal_smoke -- --ignored --nocapture` | **PASS** (`45.70 s` against live signed-in Codex in isolated temp dir) |
| GitHub Actions CI run [`49074038395`](https://github.com/krishanshsarowa-commits/mbots/actions/runs/49074038395) (`69155be`) | **PASS** — `ubuntu-22.04` (`success`) and `windows-latest` (`success`; Windows installer `1.93 MB`) |

## Measured Performance (Linux local release build on `69155be`, 50 seeded minions)

Environment: Linux x86_64, 8 GB RAM / 4 cores, WebKitGTK (`webkit2gtk-4.1`), Rust `1.100.1`, Node `24.22.2`.
Local `.deb` built via `CARGO_BUILD_JOBS=2 npx tauri build --bundles deb`; `.AppImage` and Windows `.exe` packaged and verified in GitHub Actions CI run [`49074038395`](https://github.com/krishanshsarowa-commits/mbots/actions/runs/49074038395).

| Metric | Measured | Budget | Status |
|---|---|---|---|
| Windows installer (CI artifact `mbots-windows-installer`) | 1.93 MB (`2,028,119 B`) | < 100 MB | PASS |
| Linux `.deb` (local release build) | 2.92 MB | < 100 MB | PASS |
| Linux `.AppImage` (CI `mbots-linux-installers` combined zip: `80.0 MB`) | 80.43 MB | < 100 MB | PASS |
| Cold start (median of 5, 50 minions) | **1195 ms** | <= 2000 ms | PASS |
| Settled Idle RAM PSS (3 proc, 50 minions) | **207.38 MB** | minimize (no cap) | TRACKED |

- **Startup runs (ms):** `1156, 1174, 1195, 1198, 1232` (median: `1195 ms` — faster than B2's `1390–1568 ms`).
- **Idle RAM breakdown (8 s after launch, post-probe settled):**
  - `mbots`: RSS `140.07 MB` | PSS `55.38 MB` | Private `24.92 MB`
  - `WebKitNetworkProcess`: RSS `47.71 MB` | PSS `15.25 MB` | Private `7.41 MB`
  - `WebKitWebProcess`: RSS `215.04 MB` | PSS `136.75 MB` | Private `74.32 MB`
  - **Totals:** RSS `402.82 MB` | **PSS `207.38 MB`** | Private `106.64 MB` (down from B2's `233.54 MB`).
- **Host isolation verified:** real `~/MBots` and `~/.local/share/com.mbots.*` untouched; zero leftover `mbots` or WebKit processes.

## Screenshots (`docs/buckets/b3/`)

- [empty-architect-light.png](b3/empty-architect-light.png) — Empty state with 3-minion team hero and primary Team Architect CTA
- [architect-step1-light.png](b3/architect-step1-light.png) — Step 1: business prompt, active inspiration chips, team size cards, and privacy note
- [architect-step3-light.png](b3/architect-step3-light.png) — Step 3 (light): 5-minion proposed roster with custom `Product Strategist` role, portrait edit cues, pin budget indicator, and shared business overview
- [architect-step3-dark.png](b3/architect-step3-dark.png) — Step 3 (dark): expanding an existing team with 5 fresh characters (`Saffron`, `Fennel`, `Wren`, `Clover`, `Opal`) and full-pin awareness
- [architect-hired-chat-light.png](b3/architect-hired-chat-light.png) — Post-hire workspace: 5-minion team ready, lead minion `Cobalt` pinned first & open in chat, confirmation toast above composer
