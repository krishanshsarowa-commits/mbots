# Bucket B2: Talk to a minion (plan)

**Goal of this bucket:** a business owner clicks any minion and **has a real, streaming conversation** powered by their signed-in AI CLI (**OpenCode**, **Claude Code**, **Codex**, or **Antigravity**), with separate conversation threads, per-minion permission levels, persistent memory (`MEMORY.md`), activity history (`RUN-LOG.md`), and guided first-run setup when no CLI is ready.

**Why it serves the core decision:** in B1 minions looked like staff; in B2 they actually *talk, think, remember, and work* in their role. That turns M Bots from a directory into a working AI employee workspace.

## Who does what
| Role | Who | Job |
|---|---|---|
| **Builder** | **Gemini 4 Neon** (this thread) | Implements B2 on branch `b2-chat`, writes unit + mock-CLI + live-CLI tests, runs release builds & perf checks, fixes review findings |
| **Reviewer & UI/UX Improver** | **GPT 6.3 Astra** (delegated via `codex`) | Audits code quality, security & edge cases on `b2-chat`, and reviews/polishes the chat, threads, provider setup, and profile UI/UX before checkpoint |
| **Owner** | You | Approves this plan and the B2 checkpoint (full hands-on test scheduled after B7) |

## What gets built

### 1. Unified 4-CLI Adapter Engine (Rust, `src-tauri/src/cli/`)
One clean `CliAdapter` interface with zero extra Rust runtime bloat (`std::process::Command` + streaming `BufReader`), supporting all four CLIs on day one:
- **OpenCode CLI** (`opencode`): `opencode run --format json [--model ...] [--session <id>] [--auto] [--thinking]` — detects installed binary, `opencode models`, and auth status (free built-in models work out of the box even without paid logins).
- **Claude Code CLI** (`claude`): `claude -p --output-format stream-json --verbose --include-partial-messages [--model ...] [--resume <id>]` — checks `claude auth status`, passes minion `AGENTS.md` context via `--append-system-prompt`.
- **Codex CLI** (`codex`): `codex exec --json --skip-git-repo-check -C <minion_dir>` (and `codex exec resume <session_id> --json ...`) — checks `codex login status`.
- **Antigravity CLI** (`agy`): `agy --print --output-format stream-json [--model ...] [--resume <id>]` — checks install & sign-in status (`agy usage` / `agy models`).

**Key engineering details:**
- **Desktop PATH discovery (Linux & Windows):** Searches `PATH` plus common user install directories (`~/.local/bin`, `~/.opencode/bin`, `~/.codex/...`, `%LOCALAPPDATA%`, `%APPDATA%\npm`, etc.) so M Bots finds CLIs even when launched from a desktop icon or Start Menu.
- **Role & memory grounding:** Every CLI runs with `cwd = ~/MBots/<minion-folder>/` and receives the minion's `AGENTS.md` + `MEMORY.md` context consistently (even for CLIs that don't auto-read `AGENTS.md`), so every minion stays in role regardless of provider.
- **Process lifecycle safety:** Stopping a reply kills the active CLI process tree cleanly; closing M Bots terminates any in-flight CLI processes so nothing is ever orphaned.
- **Non-blocking startup detection:** CLI availability checks run asynchronously after the window opens, so cold start stays **≤ 2 s**.

### 2. Per-minion permissions & provider selection
- **Default permission level: Full access** (DEC-2 / Charter D9), switchable per minion in one click between:
  - **Full access** (`full`): passes each CLI's full-access flag (`--auto`, `--dangerously-skip-permissions`, `--dangerously-bypass-approvals-and-sandbox`).
  - **Auto-accept edits** (`auto_edits`): workspace file edits allowed, shell/system actions constrained (`--permission-mode acceptEdits`, `--full-auto`, `--mode accept-edits`).
  - **Ask / Plan only** (`ask`): read-only / plan mode (`--sandbox read-only`, `--mode plan`, `--permission-mode plan` / non-mutating) so the minion proposes actions without modifying files until you allow it.
- **Provider & model:** Global default CLI provider (auto-picks the first ready CLI), overridable per minion in Minion Profile or Edit modal, with dynamic model selection where supported.

### 3. Storage, Threads, Memory & Run Log
- **App identifier upgrade (DEC-6):** Change identifier from `com.mbots.app` to **`com.mbots.desktop`** (eliminates the Tauri `.app` warning cleanly for long-term maintenance), with automatic one-time migration of `mbots.db` from `com.mbots.app` if present.
- **SQLite Migration 3:**
  - `minions`: adds `provider_id`, `model_id`, `permission_level` (`'full'`), `last_message_preview`, `last_message_at`.
  - `threads`: `id`, `minion_id`, `title`, `is_main`, `cli_provider`, `cli_session_id`, `created_at`, `updated_at`. Every minion has one Main chat thread plus unlimited side threads.
  - `messages`: `id`, `thread_id`, `role`, `content`, `thinking`, `tool_events_json`, `status`, `provider_id`, `model_id`, `error_text`, `created_at`, `completed_at`.
  - **Paginated loading** (e.g., 50 messages per page with "Load earlier messages") so chat history never bloats RAM.
