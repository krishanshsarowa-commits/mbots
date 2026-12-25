# M Bots Mobile (`v1.0.0`) & Desktop Phone Access (Bucket B9) — Release Readiness Report

- **Release Date:** 2026-12-25
- **Mobile Release:** `com.mbots.mobile` **`v1.0.0`** (Android `versionCode: 9`, protocol `mbots-mobile-v1` + `muse-v1`)
- **Final Track Branch:** `b9-m09-acceptance-release-apk` (DB schema v28, built on approved Section B + M Muse `MU.01`–`MU.05`)
- **Charter Reference:** [B9-MOBILE-CHARTER.md](B9-MOBILE-CHARTER.md)

---

## 1. Charter Core-Decision Verdict

> *"Can a business owner step away from their laptop and genuinely run and grow their AI minion team from their phone — reliably, securely, and without friction — as their daily mobile command center?"*

**Verdict: YES — READY FOR DAILY PHYSICAL ANDROID USE.**

Across all 9 agile buckets (`M.01`–`M.09`), every Charter capability, security invariant, and performance budget has been implemented, regression-tested across Rust, Relay, Mobile, and Desktop, and proven end-to-end in a timed live Android 15 walkthrough (`3 min 38 sec` for all 6 away-from-desk steps, `735 ms` cold start, `168 ms` cellular E2EE Relay failover, `36.91 MB` `arm64-v8a` APK, `0` crashes).

---

## 2. Complete Bucket Ledger (`M.01` – `M.09`)

| Bucket | Commit | Scope Delivered | Owner Status |
|---|---|---|---|
| **M.01** | `1d9da75` | Desktop Rust E2EE WebSocket + HTTP gateway (`mobile_gateway.rs`, OFF by default), `shared/mobile-protocol/`, lazy `PhoneAccessView.tsx`, live QR + pairing code + revocation | Approved |
| **M.02** | `35fb542`, `b2ddd29` | Expo New Arch + Hermes mobile shell (`mobile/`), byte-exact X25519 + HKDF-SHA256 + ChaCha20-HMAC-SHA256 crypto, `expo-sqlite` WAL + Android Keystore `tokenVault`, Nothing OS Dark/Light + 12 pixel sprites, QR/manual pairing | Approved |
| **M.03** | `084e494` | 1-on-1 streaming Team Chat, Group Channels (`@mention` handoffs), M Muse Bot Chat + Live Proposal cards, FIFO offline outbox with `clientMessageId` dedup, native Android Voice Dictation (`#7`) | Approved |
| **M.04** | `101f20a` | Top-left `• M BOTS ⇄ M MUSE` area switcher, Unified Inbox (`Needs You`, `Briefing`, `Heartbeats`), Telegram/WhatsApp `messenger_high_risk` locks, Zero-Cloud Alerts (`#6`, `expo-notifications`, opt-in `MbotsAlertService`) | Approved |
| **M.05** | `c365d7a` | Hire/Create Bots (roles + custom role, avatar, instructions, computer assignment), Bot Profile/Instructions/Memory/Run Log, Connected Apps (`#4`) permission matrix, M Muse Pinned Spaces & checklists | Approved |
| **M.06** | `68061fe` | Usage Dashboard (`24H/7D/30D/90D`, cost, tokens, `SHARED · N` quota collapse, budget alerts) + Mobile CRM (`#1`: pipeline, deals, contacts, notes, version-pinned follow-up approvals) | Approved |
| **M.07** | `630cc63` | Self-hostable zero-knowledge E2EE Relay (`relay/`: standalone Node + Dockerfile + Cloudflare Worker), desktop Rust outbound Relay tunnel (`0` new crates), automatic 4-route waterfall (`LAN → Tailscale → Cloudflare → Relay`) | Approved |
| **M.08** | `e348f30` | Android `ACTION_SEND` / `ACTION_SEND_MULTIPLE` Share-to-M-Bots (`#8`) + Pure-Rust CDP Screencast & Remote Browser Live View (`#11`, Take/Release Control, tap/scroll/type/key/URL/nav) | Approved |
| **M.09** | *(this branch)* | Disconnect-during-approval recovery guard, dynamic `v1.0.0` release polish, zero-warning Kotlin module, desktop 50-bot cold-start verification (`944 ms`), timed 5-minute Android 15 walkthrough, final `v1.0.0` `arm64-v8a` APK (`36.91 MB`) | Pending final sign-off |

