# Bucket B2: Talk to a minion — Results

## Summary

Bucket B2 delivers real streaming conversations with minions on branch `b2-chat` (built by Gemini 4 Neon, reviewed and UI/UX-polished by GPT 6.3 Astra). Every minion now opens directly into a chat workspace powered by any of the four supported desktop CLIs (**OpenCode**, **Claude Code**, **Codex**, and **Antigravity**), with separate conversation threads, per-minion permission levels, plain-English Memory editing, automatic Activity Log recording, and guided first-run provider setup.

## What was built

1. **Unified 4-CLI streaming adapter engine (`src-tauri/src/cli.rs`)**
   - Supports **OpenCode** (`opencode`), **Claude Code** (`claude`), **Codex** (`codex`), and **Antigravity** (`agy`) behind a single Rust engine with zero added Rust runtime dependencies.
   - Cross-platform binary discovery (Linux & Windows PATH + common user install directories + `CREATE_NO_WINDOW` on Windows).
   - Non-blocking post-paint provider detection (`detect_cli_providers`) returning install status, sign-in status, readiness, version, available models, and copyable setup commands.
   - Grounded sessions: every CLI runs inside `~/MBots/<folder>/` with the minion's instructions and memory context, maintains session continuity across turns (`resume` / `--session`), streams incremental text/thinking/tool events over Tauri events, and terminates process trees cleanly on Stop or app exit.
2. **Storage, App ID upgrade & Workspace files (`src-tauri/src/db.rs`, `workspace.rs`, `service.rs`, `lib.rs`)**
   - Long-term app identifier switched from `com.mbots.app` to **`com.mbots.desktop`** (eliminates the Tauri `.app` warning cleanly), with WAL-safe automatic one-time migration of existing `com.mbots.app/mbots.db` data.
   - **SQLite Migration 3:** adds `provider_id`, `model_id`, `permission_level` (default `'full'`), `last_message_preview`, and `last_message_at` to `minions`, plus `threads` and `messages` tables with `rowid` keyset pagination (50 messages per page) and automatic Main chat seeding for upgraded v2 databases.
   - Workspace `MEMORY.md` read/write (plain-English editor in UI without raw markdown headers or filenames) and `RUN-LOG.md` automatic local-time activity logging (bounded 128 KiB UI read window; full history preserved on disk).
3. **Chat-first UI, Threads, Providers & Profile (`src/components/`, `src/stores/`)**
   - **ChatWorkspace:** opens immediately on minion selection with role-tailored starter prompts, lazy-loaded XSS-safe GFM markdown (`react-markdown` + `remark-gfm`, external images & unsafe links blocked), collapsible thought/action activity disclosure, per-thread drafts, jump-to-latest control, Stop button, inline retry on error, clickable permission switcher (`Full access` / `Auto-accept edits` / `Ask first`), and first-run setup banner when no CLI is ready.
   - **ThreadsDrawer:** Main chat + unlimited side threads with inline creation, rename, delete confirmation, and responsive header adaptation.
   - **ProvidersModal:** all 4 provider cards fit inside the default desktop window with status badges, copyable sign-in commands, default provider picker, model overrides, and **Re-check**.
   - **MinionProfile:** reachable from the chat header with **Back to chat**, per-minion AI Provider / Model / Permission controls, and keyboard-accessible **Instructions**, **Memory**, and **Activity log** tabs.
   - **Sidebar:** real plain-text last-message previews (markdown stripped), relative timestamps, and live busy indicator when a minion is replying.
4. **GPT 6.3 Astra Review & UI/UX Polish (`c826c67`, `e342167`)**
   - Resolved 13 reliability, security, and state-consistency findings (process-group isolation & pipe-deadlock guards, UTF-8-safe delta slicing, argv privacy for system context, workspace symlink/hardlink/special-file protection, WAL-safe legacy DB migration, stream/ack ordering, thread deletion preview recalculation, bounded output/cache/log windows, Markdown link/image sanitization, and plain-English memory handling).
   - Polished layout hierarchy, keyboard navigation, IME-safe sending, dark-theme contrast, and 4-card AI Providers modal fit.

