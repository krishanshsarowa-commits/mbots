# Bucket B5: Real actions — Plan

**Status:** Pending owner approval
**Branch (once approved):** `b5-actions`
**Signature Moment #3 (Charter D12):** *Real actions* — Connected Apps (Composio + direct MCP), per-minion app switches (Read-only by default), and mandatory owner Approval Cards for external messages, moving money, and external mutations.
**Core Decisions Applied:** Charter D9, D11, D12, §6 (prompt-injection safety); DEC-3 (minimize RAM, no hard cap); DEC-9 (starter business apps via Composio + direct MCP, read-only default + mandatory approval cards for external messages and moving money).

---

## 1. Goal & Demo Story (Charter §2 Test)

When a small-business owner, partner, or investor sees M Bots, B5 proves your minion team doesn't just write text — it **safely takes real actions inside your business tools under your control**:

1. **Connect business tools in minutes:** Open **Connected Apps** to connect popular small-business apps via **Composio** (1-click OAuth for **Gmail**, **Google Calendar**, **Slack**, **Notion**, **HubSpot**, **Stripe**, **QuickBooks**, **Google Sheets** + Composio catalog) or add any **Direct MCP server** (remote HTTP/Streamable-HTTP URL or local stdio command) with a one-click **Test & discover tools** check.
2. **Per-minion least-privilege switches:** Inside each minion's profile, turn on only the apps that role needs (e.g., Mochi gets QuickBooks + Stripe; Bramble gets Gmail + HubSpot; Tansy gets Slack + Notion). Every newly enabled app starts in **Read only** mode by default (DEC-9) and can be switched to **Can act (with approval)**.
3. **Mandatory Approval Cards (even in Full access mode — Charter §6):** Ask Bramble *"Draft and send our Q3 proposal email to Sarah"* or ask Mochi *"Issue the $450 invoice in Stripe."* Even though minions run with **Full access** by default (D9), **M Bots intercepts every external action inside its own built-in Rust MCP Gateway** and pauses for a crisp, plain-English **Approval Card** in chat (showing recipient, subject/message or amount, risk badge, **Approve & run**, and **Decline**). A prompt injection hidden inside an incoming email can never silently send emails, post messages, or move money.

---

## 2. Architecture: Built-In Rust Approval MCP Gateway

Why a gateway instead of passing raw third-party MCP servers straight to the AI CLIs?
- In `Full access` mode (`--dangerously-bypass-approvals-and-sandbox` / `--dangerously-skip-permissions`), CLIs execute external MCP tools automatically without asking the user.
- Routing Connected Apps through M Bots' **in-process loopback MCP Gateway** (`127.0.0.1:<ephemeral-port>`, authenticated with a random per-turn bearer token) guarantees:
  1. **Real enforcement across all 4 CLIs** (`codex`, `claude`, `opencode`, `agy`) with zero global CLI config pollution.
  2. **Per-minion scoping:** each minion's turn only sees tools from apps enabled for *that* minion; `Read only` apps only expose read-only tools and hard-reject any write call.
  3. **Zero credential leakage:** upstream Composio API keys and MCP auth headers stay inside M Bots' Rust process — the AI CLI never sees them.
  4. **Mandatory Approval Cards:** any tool classified as **`send`** (external email/message/post), **`money`** (charges/invoices/refunds/payouts/transfers), or **`write`** (external mutation) pauses the MCP `tools/call` live until the owner clicks **Approve & run** or **Decline** (or clicks **Stop**).

### Per-CLI Session Wiring (Zero Global Config Edits)
Only attached when a minion has >= 1 connected app enabled (zero overhead otherwise):
- **Codex (`codex exec`):** `-c mcp_servers.mbots_apps.url="http://127.0.0.1:<port>/mcp"` + `-c mcp_servers.mbots_apps.bearer_token_env_var="MBOTS_MCP_TOKEN"` (secret passed via scoped child env var, never argv).
- **Claude Code (`claude -p`):** ephemeral private `--mcp-config <temp-file> --strict-mcp-config` (RAII-deleted after turn).
- **OpenCode (`opencode run`):** scoped `OPENCODE_CONFIG_CONTENT` / private temp `OPENCODE_CONFIG` JSON pointing to the loopback HTTP MCP endpoint.
- **Antigravity (`agy -p`):** ephemeral private `--settings <temp-file>` (session-only, never saved; RAII-deleted after turn).