---

## 3. Final Budget & Regression Scorecard

| Budget / Gate | Target | Measured (`v1.0.0`) | Verdict |
|---|---:|---:|---|
| Physical Phone `arm64-v8a` APK Size | `< 45.00 MB` | **`36.91 MB`** (`38,703,960 B`) | **PASS** |
| Mobile Cold Start (`MainActivity`) | `< 1,500 ms` | **`735 ms`** | **PASS** |
| Cellular E2EE Relay Reconnect | `< 2,000 ms` | **`168 ms`** | **PASS** |
| Charter 5-Minute Away-from-Desk Walkthrough | `<= 300 s` | **`218.4 s`** (`3m 38s`) | **PASS** |
| Mobile Runtime Crashes (full session `logcat`) | `0` | **`0`** | **PASS** |
| Desktop 50-Bot Cold Start (Windows release, Phone Access OFF) | `<= 2,000 ms` | **`944 ms`** median (`perf-results/win32.json`) | **PASS** |
| Desktop Startup JS Overhead (M.01–M.09) | `0 B` added | **`0 B`** (`index-PyQPiqeh.js = 422.85 kB`) | **PASS** |
| New Rust Crates / New npm Packages (M.09) | `0` / `0` | **`0` / `0`** | **PASS** |
| Rust `clippy` + `cargo test --locked` | `0` warn, all pass | **`0` warnings · `163/163` PASS** | **PASS** |
| Relay (`tsc` + Vitest) | all pass | **`0` errors · `2/2` PASS** | **PASS** |
| Mobile (`tsc` + Vitest, incl. live Rust interop) | all pass | **`0` errors · `28/28` PASS** | **PASS** |
| Desktop (`lint`, `typecheck`, `vitest`, Playwright) | all pass | **`50/50` (`208/208`) · `B9-M01 15/15` · `MU-05 6/6`** | **PASS** |

---

## 4. Security & Privacy Boundaries Verified

1. **End-to-End Encryption (`mbots-mobile-v1`):** Ephemeral `X25519` ECDH + `HKDF-SHA256` + `ChaCha20-HMAC-SHA256` with strict monotonic sequence numbers, pinned host fingerprint confirmation during pairing, and Keystore-only device session tokens (`expo-secure-store`, never stored in SQLite).
2. **Zero-Knowledge Relay (`relay/`):** Relay servers (Node/Docker or Cloudflare Worker) forward opaque encrypted frames only; automated interop tests verify pairing codes, device tokens, prompts, CRM records, and canary secrets never appear in plaintext on the Relay.
3. **Desktop-Only Secrets Boundary:** AI provider logins, Connected App OAuth/Composio/MCP `config_json` secrets, browser cookies/profiles, and Telegram/WhatsApp/voice tokens never leave the desktop host.
4. **Live-Only Side-Effecting Actions:** Approvals, M Muse proposals, bot hires, app permission changes, CRM writes, and version-pinned customer follow-ups are never queued offline and never auto-retried after a mid-flight disconnect (`uncertain_approval` triggers desktop truth reconciliation).
5. **Opt-In Defaults:** Desktop Phone Access, self-hosted E2EE Relay, Android Background Alerts Foreground Service, and optional Relay FCM wake-ping hook all default **OFF**.
6. **Instant Desktop Revocation:** Revoking a paired phone on desktop immediately terminates active direct or relayed sessions, invalidates its token hash in SQLite, wipes the phone's Keystore credential, and locks the mobile UI to `ACCESS REVOKED`.

