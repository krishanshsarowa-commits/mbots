# Bucket M.02 Plan — Expo Mobile Shell, Nothing OS Theme, QR Pairing, Offline Store & Desktop Gateway Hygiene

- **Status:** Approved by owner (2026-12-24)
- **Branch:** `b9-m02-mobile-shell` (branched from `mu-05-mobile-companion-api` at `c6381fd`, schema v28 — zero schema bump)
- **Charter:** [B9-MOBILE-CHARTER.md](../B9-MOBILE-CHARTER.md)

---

## 1. Goal & Core-Decision Alignment
Deliver the **first installable arm64 Android `.apk`** of **M Bots Mobile** inside the monorepo (`mobile/`), paired securely over E2EE WebSocket (`mbots-mobile-v1` + `muse-v1`) to M Bots Desktop, with instant offline launch (`expo-sqlite` WAL cache), Android Keystore token storage (`expo-secure-store`), multi-computer support, Nothing OS light/dark + Colour/Mono pixel minion avatars, and a pinned **M Muse** read-only pulse card — plus two targeted desktop Rust safety fixes found during the `MU.05` review.

## 2. Deliverables

### A. Targeted Desktop Safety Fixes (`0` new crates, `0` schema bump, `0` desktop startup bytes)
1. **Atomic E2EE Frame Ordering (`src-tauri/src/mobile_gateway.rs`):**
   - Route all encrypted WebSocket frame writes (`handle_connection`, `broadcast_event`, `revoke_paired_phone`) through an ordered `(cipher, writer)` critical section so concurrent server push events can never overtake RPC replies and break monotonic E2EE sequence numbers.
   - Guard `broadcast_event` with an `AtomicBool` `pair_completed` flag on `ActivePhoneSession` so pre-pairing sockets never receive workspace/Muse events before `pair.complete`.
   - Include `museNamespaceVersion` consistently on `workspace.summary` to match `shared/mobile-protocol/index.ts`.
2. **Complete High-Risk Approval Execution (`src-tauri/src/muse_messengers.rs`, `src-tauri/src/mobile_gateway.rs`):**
   - When a paired phone resolves `targetKind: "messenger_high_risk"`, execute the underlying target (`broker.decide(...)` for `action_approval` or `muse::resolve_muse_proposal(...)` for `muse_proposal`) in addition to updating `muse_messenger_approvals` and logging the audit record.
3. **Rust Regression Tests:**
   - Concurrent `broadcast_event` + RPC traffic test verifying monotonic E2EE decryption integrity.
   - End-to-end test proving `messenger_high_risk` mobile approval resolves the underlying `action_approval` / `muse_proposal`.

### B. Expo React Native Mobile App (`mobile/`, `D-M1`, `D-M7`)
1. **Foundation:** Expo + React Native (New Arch, Hermes, TypeScript, Expo Router) targeting Android arm64 first (iOS-ready), directly importing `shared/mobile-protocol/index.ts`.
2. **Byte-Exact E2EE Client (`mobile/src/crypto/e2ee.ts` & `mobile/src/net/gatewayClient.ts`):**
   - Pure-JS audited `@noble/curves`, `@noble/hashes`, `@noble/ciphers` matching `src-tauri/src/lan_crypto.rs` (`X25519` + `HKDF-SHA256` + `ChaCha20-HMAC-SHA256`, `mbots-mobile-v1` domain separation).
   - Full handshake: `GET /health` → `client_hello` (HMAC proof, never plaintext code/token) → `server_hello` + host fingerprint verification → `pair.complete` / `session` reconnect → encrypted RPCs (`ping`, `host.identity`, `workspace.summary`, `muse.overview`) + live encrypted `session.revoked` handling.
3. **Offline-First Storage (`mobile/src/storage/`):**
   - `expo-sqlite` (WAL mode) caching paired computers (including Home flag), minions roster, and latest M Muse pulse overview for instant `< 1.5 s` cold start even in Airplane Mode.
   - `expo-secure-store` (Android Keystore) exclusively for long-lived `deviceToken`s — never written to SQLite; zero desktop secrets ever stored or transmitted.
4. **Nothing OS UI & Navigation (`mobile/app/` & `mobile/src/components/`):**
   - Graphite Dark & Ceramic Light monochrome design system + Nothing Red emphasis + native SVG Colour/Mono pixel minion avatars ported from desktop sprites.
   - **Pair Flow:** `expo-camera` QR scanner (`mbots-mobile://1?...`) + manual `XXXX-XXXX` code & endpoint entry + explicit Host Fingerprint verification banner.
   - **Team Tab (Home):** Active computer switcher & E2EE route badge → **Pinned M Muse Section Card** (live pulse preview: pending approvals/proposals, Spaces, unread Heartbeats) → **Minion Roster** with pixel avatars, roles, and computer badges.
   - **Computers Tab:** Multi-computer management, Home computer selection, Add Computer, live E2EE ping & route diagnostics, Forget Computer.
   - **Settings Tab:** Light/Dark/System Nothing OS theme, Colour/Mono pixel avatars toggle, offline cache info & reset, protocol/device diagnostics.

## 3. Verification Gates (Owner Checkpoint)
- **Desktop:** `cargo clippy --locked --all-targets -- -D warnings` (`0` warnings), `cargo test --locked` (all passing including new concurrency & high-risk approval tests), desktop ESLint/tsc/Vite build (`0` startup bytes for Phone Access/M Muse), desktop Vitest, and 50-bot perf `<= 2,000 ms`.
- **Mobile Automated:** TypeScript typecheck (`0` errors), unit tests (RFC 7748/5869/8439/4231 + Rust↔TS byte-exact E2EE vectors, pairing URI parser, offline cache repository), plus a **live E2EE integration test** where `mobile/`'s TypeScript client pairs with, queries, reconnects to, and gets live-revoked by the real Rust `mobile_gateway` server.
- **Android Release APK:** Native arm64 (`arm64-v8a`) release `.apk` built locally with Android SDK + JDK 21, verified `< 45 MB`, with SHA-256 recorded and ready for physical Android phone verification.
