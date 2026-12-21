# Bucket B.16 Owner Checkpoint — Pair Computers on the Local Network

- **Branch:** `b-v2-16-lan-pairing` (commit `d9d643a`, branched from `fbb545d` on `b-v2-15-crm-reports`)
- **Status:** **Approved by product owner · 21 December 2026**
- **Builder:** Gemini 4 Neon (operating independently per explicit owner authorization while the owner's ChatGPT subscription is paused)
- **Independent GPT-6.3 Astra Review:** **Deferred** — `codex` provider unavailable while owner's ChatGPT subscription is paused; no substitute model was used. Full adversarial self-audit completed below.
- **Archived Windows Reference Binary:** `mbots-b16.exe` (schema 21, `10,562,560` bytes / `10.07 MiB`, SHA-256 `260784acefac4a73578962ba63f3962ddc9f34a8fefc8632880d92c9fbeb25ce`) archived alongside `mbots-b15.exe` (`4601fa4a…`) and `mbots-b7.exe` (`bb233167…`).
- **Protected Baseline & Dependencies:** Zero new npm or Rust dependencies; `package.json`, `package-lock.json`, `src-tauri/Cargo.toml`, `src-tauri/Cargo.lock`, `src-tauri/tauri.conf.json`, `.github/workflows/*`, `scripts/perf/*`, `perf-results/linux.json`, and prior bucket artifacts (`v2-b02`–`v2-b15`) remain untouched.

---

## 1. What B.16 Delivers

1. **Zero-Dependency RFC-Verified Encrypted LAN Transport (`src-tauri/src/lan_crypto.rs`, `src-tauri/src/usage.rs`)**
   - Factored shared `sha256_bytes` from `usage.rs` and implemented pure-Rust cryptographic primitives verified directly against official RFC test vectors with zero new crates:
     - **RFC 2104 / 4231 HMAC-SHA256** and **RFC 5869 HKDF-SHA256**.
     - **RFC 7748 X25519** constant-time Montgomery ladder key exchange (verified against Alice/Bob and the 1,000-iteration RFC 7748 Section 5.2 vector, rejecting low-order all-zero points).
     - **RFC 8439 ChaCha20 + HMAC-SHA256 Encrypt-then-MAC (`SessionCipher`)** with transcript-bound directional keys, monotonic 64-bit sequence counters, 4 MiB frame cap, and replay/tamper/truncation/direction-swap rejection.
2. **Additive SQLite Schema Migration 20 → 21 (`src-tauri/src/db.rs`)**
   - Bumped `LATEST_SCHEMA_VERSION = 21` and added 4 tables plus 6 indexes (`42` tables, `71` verified schema indexes total):
     - `local_device_identity` (singleton, `lan_enabled = 0` and `discovery_enabled = 0` by default, stable device ID & formatted 64-bit `XXXX-XXXX-XXXX-XXXX` fingerprint).
     - `pairing_invites` (SHA-256 hashed single-use expiring invites with scope, TTL 1–30 min, attempt lockout, consumption and cancellation tracking).
     - `paired_computers` (explicit `home_host` / `peer_client` relation, platform, pinned fingerprint, scope `workspace_read | workspace_read_write`, SHA-256 hashed device auth token on Home, `paired | revoked` status).
     - `network_activity_log` (visible audit log of invites, pairings, connections, disconnects, reconnects, revocations, and rejected unpaired/bad-token attempts).
   - Peer-side per-device auth tokens are stored strictly in OS `SecretStore` (Windows DPAPI / POSIX `0o600`), never in SQLite.
3. **Single-Owner Home LAN Service & Live Enforcement (`src-tauri/src/lan_service.rs`, `src-tauri/src/lib.rs`)**
   - **Strict Local Startup Boundary:** Zero TCP or UDP sockets bound when Local Network Sharing is OFF; when previously enabled, `LanRuntime::start_if_previously_enabled` starts strictly after `report_ready` (and stays off during `MBOTS_PERF_EXIT=1` probes).
   - **Explicit Single-Use Pairing & Pinning:** `mbots-lan://1/<host>:<port>/<invite-id>/<b64url-secret>/<fp-prefix>` verifies Home's fingerprint during the ephemeral X25519 handshake, enforces single-use + 10-minute default expiry + 5-attempt lockout, and rejects unpaired or invalid-token clients before opening the workspace.
   - **Live Revocation & Immediate Cut-Off:** Home rechecks `paired_computers` live on every single RPC frame and immediately shuts down active TCP streams when a peer is revoked, rejecting future reconnects with `DEVICE_REVOKED`.
   - **Shared Bot & Conversation Sync + Offline Resilience:** Serves Home's bots, roles, threads, messages, channels, and idempotent message notes (`client_message_id` dedup); browser control, connected-app credentials, approvals, and AI provider accounts remain strictly on Home.
   - **15 Tauri IPC Commands** registered in `src-tauri/src/lib.rs` (including on-demand UDP LAN discovery `scan_lan_computers`).
4. **Strictly Lazy Nothing OS Paired Computers & Shared Workspace UI (`src/components/ComputersView.tsx`, `src/components/RemoteWorkspaceView.tsx`, `src/stores/computersStore.ts`, `src/lib/computersApi.ts`, `src/lib/browserComputers.ts`, `src/components/ProfileMenuItems.tsx`, `src/App.tsx`, `src/components/Sidebar.tsx`)**
   - Accessible from **Settings → Paired Computers** (keeping the 8-item primary rail untouched and keeping AI Providers, Paired Computers, and Connected Apps distinct).
   - `ComputersView` (`7.39 kB` gzip), `RemoteWorkspaceView` (`3.65 kB` gzip), and `computersApi` (`4.41 kB` gzip) stay strictly lazy-loaded (`0` bytes loaded on initial 50-bot Team startup).
   - `RemoteWorkspaceView` opens Home's exact bots and conversations with an encrypted-LAN status header, preserves unsent local drafts across disconnects, reconciles new Home messages on reconnect, and locks out immediately on revocation.

---

## 2. Verification Evidence (Strictly Separated by Environment)

### A. Real Packaged Windows 11 Executables (Native Verification)
- **Host:** Microsoft Windows 11 Home Single Language (`10.0.26300`), Intel Core 7 240H (16 logical CPUs), 15.7 GiB RAM (Balanced scheme, battery power).
- **Packaged Windows Release Build (`npm run tauri build`):**
  - `src-tauri/target/release/mbots.exe`: `10,562,560` bytes (`10.07 MiB`), SHA-256 `260784acefac4a73578962ba63f3962ddc9f34a8fefc8632880d92c9fbeb25ce`.
  - NSIS installer `M Bots_0.1.0_x64-setup.exe`: `4,029,123` bytes (`3.84 MiB`, budget `< 100 MB` **PASS**), SHA-256 `b9370e155de4862c1a9d665f48ba572cb5e8dc89d721340de85bcbdc1b666edc`.
- **Real 3-Binary Upgrade & Rollback (`python docs/buckets/v2-b16/upgrade.py`):**
  - Executables verified (3 distinct SHA-256 digests):
    - Real B7 (schema 8, commit `9655da97`): `bb2331670d67f6136fef8569b1bf5f247ee21f133663d89e980b76822de28bde`
    - Archived B.15 (schema 20): `4601fa4a82ebbd75bc6d81d0b5df3557effda7534ba681ada91999665fbd5e55`
    - Candidate B.16 (schema 21): `260784acefac4a73578962ba63f3962ddc9f34a8fefc8632880d92c9fbeb25ce`
  - **`20 → 21 → restored 20`:** Passed exact row equality across all 38 v20 tables, verified all **42 tables** and **71 schema indexes** (65 prior + 6 new B.16 indexes), persisted `local_device_identity` (`lan_enabled = 0`), `pairing_invites`, `paired_computers` (Linux peer), and `network_activity_log` (`unpaired_denied`) across candidate reopen, kept 16 workspace file SHA-256 hashes unchanged, then restored untouched schema-20 backup cleanly (removing WAL/SHM) and reopened under archived B.15.
  - **`8 → 21 → restored 8`:** Passed exact row equality across all 16 original schema-8 tables through `8 → 9 → … → 21`, clean candidate reopen, then restored untouched schema-8 backup cleanly and relaunched real B7.
- **Executable-Isolated Windows 50-Bot Performance (`docs/buckets/v2-b16/performance.json`):**
  - Measured on battery power (Balanced power scheme) with scrubbed `PATH` and nonexistent `MBOTS_CLI_*` sentinels:
  - Official scrubbed harness (`scripts/perf/run.mjs --skip-build`): Cold start **`883 ms` median** (`710, 939, 914, 883, 800 ms`, budget `<= 2,000 ms` **PASS**), Idle RAM working set `414.89 MiB` (`mbots.exe` `28.30 MiB` + 6 WebView2 processes), NSIS `3.84 MiB` (**PASS**).
  - Same-session isolated comparison (B.15 vs B.16 default-off vs B.16 LAN-enabled with 25 paired peers + 400 activity logs + live post-ready encrypted TCP server):
    - Paired 10-pair alternating cold start: B.15 **`973.5 ms`** vs B.16 **`959 ms`** (`-14.5 ms`).
    - Standalone 5-run cold start: B.15 `792 ms` vs B.16 default-off `837 ms` vs B.16 LAN-enabled `791 ms`.
    - 24 s settled working set (7 proc): B.15 **`393.23 MiB`** (`mbots-b15.exe` `27.52 MiB`) vs B.16 default-off **`386.51 MiB`** (`mbots.exe` `27.92 MiB`) vs B.16 LAN-enabled **`387.65 MiB`** (`mbots.exe` `28.35 MiB`).
  - Warm bot switching (50 bots, 20 samples): **`33.5 ms` median / `49.2 ms` p95**.
  - Frontend bundles: Entry JS `117.41 kB` raw gzip (`117.65 kB` Vite); lazy chunks `ComputersView` (`7.39 kB`), `RemoteWorkspaceView` (`3.65 kB`), and `computersApi` (`4.41 kB`) confirmed unrequested on initial Team startup.

### B. Native Rust Unit & Live Encrypted TCP Integration Tests
- `cargo clippy --locked --manifest-path src-tauri/Cargo.toml --all-targets -- -D warnings`: **0 warnings, 0 errors**.
- `cargo test --locked --manifest-path src-tauri/Cargo.toml`: **136 passed; 0 failed; 7 ignored**, including:
  - All 5 RFC crypto tests in `lan_crypto::tests` (RFC 4231 HMAC-SHA256, RFC 5869 HKDF-SHA256, RFC 7748 X25519 + 1,000-iteration vector + low-order point rejection, RFC 8439 ChaCha20, and `SessionCipher` replay/tamper/direction-swap rejection).
  - `db::tests::migration_20_to_21_creates_lan_pairing_tables_and_preserves_b15_reports`.
  - Live loopback TCP integration test `lan_service::tests::b16_lan_pair_sync_disconnect_reconnect_revoke_and_reject_unpaired` exercising independent Home, Peer, and Unpaired `LanRuntime` instances over real encrypted TCP: default-off zero-socket start, single-use invite consumption + replay denial, unpaired rejection before workspace access, shared bot/conversation sync + idempotent note deduplication, disconnect + offline Home update + reconnect reconciliation, live revocation cutting off an active Peer session and blocking reconnect, and visible `network_activity_log` entries.
- Multi-timezone verification (`UTC`, `America/New_York`, `Asia/Kolkata`): `usage_dashboard::tests` **14/14 × 3** + `b11_calendar` **1/1 × 3** + `b16_lan` **1/1 × 3** passed.

### C. Frontend Static Checks, Vitest & Offline Chromium Playwright Walkthroughs
- `npm run lint`: **0 warnings, 0 errors**.
- `npm run typecheck`: **0 errors**.
- `npm run build`: **0 warnings, 0 errors**.
- `npx vitest run --maxWorkers=1`: **39/39 test files · 181/181 tests passed** (`38/39` in the battery-throttled sequential pass plus `src/B10Knowledge.test.tsx` verified `2/2` in `5.04s` standalone, including `src/B16Computers.test.tsx`).
- Offline Chromium Playwright walkthroughs (reduced motion, WCAG contrast, zero horizontal overflow, 8-item primary rail vertical fit at `760×520` & `880×576`, jargon check, internal-file non-leakage, zero startup Computers JS):
  - `docs/buckets/v2-b16/verify.mjs --capture`: **25/25 checks passed, 0 errors** (`24` screenshots across 6 scenes × dark/light × `1100×720`/`760×520` + `880×576` 125% zoom/reduced-motion; interactive gallery at `docs/buckets/v2-b16/index.html`).
  - `docs/buckets/v2-b16/verify.mjs --no-provider --capture`: **4/4 checks passed, 0 errors**.
  - Regression suites: `v2-b05` (`44/44`), `v2-b07` (`36/36`), `v2-b07-5` (`56/56`), `v2-b08` (`41/41`), `v2-b09` (`30/30`), `v2-b10` (`37/37`), `v2-b11` (`18/18`), `v2-b12` (`17/17`), `v2-b13` (`17/17`), `v2-b14` (`17/17`), `v2-b15` (`20/20`) — **0 regressions**.

### D. Explicitly Unverified / Deferred on This Host
- **Physical two-machine Windows ↔ Linux LAN test:** Real encrypted TCP pairing, conversation sync, disconnect, reconnect, instant revocation, and unpaired rejection were verified natively between independent local `LanRuntime` instances on Windows 11 loopback TCP (`127.0.0.1`), and cross-OS Windows ↔ Linux UI workflows were verified in Vitest and offline Chromium Playwright. Physical cross-machine Windows ↔ Linux LAN testing and native Linux/macOS packaging (`.AppImage`, `.deb`, `.dmg`) were not run on this single Windows 11 host and remain deferred to a Linux peer / B.20 cross-OS pass.
- **7 `#[ignore]` live vendor CLI / live Chromium CDP tests** (intentionally skipped to preserve host/account isolation).
- **Independent GPT-6.3 Astra code review** (temporarily deferred while owner's ChatGPT subscription is paused).

---

## 3. Adversarial Self-Audit Notes (Issues Found & Fixed Before Checkpoint)
1. **Windows Accepted-Socket Blocking Mode & Cross-Platform Idle Frame Timeout (`src-tauri/src/lan_service.rs`, `src-tauri/src/lan_crypto.rs`):** Native Windows live-TCP testing caught that Winsock inherits non-blocking mode from a non-blocking `TcpListener` onto accepted sockets (triggering `os error 10053` during handshake); fixed by calling `stream.set_nonblocking(false)` before cloning on accept and adding `SessionCipher::read_encrypted_frame_or_idle` inspecting `io::ErrorKind::{TimedOut, WouldBlock, Interrupted}` on header byte 0 for clean Windows/Linux/macOS behavior.
2. **Immediate Activity Log Refresh on Rejected Pairing (`src/stores/computersStore.ts`):** `B16Computers.test.tsx` caught that rejected `pairWithHome` attempts recorded `pairing_denied` without refreshing store `overview`; fixed so denied pairing attempts immediately appear in the visible Network activity log.
3. **Battery-Throttled Lazy Vitest Stability (`src/test/setup.ts`):** Raised Testing Library `asyncUtilTimeout` to `5000 ms` so large `React.lazy` workspaces (`CrmView`, `LibraryView`, `AutomationsView`) do not hit false `1000 ms` transform timeouts on battery power or constrained CI runners.

---

## 4. Next Step
**Bucket B.16 approved by product owner on 21 December 2026.** Proposed **Bucket B.17 (Assign a bot to a computer and run remotely)** plan saved at [V2-B17-PLAN.md](V2-B17-PLAN.md) and awaiting explicit owner approval before branching `b-v2-17-remote-execution` or starting implementation. Do not merge to `main`, bump version, or publish a release without explicit approval.
