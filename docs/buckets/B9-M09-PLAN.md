# Bucket M.09 Plan — Full Mobile Acceptance, Hardening & Release APK (`v1.0.0`)

- **Status:** Approved by owner (2026-12-25)
- **Branch:** `b9-m09-acceptance-release-apk` (from approved M.08 `e348f30`, schema v28 — `0` schema bump, `0` new Rust crates, `0` new npm packages, `0` desktop startup JS bytes added)
- **Mobile Release Version:** `1.0.0` (Android `versionCode: 9`)
- **Charter:** [B9-MOBILE-CHARTER.md](../B9-MOBILE-CHARTER.md)

---

## 1. Confirmed Decisions
1. **Release Version:** Ship final Bucket M.09 release APK as **`v1.0.0`** (`versionCode: 9`).
2. **Release Signing:** Sideloadable release-mode `arm64-v8a` APK signed with deterministic local keystore for physical Android verification, with custom/Play Store keystore signing instructions documented in [B9-MOBILE-RELEASE-READINESS.md](../B9-MOBILE-RELEASE-READINESS.md).

## 2. Deliverables
- **Hardening & Polish:**
  - Disconnect-during-approval recovery (`uncertain_approval` guard + automatic desktop truth reconciliation, never queued or auto-retried) in `mobileStore.ts`.
  - Dynamic release version footer (`v1.0.0`) in `settings.tsx` and clean zero-warning Kotlin `MbotsShareIntentModule.kt` / `withMbotsAndroidConfig.js`.
  - Rust unit test `b9_m09_disconnect_during_approval_and_upgrade_recovery` (schema v24 → v28 preservation + zero duplicate approval/follow-up execution) and live TS↔Rust disconnect-during-approval test.
- **Full Regression & Performance Gates:**
  - `relay/` typecheck + Vitest (`2/2`), Rust `clippy` (`0` warnings) + full `cargo test --locked`, Mobile `tsc` + Vitest, Desktop `lint` + `typecheck` + `build` (`0` startup JS bytes added) + Vitest (`50/50`) + Playwright `B9-M01` (`15/15`) + `MU-05` (`6/6`), and desktop 50-bot cold-start perf check (`<= 2,000 ms`).
- **Timed Charter 5-Minute Away-from-Desk Walkthrough (`MBots_Pixel_API35` via T3 Device Panel):**
  - End-to-end timed run on final `v1.0.0` APK covering LAN pairing, `M BOTS ⇄ M MUSE`, Android `ACTION_SEND` Share + live streaming reply, Hire Bot + Connected Apps permission, Inbox Approvals (Stripe + Telegram high-risk + CRM follow-up), Remote Browser Live View (`Take Control` → tap/type/nav → `Release Control`), Usage, Cellular E2EE Relay failover (`< 2 s`), Airplane Mode cached reading + FIFO outbox flush, live Desktop Revocation lockout, Graphite Dark & Ceramic Light, cold start `< 1.5 s`, and `0` crashes.
- **Final Release APKs & Reports:**
  - Physical phone `arm64-v8a` APK (`< 45 MB` budget) + SHA-256 (`mbots-mobile-arm64-v8a.apk` & `mbots-mobile-v1.0.0-arm64-v8a.apk`).
  - [B9-M09-CHECKPOINT.md](B9-M09-CHECKPOINT.md) and [B9-MOBILE-RELEASE-READINESS.md](../B9-MOBILE-RELEASE-READINESS.md).
