# Bucket B6: Minion browser — Plan (with Spike Findings)

**Status:** Pending owner approval
**Branch (once approved):** `b6-browser`
**Goal (Charter D11, §6, DEC-10):** Give every minion its **own isolated browser** with persistent logins, accessibility-snapshot AI agent control across all 4 CLIs, and a plain-English **"Show Me" workflow recorder** — while keeping M Bots' download size tiny (`< 5 MB` installers, far under `< 100 MB`).

---

## 1. Architecture Spike Findings (Charter §6 & DEC-10)

We evaluated three architectures for AI-agent web browsing inside a lean Tauri desktop app:

| Option | Download Impact | Per-Minion Logins | AI-Agent Reliability | Verdict |
|---|---|---|---|---|
| **A. Drive installed Chromium browser via native Rust CDP + isolated per-minion `--user-data-dir`** | **~0 MB** (zero new Rust crates, zero npm deps; keeps Windows `.exe` ~2.8 MB, Linux `.deb` ~4.2 MB) | Full real Chrome/Edge/Brave cookies & sessions, strictly isolated per minion | **Highest:** full Chrome DevTools Protocol (`Accessibility.getFullAXTree`, DOM refs `@e1/@e2`, `Page.captureScreenshot`, `Runtime.addBinding` for Show Me) | **CHOSEN** |
| B. Bundle Chromium + Playwright | `+180–250 MB` (breaks `< 100 MB` Charter gate) | Yes | High | Rejected (size budget) |
| C. Embed Tauri WebView2 / WebKitGTK | ~0 MB | Fragile on WebKitGTK | Low (WebKitGTK lacks CDP, AXTree, and cross-origin recording bindings) | Rejected (Charter §6) |

### Live Machine Spike Verified (`2026-12-13`)
- Detected installed Chromium browsers on Linux (`Google Chrome 158`, `Brave Browser 158`); Windows ships **Microsoft Edge** pre-installed on Windows 10/11 plus Chrome/Brave/Chromium detection.
- Launched isolated `--user-data-dir` + `--remote-debugging-port=0`, read `DevToolsActivePort` in `< 0.4 s`, verified CDP `Protocol-Version: 1.3` `/json/version` and `/json/list` page WebSocket target, and confirmed `command-group` process-group termination is required so Chrome's GPU/renderer child processes exit with zero orphans.

---

## 2. Demo Story (Charter §2 Test)

1. **Separate browser per minion:** Open Bramble's **Browser** tab (or click **Open browser** in chat) to launch Bramble's own dedicated Chrome/Edge window with its own persistent profile (`<app_data_dir>/browser-profiles/<minion_id>/`). Sign into a supplier portal, CRM, or LinkedIn once — Bramble stays signed in, while Mochi's browser stays completely separate for banking/accounting portals.
2. **AI-agent browsing through M Bots' MCP Gateway (all 4 CLIs):** Turn on browser access for a minion (**Off** / **Browse & read** / **Can click & fill with approval**). In chat, ask *"Check our supplier portal for this week's pending orders"* — the minion opens its own browser, reads compact accessibility snapshots (`@e1`, `@e2` refs instead of brittle coordinates or giant HTML dumps), clicks/scrolls, and pauses for a B5 **Approval Card** before submitting sensitive forms, sending messages, or clicking payment/checkout buttons!
3. **"Show Me" Workflow Recorder:** Click **Show Me** on any minion, perform a routine web task once in their visible browser window (navigating pages, clicking buttons, filling filters — passwords are automatically redacted and NEVER stored), watch each step appear in plain English inside M Bots, save it as a named workflow (*"Check weekly supplier orders"*), and replay it on demand from chat or the minion's Browser tab (ready to attach to schedules in **B7**!).

---

## 3. Scope & Architecture

### A. Database Layer (`src-tauri/src/db.rs` — SQLite Migration 6)
- `minion_browser_settings`: `minion_id` (PK, `ON DELETE CASCADE`), `access_mode` (`'off'` | `'read_only'` | `'interactive'`, default `'off'`), `headless` (`INTEGER`, default `0` so owners can watch their minion work or switch to background mode), `start_url` (`TEXT`), `updated_at`.
- `browser_workflows`: `id`, `minion_id` (`ON DELETE CASCADE`), `name`, `description`, `start_url`, `steps_json` (ordered plain-English steps: `navigate`, `click`, `fill`, `select`, `press_key`, `wait` with accessible label/role + robust selector hints — password fields strictly stripped/masked!), `last_run_at`, `created_at`, `updated_at`.
- Letting go of a minion cleans up its browser session and archives/removes its browser profile cleanly.