---

## 5. Installing on Your Physical Android Phone (`arm64-v8a`)

### Option A — Sideload via USB (`adb`)
1. Connect your Android phone with **USB Debugging** enabled.
2. Verify device visibility and install the release APK:
   ```powershell
   adb devices
   adb install -r "C:\AI database\Mbot\mobile\dist-apk\mbots-mobile-v1.0.0-arm64-v8a.apk"
   ```
3. Verify checksum if transferring over file share / Drive / USB storage:
   - File: `mobile/dist-apk/mbots-mobile-v1.0.0-arm64-v8a.apk` (`36.91 MB`)
   - SHA-256: `7DA34E7A2D2849661A4EF292A4C230AC5A46944AF0961D4972ABFB3352EDDA14`

### Option B — Direct On-Device Sideload
1. Copy `mbots-mobile-v1.0.0-arm64-v8a.apk` to your Android phone's Downloads folder.
2. Tap the `.apk` file in Android Files and allow **"Install unknown apps"** for your file manager if prompted.
3. Open **M Bots Desktop → Settings → Phone Access**, enable Phone Access, and scan the QR code from **M Bots Mobile** (or enter the 8-character pairing code manually).

### Optional: Self-Hosting Your E2EE Relay for Cellular Access
- **Docker / VPS:** See [relay/Dockerfile](../relay/Dockerfile) and `relay/src/server.ts` (`PORT=8787 node ...` behind HTTPS/WSS reverse proxy).
- **Cloudflare Workers:** Deploy [relay/src/worker.ts](../relay/src/worker.ts) using [relay/wrangler.toml](../relay/wrangler.toml) (`cd relay && npx wrangler deploy`).
- Paste your `https://...` or `wss://...` Relay URL into **M Bots Desktop → Settings → Phone Access → E2EE Relay**; paired phones automatically discover the Relay route and failover seamlessly whenever you leave Wi-Fi.

---

## 6. Custom Release Keystore / Google Play Signing Guide

The verification APK (`mbots-mobile-v1.0.0-arm64-v8a.apk`) is built in Android `release` mode (Hermes bytecode + R8 minification + resource shrinking) and signed with the deterministic local keystore for instant sideload testing. Before distributing publicly or uploading to Google Play Console, sign with your private release keystore:

1. **Generate a private release keystore** (keep outside git — never commit `.keystore` or passwords):
   ```powershell
   keytool -genkeypair -v -storetype PKCS12 -keystore "$env:USERPROFILE\.mbots-secrets\mbots-upload.keystore" `
     -alias mbots-upload -keyalg RSA -keysize 2048 -validity 10000
   ```
2. **Configure `signingConfigs.release` in `mobile/android/app/build.gradle`** using environment variables or `~/.gradle/gradle.properties` (never hardcode secrets in repo files):
   ```gradle
   signingConfigs {
       release {
           storeFile file(System.getenv("MBOTS_KEYSTORE_PATH") ?: "debug.keystore")
           storePassword System.getenv("MBOTS_KEYSTORE_PASSWORD") ?: "android"
           keyAlias System.getenv("MBOTS_KEY_ALIAS") ?: "androiddebugkey"
           keyPassword System.getenv("MBOTS_KEY_PASSWORD") ?: "android"
       }
   }
   ```
   Set `buildTypes.release.signingConfig = signingConfigs.release`.
3. **Build a signed Play Store App Bundle (`.aab`) or production `.apk`:**
   ```powershell
   Push-Location "C:\AI database\Mbot\mobile\android"
   .\gradlew.bat bundleRelease --no-daemon -PreactNativeArchitectures=arm64-v8a
   # Output: mobile/android/app/build/outputs/bundle/release/app-release.aab
   Pop-Location
   ```
   For direct APK distribution outside Play Store, run `.\gradlew.bat assembleRelease --no-daemon -PreactNativeArchitectures=arm64-v8a` with the same `MBOTS_KEYSTORE_*` environment variables.
