# Bucket M.02 Owner Checkpoint — Expo Mobile Shell, Nothing OS Theme, QR Pairing & Offline Store

- **Status:** Ready for owner review (awaiting explicit approval before planning/building Bucket M.03)
- **Branch:** `b9-m02-mobile-shell` (branched from `mu-05-mobile-companion-api` at `c6381fd`, schema v28 — **zero schema bump**)
- **Approved Plan:** [B9-M02-PLAN.md](file:///C:/AI%20database/Mbot/docs/buckets/B9-M02-PLAN.md)
- **Charter:** [B9-MOBILE-CHARTER.md](file:///C:/AI%20database/Mbot/docs/B9-MOBILE-CHARTER.md)
- **New Desktop Dependencies:** **`0` new Rust crates · `0` new desktop npm packages · `0` bytes added to desktop startup JS**
- **Android Release APKs:**
  - **Phone (`arm64-v8a`):** **`35.93 MB`** (`< 45 MB` budget) · `mobile/dist-apk/mbots-mobile-arm64-v8a.apk` · SHA-256 `5CE5735F5114E2617F3C4E2AB7D3C04E6572171E15AA3A9118111E7EC1CCC201`
  - **Emulator (`x86_64`):** **`37.58 MB`** · `mobile/dist-apk/mbots-mobile-x86_64.apk` · SHA-256 `08198F1255AB0DFC45952B85544E650D46E7590702C56E2782BE44B395D90CA5`
- **Live Android 15 Emulator (`MBots_Pixel_API35`, WHPX):** **PASS** — Cold launch **`578–700 ms`** (`< 1,500 ms` budget), live E2EE pairing (`52 ms` LAN ping), Colour/Mono pixel avatars, Ceramic Light & Graphite Dark themes, offline SQLite reopen, **`0` crashes**

---

## 1. What Was Built

### A. Targeted Desktop Safety Fixes (`0` new crates, `0` schema bump)
1. **Atomic E2EE Frame Ordering & Pre-Pair Broadcast Guard ([mobile_gateway.rs](file:///C:/AI%20database/Mbot/src-tauri/src/mobile_gateway.rs)):**
   - Added `send_encrypted_ws_frame` enforcing a single `(cipher -> writer)` lock order across `handle_connection` and `broadcast_event` so concurrent server push events can never jump ahead of RPC replies and invert monotonic E2EE sequence numbers.
   - Added `pair_completed: Arc<AtomicBool>` to `ActivePhoneSession` so pre-pairing sockets never receive broadcast events before `pair.complete`.
   - Aligned `workspace.summary` to include `museNamespaceVersion`, `museRpcMethods`, and `museEvents` matching [shared/mobile-protocol/index.ts](file:///C:/AI%20database/Mbot/shared/mobile-protocol/index.ts).
2. **Real Underlying Execution on High-Risk Mobile Approvals ([mobile_gateway.rs](file:///C:/AI%20database/Mbot/src-tauri/src/mobile_gateway.rs)):**
   - Confirming `targetKind: "messenger_high_risk"` via `muse.approvals.resolve` now resolves the underlying `action_approval` (`broker.decide` / DB status update) or `muse_proposal` (`muse::resolve_muse_proposal` + `muse.task.updated` event) rather than only flipping the messenger row.
3. **Cross-Language Interop Harness ([mobile_gateway_harness.rs](file:///C:/AI%20database/Mbot/src-tauri/examples/mobile_gateway_harness.rs)):**
   - Ephemeral Cargo example (zero production binary overhead) used to test the real TypeScript mobile client live against the compiled Rust E2EE WebSocket gateway.

### B. M Bots Mobile App (`mobile/`, Expo SDK 58 + React Native 0.88 New Arch + Hermes)
1. **Byte-Exact E2EE Crypto & Transport ([e2ee.ts](file:///C:/AI%20database/Mbot/mobile/src/crypto/e2ee.ts), [random.ts](file:///C:/AI%20database/Mbot/mobile/src/crypto/random.ts), [gatewayClient.ts](file:///C:/AI%20database/Mbot/mobile/src/net/gatewayClient.ts)):**
   - Audited pure-JS `@noble/curves`, `@noble/hashes`, and `@noble/ciphers` matching desktop `lan_crypto.rs` (`X25519` + `HKDF-SHA256` + `ChaCha20-HMAC-SHA256`, `mbots-mobile-v1` domain separation, RFC 7748 low-order rejection, monotonic 64-bit sequence numbers).
   - Full `MbotsGatewayClient`: `/health` reachability probe, HMAC-authenticated `client_hello` / `server_hello` with pinned host fingerprint verification, encrypted `pair.complete`, `ping`, `host.identity`, `workspace.summary`, `muse.overview`, multi-route fallback (`LAN -> Tailscale -> Cloudflare`), and instant encrypted `session.revoked` handling.
2. **Offline-First SQLite Cache & Android Keystore Vault ([offlineDb.ts](file:///C:/AI%20database/Mbot/mobile/src/storage/offlineDb.ts), [tokenVault.ts](file:///C:/AI%20database/Mbot/mobile/src/storage/tokenVault.ts), [mobileStore.ts](file:///C:/AI%20database/Mbot/mobile/src/store/mobileStore.ts)):**
   - WAL-mode `expo-sqlite` caching paired computers (defaulting to Home computer per `D-M4`), minion roster, M Muse pulse snapshot, and UI preferences for instant offline launch.
   - Long-lived `deviceToken` secrets live strictly inside Android Keystore (`expo-secure-store`), immediately wiped on `session.revoked` or Forget Computer.
3. **Nothing OS Light/Dark UI, Colour/Mono Pixel Avatars & Pinned M Muse Pulse Card:**
   - Design tokens ([tokens.ts](file:///C:/AI%20database/Mbot/mobile/src/theme/tokens.ts)) mirroring desktop's Graphite Dark & Ceramic Light monochrome + Nothing Red palette.
   - Native SVG pixel minion avatars ([MinionAvatar.tsx](file:///C:/AI%20database/Mbot/mobile/src/components/MinionAvatar.tsx), [sprites.ts](file:///C:/AI%20database/Mbot/mobile/src/minions/sprites.ts), [palettes.ts](file:///C:/AI%20database/Mbot/mobile/src/minions/palettes.ts)) porting all 12 M Bots characters + Colour/Mono toggle.
   - Expo Router navigation: **Team Home** ([index.tsx](file:///C:/AI%20database/Mbot/mobile/app/(tabs)/index.tsx)) with pinned [MusePulseCard.tsx](file:///C:/AI%20database/Mbot/mobile/src/components/MusePulseCard.tsx) & [MinionRow.tsx](file:///C:/AI%20database/Mbot/mobile/src/components/MinionRow.tsx), **Computers** ([computers.tsx](file:///C:/AI%20database/Mbot/mobile/app/(tabs)/computers.tsx)), **Settings** ([settings.tsx](file:///C:/AI%20database/Mbot/mobile/app/(tabs)/settings.tsx)), and **Pair Computer** ([pair.tsx](file:///C:/AI%20database/Mbot/mobile/app/pair.tsx)) with `expo-camera` QR scanner, manual `XXXX-XXXX` fallback, and explicit Host Fingerprint verification card.
4. **Reproducible Windows Android Build Pipeline ([withMbotsAndroidConfig.js](file:///C:/AI%20database/Mbot/mobile/plugins/withMbotsAndroidConfig.js), [build-android-apk.ps1](file:///C:/AI%20database/Mbot/mobile/scripts/build-android-apk.ps1)):**
   - Configures `arm64-v8a`, `usesCleartextTraffic="true"` (for private LAN/Tailscale E2EE WebSocket), `mbots-mobile://` deep link, and CMake `3.31.6` (long-path-aware Ninja `1.12.1`).

---

## 2. Verification Results

| Gate | Command / Script | Result |
|---|---|---|
| **Rust Clippy** | `cargo clippy --locked --all-targets -- -D warnings` | **PASS** (`0` warnings) |
| **Rust Full Suite** | `cargo test --locked -- --test-threads=4` | **PASS** (**156 / 156 passed**, `0` failed, `7` live-CLI ignored) — includes new `b9_m02_concurrent_broadcast_and_rpc_preserve_e2ee_order_and_execute_high_risk_targets` |
| **Mobile TypeScript** | `cd mobile && npm run typecheck` | **PASS** (`0` errors) |
| **Mobile Unit & Live Rust↔TS E2EE Suite** | `cd mobile && npm test` | **PASS** (**3 / 3 files, 10 / 10 tests**): RFC 4231/5869/7748/8439 vectors, cipher tamper/replay/reorder, QR URI, offline SQLite & Keystore vault, AND **live Rust ↔ TypeScript E2EE interop** (`977 ms`: `/health` → QR pair → `ping` → `host.identity` → `workspace.summary` → `muse.overview` → zero-secret-canary check → token reconnect → live `muse.heartbeat` push → instant `session.revoked` kick → revoked reconnect rejected) |
| **Desktop ESLint, TS & Vite Build** | `npm run lint`, `npm run typecheck`, `npm run build` | **PASS** (`0` errors/warnings; `index-BmeTwiK_.js` unchanged at `120,338 B` gzip; `PhoneAccessView` `9,787 B` & `MuseWorkspace` `36,952 B` strictly lazy) |
| **Desktop Vitest Regression** | `npx vitest run --maxWorkers=2` | **PASS** (**50 / 50 files, 208 / 208 tests**) |
| **Playwright B9-M01 & MU-05 Regression** | `node docs/buckets/b9-m01/verify.mjs` & `mu-05/verify.mjs` | **PASS** (`15/15` + `6/6` checks, `0` errors) |
| **Native Android Release APKs** | `powershell -ExecutionPolicy Bypass -File mobile/scripts/build-android-apk.ps1` (`arm64-v8a` & `x86_64`) | **PASS** — `arm64-v8a` = **`35.93 MB`** (`< 45 MB` budget, `aapt2` verified `com.mbots.mobile` v0.2.0, `minSdk 24`, `targetSdk 36`); `x86_64` = `37.58 MB` |
| **Live Android 15 Emulator Walkthrough** | `MBots_Pixel_API35` (`1080×2400`, WHPX) + real Rust `mobile_gateway_harness` | **PASS** — Cold start **`700 ms`** (unpaired) / **`578 ms`** (offline cached reopen, budget `< 1,500 ms`); live E2EE deep-link pairing + fingerprint check → `ONLINE · LAN · 52ms` → 3 bots + M Muse pulse (`$45k`, `1` Space) → Colour/Mono toggle → Computers & Settings → Ceramic Light → offline cold reopen with **`0` logcat crashes** |

### Real-Device Issues Caught & Fixed During Android 15 Emulator Testing
1. **Android 15 Edge-to-Edge Tab Bar Clearance ([_layout.tsx](file:///C:/AI%20database/Mbot/mobile/app/(tabs)/_layout.tsx)):** Added `useSafeAreaInsets().bottom` padding so the bottom tabs float cleanly above Android 15's gesture indicator bar.
2. **Native OkHttp Port-0 Reconnect Guard ([gatewayClient.ts](file:///C:/AI%20database/Mbot/mobile/src/net/gatewayClient.ts), [mobileStore.ts](file:///C:/AI%20database/Mbot/mobile/src/store/mobileStore.ts), [mobile_gateway.rs](file:///C:/AI%20database/Mbot/src-tauri/src/mobile_gateway.rs)):** Rejected invalid/port-0 URLs in JS before touching native Android `WebSocket`, and fixed desktop `host.identity` to report the real bound port instead of `0`.

---

## 3. Explicit Decision-Drift Check (against `docs/B9-MOBILE-CHARTER.md`)

- **D-M1 (Expo / React Native New Arch + Hermes, Android first):** Verified — Expo SDK 58, React Native 0.88.2 New Arch, Hermes bytecode, Expo Router, `expo-camera`, `expo-sqlite`, `expo-secure-store`, `arm64-v8a` APK built natively.
- **D-M2 (Unified E2EE WS + HTTP Bridge & Fingerprint Pinning):** Verified — byte-exact X25519 + HKDF-SHA256 + ChaCha20-HMAC-SHA256 verified live Rust ↔ TypeScript; host fingerprint verification enforced on QR scan & every reconnect; E2EE broadcast lock-ordering bug fixed.
- **D-M3 (Primary Full M Bots Scope + Approved M Muse Bot Section):** Verified — Team Home leads with Full M Bots roster + pinned M Muse read-only pulse card; zero full Calendar/Library screens added.
- **D-M4 (Offline-First SQLite + Multi-Computer Defaulting to Home):** Verified — WAL SQLite cache hydrates immediately on startup and defaults to the Home computer.
- **D-M5 (Desktop-Only Secrets Boundary & Instant Revocation):** Verified — live cross-language canary test proves zero Composio, Telegram, or Voice secrets appear on the wire; `deviceToken` stays strictly in Keystore and is wiped immediately on live `session.revoked`; `messenger_high_risk` approval now resolves real underlying actions.
- **D-M7 (Nothing OS, Monorepo & Budgets):** Verified — monorepo `mobile/` inside `C:\AI database\Mbot`, Graphite Dark & Ceramic Light + Colour/Mono pixel minion avatars, **`35.92 MB`** arm64 APK (`< 45 MB` budget), `0` desktop startup JS regression.

---

## 4. Honest Disclosures & Physical Phone Check
- **Live Android 15 Verification:** Verified end-to-end on the real Android 15 `MBots_Pixel_API35` emulator (`578–700 ms` cold start, live E2EE pairing, offline SQLite reopen, `0` crashes). Physical phone hardware camera QR scanning (pointing the rear lens at desktop `Settings → Phone Access`) can be tested immediately on your Android phone by installing [mbots-mobile-arm64-v8a.apk](file:///C:/AI%20database/Mbot/mobile/dist-apk/mbots-mobile-arm64-v8a.apk) (`35.93 MB`, SHA-256 `5CE5735F5114E2617F3C4E2AB7D3C04E6572171E15AA3A9118111E7EC1CCC201`).
- **Expected Scope Not Yet Built (Subsequent Buckets):** Live 1-on-1 bot/channel/M Muse chat, offline message outbox, and Voice Dictation (`#7`) arrive in **Bucket M.03**; Briefing, Approval Cards (incl. `messenger_high_risk` UI), Heartbeat alerts & Zero-Cloud Alerts (`#6`) in **Bucket M.04**; Hire/Create Bots, Pinned Spaces & Connected Apps (`#4`) in **Bucket M.05**; Usage & CRM (`#1`) in **Bucket M.06**; Zero-Knowledge E2EE Relay (`relay/`) in **Bucket M.07**; Share-to-M-Bots (`#8`) & Remote Browser (`#11`) in **Bucket M.08**.