### B. Pure-Rust CDP Engine & Per-Minion Browser Manager (`src-tauri/src/browser.rs`, `cdp.rs`)
- **Zero new Rust crates:** pure-Rust loopback RFC 6455 WebSocket client (`src-tauri/src/cdp.rs`, ~180 lines over `127.0.0.1` TCP) speaking Chrome DevTools Protocol JSON-RPC directly to the minion's Chromium process.
- **Cross-platform browser discovery:** auto-detects Chrome, Edge, Brave, and Chromium across Windows (`Program Files`, `LocalAppData`), Linux (`PATH`, `/usr/bin`, snap/flatpak), and macOS, with optional custom browser path setting + clear plain-English install hint if none is found.
- **Process-group lifecycle (`BrowserManager` in Tauri state):**
  - One isolated Chromium process & profile directory per active minion (`<app_data_dir>/browser-profiles/<minion_id>/`), spawned inside a killable `command-group` process group (`--no-first-run --no-default-browser-check --remote-debugging-port=0`).
  - Cleanly shuts down individual minion browsers on demand AND terminates every running browser process group on `RunEvent::Exit` (zero orphan Chrome processes!).
- **Accessibility Snapshot & Ref Map (`browser_snapshot`):**
  - Queries CDP `Accessibility.getFullAXTree` + interactive element locators, maps visible interactive controls (`button`, `link`, `textbox`, `combobox`, `checkbox`, `tab`, `menuitem`) to concise per-page refs (`@e1`..`@e80`), returns a crisp ~2–4 kB plain-text outline + page title/URL so AI agents act accurately and cheaply.
- **Safety & URL Hygiene (Charter §6):**
  - Blocks unsafe schemes (`file://`, `chrome://`, `javascript:`, `data:`) and private/link-local metadata endpoints (`169.254.169.254`, etc.) by default (with loopback allowed only in automated test overrides).
  - Never exposes passwords or session cookies in snapshots, logs, or workflow steps (`type="password"` inputs redacted automatically).
  - **Seamless B5 Approval Card Integration:**
    - `Off` → no browser tools exposed.
    - `Browse & read` (`read_only`) → only `browser_open_url`, `browser_snapshot`, `browser_scroll`, `browser_screenshot`, `browser_list_workflows` exposed; clicking/typing/submitting blocked.
    - `Can interact` (`interactive`) → navigation, reading, scrolling, and non-destructive filtering run smoothly; clicking submit/send/pay/checkout/delete buttons or running a saved workflow's final submit action routes through B5's mandatory **Approval Card**!

### C. Built-In Browser MCP Tools (via Existing B5 `mcp_gateway.rs`)
- When a minion has browser access enabled (`read_only` or `interactive`), `mcp_gateway.rs` automatically registers its built-in browser tools alongside any Connected Apps — working identically across **Codex**, **Claude Code**, **OpenCode**, and **Antigravity**:
  - `browser_open_url`, `browser_snapshot`, `browser_click`, `browser_type`, `browser_scroll`, `browser_press_key`, `browser_screenshot`, `browser_list_workflows`, `browser_run_workflow`.
- Emits lightweight live browser status events (`browser:event`) so the UI shows whether a minion's browser is open, its current page title/URL, and live recorded Show Me steps.

### D. "Show Me" Workflow Recorder (`browser.rs`)
- `start_show_me_recording(minion_id, start_url?)`: opens the minion's visible browser window, installs a persistent CDP recording binding (`Runtime.addBinding("__mbotsShowMe")` + `Page.addScriptToEvaluateOnNewDocument`) that captures clicks, text entries (masking password inputs), select choices, and URL navigations across page transitions, streaming plain-English steps live to the UI.
- `stop_show_me_recording(minion_id)` / `save_browser_workflow(...)`: detaches cleanly and saves the owner-reviewed workflow to SQLite.
- `replay_browser_workflow(minion_id, workflow_id)`: replays the saved steps deterministically in the minion's own browser (respecting interactive approval safeguards) and captures a fresh status summary + screenshot preview!

