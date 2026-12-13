# Bucket B5: Real actions — Results

## Summary

Bucket B5 delivers **Signature Moment #3: Real actions** on branch `b5-actions` (built by **Gemini 4 Neon**, security-audited and UI/UX-polished by **GPT 6.3 Astra**). Small-business owners connect their real business tools via **Composio** (1-click OAuth starter apps) or **Direct MCP Servers** (remote Streamable-HTTP or local stdio), grant least-privilege per-minion access (`Off` / `Read only` default / `Can act`), and review plain-English **Approval Cards** directly inside 1:1 chats and team channels whenever a minion tries to send an external message, move money, or mutate external data — enforced inside M Bots' own in-process Rust MCP Gateway even when a minion runs in **Full access** mode.

## What was built

1. **SQLite Migration 5 & Owner-Private Secret Store (`src-tauri/src/db.rs`, `secrets.rs`)**
   - **Schema v5 (`LATEST_SCHEMA_VERSION = 5`):** adds `connected_apps`, `minion_app_permissions` (`ON DELETE CASCADE`), and `action_approvals` (preserving minion/app snapshots and audit history if an app is disconnected or a minion is later let go; startup recovery cancels any stale unfinished approvals).
   - **Owner-Private Credentials (`secrets.rs`):** stores Composio API keys and direct MCP headers/env secrets outside `mbots.db` and outside `~/MBots` — encrypted via **Windows DPAPI** (`CryptProtectData` / `CryptUnprotectData`, using `windows-sys`) on Windows and strict `0600` owner-only atomic writes (rejecting symlinks/hardlinks/special files) on Linux/macOS. Frontend only ever receives masked fingerprints (e.g., `comp••••9a2f`).
2. **Composio + Direct MCP Connectors & Conservative Risk Classifier (`src-tauri/src/apps.rs`)**
   - **Starter Business Apps (Composio):** Gmail, Google Calendar, Slack, Notion, HubSpot, Stripe, QuickBooks, and Google Sheets with guided API-key verification, browser OAuth connect links, account status sync, and live action discovery.
   - **Direct MCP Servers:** supports remote Streamable-HTTP / SSE MCP servers (with custom secret headers and redirect/unsafe-destination protection) and local stdio MCP commands (process-group isolated, bounded output, strict timeouts).
   - **Conservative Risk Classifier:** only explicitly read-only tools with zero mutating/send/money verbs are classified `read`. Sending/posting/emailing tools classify as `send`; payment/refund/invoice/transfer tools classify as `money` (even if an untrusted server sets `readOnlyHint: true`); unknown or ambiguous tools default conservatively to `write` (approval required).
3. **In-Process Rust Approval MCP Gateway & 4-CLI Wiring (`src-tauri/src/mcp_gateway.rs`, `cli.rs`, `team.rs`, `lib.rs`)**
   - Spins up a per-turn loopback Streamable-HTTP MCP server (`127.0.0.1:0`, random 256-bit OS-CSPRNG bearer token verified in constant time, bounded connections/headers/bodies) **only** for minions with >= 1 connected app enabled (zero overhead otherwise).
   - Scopes `tools/list` and `tools/call` strictly to that minion's enabled apps (`Read only` hides and hard-blocks write tools; live DB re-checks enforce mid-turn revocations).
   - Pauses every `send` / `money` / `write` tool call on a single-use atomic Approval Card inside `ApprovalBroker`, emitting live `actions:approval` events across 1:1 chats, manager delegations, and group channels. Clicking **Approve & run** executes upstream once and logs to `RUN-LOG.md`; **Decline** (with optional owner note) or **Stop** unblocks cleanly without ever touching the upstream app.
   - Wired per-session across all four CLIs (`codex` via `-c mcp_servers.mbots_apps...` + `MBOTS_MCP_TOKEN` env var, `claude` via ephemeral `--mcp-config --strict-mcp-config`, `opencode` via `OPENCODE_CONFIG_CONTENT`, `agy` via ephemeral `--settings`) with zero global config edits and zero secrets on argv.
