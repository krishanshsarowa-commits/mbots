# Bucket B.18 Owner Checkpoint — Optional Tailscale and Cloudflare Connections

- **Status:** Approved by product owner (archived Windows schema-23 reference binary `mbots-b18.exe`, SHA-256 `fd39112c814ee96d6e40c55fb3ce2cbc4e9b19088e54be11dbe5a9eb1d2ff3ec`)
- **Branch:** `b-v2-18-tailscale-cloudflare`
- **Approved Plan:** [V2-B18-PLAN.md](V2-B18-PLAN.md)
- **Interactive Gallery:** [v2-b18/index.html](v2-b18/index.html) (`6` scenes × dark/light × `1100×720` and `760×520`)
- **Performance Record:** [v2-b18/performance.json](v2-b18/performance.json)

## Owner Checkpoint Criteria

> *Run the same pairing, reconnect and revocation checks separately over each route. Confirm a missing or expired login gives a useful next step. LAN still works independently.*

## What Was Delivered

### 1. Schema Migration `22 → 23` & Concurrent-Safe Migration Locking
- Added `pairing_invites.route_kind TEXT NOT NULL DEFAULT 'lan'` (backfilling existing invites cleanly to `'lan'`), new table `remote_route_configs` (`lan | tailscale | cloudflare`, all `enabled = 0` by default), and indexes `idx_pairing_invites_route` and `idx_network_activity_route` (**46 tables, 80 verified schema indexes** total) in `src-tauri/src/db.rs`.
- Standardized migrations 18–23 onto `BEGIN IMMEDIATE` transactions (`TransactionBehavior::Immediate`) so concurrent `Database::open` upgrades never deadlock on deferred read-to-write lock upgrades.

### 2. Multi-Route Encrypted Service, Prerequisites & Login Recovery (`src-tauri/src/remote_routes.rs`, `src-tauri/src/lan_service.rs`, `src-tauri/src/lib.rs`)
- **Independent Multi-Route Listeners:** Replaced single-listener hosting with `hosts: Mutex<HashMap<String, RunningLanHost>>` keyed by `"lan" | "tailscale" | "cloudflare"`. Starting, stopping, or encountering an expired login on Tailscale or Cloudflare never restarts, interrupts, or disables Local (LAN). Cloudflare listeners bind strictly to loopback `127.0.0.1` so only a local `cloudflared` tunnel can reach the M Bots service (never browser control, approval gateways, or AI provider credentials).
- **Route-Bound Invites & Anti-Replay:** Single-use 10-minute invites carry route schemes (`mbots-lan://1/...`, `mbots-ts://1/...`, `mbots-cf://1/...`) and enforce `inv.route_kind == listener_route_kind` on redemption — rejecting cross-route replay (`ROUTE_MISMATCH`).
- **Tailscale & Cloudflare Prerequisite Probes & Policy Guards:**
  - `check_remote_route_prerequisites` inspects Tailscale (`MBOTS_CLI_TAILSCALE` / `tailscale status --json`) and Cloudflare (`MBOTS_CLI_CLOUDFLARED` / `cloudflared --version` + `cloudflared access token -app=https://<host>`), surfacing plain-English status (`ready | not_installed | needs_sign_in | login_expired | access_policy_required | misconfigured | offline`), copyable recovery commands (`tailscale login`, `tailscale up`, `cloudflared access login https://<host>`), copyable port-scoped **Tailscale Grants** and **Cloudflare Tunnel + Access** setup templates, and logging `route_auth_expired` events without affecting LAN.
  - Cloudflare refuses enabling until a valid HTTPS hostname is entered and the owner explicitly confirms Cloudflare Access policy protection (`access_policy_confirmed = 1`).
- **Pre-Connect & Per-Route Revocation Enforcement:** Pairing or reconnecting over Tailscale or Cloudflare checks login freshness first and returns actionable recovery guidance if expired; revoking one paired computer terminates its live sessions immediately and blocks future reconnects while peers on other routes (and LAN) keep working unaffected.

### 3. Strictly Lazy UI & Browser Preview Parity (`src/components/ComputersView.tsx`, `src/stores/computersStore.ts`, `src/lib/computersApi.ts`, `src/lib/browserComputers.ts`)
- Added **Connection routes** tabs (`Local (LAN) | Tailscale | Cloudflare`) inside Settings → **Paired Computers**, with both remote routes OFF by default, copyable recovery commands, collapsible Tailscale Grants / Cloudflare Access policy templates, route selector in **Share (Home)** invite creation, multi-scheme invite input in **Join Home**, route-aware Active Home status pill, and a **Network activity log** route filter (`All routes | LAN | Tailscale | Cloudflare`).
- Fixed an unsaved draft preservation bug where validation errors when toggling Cloudflare without confirming the Access checkbox previously cleared the typed hostname, and fixed a 1-frame initial `searchQuery` race in `ProvidersView.tsx`.
- Added zero new npm or Rust dependencies; `ComputersView` (`10.0 KiB` gzip) and `computersApi` (`12.0 KiB` gzip) remain strictly lazy (`0` bytes loaded on initial 50-bot Team startup).

