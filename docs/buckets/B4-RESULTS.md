# Bucket B4: Team at work — Results

## Summary

Bucket B4 delivers **Signature Moment #2: Team at work** on branch `b4-teamwork` (built by **Gemini 4 Neon**, reviewed and UI/UX-polished by **GPT 6.3 Astra**). M Bots moves beyond individual 1:1 chats into a coordinated AI team: owners organize reporting lines in an interactive **Org Chart**, watch managers delegate sub-tasks to direct reports in parallel with live collapsible **"Team at work"** progress cards and a unified synthesis reply, and collaborate in group **Channels** with stacked pixel avatars, keyboard-accessible `@mention` autocomplete, and automatic minion-to-minion `@mention` handoffs with instant Stop control.

## What was built

1. **SQLite Migration 4 & Org Chart Persistence (`src-tauri/src/db.rs`, `service.rs`, `architect.rs`)**
   - **Schema v4 (`LATEST_SCHEMA_VERSION = 4`):** adds `minions.manager_id` (`ON DELETE SET NULL`), `delegations` (linked to `(parent_thread_id, parent_message_id)` so delegation cards persist cleanly across restarts), `channels`, `channel_members` (`ON DELETE CASCADE`), and `channel_messages` (with sender snapshots so history stays intact even if a minion is later let go, plus keyset `rowid` pagination).
   - **Acyclic Org Chart integrity:** `set_minion_manager` validates strictly acyclic reporting chains under transaction safety (rejecting self-reporting and direct/transitive cycles); `auto_organize_team` assigns the lead/CEO minion to unassigned teammates while preserving existing custom reporting chains; letting go of a manager clears `manager_id` on direct reports cleanly.
   - **Team Architect integration:** hiring 2+ minions via Team Architect automatically wires the lead minion as default manager for the new batch and offers an optional **Create a # Team HQ group channel** toggle in Step 3.
2. **Rust Team Orchestration Engine (`src-tauri/src/team.rs`, `cli.rs`, `lib.rs`)**
   - **Unified across all 4 CLIs (`opencode`, `claude`, `codex`, `agy`):** zero new Rust crates and zero provider lock-in.
   - **Manager Delegation & Synthesis (`run_manager_turn_with_delegation`):**
     - Injects each manager's direct-report roster into its session prompt with strict structured `[[delegate to="..."]]` instructions (and strips/hides raw directive blocks from streamed and persisted replies so technical markers never leak into chat).
     - Runs direct reports **in parallel** bounded by a 4-slot concurrency semaphore (`MAX_CONCURRENT_TEAM_RUNS = 4`), releasing the parent manager's slot before awaiting delegated children and reacquiring for the synthesis turn so concurrent managers can never deadlock.
     - Supports multi-level recursive delegation with lightweight **visited-ancestor cycle protection** (DEC-8).
     - Each delegated report executes inside its own `~/MBots/<folder>/` workspace with its own instructions, memory, provider/model, and permission level, logging `"Delegated by <Manager>"` into its own `RUN-LOG.md`.
     - Clicking **Stop** cancels the manager AND every queued/running delegated child process tree immediately.
   - **Group Channels & Automatic `@mention` Handoffs (`run_channel_turn`):**
     - Explicit `@Name` mentions run tagged members in parallel; `@team` routes to the channel's highest manager/lead; untagged messages route to the channel lead or first member.
     - Unicode-safe longest-match `@mention` extraction ignores code fences, inline code, blockquotes, and email addresses.
     - When a minion's completed reply mentions another channel member, M Bots automatically triggers a handoff reply stamped with `handoff_from_minion_id`, bounded recent context (last 20 messages), and lightweight loop guards (no self-mentions, no ping-pong to minions already activated in the same wave, max 8 automatic handoffs per turn).
     - Editing channel membership cancels any active wave cleanly; **Stop** halts active group runs and pending handoffs immediately.