4. **Frontend Connected Apps Hub, Per-Minion Switches & Inline Approval Cards (`src/components/`, `src/stores/`, `src/lib/`)**
   - **Zero new npm dependencies**; lazy-loaded `ConnectedAppsModal` (`5.90 kB` gzip), `ActionApprovalCard` (`3.04 kB` gzip), `browserApps` (`2.83 kB` gzip), `ThreadsDrawer` (`2.01 kB` gzip), and `ProfileMenuItems` (`1.75 kB` gzip), plus deferred `loadApps()` after `reportReady()`, keeping the main entry bundle at **`89.79 kB` gzip**.
   - **Connected Apps Modal (`ConnectedAppsModal.tsx`):** clear safety-gate callout, Composio key + 8 starter business app cards, and Direct MCP server add/edit/test/remove with expandable discovered-action lists.
   - **Per-Minion App Switches (`MinionProfile.tsx`):** dedicated **Connected Apps** tab with `Off` / `Read only` / `Can act` segmented controls per app, plus clickable `N apps` header pill in `ChatWorkspace.tsx`.
   - **Inline Approval Cards (`ActionApprovalCard.tsx`) & Sidebar Discovery (`Sidebar.tsx`):** color-coded risk pills (`Sends external message`, `Moves money`, `Updates external app`), crisp key-value parameter summaries (with bold currency emphasis and expandable full details), **Approve & run** / **Decline** (with optional feedback note), and live **`● Needs approval`** indicators directly on affected minion/channel rows in the sidebar.
5. **GPT 6.3 Astra Security Audit & UI/UX Polish (`eb0cce9`, `c87c84f`)**
   - Fixed 1 Critical, 4 High, and 1 Medium findings: single-use atomic approval state transitions preventing duplicate/stale decision overwrites, hardened risk classifier against misleading annotations and camelCase/mixed-case ambiguity, disabled cross-host header leaks on redirects & cleared stale secrets when editing Direct MCP targets, bounded gateway connections/HTTP reads/stdio output, fixed Windows DPAPI compilation & Unix credential-file hardening (plus 6 new Rust security tests), and added per-conversation `Needs approval` indicators, Direct MCP editing, and deferred app loading (cutting entry JS from `95.38 kB` → `89.79 kB` gzip and cutting 50-minion cold start by `403 ms`).

## Verification commands and results

