# Bucket `MU.05` — Implementation Plan: M Bots Mobile Companion API (`muse.*` over `mbots-mobile-v1`)

- **Branch:** `mu-05-mobile-companion-api` (branched from approved `mu-04-telegram-whatsapp` at `be943ca`)
- **Schema:** Preserves **schema v28** (zero schema bump — 63 tables, 102 verified indexes)
- **Dependencies:** Zero new npm or Rust dependencies; zero edits to protected baseline files.

## Scope & Architecture

1. **E2EE `muse.*` RPC Namespace & Live Push Events (`src-tauri/src/mobile_gateway.rs`, `src-tauri/src/lib.rs`):**
   - Extends `mbots-mobile-v1` (X25519 + HKDF-SHA256 + ChaCha20-HMAC-SHA256 over WebSocket port `48164`, strictly OFF by default) with 14 encrypted `muse.*` RPC methods under namespace `muse-v1`:
     - **Read-only (`read_only` & `full_control`):** `muse.overview`, `muse.threads.list`, `muse.messages.list`, `muse.tasks.list`, `muse.spaces.list`, `muse.heartbeats.list`, `muse.approvals.list`.
     - **Control (`full_control` only — `read_only` strictly denied with `scope_denied`):** `muse.send`, `muse.tasks.stop`, `muse.proposals.resolve`, `muse.spaces.create`, `muse.spaces.toggle_checklist`, `muse.heartbeats.acknowledge`, `muse.approvals.resolve` (supports `muse_proposal`, `action_approval`, and `messenger_high_risk` challenges locked from Telegram/WhatsApp).
   - Adds `MobileGatewayRuntime::broadcast_event` pushing encrypted `muse.delta`, `muse.task.updated`, `muse.heartbeat`, and `muse.approval.requested` frames to live connected phones.
   - Guarantees zero AI provider keys, Connected App OAuth secrets, Telegram/WhatsApp tokens, Voice API keys, or browser cookies ever cross the mobile protocol.
2. **Versioned Companion Contract (`shared/mobile-protocol/index.ts`, `shared/mobile-protocol/muse-v1.json`):**
   - Updates shared TypeScript wire types and exports a self-contained JSON Schema + RPC/Event catalog (`shared/mobile-protocol/muse-v1.json`) for direct consumption by the separate MBOT Mobile app repository.
3. **Strictly Lazy Desktop UI (`src/components/PhoneAccessView.tsx`, `src/lib/mobileGatewayApi.ts`, `src/lib/browserMobileGateway.ts`, `src/components/MuseWorkspace.tsx`, `src/App.tsx`):**
   - Surfaces the **M Muse Mobile Companion API (`muse-v1`)** capabilities & security boundary inside lazy `PhoneAccessView` and adds a 1-click **Phone** jump from M Muse into Phone Access (`0` bytes added to initial 50-bot Full Team startup).
4. **Verification:**
   - Live E2EE loopback WebSocket Rust integration tests covering `read_only` scope enforcement, `full_control` `muse.*` RPCs, live encrypted push events, high-risk approval confirmation, and canary zero-secret checks.
   - `MU05MobileCompanion.test.tsx`, offline Chromium walkthrough (`docs/buckets/mu-05/verify.mjs`), all prior Playwright regressions, packaged Windows build, real 3-binary continuity & upgrade/rollback (`docs/buckets/mu-05/upgrade.py`), and scrubbed 50-bot Windows perf.
