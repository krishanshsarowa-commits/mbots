# Bucket M.07 Checkpoint — Zero-Knowledge E2EE Relay (`relay/`) & 4-Route Waterfall

- **Status:** Complete — **Awaiting Owner Review & Explicit Approval** before Bucket M.08 planning
- **Branch:** `b9-m07-e2ee-relay-waterfall` (from approved M.06 commit `68061fe`, schema v28 — zero schema bump)
- **Mobile Version:** `0.7.0` (Android `versionCode: 7`)
- **Plan:** [B9-M07-PLAN.md](B9-M07-PLAN.md)
- **Charter:** [B9-MOBILE-CHARTER.md](../B9-MOBILE-CHARTER.md)

---

## 1. What Was Built

### 1.1 Self-Hostable Zero-Knowledge E2EE Relay (`relay/`)
- [roomCore.ts](../../relay/src/roomCore.ts): Runtime-agnostic room router (`mbots-relay-v1`) enforcing HMAC-bound host room claims (`403` on competing hijack), opaque frame forwarding only, `2.5 MiB` frame cap, max `8` concurrent phones/room, optional `MBOTS_RELAY_ACCESS_TOKEN`, and disabled-by-default wake-ping hook (`POST /relay/wake` returns `501` unless `MBOTS_RELAY_WAKE_WEBHOOK_URL` is configured, forwarding only `{ hostDeviceId, wakeHint: "sync", ts }`).
- [server.ts](../../relay/src/server.ts) + [Dockerfile](../../relay/Dockerfile): Standalone Node/Docker WebSocket + HTTP relay (`GET /health`, `GET /ws/mobile?host=<hostDeviceId>`, `POST /relay/host/pull`, `/relay/host/push`, `/relay/host/close`, `/relay/wake`).
- [worker.ts](../../relay/src/worker.ts) + [wrangler.toml](../../relay/wrangler.toml) + [README.md](../../relay/README.md): Cloudflare Worker + `MbotsRelayRoom` Durable Object deployment target.
- [relay.test.ts](../../relay/src/relay.test.ts): Vitest suite verifying opaque routing, room claim enforcement, frame size caps, wake-hook default-off, and Worker Durable Object routing.

### 1.2 Desktop Rust Outbound Relay Tunnel & Phone Access UI (`0` New Crates, `0` Schema Bump, `0` Startup JS Bytes)
- [mobile_gateway.rs](../../src-tauri/src/mobile_gateway.rs):
  - Unified `PhoneFrameSink` (`Direct(TcpStream)` | `Relay`) preserving strict `(cipher -> sink)` E2EE sequence ordering for RPC replies, live `broadcast_event`, and instant `session.revoked` revocation across both direct and relayed phone sessions.
  - Outbound `mbots-mobile-relay` worker thread reusing existing `ureq` v3 + `rustls` TLS (**`0` new Rust crates**) — spawns **only** when Phone Access is ON and a valid `relay_url` is configured (enforces `https://`/`wss://` on public hosts, permits loopback `http://`/`ws://` strictly for local testing).
  - Desktop `host.identity` automatically advertises the configured Relay endpoint in `availableRoutes` so LAN-paired phones fail over automatically on cellular.
  - Added Rust unit test `b9_m07_zero_knowledge_relay_e2ee_failover_and_revocation` verifying zero-cloud default, TLS enforcement, E2EE handshake/RPC/broadcast/revocation over Relay, and zero plaintext exposure.
- [PhoneAccessView.tsx](../../src/components/PhoneAccessView.tsx) & [browserMobileGateway.ts](../../src/lib/browserMobileGateway.ts):
  - Added inline **Self-Hosted Zero-Knowledge E2EE Relay URL** input + **Save Relay URL** / **Clear** controls on the E2EE Relay route card while keeping `Generate QR & Code` disabled when Relay URL is empty (preserving lazy loading and `0` startup JS bytes added).

### 1.3 Mobile 4-Route Waterfall & Relay UI (`mobile/`, v0.7.0 / `versionCode: 7`)
- [routeWaterfall.ts](../../mobile/src/lib/routeWaterfall.ts) & [routeWaterfall.test.ts](../../mobile/src/lib/routeWaterfall.test.ts): Deterministic `LAN → Tailscale → Cloudflare → Relay` ordering with fast direct-route timeouts (`< 2 s` failover), non-disruptive `pickHigherPriorityRoutes` upgrade probing, and Relay URL normalization.
- [gatewayClient.ts](../../mobile/src/net/gatewayClient.ts), [mobileStore.ts](../../mobile/src/store/mobileStore.ts), [_layout.tsx](../../mobile/app/_layout.tsx):
  - Automatic 4-route waterfall reconnect on launch/foreground resume, non-disruptive `probeFastestRoute()` (probes direct `/health` before switching off active Relay), `updateComputerRelayUrl()`, and Relay `/health?host=...` probing.
- [pair.tsx](../../mobile/app/pair.tsx) & [computers.tsx](../../mobile/app/(tabs)/computers.tsx):
  - Added 4th **`E2EE Relay`** route option to Manual Pairing, a live **4-Route Waterfall Priority** indicator strip (`LAN · TAILSCALE · CLOUDFLARE · RELAY`), **`Check Fastest Route`** action button, and inline per-computer **Self-Hosted Relay URL** editor (`Save Relay` / `Clear`).

