# B6 Minion browser: Checkpoint

Branch: `b6-browser` (not merged into `main`). Built by **Gemini 4 Neon**, security-audited and UI/UX-polished by **GPT 6.3 Astra**, and re-verified end to end against live Chromium CDP and Linux/Windows/macOS CI.

## Verified checks

| Check | Result |
|---|---|
| ESLint, TypeScript typecheck | Pass |
| Frontend tests (Vitest) | **47/47 pass** (12 test files) |
| `cargo clippy --all-targets -- -D warnings`, `cargo test` | Clean on Linux, Windows & macOS; **76/76 pass** on Linux, **65/65 pass** on Windows, plus **100/100** WebSocket stress test |
| Live Chromium CDP smoke test | **Pass** (`1.46 s`, isolated temp profile — launched real Google Chrome via pure-Rust loopback RFC 6455 WebSocket CDP, read `@e1/@e2/@e3` accessibility refs, blocked password entry, typed filter, clicked Apply Filter, captured PNG screenshot, and exited with **zero orphan Chrome processes**) |
| GitHub Actions CI (`49110339635` on `809704b`, Linux + Windows + macOS) | **Green** |
| Windows installer from CI (`M Bots_0.1.0_x64-setup.exe`) | **2.80 MB** (`< 100 MB` PASS; `+0.14 MB` vs B5) |
| Linux installers | `.deb` **4.28 MB** local / **4.29 MB** CI, `.AppImage` **78.87 MB** (`< 100 MB` PASS) |
| Entry JS bundle | **90.82 kB gzip** (`BrowserShortcut` `0.58 kB`, `browserStore` `1.54 kB`, `ShowMeModal` `4.84 kB`, `BrowserSettingsPanel` `5.19 kB` lazy-loaded; **zero new Rust crates, zero new npm dependencies**) |
| Cold start (median of 5, 50 minions) | **1606 ms** (`<= 2000 ms` PASS; runs `1794, 1561, 2012, 1517, 1606`) |
| Settled Idle RAM PSS (3 proc, 50 minions) | **214.34 MB** (`+1.35 MB` vs B5's `212.99 MB`, tracked & minimized) |
| Layout & host isolation | All 5 screenshots (`docs/buckets/b6/`) visually inspected and verified unclipped at `1100×720` & `760×520`; zero jargon/filenames or unmasked secrets; real `~/MBots` & DB untouched; zero stray processes |

## What shipped in B6

- **Pure-Rust loopback RFC 6455 WebSocket + CDP client (`src-tauri/src/cdp.rs`):** Zero external crates; strict loopback-only enforcement, full SHA-1/Base64 handshake verification, fragmentation, ping/pong, close handshake, bounded reads, and clean reader teardown.
- **Per-minion isolated browser manager (`src-tauri/src/browser.rs`):** Auto-detects Chrome, Microsoft Edge, Brave, and Chromium across Windows, Linux, and macOS; launches each minion with its own isolated `--user-data-dir` profile (`<app_data_dir>/browser-profiles/<minion_id>/`) inside a killable `command-group` process group so logins stay strictly separated from your personal browser and teammates, with zero orphan processes on close, let-go, or app exit.
- **Built-in Browser MCP tools across all 4 CLIs (`src-tauri/src/mcp_gateway.rs`):** Exposes `browser_open_url`, `browser_snapshot` (`@e1/@e2` refs), `browser_scroll`, `browser_screenshot`, `browser_list_workflows` in **Browse & read** mode, plus `browser_click`, `browser_type`, `browser_press_key`, and `browser_run_workflow` in **Can interact** mode — with live DB revocation and mandatory **Approval Cards** before sensitive submit/send/payment/delete clicks, Enter submits, or sensitive saved workflows.
- **"Show Me" Workflow Recorder & Replayer (`src-tauri/src/browser.rs`, `src-tauri/src/db.rs` Migrations 6 & 7, `src/components/ShowMeModal.tsx`, `src/components/BrowserSettingsPanel.tsx`):** Record routine web tasks step by step in plain English while automatically skipping passwords, card numbers, and one-time codes; edit, reorder, replay directly, or trigger from chat (ready to attach to schedules in B7).

## GPT 6.3 Astra security audit & UI/UX polish highlights (`a4bdc6a`..`809704b`)

- **WebSocket & CDP hardening:** Strict handshake verification, bounded frame reads, fragmentation, masking, proper close handshake + 100/100 WebSocket stress test (`597ceef`).
- **Browser security & isolation:** Profile directory symlink protection & Unix `0700` permissions (`809704b`), CDP redirect/request interception blocking private-network and metadata escapes, isolated recorder scripts, stale-control rejection, live permission revocation, and atomic single-use browser approval enforcement (`a4bdc6a`).
- **Show Me & DB durability:** Added SQLite Migration 7 to scrub older recordings, improved external-window closure recovery, safer selector/text replay, and Windows + macOS cross-platform CI verification (`833825f`).
- **UI/UX & performance:** Deferred `browserStore` loading (`BrowserShortcut` `0.58 kB`), cutting entry JS to **90.82 kB gzip** and cold start from `1778 ms` → **`1606 ms`**; added discard confirmations, keyboard focus polish, crisper owner-facing copy, and verified responsive layouts at `1100×720` and `760×520` (`e492541`).

## Charter §6 security & boundary check

- **Enforced:** Every minion has its own separate Chromium profile; password/payment/OTP fields are skipped in both `browser_type` and Show Me recording (plus scrubbed in SQLite); unsafe schemes (`file://`, `chrome://`, `javascript:`, `data:`), private LAN, loopback, and cloud metadata endpoints are blocked during agent browsing; sensitive clicks and Enter submits always pause for a single-use Approval Card.
- **Honest remaining notes:** Sensitive-field detection on non-standard custom web controls remains heuristic (always sign into portals before recording and review steps before saving), and URL validation checks resolved addresses without full browser-level DNS pinning. Live Chromium CDP testing ran on Linux; Windows & macOS targets were compiled and unit-tested in CI (`49110339635`).

## Goal check (Charter §2)

Minion Browser proves a standout differentiator without bloating M Bots: every teammate gets its own persistent browser (`~0 MB` overhead — `2.80 MB` Windows `.exe`, `4.28 MB` Linux `.deb`), works safely across all 4 AI CLIs with `@e1/@e2` accessibility snapshots and Approval Cards on payments/submits, and lets non-technical owners teach repeatable web routines in seconds with **Show Me** — priming **B7: Runs while you sleep**.

## Decision needed from you

- **Approve merging `b6-browser` into `main`**, then I'll present the plan for **Bucket B7: Runs while you sleep** (scheduled automations, backup models, finish checks, and morning business briefing — followed by your full hands-on end-to-end test!).

## Resolution (owner approved 2026-12-13)

- `b6-browser` merged into `main` (`06bbafe`). Drafted [B7-PLAN.md](B7-PLAN.md) for **Bucket B7: Runs while you sleep**.