---

## 3. Scope & Components

### A. Database, Secret Store & Upstream Connectors (`src-tauri/src/`)
- **SQLite Migration 5 (`db.rs`, `LATEST_SCHEMA_VERSION = 5`):**
  - `connected_apps` (`id`, `kind`: `composio` | `mcp_http` | `mcp_stdio`, `slug`, `name`, `category`, `icon_key`, `status`, `config_json`, `tools_cache_json`, `last_tested_at`, `last_error`, `created_at`, `updated_at`).
  - `minion_app_permissions` (`minion_id`, `app_id`, `access_mode`: `read_only` | `ask_to_act`, `updated_at`, cascading deletes).
  - `action_approvals` (`id`, `thread_id`, `channel_id`, `message_id`, `minion_id`, `app_id`, `app_name`, `tool_name`, `action_title`, `risk_level`: `send` | `money` | `write`, `summary_fields_json`, `arguments_json`, `status`: `pending` | `approved` | `running` | `completed` | `declined` | `cancelled` | `error`, `decision_note`, `result_summary`, `created_at`, `decided_at`, `completed_at`).
- **Owner-Private Secret Store (`secrets.rs`):**
  - Stores Composio API keys and direct MCP headers/env secrets outside `mbots.db` and outside `~/MBots` — protected via **Windows DPAPI** (`CryptProtectData` / `CryptUnprotectData` using existing `windows-sys`) on Windows and strict **`0600`** owner-only file permissions on Linux/macOS inside `app_data_dir`.
  - Frontend only ever receives masked fingerprints (e.g., `comp_••••9a2f`) and boolean `has_secret` flags.
- **Upstream Connectors & Risk Classifier (`apps.rs`):**
  - **Composio connector:** save Composio API key, list starter business apps (Gmail, Google Calendar, Slack, Notion, HubSpot, Stripe, QuickBooks, Google Sheets) + custom toolkit slug, initiate OAuth connect link in the system browser, verify/refresh connection status, discover toolkit actions, and execute approved actions.
  - **Direct MCP client:** connects to remote **Streamable HTTP** MCP servers (with custom headers/Bearer tokens) and local **stdio** MCP servers (spawned cleanly in a killable process group with strict timeouts) for `tools/list` discovery and `tools/call` execution.
  - **Conservative Risk Classifier:** only explicitly read-only tools (`readOnlyHint: true` with no mutating keywords, or strict read prefixes like `list_`, `get_`, `fetch_`, `search_`, `read_`, `find_`) are classified `read`. Sending/posting/mailing/messaging tools → **`send`**; payment/invoice/charge/refund/transfer/billing tools → **`money`**; all other or ambiguous tools default conservatively to **`write`** (approval required).
- **In-Process Loopback MCP Gateway (`mcp_gateway.rs`):**
  - Lightweight pure-Rust `TcpListener` on `127.0.0.1:0` serving MCP JSON-RPC 2.0 (`initialize`, `notifications/initialized`, `tools/list`, `tools/call`) with constant-time bearer-token verification.
  - Exposes namespaced tools (`<app_slug>__<tool_name>`) scoped to that minion's enabled apps, enforces `read_only` vs `ask_to_act`, pauses approval-gated calls on a cancellable waiter while emitting `actions:approval_requested` / `actions:approval_updated`, logs every executed/declined action to the minion's `RUN-LOG.md`, and cleanly unblocks with cancellation if the owner clicks **Stop** or quits the app.
  - Works seamlessly across **1:1 chats**, **manager delegations** (surfacing delegated teammate approval cards right inside the active manager chat), and **group channels**.
- **One new lightweight Rust crate:** `ureq` (minimal synchronous HTTP/HTTPS client, zero async-runtime overhead) for outbound HTTPS calls to Composio and remote MCP servers — keeping Windows `.exe` well under `4 MB` and Linux `.deb` well under `5 MB` (far below the `100 MB` budget). **Zero new npm dependencies.**

