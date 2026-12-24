# Bucket M.04 Checkpoint — Briefing, Unified Approval Cards, Heartbeats, Zero-Cloud Alerts (`#6`) & M Bots / M Muse Top-Left Area Switcher

- **Status:** Awaiting Owner Review & Approval
- **Branch:** `b9-m04-briefing-approvals-alerts` (branched from approved `b9-m03-chat-channels-muse-voice` at `084e494`)
- **Charter:** [B9-MOBILE-CHARTER.md](../B9-MOBILE-CHARTER.md)
- **Approved Plan:** [B9-M04-PLAN.md](./B9-M04-PLAN.md)
- **Date:** 2026-12-24

---

## 1. What Was Built

### A. Desktop E2EE Gateway & Shared Wire Protocol (`0` new Rust crates, `0` schema bump, `0` desktop startup bytes)
1. **Shared Protocol ([shared/mobile-protocol/index.ts](../../shared/mobile-protocol/index.ts)):**
   - Added `INBOX_MOBILE_RPC_METHODS` (`briefing.get`, `briefing.acknowledge`, `approvals.list`, `approvals.decide`) and `INBOX_MOBILE_EVENTS` (`approval.requested`, `approval.resolved`, `briefing.updated`) plus full TypeScript wire models for `MobileActionApproval`, `MobileMessengerHighRiskApproval`, `MobileAutomationRun`, `MobileBriefingSnapshot`, `MobileMuseHeartbeat`, and `MobileMuseHeartbeatRun`.
2. **Rust Gateway & Live Desktop Hooks ([src-tauri/src/mobile_gateway.rs](../../src-tauri/src/mobile_gateway.rs), [src-tauri/src/lib.rs](../../src-tauri/src/lib.rs)):**
   - Wired `briefing.get` → `scheduler::build_morning_briefing`, `briefing.acknowledge` → `db.acknowledge_briefing_runs`, `approvals.list` → pending `action_approvals` (`status == "pending"`), pending M Muse proposals, and `highRiskMessengerLocks`, and `approvals.decide` → unified execution (`broker.decide` / `db.update_action_approval_status`, `muse::resolve_muse_proposal`, `muse_messengers::resolve_high_risk_approval_from_trusted_app` + real underlying target execution).
   - Connected desktop `on_approval`, `decide_action_approval`, and `on_automation_event` hooks to `mobile_arc.broadcast_event(...)` so paired phones receive encrypted real-time alerts (`approval.requested`, `approval.resolved`, `briefing.updated`).
   - Enforced `read_only` `scope_denied` on `briefing.acknowledge` and `approvals.decide` and verified zero desktop secret leakage.
   - Upgraded `run_mobile_gateway_test_harness()` with seeded pending Stripe `$2,400` approval, Telegram high-risk lock, Morning Briefing run, unread Heartbeat run, and live `push_approval` / `push_briefing` triggers.

### B. M Bots Mobile (`mobile/`, v0.4.0 / Android `versionCode: 4`)
1. **Top-Left `• M BOTS ⇄ M MUSE` Area Switcher ([mobile/app/(tabs)/index.tsx](../../mobile/app/(tabs)/index.tsx)):**
   - Implemented per owner's circled screenshot: tapping the top-left `• M BOTS ⇄` / `• M MUSE ⇄` pill button switches cleanly between **M Bots** (dedicated team + Group Channels + compact pending approval strip — without embedded M Muse clutter) and **M Muse** (dedicated M Muse assistant area with Pulse metrics, `Open M Muse Chat & Proposals`, pending jump card, and recent conversations). Persisted in SQLite `app_preferences` (defaults to `mbots`).
