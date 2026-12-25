# Bucket M.07 Plan — Zero-Knowledge E2EE Relay (`relay/`) & 4-Route Waterfall

- **Status:** Approved by owner (2026-12-25)
- **Branch:** `b9-m07-e2ee-relay-waterfall` (from approved `b9-m06-usage-crm` at `68061fe`, schema v28 — zero schema bump)
- **Mobile Version:** `0.7.0` (Android `versionCode: 7`)
- **Charter:** [B9-MOBILE-CHARTER.md](../B9-MOBILE-CHARTER.md)

---

## 1. Confirmed Decisions
1. **Zero-Cloud Default (`D-M2` / `D-M5`):** Relay starts unconfigured / OFF by default with zero hard-coded cloud servers; owners self-host `relay/` (Cloudflare Worker + Durable Object OR standalone Node/Docker server) and enter their Relay URL in Desktop `Settings → Phone Access → E2EE Relay` or on mobile.
2. **Wake-Ping Hook (`D-M5`):** `POST /relay/wake` is strictly disabled by default (opt-in via env vars for self-hosters), forwarding only an opaque `{ hostDeviceId, wakeHint: "sync" }` signal with zero message text or secrets.

## 2. Deliverables
- **Zero-Knowledge Relay (`relay/`):**
  - `relay/src/roomCore.ts`: shared zero-knowledge room router (HMAC-verified host room claim, opaque frame forwarding, max frame size, per-room connection cap, idle cleanup, zero payload logging, optional `MBOTS_RELAY_ACCESS_TOKEN`, disabled-by-default wake-ping hook).
  - `relay/src/server.ts` + `relay/Dockerfile`: standalone Node/Docker WebSocket + HTTP relay server.
  - `relay/src/worker.ts` + `relay/wrangler.toml`: Cloudflare Worker + Durable Object (`MbotsRelayRoom`) deployment mode.
  - `relay/src/relay.test.ts`: comprehensive Vitest suite verifying room isolation, HMAC claim enforcement, frame size caps, wake-hook default-off behavior, Worker DO routing, and zero plaintext exposure.
- **Desktop Rust Outbound Relay Tunnel & Settings (`src-tauri/src/mobile_gateway.rs`, `src/components/PhoneAccessView.tsx`, `src/lib/browserMobileGateway.ts`):**
  - **`0` new Rust crates** (reuses existing `ureq` v3 + `rustls` TLS), **`0` schema bump**, **`0` desktop startup JS bytes added** (`PhoneAccessView.tsx` stays lazy-loaded).
  - Outbound `relay_host_loop` thread (spawned ONLY when Phone Access is ON and a valid `relay_url` is set) routes relayed phone frames through the exact same X25519 + ChaCha20-HMAC-SHA256 handshake, RPC dispatcher, live `broadcast_event`, and instant `session.revoked` revocation pipeline.
  - Desktop `PhoneAccessView.tsx` adds Relay URL input + Save/Clear controls on the E2EE Relay card (keeping `Generate QR & Code` disabled when Relay URL is empty).
- **Mobile 4-Route Waterfall & Relay UI (`mobile/`, v0.7.0 / Android `versionCode: 7`):**
  - `mobile/src/lib/routeWaterfall.ts` + `mobile/src/store/mobileStore.ts`: automatic `LAN → Tailscale → Cloudflare → Relay` failover (`< 2 s`) and direct-route upgrade (`Check Fastest Route` / foreground resume).
  - `mobile/app/pair.tsx` & `mobile/app/(tabs)/computers.tsx`: `E2EE Relay` pairing support, 4-route status view, per-computer Relay URL editor, and 1-tap `Check Fastest Route`.
- **Verification Gates:** `relay/` Vitest, Rust `clippy` (`0` warnings) + `b9_m07_zero_knowledge_relay_e2ee_failover_and_revocation` + full `cargo test --locked`, desktop lint/tsc/build (`0` startup JS bytes added) + Vitest (`50/50`) + Playwright `B9-M01` + `MU-05`, mobile `tsc` + Vitest (incl. live 3-process `Mobile TS ↔ Real Node Relay ↔ Real Rust Desktop` test asserting zero plaintext seen by Relay), incremental `x86_64` & `arm64-v8a` (`< 45 MB`) APKs, and live Android 15 cellular-failover walkthrough via T3 Code's Device panel (`MBots_Pixel_API35` / `agent-device`).
