# Bucket B.18 Plan — Optional Tailscale and Cloudflare Connections

- **Status:** Proposed — awaiting explicit product owner approval before branching `b-v2-18-tailscale-cloudflare` or editing application code.
- **Base Branch / Commit:** `b-v2-17-remote-execution` (`b59df1c`, B.17 approved 22 December 2026)
- **Archived Reference Binaries (Windows 11):**
  - B.17 (schema 22): `mbots-b17.exe` (`10,826,752` bytes / `10.33 MiB`, SHA-256 `ba34be7d77c6a28a5283588541b877ff225490c9a1c15650e46a352efd125e31`)
  - B7 (schema 8, commit `9655da97`): `mbots-b7.exe` (SHA-256 `bb2331670d67f6136fef8569b1bf5f247ee21f133663d89e980b76822de28bde`)
- **Governance Note:** Operating independently as Gemini 4 Neon while the owner's ChatGPT subscription is paused (independent GPT-6.3 Astra review remains explicitly marked deferred; no substitute reviewer used). **Zero new npm or Rust dependencies**; zero modifications to protected baseline files.

---

## 1. Goal & Owner Checkpoint

**Owner checkpoint (verbatim from `docs/SECTION-B.md`):**
> *"Run the same pairing, reconnect and revocation checks separately over each route. Confirm a missing or expired login gives a useful next step. LAN still works independently."*