3. **Frontend UI & Lazy-Loaded Teamwork Surfaces (`src/components/`, `src/stores/`, `src/lib/`)**
   - **Zero new npm dependencies**; `OrgChartModal` (`2.73 kB` gzip), `ChannelModal` (`2.08 kB` gzip), `ChannelWorkspace` (`6.10 kB` gzip), and browser preview reply helper (`browserReplies.ts`, `3.89 kB` gzip) are all lazy-loaded so the main entry bundle stays lean at **`88.82 kB` gzip**.
   - **Sidebar (`Sidebar.tsx`, `Avatar.tsx`):** adds a **Channels** section between **Pinned** and **Team** featuring stacked pixel-art avatars (`AvatarGroup`), last message preview, busy indicator dot, `+` channel creator, and an **Org chart** header/profile-menu entry.
   - **Org Chart (`OrgChartModal.tsx`) & Minion Profile (`MinionProfile.tsx`):** clean CSS-connector tree (scales cleanly from 1 to 50 minions) with inline **"Reports to"** pickers, **"Auto-organize team"**, and one-click **"Open chat"**, plus a clickable **`Manages N`** header pill inside manager chats.
   - **Delegation Progress Cards (`ChatWorkspace.tsx`):** collapsible **"Team at work"** cards attached to manager replies with per-teammate pixel avatars, role badges, live status pills (`working` / `completed` / `stopped` / `error`), and expandable teammate contributions.
   - **Channel Workspace (`ChannelWorkspace.tsx`, `ChannelModal.tsx`):** stacked-avatar header, member pills, keyboard-accessible **`@mention` autocomplete popover** (`ArrowUp`/`Down`, `Enter`/`Tab`, `Escape`), live streaming replies, accented **`→ Handed off from <Name>`** cards, and instant **Stop** control.
4. **GPT 6.3 Astra Review & UI/UX Polish (`65a3c42`, `4baa3a7`)**
   - Fixed 13 findings (5 High, 8 Medium): prevented 4-manager concurrency-slot deadlock by releasing/reacquiring slots across child waits, serialized Stop vs child registration, hardened Unicode `@mention` & strict delegation parsing/cleanup, fixed early/stale event buffering in `chatStore` & `channelsStore`, hardened concurrent v3→v4 migration & `auto_organize_team` hierarchy preservation, scoped delegation loading per page and bounded channel wave context, cancelled active channel waves on membership edits, extracted `browserReplies.ts` lazy chunk, persisted channel edits cleanly, and tightened keyboard/focus accessibility and owner-text sanitization.
   - Visually polished all 5 B4 screens and verified unclipped layouts at both `1100×720` and `760×520`.

## Verification commands and results