2. **New `INBOX` Primary Tab ([mobile/app/(tabs)/inbox.tsx](../../mobile/app/(tabs)/inbox.tsx), [_layout.tsx](../../mobile/app/(tabs)/_layout.tsx)):**
   - 4 primary tabs (`TEAM`/`M MUSE` · `INBOX` with live Nothing Red badge · `COMPUTERS` · `SETTINGS`).
   - Three Nothing OS segments:
     - **Needs You:** High-risk Telegram/WhatsApp confirmation cards (`HIGH-RISK · BLOCKED IN TELEGRAM`), Connected App Action Approvals (pixel bot avatar, app name, risk badge, full `summaryFields` table, optional decline note), and M Muse Proposals. Strictly live-only — disabled with explicit guard banner when offline or `read_only` (`D-M4`, `D-M5`).
     - **Briefing:** Greeting, 4-metric tiles (`DONE`, `WAITING`, `BACKUP`, `FAILED`), latest executive digest, recent automation runs, and `Mark All Read`.
     - **Heartbeats:** Unread proactive M Muse Heartbeat findings (`Mark Read`) + active monitor list.
3. **Zero-Cloud Alerts (`#6`, [alertsService.ts](../../mobile/src/notifications/alertsService.ts), [withMbotsAndroidConfig.js](../../mobile/plugins/withMbotsAndroidConfig.js), [settings.tsx](../../mobile/app/(tabs)/settings.tsx)):**
   - Wired `expo-notifications` (`POST_NOTIFICATIONS`) with 3 Android channels (`mbots_approvals`, `mbots_briefings`, `mbots_heartbeats`) firing directly from encrypted WebSocket push events — tapping routes directly into `/(tabs)/inbox`.
   - Added opt-in lightweight Android Foreground Service (`MbotsAlertService` + `MbotsForegroundAlertsModule`, `FOREGROUND_SERVICE_DATA_SYNC`, Android 14/15 compliant, **OFF by default** in `Settings → Zero-Cloud Alerts`) displaying a persistent live status notification without any cloud push accounts, plus a `Send Test Local Alert` control.
4. **Offline SQLite Cache & Markdown Polish ([offlineDb.ts](../../mobile/src/storage/offlineDb.ts), [RichText.tsx](../../mobile/src/components/RichText.tsx)):**
   - Additive WAL SQLite tables (`cached_approvals`, `cached_briefing`, `cached_heartbeats`) + lightweight inline bold (`**text**`) renderer in M Muse bubbles & approval summaries.

---

## 2. Verification Matrix

| Gate | Command / Harness | Result | Key Metrics |
| --- | --- | --- | --- |
| Rust clippy | `cargo clippy --locked --all-targets -- -D warnings` | **PASS** | `0` warnings, `0` new crates (`Cargo.toml` / `Cargo.lock` untouched) |
| Rust full tests | `cargo test --locked -- --test-threads=4` | **PASS** | **158 passed, 0 failed** (7 live external-CLI ignored); includes new `b9_m04_briefing_approvals_messenger_locks_heartbeats_and_scope_guard` |
| Desktop lint & tsc | `npm run lint && npm run typecheck` | **PASS** | `0` errors / `0` warnings |
| Desktop Vite build | `npm run build` | **PASS** | Entry chunk `index-BmeTwiK_.js`: `422.85 kB` / `120.57 kB` gzip (**0 bytes added**) |
| Desktop Vitest | `npx vitest run --maxWorkers=2` | **PASS** | **50/50** test files (**208/208** tests) |
| Playwright B9-M01 & MU-05 | `verify.mjs` | **PASS** | B9-M01 **15/15**, MU-05 **6/6** |
| Mobile TypeScript | `cd mobile && npm run typecheck` | **PASS** | `0` errors |
| Mobile Vitest (unit + live Rust↔TS E2EE) | `cd mobile && npm test` | **PASS** | **18/18** tests across 5 files (alerts formatter, mentions, SQLite cache, E2EE vectors, live Rust↔TS M.04 `briefing.*`/`approvals.*`/`heartbeats.*`/`approval.requested` push) |
| Android 15 Emulator Live Walkthrough | `scratch/test-emulator-m04.mjs` on `MBots_Pixel_API35` (`emulator-5554`) | **PASS** | **10/10** flows verified, **`0` logcat crashes**, online cold launch **`726 ms`–`1,440 ms`**, offline SQLite cold launch **`345 ms`** (`< 1,500 ms` budget), `dumpsys notification` confirmed BOTH live E2EE push (`Approval needed · Bramble (Gmail)`) AND opt-in `MbotsAlertService` foreground notification (`hasFgNotif: true, hasPushNotif: true`) |
| Android Release APKs | `mobile/scripts/build-android-apk.ps1` (`--max-workers=2`) | **PASS** | `arm64-v8a`: **`36.67 MB`** (`< 45 MB` budget); `x86_64`: **`38.33 MB`** |

