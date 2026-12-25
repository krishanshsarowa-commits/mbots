# Bucket M.09 Checkpoint — Full Mobile Acceptance, Hardening & Release APK (`v1.0.0`)

- **Branch:** `b9-m09-acceptance-release-apk` (branched from approved M.08 `e348f30`)
- **Date:** 2026-12-25
- **Mobile Release:** **`v1.0.0`** (`com.mbots.mobile`, Android `versionCode: 9`, protocol `mbots-mobile-v1` + `muse-v1`)
- **Status:** **APPROVED BY OWNER (2026-12-25)**
- **Charter:** [B9-MOBILE-CHARTER.md](../B9-MOBILE-CHARTER.md) · **Full Release Readiness Report:** [B9-MOBILE-RELEASE-READINESS.md](../B9-MOBILE-RELEASE-READINESS.md)

---

## 1. What Was Built & Hardened in M.09

1. **Disconnect-During-Approval Hardening (`mobile/src/store/mobileStore.ts`):**
   - Added explicit `uncertain_approval` recovery guard across `resolveMuseProposal`, `decideApproval` (Connected App action approvals + Telegram/WhatsApp `messenger_high_risk` locks), and `decideCrmFollowup`.
   - Approvals, proposals, and CRM follow-ups are **never** queued in the offline FIFO outbox or auto-retried on reconnect; if the socket drops mid-RPC, the mobile store surfaces a plain-English verification notice and automatically reconciles desktop truth on reconnect so duplicate side-effecting executions cannot occur.
   - Exported `MOBILE_APP_VERSION = '1.0.0'` and wired `mobile/app/(tabs)/settings.tsx` to display the live release version (`mbots-mobile-v1 · muse-v1 · v1.0.0`) instead of a static string.
2. **Release Versioning & Clean Native Android Build:**
   - Bumped version to **`1.0.0` / `versionCode: 9`** across `mobile/app.json`, `mobile/package.json`, and `mobile/android/app/build.gradle`.
   - Eliminated Kotlin deprecation/override warnings in `MbotsShareIntentModule.kt` and `mobile/plugins/withMbotsAndroidConfig.js`.
3. **End-to-End Hardening Tests & Harness Revocation Hook:**
   - Added Rust unit test `b9_m09_disconnect_during_approval_and_upgrade_recovery` in `src-tauri/src/mobile_gateway.rs` verifying schema v24 → v28 preservation, zero duplicate approval/follow-up execution after disconnect, and clean desktop revocation.
   - Added live Rust ↔ TypeScript disconnect-during-approval duplicate-send rejection test in `mobile/src/net/gatewayClient.live.test.ts`.
   - Added `revoke_all` command to `run_mobile_gateway_test_harness()` so live Android emulator tests trigger genuine desktop-initiated revocation mid-session.
   - Hardened Windows `scripts/perf/run.mjs` temp-dir cleanup (`EBUSY` retry after `taskkill`) so full 50-bot cold-start benchmarking passes deterministically on Windows.

---

## 2. Full Verification Matrix (Zero Regressions)

| Suite | Result | Details |
|---|---|---|
| **Rust Clippy (`--locked --all-targets -D warnings`)** | **PASS** | `0` warnings, `0` new Rust crates |
| **Rust Unit & Integration (`cargo test --locked`)** | **PASS (`163/163`)** | Includes new `b9_m09_disconnect_during_approval_and_upgrade_recovery` + all `b9_m01`–`b9_m08`, `muse`, `crm`, `usage`, `browser`, `workload` suites |
| **Relay (`relay/`: `tsc` + Vitest)** | **PASS (`2/2`)** | `0` type errors; zero-knowledge E2EE room forwarding verified |
| **Mobile (`mobile/`: `tsc` + Vitest)** | **PASS (`7/7` files, `28/28`)** | `0` type errors; includes live Rust ↔ TS E2EE, disconnect-during-approval, Remote Browser `#11`, and 3-process Relay failover |
| **Desktop `lint`, `typecheck`, `build`** | **PASS** | `0` errors; `dist/assets/index-PyQPiqeh.js = 422.85 kB` (`120.56 kB` gzip) — **`0` startup JS bytes added** across M.01–M.09 |
| **Desktop Vitest (`npx vitest run --maxWorkers=1`)** | **PASS (`50/50` files, `208/208`)** | Full desktop regression clean |
| **Desktop Playwright `B9-M01` & `MU-05`** | **PASS (`15/15` + `6/6`)** | Phone Access & M Muse companion flows verified |
| **Desktop 50-Bot Cold-Start Perf (`scripts/perf/run.mjs`)** | **PASS (`944 ms` median)** | Budget `<= 2,000 ms` (`runs: 761, 810, 944, 1094, 1057 ms`); `mbots.exe` RSS `30.42 MB`; installer `4.20 MB` (`perf-results/win32.json`) |