## Verification Summary (Windows 11 Native)

| Suite / Gate | Command / Artifact | Result |
|---|---|---|
| Rust Clippy | `cargo clippy --locked --all-targets -- -D warnings` | **0 warnings / 0 errors** |
| Rust Tests (incl. live encrypted loopback TCP multi-route + mock-CLI) | `cargo test --locked` | **140 passed; 0 failed; 7 ignored** (`migration_22_to_23`, `b18_tailscale_cloudflare_lan_independent_pair_reconnect_revoke_and_auth_recovery`, `b17_remote_*`, `b16_lan_*`) |
| 3-Timezone Rust Determinism | `UTC`, `America/New_York`, `Asia/Kolkata` (`usage_dashboard`, `b11_calendar`, `b16_lan`, `b17_remote`, `b18_tailscale`) | **PASS** (`19 × 3` tests) |
| Frontend Lint & TypeScript | `npm run lint` · `npm run typecheck` | **0 errors / 0 warnings** |
| Frontend Unit & Integration Tests | `npx vitest run --maxWorkers=2` | **41/41 files · 188/188 tests passed** (incl. `src/B18RemoteRoutes.test.tsx` `3/3` and `src/B08AutoFallback.test.tsx`) |
| B.18 Offline Chromium Walkthrough | `node docs/buckets/v2-b18/verify.mjs --capture` & `--no-provider --capture` | **PASS** (`25 + 4` checks, `0` console/page errors, dark/light × `1100×720` / `760×520` + `880×576` reduced motion, WCAG contrast, zero jargon, `0` startup Computers JS) |
| Prior-Bucket Playwright Regressions | `v2-b05` (`44`), `v2-b07` (`36`), `v2-b07-5` (`56`), `v2-b09` (`30`), `v2-b10` (`37`), `v2-b11` (`18`), `v2-b12` (`17`), `v2-b13` (`17`), `v2-b14` (`17`), `v2-b15` (`20`), `v2-b16` (`25`), `v2-b17` (`30`) | **PASS (0 errors across all 12 suites)**; protected `docs/buckets/v2-b08/verify.mjs` skipped due to its hardcoded `2026-12-20T10:30:00Z` fixture clock expiry (B.08 covered by `B08AutoFallback.test.tsx`) |
| Real 3-Binary Upgrade & Rollback | `python docs/buckets/v2-b18/upgrade.py mbots-b7.exe mbots-b17.exe mbots.exe` | **PASS** — `22 → 23 → restored 22` (45 prior tables exact, 46 total tables, 80 verified schema indexes, `inv-1` backfilled `'lan'`, remote routes default OFF, B.18 route configs/invites persisted across reopen, 16 workspace files unchanged) and `8 → 23 → restored 8` (16 B7 tables exact, real B7 relaunch clean) |
| Packaged Windows Release | `npm run tauri build` | `mbots.exe` **`10.39 MiB`** (`10,899,456` B, SHA-256 `fd39112c…`), NSIS `M Bots_0.1.0_x64-setup.exe` **`3.95 MB`** (`4,138,991` B, `< 100 MB` **PASS**) |
| 50-Bot Performance (Idle Host) | `scripts/perf/run.mjs --skip-build`, `b18-win-perf.mjs`, `v2-b02/verify.mjs --timing-only` | Official scrubbed cold start **`525 ms`** median (`<= 2,000 ms` **PASS**); 10-pair alternating B.17 **`497.5 ms`** vs B.18 **`503.0 ms`**; populated multi-route **`495 ms`** cold start & **`389.70 MiB`** 24 s working set (`mbots.exe` `29.69 MiB`); warm bot switch **`33.1 ms`** median (`34.2 ms` p95) |

## Honest Verification Scope & Deferred Items

- **Verified Live Locally (Native Windows 11):** Real multi-route encrypted X25519/ChaCha20-HMAC-SHA256 loopback TCP listeners (`lan`, `tailscale`, `cloudflare`), route-bound invite issuance & cross-route replay rejection, independent disconnect/reconnect/revocation per route, mock-CLI `tailscale` and `cloudflared` missing/expired/ready probes (confirming `tailscale login` & `cloudflared access login` recovery steps while LAN continues working), schema `22 → 23 → 22` and `8 → 23 → 8` packaged binary upgrades/rollbacks, and 50-bot Windows performance.
- **Not Verified on This Host (Deferred to Multi-Machine / B.20 Acceptance):**
  - Live end-to-end hops across two separate physical machines (Windows ↔ Linux) over a real external Tailscale tailnet and a real Cloudflare Zero Trust Tunnel + Access identity login were not run on this single Windows laptop.
  - Linux and macOS native packages and the 7 `#[ignore]` live vendor CLI / Chromium CDP tests were not executed on this Windows host.
  - **Independent GPT-6.3 Astra Review:** Remains explicitly deferred while the owner's ChatGPT subscription is paused (no substitute reviewer used).