## Verification commands and results

| Check | Result |
|---|---|
| `npm run lint` | **PASS** (0 errors, 0 warnings) |
| `npm run typecheck` | **PASS** (`tsc --noEmit`, 0 errors) |
| `npm test` | **PASS** (7 test files, 24/24 Vitest tests) |
| `npm run build` | **PASS** (entry chunk `81.12 kB` gzip; Markdown, Profile, and Modals lazy-loaded) |
| `npm run screenshots` | **PASS** (6 B2 screenshots captured; modal footers verified unclipped at `1100×720` and `760×520`) |
| `cargo clippy --manifest-path src-tauri/Cargo.toml -- -D warnings` | **PASS** (clean on Linux and Windows) |
| `cargo test --manifest-path src-tauri/Cargo.toml` | **PASS** (32/32 Rust unit tests; 1 ignored live test) |
| `cargo test live_codex_and_opencode_end_to_end_smoke -- --ignored` | **PASS** (live Codex session + resume recall & live OpenCode turn in isolated temp dir) |
| GitHub Actions CI run [`49023546397`](https://github.com/krishanshsarowa-commits/mbots/actions/runs/49023546397) (`e342167`) | **PASS** — `ubuntu-22.04` (`success`) and `windows-latest` (`success`; Windows installer `1.98 MB`) |

## Measured Performance (Linux local release build, 50 seeded minions)

Environment: Linux x86_64, 8 GB RAM / 4 cores, WebKitGTK (`webkit2gtk-4.1`), Rust `1.100.1`, Node `24.22.2`.
Built via `CARGO_BUILD_JOBS=2 APPIMAGE_EXTRACT_AND_RUN=1 npm run tauri build` (zero Tauri identifier warnings).

| Metric | Measured | Budget | Status |
|---|---|---|---|
| Bundle (`M Bots_0.1.0_amd64.AppImage`) | 80.37 MB | < 100 MB | PASS |
| Bundle (`M Bots_0.1.0_amd64.deb`) | 2.85 MB | < 100 MB | PASS |
| Windows installer (CI artifact `mbots-windows-installer`) | 1.98 MB | < 100 MB | PASS |
| Cold start (median of 5, 50 minions) | 1568 ms *(1390 ms prior run)* | <= 2000 ms | PASS |
| Settled Idle RAM PSS (3 proc, 50 minions) | 233.54 MB | minimize (no cap) | TRACKED |

- **Startup runs (ms):** `1534, 1622, 1568, 1876, 1554` (median: `1568 ms`; prior run `1390 ms`).
- **Idle RAM breakdown (8 s after launch, post-probe settled):**
  - `mbots`: RSS `146.25 MB` | PSS `65.10 MB` | Private `25.02 MB`
  - `WebKitNetworkProcess`: RSS `51.12 MB` | PSS `17.10 MB` | Private `7.42 MB`
  - `WebKitWebProcess`: RSS `224.74 MB` | PSS `151.35 MB` | Private `74.30 MB`
  - **Totals:** RSS `422.12 MB` | **PSS `233.54 MB`** | Private `106.74 MB` (lower than B1's `238.9 MB`, with zero leftover CLI processes).
- **Host isolation verified:** real `~/MBots`, `~/.local/share/com.mbots.app`, and `~/.local/share/com.mbots.desktop` untouched.

## Screenshots (`docs/buckets/b2/`)

- [chat-empty-light.png](b2/chat-empty-light.png) — Fresh minion chat with role-tailored starter prompts
- [chat-conversation-light.png](b2/chat-conversation-light.png) — Streamed reply with GFM table, Thought process disclosure, and live sidebar preview
- [chat-conversation-dark.png](b2/chat-conversation-dark.png) — Dark-theme conversation
- [chat-threads-light.png](b2/chat-threads-light.png) — Threads drawer open with side topic
- [providers-light.png](b2/providers-light.png) — AI Providers modal (all 4 CLIs fit cleanly without scrolling)
- [profile-memory-light.png](b2/profile-memory-light.png) — Minion Profile with Provider/Permission strip and plain-English Memory tab