### Release APK Artifacts
- **Physical Android Phone (`arm64-v8a`):** `mobile/dist-apk/mbots-mobile-arm64-v8a.apk`
  - Size: **`36.67 MB`** (`38,452,728 bytes` — `8.33 MB` under `< 45 MB` charter budget)
  - SHA-256: `24ED801E6604E102081D59E1A5369D61224B3C217473EAE9B59D1ABF3B073651`
- **Android 15 Emulator (`x86_64`):** `mobile/dist-apk/mbots-mobile-x86_64.apk`
  - Size: **`38.33 MB`** (`40,192,133 bytes`)
  - SHA-256: `4828C1401405EA136DC8417EEEEF24A736500F595C5642B2D7D132E6B9B49AB0`

---

## 3. Charter & Decision-Drift Audit (`D-M1`–`D-M7`)

| Decision | Status | Evidence |
| --- | --- | --- |
| **D-M1** — Expo React Native + Nothing OS Dark/Light + pixel avatars | **Aligned** | Dark & Ceramic Light verified on Android 15 for M Bots, M Muse, Inbox, and Settings |
| **D-M2** — Direct E2EE (`mbots-mobile-v1`, X25519 + ChaCha20-HMAC-SHA256) | **Aligned** | All `briefing.*`, `approvals.*`, `muse.heartbeats.*`, and push alerts flow strictly over E2EE binary frames |
| **D-M3** — Full M Bots business control primary + separate M Muse area (owner refinement) | **Aligned** | Top-left `• M BOTS ⇄ M MUSE` switcher cleanly separates both areas while defaulting to `M BOTS` |
| **D-M4** — Offline SQLite cache, approvals NEVER queued offline | **Aligned** | Verified offline Inbox renders cached approvals read-only with disabled buttons & explicit notice |
| **D-M5** — Zero-cloud alerts first, opt-in Foreground Service, desktop-only secrets | **Aligned** | Real Android notifications & `MbotsAlertService` verified via `dumpsys notification`; Foreground Service defaults OFF; zero canary secrets leaked |
| **D-M6** — Voice & Remote Browser plan preserved | **Aligned** | Zero regressions to M.03 Voice Dictation |
| **D-M7** — Monorepo `mobile/`, budgets (`< 45 MB`, `< 1.5 s` cold start) | **Aligned** | `36.67 MB` arm64 APK, `345 ms` offline cold launch, `0` new Rust crates, `0` schema bump (v28) |

---

## 4. Honest Disclosures / Notes
1. **Android background Doze longevity:** `MbotsAlertService` (`FOREGROUND_SERVICE_DATA_SYNC`) keeps the ongoing notification and process alive on Android 14/15; heavy OEM battery savers on some phones may still require setting M Bots battery usage to "Unrestricted" for multi-hour idle background links. Optional encrypted FCM wake-ping arrives in Bucket M.07 alongside `relay/`.
2. **M Muse Pulse counter vs `action_approvals` status:** On `10-mmuse-area-light.png` (captured right after force-stop offline), `musePulse.pendingApprovalsCount` still showed `2` from the earlier pre-decision snapshot while the live Inbox badge correctly showed `1` (the newly pushed Gmail approval). On next live sync, both counters match cleanly.

---

## 5. Checkpoint Sign-Off
- [ ] **Owner approved Bucket M.04** — proceed to present the plan for **Bucket M.05 (Hire / Create Bots, Bot Management, M Muse Pinned Spaces & Connected Apps `#4`)**.