| Check | Result |
|---|---|
| `npm run lint` | **PASS** (0 errors, 0 warnings) |
| `npm run typecheck` | **PASS** (`tsc --noEmit`, 0 errors) |
| `npm test` | **PASS** (10 test files, **39/39** Vitest tests in `8.77 s`) |
| `npm run build` | **PASS** (entry chunk **`88.82 kB` gzip**; `OrgChartModal` `2.73 kB`, `ChannelModal` `2.08 kB`, `ChannelWorkspace` `6.10 kB`, `browserReplies` `3.89 kB` lazy-loaded; zero new deps) |
| `npm run screenshots` | **PASS** (5 B4 PNGs generated; both `1100×720` and `760×520` layout checks passed) |
| `cargo clippy --manifest-path src-tauri/Cargo.toml -- -D warnings` | **PASS** (clean on Linux and Windows) |
| `cargo test --manifest-path src-tauri/Cargo.toml` | **PASS** (**52/52** Rust unit & mock-CLI tests in `2.66 s`; 3 ignored live smoke tests) |
| `cargo test live_team_delegation_and_handoff_smoke -- --ignored --nocapture` | **PASS** (`78.78 s` against live signed-in **Codex** in isolated temp dir: verified real Cobalt → Mochi delegation + `RUN-LOG.md` write + clean synthesis AND live `# Team HQ` `@Cobalt` → automatic `@Mochi` handoff with `handoff_from_name = "Cobalt"`) |
| GitHub Actions CI run [`49096547045`](https://github.com/krishanshsarowa-commits/mbots/actions/runs/49096547045) (`4baa3a7`) | **PASS** — `ubuntu-22.04` (`success`) and `windows-latest` (`success`; Windows installer **`2.03 MB`**) |

## Measured Performance (Linux local release build on `4baa3a7`, 50 seeded minions)

Environment: Linux x86_64, 8 GB RAM / 4 cores, WebKitGTK (`webkit2gtk-4.1`), Rust `1.100.1`, Node `24.22.2`.
Local `.deb` built via `CARGO_BUILD_JOBS=2 npx tauri build --bundles deb`; `.AppImage` and Windows `.exe` packaged and verified in GitHub Actions CI run [`49096547045`](https://github.com/krishanshsarowa-commits/mbots/actions/runs/49096547045).

| Metric | Measured | Budget | Status |
|---|---|---|---|
| Windows installer (`M Bots_0.1.0_x64-setup.exe`, CI `49096547045`) | **2.03 MB** | < 100 MB | PASS |
| Linux `.deb` (`M Bots_0.1.0_amd64.deb`, local & CI `49096547045`) | **3.03 MB** | < 100 MB | PASS |
| Linux `.AppImage` (`M Bots_0.1.0_amd64.AppImage`, CI `49096547045`) | **77.82 MB** | < 100 MB | PASS |
| Cold start (median of 5, 50 minions) | **1393 ms** | <= 2000 ms | PASS |
| Settled Idle RAM PSS (3 proc, 50 minions) | **209.36 MB** | minimize (no cap) | TRACKED |

- **Startup runs (ms):** `1280, 1344, 1393, 1401, 1412` (median: `1393 ms` — well under the `2000 ms` gate).
- **Idle RAM breakdown (8 s after launch, post-probe settled):**
  - `mbots`: RSS `140.36 MB` | PSS `55.28 MB` | Private `25.21 MB`
  - `WebKitNetworkProcess`: RSS `47.54 MB` | PSS `15.51 MB` | Private `7.42 MB`
  - `WebKitWebProcess`: RSS `216.49 MB` | PSS `138.58 MB` | Private `75.77 MB`
  - **Totals:** RSS `404.39 MB` | **PSS `209.36 MB`** | Private `108.39 MB` (flat vs B3's `207.38 MB` despite adding Org Chart, parallel delegation, and Channels).
- **Host isolation verified:** real `~/MBots` and `~/.local/share/com.mbots.*` untouched; zero leftover `mbots` or WebKit processes (`CLEAN_NO_MBOTS`).

## Screenshots (`docs/buckets/b4/`)

- [org-chart-light.png](b4/org-chart-light.png) — Org Chart modal showing reporting tree (`Cobalt` → `Mochi`, `Bramble`, `Tansy`), inline `Reports to` pickers, `Auto-organize team`, and `Open chat`
- [delegation-chat-light.png](b4/delegation-chat-light.png) — Manager chat with `Cobalt` (`Manages 3` pill), collapsible `Team at work · 2/2 completed` delegation card (`Mochi` + `Bramble`), and unified synthesis reply
- [channel-mention-popover-light.png](b4/channel-mention-popover-light.png) — `# Team HQ` group channel with stacked sidebar avatars, member strip, and keyboard-accessible `@mention` popover (`@team` + members)
- [channel-handoff-light.png](b4/channel-handoff-light.png) — `# Team HQ` (light) showing `@Cobalt` reply and automatic accented `→ Handed off from Cobalt` reply from `Mochi`
- [channel-handoff-dark.png](b4/channel-handoff-dark.png) — `# Team HQ` (dark) showing high-contrast stacked avatars, channel replies, and `→ Handed off from Cobalt` handoff card