---

## 3. Timed Charter "Away-from-Desk 5-Minute Walkthrough" (`MBots_Pixel_API35`, Android 15)

Executed live on `v1.0.0` (`versionCode: 9`) APK against the real compiled Rust `mobile_gateway_harness` + real standalone Node E2EE Relay (`relay/src/server.ts`) via T3 Code Device panel (`agent-device.cmd`):

| Step | Scenario Verified Live | Measured Time | Status |
|---|---|---:|---|
| **0. Cold Start** | App launch to `MainActivity` displayed | **`735 ms`** (budget `< 1,500 ms`) | **PASS** |
| **1. Pair + Area Switch** | Manual LAN E2EE pair (`ONLINE · LAN · 96MS`) + top-left `• M BOTS ⇄ M MUSE` separate area toggle | `38.0 s` | **PASS** |
| **2. Android Share (`#8`) + Chat** | External Android `ACTION_SEND` business brief → Bramble → live streamed E2EE reply | `20.4 s` | **PASS** |
| **3. Hire Bot + Apps (`#4`)** | Hired new bot **`Nova`** live → opened Connected Apps → granted `Nova Gmail Read` live | `42.9 s` | **PASS** |
| **4. Inbox + CRM (`#1`)** | Declined Telegram `messenger_high_risk` lock, approved Stripe action, approved version-pinned CRM follow-up (`DELIVERED`) | `44.4 s` | **PASS** |
| **5. Remote Browser (`#11`)** | Opened Bramble Remote Browser Live View → `Take Control` → viewport tap → `Release Control` | `43.0 s` | **PASS** |
| **6. Usage + Cellular Relay** | Verified Usage `$1.02` → dropped desktop LAN listener & port → automatic **`ONLINE · RELAY · 168MS`** failover (`< 2,000 ms` budget) | `29.7 s` (`168 ms` handshake) | **PASS** |
| **Core 5-Min Walkthrough Total (Steps 1–6)** | **All 6 Charter away-from-desk steps** | **`218.4 s` (`3m 38s` < `5m`)** | **PASS** |
| **7. Airplane Mode + Outbox** | Dropped all routes → cold-booted from SQLite cache → queued offline message to Bramble → restored Relay → FIFO outbox auto-flushed (`0` duplicates) | `73.6 s` | **PASS** |
| **8. Live Desktop Revocation** | Desktop triggered `revoke_all` → instant Keystore wipe + **`ACCESS REVOKED`** lockout screen | `3.9 s` | **PASS** |
| **9. Ceramic Light + `v1.0.0` + Logs** | Switched to Ceramic Light → verified `mbots-mobile-v1 · muse-v1 · v1.0.0` footer → `adb logcat` crash scan | `25.4 s` (`0` crashes) | **PASS** |

### Live Android 15 Captures (`docs/buckets/b9-m09/captures/`)
- [m09-01-home-dark.png](b9-m09/captures/m09-01-home-dark.png) — Graphite Dark M Bots Home (`ONLINE · LAN · 96MS`, `• M BOTS ⇄`, `CRM $63k`, `Usage $1.02`, `Apps 3 linked`, `# Executive Room`, Team roster)
- [m09-02-muse-area.png](b9-m09/captures/m09-02-muse-area.png) — Dedicated separate **`• M MUSE ⇄`** area (`2 NEEDS YOU`, Pinned Spaces, M Muse Chat)
- [m09-03-hire-and-apps.png](b9-m09/captures/m09-03-hire-and-apps.png) — Connected Apps matrix showing newly hired **`Nova`** granted `Gmail Read` live (desktop-only credentials boundary banner)
- [m09-04-inbox-crm-approved.png](b9-m09/captures/m09-04-inbox-crm-approved.png) — Mobile CRM Follow-ups showing `DELIVERED` version-pinned customer follow-up after live approval
- [m09-05-cellular-relay.png](b9-m09/captures/m09-05-cellular-relay.png) — Cellular failover **`ONLINE · RELAY · 168MS`** with 4-bot team (`Bramble`, `Penny`, `Mochi`, `Nova`) and Inbox badge updated `5 → 3`
- [m09-06-revoked-lockout.png](b9-m09/captures/m09-06-revoked-lockout.png) — Instant **`ACCESS REVOKED`** lockout screen triggered live from desktop
- [m09-07-settings-v1-light.png](b9-m09/captures/m09-07-settings-v1-light.png) — Ceramic Light Settings showing Zero-Cloud Alerts OFF by default, Security Boundary, and dynamic `mbots-mobile-v1 · muse-v1 · v1.0.0` footer