| Check | Result |
|---|---|
| `npm run lint` | **PASS** (0 errors, 0 warnings) |
| `npm run typecheck` | **PASS** (`tsc --noEmit`, 0 errors) |
| `npm test` | **PASS** (11 test files, **43/43** Vitest tests in `11.33 s`) |
| `npm run build` | **PASS** (entry chunk **`89.79 kB` gzip**; `ConnectedAppsModal` `5.90 kB`, `ActionApprovalCard` `3.04 kB`, `browserApps` `2.83 kB` lazy-loaded; zero new npm deps) |
| `npm run screenshots` | **PASS** (5 B5 PNGs generated; both `1100×720` and `760×520` layout checks passed) |
| `cargo clippy --manifest-path src-tauri/Cargo.toml -- -D warnings` | **PASS** (clean on Linux and Windows) |
| `cargo test --manifest-path src-tauri/Cargo.toml` | **PASS** (**63/63** Rust unit, security & gateway tests in `2.98 s`; 4 ignored live tests) |
| `cargo test live_mcp_approval_smoke -- --ignored --nocapture` | **PASS** (`21.73 s` against live signed-in **Codex** in Full access: discovered `gmail_send_email` via M Bots' loopback gateway, paused on mandatory `Send Email` Approval Card with structured `To`/`Subject`/`Message`, executed upstream cleanly after approval) |
| GitHub Actions CI run [`49103278418`](https://github.com/krishanshsarowa-commits/mbots/actions/runs/49103278418) (`0eeccae`) | **PASS** — `ubuntu-22.04` (`success`) and `windows-latest` (`success`; Windows DPAPI tests + NSIS `.exe` verified) |

## Measured Performance (Linux local release build on `0eeccae`, 50 seeded minions)

Environment: Linux x86_64, 8 GB RAM / 4 cores, WebKitGTK (`webkit2gtk-4.1`), Rust `1.100.1`, Node `24.22.2`.
One new lightweight Rust crate (`ureq` for outbound HTTPS to Composio and remote MCP servers); zero new npm dependencies.
Local `.deb` built via `CARGO_BUILD_JOBS=2 npx tauri build --bundles deb`; `.AppImage` and Windows `.exe` packaged and verified in GitHub Actions CI run [`49103278418`](https://github.com/krishanshsarowa-commits/mbots/actions/runs/49103278418).

| Metric | Measured | Budget | Status |
|---|---|---|---|
| Windows installer (`M Bots_0.1.0_x64-setup.exe`, CI `49103278418`) | **2.66 MB** (`2,794,246 B`) | < 100 MB | PASS |
| Linux `.deb` (`M Bots_0.1.0_amd64.deb`, local `4.10 MB` / CI `4.11 MB`) | **4.11 MB** | < 100 MB | PASS |
| Linux `.AppImage` (`M Bots_0.1.0_amd64.AppImage`, CI `49103278418`) | **78.74 MB** | < 100 MB | PASS |
| Cold start (median of 5, 50 minions) | **1512 ms** | <= 2000 ms | PASS |
| Settled Idle RAM PSS (3 proc, 50 minions) | **212.99 MB** | minimize (no cap) | TRACKED |

- **Startup runs (ms):** `1481, 1503, 1512, 1563, 1643` (median: `1512 ms`, down `403 ms` from pre-review `1915 ms`).
- **Idle RAM breakdown (8 s after launch, post-probe settled):**
  - `mbots`: RSS `141.56 MB` | PSS `56.91 MB` | Private `25.33 MB`
  - `WebKitNetworkProcess`: RSS `47.49 MB` | PSS `15.60 MB` | Private `7.42 MB`
  - `WebKitWebProcess`: RSS `218.03 MB` | PSS `140.48 MB` | Private `77.29 MB`
  - **Totals:** RSS `407.08 MB` | **PSS `212.99 MB`** | Private `110.04 MB`.
- **Host isolation verified:** real `~/MBots` and `~/.local/share/com.mbots.*` untouched; zero leftover `mbots` or WebKit processes (`CLEAN_NO_MBOTS`).

## Screenshots (`docs/buckets/b5/`)

- [connected-apps-light.png](b5/connected-apps-light.png) — Connected Apps modal with safety-gate banner, Business Apps (Composio) & Direct MCP tabs, masked key (`comp••••9a2f`), and connected Gmail, Slack, and Stripe cards
- [minion-apps-profile-light.png](b5/minion-apps-profile-light.png) — Bramble's Profile → Connected Apps tab with per-minion `Off` / `Read only` / `Can act` segmented switches
- [approval-card-pending-light.png](b5/approval-card-pending-light.png) — Live `Send Email` Approval Card in Gmail (`Sends external message`, `To`/`Subject`/`Message`, **Decline** & **Approve & run**) plus `● Needs approval` on Bramble in the sidebar
- [approval-card-approved-light.png](b5/approval-card-approved-light.png) — Completed Approval Card (`Approved & completed`) and Bramble's confirmation reply right after clicking **Approve & run**
- [approval-card-dark.png](b5/approval-card-dark.png) — Dark-mode `Create Invoice` Approval Card in Stripe (`Moves money`, bold `$450.00 USD`, `● Needs approval` on Mochi in the sidebar)