### E. Frontend UI & UX (`src/components/`, `src/stores/`)
- **Zero new npm dependencies**; lazy-load `ShowMeModal.tsx` and `BrowserSettingsPanel.tsx` so entry JS stays `< 91 kB` gzip and cold start stays `~1.4–1.5 s`.
- **Minion Profile → `Browser` tab (`MinionProfile.tsx`):**
  - Detected browser status strip (e.g., *Google Chrome detected* / *Microsoft Edge detected* + Re-check / install guidance if missing).
  - 3-state browser access switch: **`Off`** | **`Browse & read`** | **`Can interact`** (with approval safety note) + **"Show browser window"** vs **"Background mode"** toggle.
  - **"Open browser to sign in"** button (launches the minion's isolated browser so the owner can log into portals once) + **"Clear session"** action.
  - **Saved "Show Me" Workflows list:** **"Record with Show Me"** primary CTA, step counts, **"Run now"**, **"Send to chat"**, **"Edit"**, and **"Delete"**.
- **Chat Header Shortcut (`ChatWorkspace.tsx`):**
  - Subtle clickable **Browser** / **Show Me** quick pill when browser access is enabled on the minion (shows active green dot when its browser is open).
- **"Show Me" Live Recorder Modal (`ShowMeModal.tsx`):**
  - Step 1: Enter starting website URL (or open blank) → click **Start Show Me**.
  - Step 2 (Live recording): Shows recording pulse, every captured step streaming in plain English (`Go to…`, `Click "Export"`, `Type "Q3" into "Search"`), delete/reorder individual steps, and a password-safety reassurance (*"Passwords are never recorded"*).
  - Step 3: Name & save workflow, with one-click **Ask minion to run it**!
- **Complete browser-preview parity (`src/lib/api.ts`, `src/lib/browserApps.ts`):**
  - Full interactive preview support for Vitest tests and Playwright screenshots.

---

## 4. Verification & Quality Gates

1. **Automated Rust tests (`cargo clippy -- -D warnings`, `cargo test`):**
   - Migration 5 → 6 preserving all B1–B5 data.
   - Pure-Rust RFC 6455 WebSocket + CDP client unit test against a real local loopback WebSocket server.
   - Browser URL safety validator (blocks `file://`, `javascript:`, `chrome://`, metadata IPs) & password redaction tests.
   - Browser MCP Gateway tests verifying `Off` hides tools, `Browse & read` blocks click/type, and `Can interact` pauses sensitive submit/pay clicks on a mandatory Approval Card.
   - Live Chromium CDP integration test (`#[ignore]` local smoke test: launches real isolated Chrome against a local test HTML page, takes an accessibility snapshot with `@e1/@e2` refs, clicks & types via CDP, verifies Show Me recording captures steps while redacting passwords, and exits with zero orphan processes!).
2. **Frontend tests (`npm run lint`, `npm run typecheck`, `npm test`):**
   - Browser tab switches (`Off` / `Browse & read` / `Can interact`), Show Me live step recording, workflow save/edit/delete/run, chat header browser pill, zero jargon/secret leaks.
3. **Screenshots & responsive checks (`docs/buckets/b6/`):**
   - `browser-profile-light.png`, `show-me-recording-light.png`, `show-me-saved-workflows-light.png`, `browser-chat-approval-light.png`, `browser-profile-dark.png`.
   - Automated unclipped layout checks at `1100×720` and `760×520`.
4. **Performance & CI:**
   - Local `.deb` release build + 50-minion `npm run perf` (`<= 2000 ms` cold start, idle RAM tracked & minimized, zero stray `mbots`/Chrome processes, real `~/MBots` untouched) + green Linux & Windows CI (`< 100 MB`).
5. **GPT 6.3 Astra Review & UI/UX Polish:**
   - Dedicated security audit (CDP isolation, URL/SSRF defenses, password redaction, WebSocket bounds, orphan-process prevention) and UI/UX polish on `b6-browser` before presenting the B6 Checkpoint.

---

## 5. Non-Goals (Deferred to Later Buckets)

- Scheduled automation triggers & morning business briefing → **B7: Runs while you sleep**
- Code signing & safe auto-updates → **B8: Ship it**
- Phone access & Android companion → **B9: Phone access**