### B. Frontend UI & UX (`src/components/`, `src/stores/`, `src/lib/`)
- **Lazy-loaded Connected Apps Hub (`ConnectedAppsModal.tsx`, entry from Sidebar & ProfileMenu):**
  - **Business Apps (Composio)** tab: guided Composio API key setup + starter cards for Gmail, Google Calendar, Slack, Notion, HubSpot, Stripe, QuickBooks, and Google Sheets with one-click Connect (opens OAuth in browser), connection status pills, Refresh, and Disconnect.
  - **Direct MCP Servers** tab: add/edit remote HTTP MCP URL or local stdio MCP command, secret headers/env fields, **Test & discover tools** button showing read vs approval-gated tool counts, and Delete.
  - Plain-English **Safety Guarantee** callout explaining Read-only defaults and mandatory approval cards.
- **Per-Minion App Switches (`MinionProfile.tsx` + `ChatWorkspace.tsx` compact connected-apps badge):**
  - Lists every connected app with a 3-state segmented switch: **`Off`**, **`Read only`** (default when switched on), and **`Can act`** (with subtle *"Approval required"* subtitle).
- **Inline Approval Cards (`ActionApprovalCard.tsx` inside `ChatWorkspace.tsx` & `ChannelWorkspace.tsx`):**
  - Shows minion sprite, app badge, clear risk pill (`Sends external message` / `Moves money` / `Updates external data`), plain-English action title, clean key-value preview (`To`, `Subject`, `Message`, `Amount`, etc. — no raw JSON dump unless expanded), **Approve & run** primary button, **Decline** button (with optional brief reason), and crisp resolved states (`Completed` with result summary, `Declined`, `Cancelled`).
  - Subtle **pending approval badge** in the sidebar if an approval is waiting in another thread or channel.
- **Browser-preview parity (`src/lib/api.ts`, `browserReplies.ts`):**
  - Full interactive preview support for Vitest and Playwright screenshot flows (including live pause → Approve & run / Decline card transitions).

---

## 4. Verification & Quality Gates

1. **Automated Rust tests (`cargo clippy -- -D warnings`, `cargo test`):**
   - Migration 4 → 5 preserving existing B1–B4 data.
   - Secret store encryption/permissions, masking, and non-leakage checks.
   - Conservative risk classifier (`read` / `write` / `send` / `money` + ambiguous fallback).
   - Built-in MCP Gateway end-to-end tests: bearer auth rejection, `read_only` write blocking, `ask_to_act` live pause → Approve & run execution against a real local mock stdio/HTTP MCP server, Decline refusal (verifying upstream tool is never called), and Stop cancellation.
2. **Live CLI MCP smoke test (`live_mcp_approval_smoke -- --ignored --nocapture`):**
   - Runs live signed-in **Codex** against M Bots' built-in local MCP Gateway backed by a local mock business-app MCP server, proving real Codex discovers tools, runs read tools automatically, and pauses on M Bots' mandatory Approval Card for an external send action before resuming on approval.
3. **Frontend tests (`npm run lint`, `npm run typecheck`, `npm test`):**
   - Connected Apps setup (Composio & direct MCP), per-minion access mode toggles, inline Approval Card Approve & run + Decline flows in both 1:1 chat and channels, zero jargon/secret leaks.
4. **Screenshots & responsive checks (`docs/buckets/b5/`):**
   - `connected-apps-light.png`, `minion-apps-profile-light.png`, `approval-card-pending-light.png`, `approval-card-approved-light.png`, `approval-card-dark.png`.
   - Automated layout checks at `1100×720` and `760×520`.
5. **Performance & CI:**
   - Local `.deb` release build + 50-minion `npm run perf` (`<= 2000 ms` cold start, idle RAM tracked & minimized, zero stray processes, real `~/MBots` untouched) + green Linux & Windows CI (`< 100 MB` installers).
6. **GPT 6.3 Astra Review & UI/UX Polish:**
   - Dedicated security audit (Charter §6 prompt-injection & gateway isolation, secret handling, SSRF/stdio safety, concurrency) and UI/UX polish on `b5-actions` before presenting the B5 Checkpoint.

---

## 5. Non-Goals (Deferred to Later Buckets)

- Per-minion browser & Show Me workflow recorder → **B6: Minion browser**
- Scheduled automations, backup models & morning briefings → **B7: Runs while you sleep**
- Code signing & safe auto-updates → **B8: Ship it**
- Phone access & Android companion → **B9: Phone access**