- **Workspace files:**
  - `MEMORY.md` — readable and editable in plain English from the minion's profile panel (atomic writes, same path-safety rules as B1).
  - `RUN-LOG.md` — Rust automatically appends a concise local-time entry after each finished, stopped, or errored turn (thread title, provider/model, status, brief summary), viewable in the minion's profile panel.

### 4. Chat-First Messaging UI & First-Run Provider Setup (DEC-4 & DEC-5)
- **Chat workspace (default view when selecting a minion):**
  - **Top bar:** avatar, name, role badge, clickable permission pill, active CLI/model indicator, **Threads** button, and **Profile** panel button.
  - **Message stream:** clean, fast markdown rendering (headings, bold, lists, tables, code blocks with one-click copy — via safe React markdown rendering, no raw `innerHTML`), live streaming cursor, collapsible **Thinking & tool activity** drawer per reply, retry button on failed turns.
  - **Starter prompts:** empty chats show 3 role-tailored one-click starter prompts (e.g., for CFO: *"Review our monthly burn and top 3 cost risks"*).
  - **Composer:** auto-growing input, `Enter` to send, `Shift+Enter` for newline, **Stop** button while generating.
- **Threads drawer:** switch between Main chat and named side threads, start `+ New thread`, rename, or delete side threads.
- **Minion Profile slide-over / view:** keeps all B1 controls (Pin, Edit, Open workspace folder, Let go, Instructions editor) plus **Provider & Permissions**, **Memory** editor, and **Activity Log** viewer.
- **Sidebar updates:** shows each minion's latest message preview and relative time (falling back to role purpose when new), plus a subtle live pulse indicator when a minion is actively replying.
- **AI Providers modal & first-run banner:** shows status cards for OpenCode, Claude Code, Codex, and Antigravity (Installed / Signed in / Ready / Needs sign-in / Not installed), plain-English setup steps, default provider picker, and a **"Re-check"** button.

### 5. Performance & RAM Discipline (DEC-3)
- Update `scripts/perf/run.mjs` so **Installer size (< 100 MB)** and **Cold start (≤ 2 s)** remain hard PASS/FAIL gates, while **Idle RAM (RSS / PSS / Private)** is always measured, reported, and actively minimized without a hard-fail ceiling.
- Minimize RAM in B2: lazy-load messages per page, release inactive stream buffers immediately on turn end, memoize message rows, and keep sidebar list fast with 50 minions.

**Not in B2:** Architect auto-team builder (B3), multi-minion Org Chart & Channels (B4), Connected Apps / Composio / MCP approval cards (B5), Minion Browser (B6), Scheduled Automations (B7), API-key providers / Ollama (post-v1).

## Acceptance criteria
| Check | Pass condition |
|---|---|
| All 4 CLIs detected & wired | OpenCode, Claude Code, Codex, and Antigravity adapters all implemented, parsed, and unit-tested against realistic NDJSON streams + mock CLI executables |
| Real live chat verified | Live end-to-end streaming replies, session continuity (`resume`), `RUN-LOG.md` append, and Stop/cancel verified locally against installed **Codex** and **OpenCode** CLIs (in isolated temp dirs, real `~/MBots` untouched) |
| Permissions & memory | Default Full access works; switching Full / Auto-accept edits / Ask changes the CLI flags cleanly; `MEMORY.md` edits persist and survive restart |
| First-run & layout | Selecting a minion opens Main chat immediately; Threads drawer & Profile panel work smoothly in light and dark themes; no-CLI banner guides setup clearly |
| App ID migration | `com.mbots.desktop` builds with zero Tauri `.app` warnings and migrates existing `com.mbots.app/mbots.db` cleanly |
| GPT 6.3 Astra review | GPT 6.3 Astra reviews B2 code, security, and UI/UX; all high/medium findings and UI/UX improvements resolved and re-verified |
| Performance & quality | Installers < 100 MB, cold start ≤ 2 s (50 seeded minions), idle RAM minimized & reported; lint, typecheck, Vitest, Clippy, Rust tests, and Linux + Windows CI all green |

## Small details to verify before starting
1. **Plan & scope:** Confirm the B2 scope above (all 4 CLIs, Chat-first layout + Threads + Profile slide-over, `com.mbots.desktop` identifier with auto-migration, `RUN-LOG.md`, and tracked RAM without a hard-fail cap).
2. **`Ask` mode in B2:** Confirm that in B2, setting a minion to **Ask** runs its CLI in read-only/plan mode (proposes actions without mutating files), while interactive per-action approval cards arrive in **B5 (Real actions)**.
3. **Markdown package:** Confirm adding lightweight `react-markdown` + `remark-gfm` (~40 KB gzip, safe React rendering with zero XSS risk) for clean business tables, lists, and code blocks in chat.