---

## 4. Final Release APK Artifacts (`v1.0.0`)

| Artifact | Target | Size | Budget | SHA-256 |
|---|---|---:|---:|---|
| `mobile/dist-apk/mbots-mobile-v1.0.0-arm64-v8a.apk` *(also `mbots-mobile-arm64-v8a.apk`)* | **Physical Android Phones (`arm64-v8a`)** | **`36.91 MB`** (`38,703,960 B`) | **`< 45 MB` (PASS — `8.09 MB` headroom)** | `7DA34E7A2D2849661A4EF292A4C230AC5A46944AF0961D4972ABFB3352EDDA14` |
| `mobile/dist-apk/mbots-mobile-x86_64.apk` | Android 15 Emulator (`x86_64`) | `38.57 MB` (`40,443,365 B`) | Emulator test build | `BE44DBCFA38EDEB5666777D15DB129A9E6C31D64663390371D1504B20DD8790E` |

---

## 5. Charter Decision-Drift Check (`D-M1` – `D-M7`)

- **D-M1 (Expo New Arch / Hermes / TS / Nothing OS):** **PASS** — clean `v1.0.0` release APK with zero warnings in app Kotlin code and both Graphite Dark & Ceramic Light themes verified.
- **D-M2 (Unified E2EE WebSocket + 4-Route Waterfall + Zero-Knowledge Relay):** **PASS** — `X25519` + `HKDF-SHA256` + `ChaCha20-HMAC-SHA256` verified end-to-end across LAN and standalone Relay (`168 ms` cellular failover, `0` plaintext bytes on Relay).
- **D-M3 (Full M Bots Control + Separate M Muse Area):** **PASS** — top-left `• M BOTS ⇄ M MUSE` area switcher, Team Chat, Channels, Hire Bot, Connected Apps (`#4`), Usage, CRM (`#1`), Unified Inbox (Stripe + Telegram `messenger_high_risk` + Briefing + Heartbeats), Zero-Cloud Alerts (`#6`), Voice (`#7`), Share (`#8`), and Remote Browser (`#11`).
- **D-M4 (Offline-First SQLite + Strictly Live Approvals):** **PASS** — cold-boot SQLite cache, FIFO outbox auto-flush with dedup, and `uncertain_approval` live-reconciliation guard.
- **D-M5 (Desktop-Only Secrets, No App Lock, Zero-Cloud Defaults):** **PASS** — AI logins, Connected App secrets, browser cookies, and messenger tokens stay strictly on desktop; Phone Access, Relay, Background Alerts Foreground Service, and FCM wake-ping all default OFF.
- **D-M6 (Native Android Voice & Pure-Rust CDP Screencast):** **PASS** — zero cloud voice keys, zero WebRTC/TURN servers.
- **D-M7 (Budgets & Zero Bloat):** **PASS** — `arm64` APK `36.91 MB` (`< 45 MB`), mobile cold start `735 ms` (`< 1,500 ms`), cellular Relay reconnect `168 ms` (`< 2,000 ms`), desktop 50-bot cold start `944 ms` (`<= 2,000 ms`), `0` new Rust crates, `0` new npm packages, `0` schema bump beyond v28, `0` desktop startup JS bytes added (`422.85 kB`).

---

## 6. Owner Sign-Off

- [x] **Owner Review & Final Sign-Off of Bucket M.09 (`v1.0.0`) & Bucket B9 Mobile Release** *(Approved 2026-12-25)*
