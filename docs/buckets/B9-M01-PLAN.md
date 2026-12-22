# Bucket M.01 Plan — Desktop Mobile Bridge, Pairing & Phone Access UI

- **Status:** Proposed — awaiting explicit product owner approval before writing implementation code.
- **Branch:** `b9-m01-mobile-gateway` (branched from approved `b-v2-20-release-acceptance` tip `d7e3645`)
- **Charter Alignment:** Advances `D-M2` (Unified E2EE WebSocket + HTTP mobile bridge), `D-M5` (desktop-only secrets boundary & instant revocation), and `D-M7` (Nothing OS UI, zero startup perf impact, monorepo layout).
- **Dependencies Added on Desktop:** **`0` new Rust crates · `0` new npm packages** (reuses M Bots' existing RFC-verified `lan_crypto.rs` X25519 + HKDF-SHA256 + ChaCha20-HMAC-SHA256 primitives and pure-Rust RFC 6455 WebSocket server framing; pure-TypeScript monochrome QR SVG generator).

---

## 1. Goal & Owner Checkpoint

**What M.01 proves:**
M Bots Desktop can safely expose an opt-in, end-to-end encrypted **Phone Access** gateway over WebSocket + HTTP, generate a scannable **QR code + 8-character pairing code**, authenticate a mobile client using X25519 + ChaCha20-HMAC-SHA256 with host fingerprint verification, serve a live workspace summary over the encrypted tunnel, and **immediately cut off** a revoked phone — while adding **zero** startup sockets, **zero** desktop startup latency, and **zero** secret exposure.

**What you will review at the M.01 Checkpoint:**
1. Desktop **Settings → Phone Access** view (light & dark themes, `1100×720` and `760×520`):
   - Master **Phone Access** switch (**OFF by default**).
   - Route selector (**Local network (LAN)**, **Tailscale**, **Cloudflare Tunnel**, and reserved **E2EE Relay** placeholder explaining M.07).
   - **Pair a Phone** card showing a crisp monochrome **scannable QR code**, human-typeable **8-character code (`XXXX-XXXX`)**, copyable pairing URI, **Host Fingerprint**, live 10-minute expiration countdown, and **Cancel / Generate new code**.
   - **Paired Phones** table (device name, Android/iOS badge, route badge, online/offline indicator, last seen, and one-click **Revoke Access**).
   - **Phone Activity Log** (filterable by `All / Allowed / Denied & Revoked` showing every pair, connect, disconnect, bad code, unpaired block, and revocation).
2. Automated live end-to-end E2EE WebSocket client test proving:
   - Unauthenticated / wrong-code / expired-code / cross-route / revoked clients are rejected and logged.
   - Valid QR/code pairing completes X25519 handshake, verifies host fingerprint, issues a device-bound session token, and exchanges encrypted `ping`, `host.identity`, and `workspace.summary` RPCs.
   - Reconnecting with the stored device token works cleanly after disconnect.
   - Clicking **Revoke Access** on Desktop pushes a `session.revoked` frame, closes the live WebSocket immediately, and rejects any subsequent reconnect with that token.
   - Zero credentials, provider API keys, OAuth secrets, or browser cookies appear in any wire payload.
3. Database schema `24 → 25 → 24` and `8 → 25 → 8` upgrade/rollback verification + Windows 50-bot cold-start performance check (`<= 2,000 ms`, Phone Access OFF & ON).

---

## 2. Scope & Architecture

### A. Additive SQLite Schema Migration `24 → 25` (`src-tauri/src/db.rs`)
Bump `LATEST_SCHEMA_VERSION = 25` while preserving Migrations 1–24 intact and reversible:
1. **`mobile_gateway_config`** (singleton row `id = 1`):
   - `enabled INTEGER NOT NULL DEFAULT 0` (strictly OFF at startup unless owner turns it on)
   - `port INTEGER NOT NULL DEFAULT 48164 CHECK (port >= 0 AND port <= 65535)`
   - `active_route_kind TEXT NOT NULL DEFAULT 'lan' CHECK (active_route_kind IN ('lan', 'tailscale', 'cloudflare', 'relay'))`
   - `relay_url TEXT NOT NULL DEFAULT ''` (reserved for M.07; empty by default)
   - `updated_at INTEGER NOT NULL`
2. **`mobile_pairing_invites`**:
   - `id TEXT PRIMARY KEY`, `code_hash TEXT NOT NULL UNIQUE`, `code_hint TEXT NOT NULL DEFAULT ''`
   - `route_kind TEXT NOT NULL DEFAULT 'lan' CHECK (route_kind IN ('lan', 'tailscale', 'cloudflare', 'relay'))`
   - `scope TEXT NOT NULL DEFAULT 'full_control' CHECK (scope IN ('read_only', 'full_control'))`
   - `label TEXT NOT NULL DEFAULT ''`, `created_at INTEGER NOT NULL`, `expires_at INTEGER NOT NULL`
   - `consumed_at INTEGER`, `consumed_by_phone_id TEXT`, `revoked_at INTEGER`, `failed_attempts INTEGER NOT NULL DEFAULT 0`
   - Lockout after `5` failed attempts; single-use 10-minute TTL.
3. **`paired_phones`**:
   - `phone_id TEXT PRIMARY KEY`, `display_name TEXT NOT NULL`, `platform TEXT NOT NULL CHECK (platform IN ('android', 'ios'))`
   - `os_version TEXT NOT NULL DEFAULT ''`, `app_version TEXT NOT NULL DEFAULT ''`
   - `device_fingerprint TEXT NOT NULL`, `scope TEXT NOT NULL DEFAULT 'full_control' CHECK (scope IN ('read_only', 'full_control'))`
   - `last_route_kind TEXT NOT NULL DEFAULT 'lan' CHECK (last_route_kind IN ('lan', 'tailscale', 'cloudflare', 'relay'))`
   - `last_endpoint TEXT NOT NULL DEFAULT ''`, `auth_token_hash TEXT NOT NULL`
   - `status TEXT NOT NULL DEFAULT 'paired' CHECK (status IN ('paired', 'revoked'))`
   - `paired_at INTEGER NOT NULL`, `last_seen_at INTEGER`, `revoked_at INTEGER`, `revoked_reason TEXT NOT NULL DEFAULT ''`
4. **`mobile_activity_log`**:
   - `id TEXT PRIMARY KEY`, `event_kind TEXT NOT NULL`, `phone_id TEXT`, `phone_name TEXT NOT NULL DEFAULT ''`
   - `route_kind TEXT NOT NULL DEFAULT 'lan'`, `remote_addr TEXT NOT NULL DEFAULT ''`
   - `outcome TEXT NOT NULL CHECK (outcome IN ('allowed', 'denied', 'revoked', 'disconnected', 'reconnected', 'recorded'))`
   - `detail TEXT NOT NULL DEFAULT ''`, `created_at INTEGER NOT NULL`
5. **Indexes (4):** `idx_mobile_invites_expires`, `idx_mobile_paired_status`, `idx_mobile_activity_created`, `idx_mobile_activity_phone`.
6. Clean rollback helper `drop_v25_tables` tested end-to-end (`24 → 25 → 24` and `8 → 25 → 8`).

### B. Shared Mobile Wire Protocol Contract (`shared/mobile-protocol/index.ts` [NEW])
Single source of truth for M Bots Desktop, M Bots Mobile (`M.02+`), and E2EE Relay (`M.07`):
- **Protocol ID:** `mbots-mobile-v1` (explicit version field for safe forward evolution).
- **QR / Deep-Link Pairing URI:**
  `mbots-mobile://1?h=<hostDeviceId>&f=<fingerprintPrefix>&c=<8-char-code>&r=<routeKind>&u=<base64url-ws-url>&n=<urlEncodedHostName>`
  - Compact (< 200 chars → clean Version 6–8 QR code that scans instantly in low light).
  - Human-typeable fallback: `XXXX-XXXX` code + endpoint address.
- **Transport:** Standard RFC 6455 WebSocket at `GET /ws/mobile` + minimal unauthenticated `GET /health` returning `{ protocol: "mbots-mobile-v1", hostDeviceId, fingerprintPrefix, status: "ok" }` (exposes zero user/workspace data).
- **E2EE Session Handshake (Domain-Separated `mbots-mobile-v1`, reusing `lan_crypto.rs`):**
  1. **ClientHello (JSON WS text frame):** `{ type: "client_hello", protocol: "mbots-mobile-v1", mode: "pair" | "session", clientEphemeralPub: base64url(32B), clientNonce: base64url(16B), phoneId, displayName, platform, osVersion, appVersion, routeKind, inviteId?, authProof }`
     - For `mode: "pair"`: `authProof = HMAC-SHA256(pairingCode, "pair|" + clientEphemeralPub + "|" + clientNonce + "|" + phoneId + "|" + routeKind)` (pairing code never sent in plaintext!).
     - For `mode: "session"`: `authProof = HMAC-SHA256(deviceToken, "session|" + clientEphemeralPub + "|" + clientNonce + "|" + phoneId)` (stored `auth_token_hash = SHA256(deviceToken)` verified in constant time!).
  2. **ServerHello (JSON WS text frame):** Desktop verifies invite/token, performs `X25519(serverEphPriv, clientEphPub)` → derives bidirectional `SessionCipher` keys via `HKDF-SHA256(salt=clientNonce||serverNonce, info="mbots-mobile-v1|...")` → sends `{ type: "server_hello", hostDeviceId, hostDisplayName, hostFingerprint, serverEphemeralPub, serverNonce, serverProof }`.
  3. **Encrypted Envelope (WS Binary frames):** Every subsequent frame is an Encrypt-then-MAC `ChaCha20 + HMAC-SHA256` ciphertext frame (`[8-byte monotonic seq][ciphertext][32-byte HMAC-SHA256]`) carrying typed JSON RPC messages:
     - `rpc_request`: `{ id, method, params }`
     - `rpc_response`: `{ id, ok, result?, error? }`
     - `event`: `{ event, payload }` (e.g., `session.revoked`, `host.status_changed`; M.03–M.08 add chat streaming, approval alerts, browser frames on this exact bus!).
  4. **M.01 Initial Encrypted RPC Methods:**
     - `pair.complete` (returns freshly minted 256-bit `deviceToken` strictly *inside* the encrypted tunnel so the token NEVER travels outside E2EE!)
     - `ping` → `{ serverTimeMs, hostDeviceId, routeKind }`
     - `host.identity` → safe host identity, paired computers summary, available routes
     - `workspace.summary` → active minions (id, name, role, avatar, pinned, status, assignedComputerId), channel count, pending approvals count, unread briefing count — **strictly zero secrets/API keys/tokens**.

### C. Pure-Rust E2EE WebSocket Gateway (`src-tauri/src/mobile_gateway.rs` [NEW], wired in `src-tauri/src/lib.rs`)
- Pure-Rust RFC 6455 HTTP-Upgrade + WebSocket framing (text, binary, ping/pong, close, masked client frames, 4 MiB max frame limit, 16 concurrent phone cap, read/write timeouts).
- Active live connection registry (`Arc<Mutex<HashMap<String, ActivePhoneHandle>>>`): when the owner clicks **Revoke Access** on Desktop, the gateway immediately sends an encrypted `session.revoked` event and shuts down the TCP stream within milliseconds.
- **Startup invariant:** On desktop startup, if `mobile_gateway_config.enabled == 0` (the default), **zero** sockets bind and **zero** listener threads spawn.
- **Tauri IPC commands (6):**
  - `get_mobile_gateway_overview`
  - `update_mobile_gateway_config`
  - `create_mobile_pairing_invite`
  - `cancel_mobile_pairing_invite`
  - `revoke_paired_phone`
  - `list_mobile_activity_log`
- Emits lightweight Tauri event `mobile-gateway:changed` when a phone pairs, connects, disconnects, or is revoked so Desktop UI updates live without polling.

### D. Strictly Lazy Nothing OS Desktop UI (`src/components/PhoneAccessView.tsx` [NEW], `src/lib/qrSvg.ts` [NEW], `src/lib/mobileGatewayApi.ts` [NEW], `src/stores/mobileGatewayStore.ts` [NEW])
- Added as **Phone Access** inside `Settings` (`ProfileMenuItems.tsx`, right beside **Paired Computers**, with a clean `ON` / `1 phone` / `Revoked` status pill) and lazily loaded in `App.tsx` (`0` bytes loaded on initial 50-bot Team startup).
- Pure-TypeScript zero-dependency QR Code SVG encoder (`src/lib/qrSvg.ts`, ISO/IEC 18004 Byte mode, EC Level M, monochrome Nothing OS quiet zone) verified with unit tests so the QR code scans cleanly with any phone camera and our M.02 `expo-camera` scanner.
- Includes browser-preview mock (`src/lib/browserMobileGateway.ts`) so Playwright visual & accessibility checks cover light/dark × `1100×720` / `760×520` + 125% zoom + keyboard navigation + reduced motion cleanly.

---

## 3. Explicit Exclusions (Not in M.01)
- No Expo / React Native mobile app code yet (**M.02**).
- No chat streaming, approval execution, bot hiring, CRM, Usage, or CDP screencast RPC handlers yet (**M.03–M.08**).
- No standalone/Cloudflare Worker E2EE Relay server yet (**M.07**; M.01 reserves the `relay` route enum and displays its upcoming status cleanly).
- Zero new Rust crates, zero new npm packages, no merge to `main`, no version bump.

---

## 4. Verification Plan & Acceptance Gates
1. **Rust (`cargo clippy --locked --all-targets -- -D warnings`, `cargo test --locked`):**
   - Schema `24 → 25` migration test + table/index counts (`51` tables, `87` indexes) + rollback to v24.
   - Live loopback E2EE WebSocket integration tests in `mobile_gateway::tests`:
     - Full QR/code pairing → X25519 + ChaCha20-HMAC-SHA256 encrypted `pair.complete`, `ping`, `host.identity`, `workspace.summary`
     - Disconnect & reconnect using minted `deviceToken`
     - Tampered frame / replayed sequence / bad code / 5-attempt lockout / expired invite / cross-route invite rejection
     - Instant live revocation kicking active WebSocket + rejecting subsequent reconnect
     - Secret-leak assertion confirming zero provider keys, Connected App secrets, or cookies appear in any response
2. **Frontend & Offline Chromium Playwright:**
   - `npm run lint` (`0`), `npm run typecheck` (`0`), `npm run build` (`0` warnings), full Vitest suite including `src/lib/qrSvg.test.ts` and `src/B9M01PhoneAccess.test.tsx`.
   - `docs/buckets/b9-m01/verify.mjs` covering light/dark × `1100×720` / `760×520` + `880×576` 125% zoom, zero console/page errors, zero horizontal overflow, WCAG contrast, keyboard navigation, and `0` bytes of `PhoneAccessView` JS loaded on initial Team startup.
3. **Real Windows 11 Packaged Build, Upgrade/Rollback & Performance:**
   - `npm run tauri build` (NSIS `< 100 MB`, confirming zero bloat).
   - Native binary upgrade & rollback (`24 → 25 → 24` and `8 → 25 → 8`).
   - 50-bot cold-start performance (`scripts/perf/run.mjs --no-build`, target `<= 2,000 ms`, Phone Access OFF default).
4. **Decision-Drift Check:** Confirm `D-M2`, `D-M5`, and `D-M7` hold with zero drift before moving to **Bucket M.02** (first installable Android `.apk`!).

---

**Ready for your approval:** Please reply **approve** (or tell me any adjustment you want) to start building **Bucket M.01**.