**Core invariants carried forward from `docs/SECTION-B.md`:**
1. **Remote access is strictly optional & OFF by default:** Both **Tailscale** and **Cloudflare Tunnel + Access** start disabled (`enabled = 0`), bind zero sockets and spawn zero helper binaries at startup when off, and never block local work or local network (LAN) pairing.
2. **LAN always works independently:** Missing, logged-out, expired, or misconfigured Tailscale or Cloudflare setups never degrade local-network pairing, reconnect, remote bot runs, or revocation.
3. **Prerequisites explained BEFORE enabling a route:**
   - **Tailscale:** Checks local `tailscale` installation and active tailnet sign-in, displays the required **Tailscale Grants** restriction policy (limiting access strictly to the M Bots service port between the owner's devices), and explains how to sign in or renew an expired login before turning the route on.
   - **Cloudflare Tunnel + Access:** Checks local `cloudflared` installation, validates a strict `https://` tunnel hostname, requires explicit confirmation that a **Cloudflare Access** policy protects the hostname before enabling, and verifies active Cloudflare Access authentication — explaining exact renewal steps if login is missing or expired.
4. **Identical cryptographic & access controls on every route:** Every route (`lan`, `tailscale`, `cloudflare`) enforces explicit single-use 10-minute expiring invites bound to that route, verified device identity fingerprints, end-to-end X25519 + ChaCha20-HMAC-SHA256 encrypted sessions, scoped permissions (`Read only` / `Read & chat`), instant revocation, unpaired rejection, and a visible per-route **Network activity log**.
5. **Expose only the M Bots service:** Browser control, approval gateways, connected-app credentials, and vendor AI provider sessions remain strictly on their host computer.

---

## 2. Scope & Architecture

### A. Additive SQLite Schema Migration 22 → 23 (`src-tauri/src/db.rs`)
- Bump `LATEST_SCHEMA_VERSION = 23`, keeping Migrations 1–22 and existing workspace files untouched (cleanly reversible to schema 22 and schema 8).
- **One additive table + one additive column + 2 targeted indexes (`46` tables, `80` verified schema indexes total):**
  1. **`remote_route_configs`**: Per-route configuration and latest health check (`route_kind TEXT PRIMARY KEY CHECK (route_kind IN ('lan', 'tailscale', 'cloudflare'))`, `enabled INTEGER NOT NULL DEFAULT 0`, `endpoint_host TEXT NOT NULL DEFAULT ''`, `endpoint_port INTEGER NOT NULL DEFAULT 48160`, `access_policy_confirmed INTEGER NOT NULL DEFAULT 0`, `tailnet_name TEXT NOT NULL DEFAULT ''`, `last_check_status TEXT NOT NULL DEFAULT 'off'`, `last_check_detail TEXT NOT NULL DEFAULT ''`, `last_checked_at INTEGER`, `updated_at INTEGER NOT NULL`).
  2. **`pairing_invites.route_kind TEXT NOT NULL DEFAULT 'lan'`**: Cryptographically binds every single-use expiring invite to its target route (`lan`, `tailscale`, or `cloudflare`), so an invite generated for one route cannot be accepted over another.
  3. **Indexes:** `idx_pairing_invites_route` on `pairing_invites(route_kind, expires_at)` and `idx_network_activity_route` on `network_activity_log(route_kind, created_at DESC)`.
- Clean reversible rollback helper `drop_v23_tables_and_columns` chained from v22.

### B. Route Prerequisite Probes, Separate Route Listeners/Bridges & Missing/Expired Login Recovery (`src-tauri/src/remote_routes.rs` [NEW], `src-tauri/src/lan_service.rs`, `src-tauri/src/lib.rs`)
1. **Strict Route-Specific Invite Formats & Validation:**
   - **LAN:** `mbots-lan://1/<lan-ip>:<port>/<invite-id>/<secret>/<fingerprint-prefix>` (existing B.16 format, unchanged)
   - **Tailscale:** `mbots-ts://1/<tailscale-ip-or-magicdns>:<port>/<invite-id>/<secret>/<fingerprint-prefix>`
   - **Cloudflare:** `mbots-cf://1/<https-hostname>/<invite-id>/<secret>/<fingerprint-prefix>` (strictly rejects bare IPs, `http://`, whitespace, credentials, or query/path injection)
2. **External Prerequisite & Login Health Checks (`check_remote_route_status`):**
   - **Tailscale probe:** Resolves `tailscale` (honoring `MBOTS_CLI_TAILSCALE` for scrubbed/deterministic tests), checks login state via `tailscale status --json`, and returns structured status (`ready | not_installed | needs_sign_in | login_expired | offline`) with local tailnet IP/MagicDNS name, next-step guidance (`tailscale login` / install steps / Re-check), and a copyable **Tailscale Grants** JSON snippet scoped strictly to the M Bots TCP port.
   - **Cloudflare probe:** Resolves `cloudflared` (honoring `MBOTS_CLI_CLOUDFLARED` for scrubbed/deterministic tests), verifies the configured `https://` hostname and `access_policy_confirmed = 1`, checks active Cloudflare Access session status (`cloudflared access token -app https://<host>`), and returns structured status (`ready | not_installed | needs_sign_in | login_expired | access_policy_required | misconfigured`) with exact renewal commands (`cloudflared access login https://<host>`) and Cloudflare Tunnel + Access policy setup guidance.
   - **Missing or expired login recovery:** Whenever a Tailscale or Cloudflare login is missing or expired during invite creation, pairing, or reconnect, M Bots refuses the connection with a clear plain-English reason, records a `route_auth_expired` / `route_prereq_missing` entry in `network_activity_log` for that route, and presents the exact recovery command + **Re-check** action while leaving LAN untouched.
3. **Independent Route Transport & Service Isolation (`lan_service.rs`):**
   - **LAN route:** Continues binding its configured LAN port when `lan_enabled = 1` (completely independent of Tailscale/Cloudflare state).
   - **Tailscale route:** Runs Home's encrypted M Bots TCP service bound to the Tailscale interface/configured Tailscale port (or shared service listener tagged with `route_kind = "tailscale"` when accepted over the Tailscale listener) so Tailscale peers pair, sync workspaces/remote jobs, disconnect/reconnect, and revoke identically over the encrypted X25519 + ChaCha20-HMAC-SHA256 session.
   - **Cloudflare Tunnel + Access route:** Exposes ONLY the M Bots encrypted TCP service on loopback (`127.0.0.1:<cf-port>`) for `cloudflared tunnel --url tcp://127.0.0.1:<cf-port>` behind Cloudflare Access. On Peer, connects through `cloudflared access tcp` (or an isolated loopback bridge in live Rust tests), verifying Cloudflare Access authentication before establishing the exact same encrypted M Bots session — logging every pair, connect, disconnect, reconnect, revoke, and unpaired denial under `route_kind = "cloudflare"`.
   - Registered Tauri IPC commands: `get_remote_routes_overview`, `check_remote_route_prerequisites`, `update_remote_route_config`, plus route-aware `create_pairing_invite(routeKind)` and `pair_with_home_computer` / `connect_to_home_computer` handling `lan`, `tailscale`, and `cloudflare`.

### C. Strictly Lazy Nothing OS UI (`src/components/ComputersView.tsx`, `src/lib/computersApi.ts`, `src/lib/browserComputers.ts`, `src/stores/computersStore.ts`)
- **Zero startup cost:** All B.18 UI lives strictly inside the lazy `ComputersView` and `computersApi` chunks (`0` bytes loaded on initial 50-bot Team startup).
- **Route Setup & Prerequisites Drawer/Cards in Settings → Paired Computers:**
  - Three clear route tabs/cards: **Local network (LAN)**, **Tailscale**, and **Cloudflare Tunnel + Access**.
  - Tailscale and Cloudflare each start **Off by default**, display prerequisites + Tailscale Grants / Cloudflare Access policy checklist **before** enabling, include a live **Check connection & login** button, and surface plain-English recovery guidance when a login is missing or expired (explicitly confirming LAN remains independent).
  - **Share (Home)** lets the owner pick the active enabled route (`LAN`, `Tailscale`, or `Cloudflare`) to generate a route-scoped single-use 10-minute invite (`mbots-lan://`, `mbots-ts://`, `mbots-cf://`).
  - **Join Home** auto-detects the route from the pasted invite (`mbots-lan://`, `mbots-ts://`, `mbots-cf://`), checks route login/prerequisites before pairing, and shows clear next steps if login is missing or expired.
  - **Paired computers** and **Network activity log** badge every entry with its route (`LAN`, `TAILSCALE`, `CLOUDFLARE`), allow filtering activity by route (`All | LAN | Tailscale | Cloudflare`) + outcome (`All | Allowed | Denied & revoked`), and support independent reconnect and revocation per route.
  - Plain owner English throughout (no raw internal filenames or unrequested technical clutter).

---

## 3. Explicit Exclusions (Deferred)
- Automatic workload distribution / load balancing across multiple eligible computers (**B.19**).
- Full 2.0 cross-OS acceptance walkthrough, installer integrity audit, and release readiness review (**B.20**).
- Bundling third-party `tailscale` or `cloudflared` executables (users install official Tailscale / Cloudflare clients on their host; M Bots detects, guides, and integrates cleanly).
- Any new npm or Rust dependencies, merge to `main`, version bump, or public release.

---

## 4. Verification Plan
1. **Native Rust (`cargo clippy --locked --all-targets -- -D warnings`, `cargo test --locked`, 3-TZ check):**
   - Migration `22 → 23` preserving all 45 v22 tables and verifying all 46 total tables and 80 schema indexes.
   - **Live encrypted loopback TCP multi-route integration test (`remote_routes::tests`):**
     - Independently exercise **LAN**, **Tailscale**, and **Cloudflare** routes end-to-end over live encrypted TCP listeners: single-use expiring invite pairing (confirming cross-route invite replay is rejected), workspace sync, disconnect + draft/session preservation, reconnect reconciliation, instant revocation locking out the revoked route while leaving other routes operational, and unpaired rejection recorded under each route's `route_kind` in `network_activity_log`.
     - Exercise missing & expired login probes for both Tailscale (`needs_sign_in`, `login_expired`, `not_installed`) and Cloudflare (`not_installed`, `access_policy_required`, `login_expired`) via isolated mock CLI probes — verifying clear actionable next steps AND confirming **LAN continues pairing, syncing, and revoking independently** throughout!
2. **Frontend & Offline Chromium Playwright:**
   - `npm run lint` (`0`), `npm run typecheck` (`0`), `npm run build` (`0` warnings), full **41-file Vitest** suite including `src/B18RemoteRoutes.test.tsx`.
   - `docs/buckets/v2-b18/verify.mjs` (`--capture` & `--no-provider --capture`, dark/light × `1100×720`/`760×520` + `880×576` 125% zoom/reduced-motion + WCAG contrast + zero overflow + zero startup Computers/Routes JS), plus prior-bucket Playwright regressions.
3. **Real Windows 11 Packaged Verification:**
   - `npm run tauri build` (`M Bots_0.1.0_x64-setup.exe < 100 MB`), archive `mbots-b18.exe`.
   - Real 3-binary upgrade & rollback (`docs/buckets/v2-b18/upgrade.py`): `22 → 23 → 22` (`mbots-b17.exe` → B.18 → `mbots-b17.exe`) and `8 → 23 → 8` (`mbots-b7.exe` → B.18 → `mbots-b7.exe`).
   - Executable-isolated Windows 50-bot performance (`scripts/perf/run.mjs --skip-build` + `b18-win-perf.mjs` comparing `mbots-b17.exe` vs B.18 default-off vs B.18 with Tailscale/Cloudflare configs & activity logs populated + warm bot switching).
   - **Honest live-network disclosure:** Live encrypted loopback TCP route separation, invite binding, reconnect, revocation, and mock-CLI missing/expired login handling will be verified natively on Windows 11; live external Tailscale tailnet and live internet Cloudflare Tunnel + Access end-to-end hops across two physical machines remain explicitly marked as requiring owner-provisioned Tailscale/Cloudflare accounts (tracked for owner hands-on / B.20 cross-OS acceptance).