---

## 2. Verification Results

| Gate | Result | Details |
| --- | --- | --- |
| `relay/` TypeScript + Vitest | **PASS** | `tsc --noEmit` (`0` errors), `2/2` Vitest tests passed |
| Rust `cargo clippy --locked --all-targets -- -D warnings` | **PASS** | `0` warnings, `0` new crates (`Cargo.toml`/`Cargo.lock` untouched), schema v28 unchanged |
| Rust `cargo test --locked -- --test-threads=4` | **PASS** | `161/161` passed (`0` failed), incl. `b9_m07_zero_knowledge_relay_e2ee_failover_and_revocation` |
| Mobile TypeScript + Vitest (incl. Live 3-Process Relay Test) | **PASS** | `tsc --noEmit` (`0` errors), `6/6` files (`25/25` tests) — live **Mobile TS ↔ Node Relay ↔ Rust Desktop** failover (`< 2 s`), zero plaintext seen by Relay, LAN upgrade, and live revocation passed in `3.13 s` |
| Desktop `lint` + `typecheck` + `build` | **PASS** | `dist/assets/index-PyQPiqeh.js` = **`422.85 kB`** (`120,331 B` gzip) — **`0` startup JS bytes added** |
| Desktop Vitest | **PASS** | `50/50` files (`208/208` tests), incl. updated `B9M01PhoneAccess.test.tsx` (`3/3`) |
| Desktop Playwright `B9-M01` + `MU-05` | **PASS** | `B9-M01`: `15/15` checks (`0` errors); `MU-05`: `6/6` checks |
| Live Android 15 Cellular Failover (`MBots_Pixel_API35` / `agent-device`) | **PASS** | Cold start **`888 ms`** (`< 1,500 ms` budget), **`0` crashes**; LAN pair (`ONLINE · LAN · 219MS`) → drop LAN → automatic **`ONLINE · RELAY · 424MS`** → stay securely on Relay while LAN dead → restore LAN & `Check Fastest Route` → **`ONLINE · LAN · 297MS`** (`Upgraded to faster route (LAN).`) |
| Android `x86_64` Release APK | **PASS** | `38.52 MB` (`40,394,489 B`), SHA-256 `27CBB3B3E569CAA17AAA082EFBF17A00ABC9DF33375E31395FFBA3445A65D080` |
| Android `arm64-v8a` Physical-Phone APK | **PASS** | **`36.86 MB`** (`38,655,084 B`, well under `< 45 MB` budget), SHA-256 `932198AEDA244E09C3A289A6125CF388D6446496A2D7F41F768776CB521BCA81` |

---

## 3. Charter & Decision-Drift Check (`D-M1`–`D-M7`)
- **D-M1 (Expo RN + Nothing OS):** Verified in both Graphite Dark & Ceramic Light on Android 15 (`0` clipping, `0` crashes).
- **D-M2 (Unified E2EE + Self-Hostable Relay):** Verified end-to-end across Rust desktop, standalone Node Relay, Cloudflare Worker DO, and Android 15 (`LAN → Tailscale → Cloudflare → Relay`).
- **D-M4 (Offline-first + Multi-computer):** Per-computer `availableRoutes` persisted in SQLite WAL; live failover & non-disruptive upgrade preserve outbox and cached state.
- **D-M5 (Zero-cloud default & desktop-only secrets):** Relay & wake-ping hook start strictly OFF/unconfigured; live 3-process audit verified Relay sees zero plaintext pairing codes, `deviceToken`s, chat text, workspace entities, or desktop secrets.
- **D-M7 (Budgets):** `arm64-v8a` APK `36.86 MB` (`< 45 MB`), Android 15 cold start `888 ms` (`< 1.5 s`), dead-LAN failover `< 2 s`, `0` new Rust crates, `0` schema bump, `0` desktop startup JS bytes added.

---

## 4. Visual Captures (Android 15 — `MBots_Pixel_API35`)
- [m07-01-pair-routes.png](b9-m07/captures/m07-01-pair-routes.png) — Manual Pairing with 4th `E2EE Relay` option
- [m07-04-home-relay-failover.png](b9-m07/captures/m07-04-home-relay-failover.png) — Home after automatic cellular failover (`ONLINE · RELAY · 424MS`)
- [m07-05-computers-relay.png](b9-m07/captures/m07-05-computers-relay.png) — Computers tab 4-Route Waterfall highlighting active `RELAY`
- [m07-06-computers-upgraded-lan.png](b9-m07/captures/m07-06-computers-upgraded-lan.png) — Seamless direct-route upgrade back to `ONLINE · LAN · 297MS`
- [m07-07-relay-editor.png](b9-m07/captures/m07-07-relay-editor.png) — Inline Self-Hosted Relay URL editor (Graphite Dark)
- [m07-08-computers-light.png](b9-m07/captures/m07-08-computers-light.png) — Computers tab + Relay editor (Ceramic Light)
