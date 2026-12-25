# Bucket M.08 Plan — Share-to-M-Bots (`#8`) & Remote Browser Live View (`#11`)

- **Status:** Approved by owner (2026-12-25)
- **Branch:** `b9-m08-share-remote-browser` (from approved M.07 `630cc63`, schema v28 — `0` schema bump, `0` new Rust crates, `0` new npm packages, `0` desktop startup JS bytes added)
- **Mobile Version:** `0.8.0` (Android `versionCode: 8`)
- **Charter:** [B9-MOBILE-CHARTER.md](../B9-MOBILE-CHARTER.md)

---

## 1. Confirmed Decisions
1. **Remote Browser Initial Mode (`D-M5` / `D-M6`):** Starts in **Watch Only** mode; owner deliberately taps **`Take Control`** before taps, scrolls, typing, or URL navigation are sent to desktop, and control auto-releases on exit, disconnect, or revocation.
2. **Offline Share-to-M-Bots (`D-M4`):** Android `ACTION_SEND` / `ACTION_SEND_MULTIPLE` payloads (links, text, up to 3 attachments <= 1.5 MB each) route through the existing FIFO offline outbox with `clientMessageId` dedup when offline and auto-deliver on reconnect.

## 2. Deliverables
- **Shared Contract (`shared/mobile-protocol/index.ts`):** 6 `browser.*` RPC methods (`browser.status`, `browser.open`, `browser.control`, `browser.input`, `browser.stop_stream`, `browser.close`), `browser.frame` & `browser.status` live push events, plus `MobileSharePayload`.
- **Desktop Pure-Rust CDP Screencast & Remote Control (`src-tauri/src/browser.rs`, `src-tauri/src/mobile_gateway.rs`, `src-tauri/src/lib.rs`):**
  - Pure-Rust `Page.startScreencast` + `Page.screencastFrameAck` JPEG streaming + `Input.dispatchMouseEvent` tap/scroll + `Input.insertText` + `Input.dispatchKeyEvent` + `Page.navigate` / history Back/Forward/Reload (`0` new Rust crates, `0` WebRTC/TURN servers).
  - Strict `full_control` scope check (`read_only` denied with `scope_denied`), desktop-only cookies/secrets, typed input never logged, auto-stop & control release on disconnect/revocation.
  - Built-in deterministic interactive remote browser in `mobile_gateway_harness.exe` & Rust unit test `b9_m08_remote_browser_screencast_control_scope_and_revoke_cleanup`.
- **Android Share-to-M-Bots (`#8`) (`mobile/plugins/withMbotsAndroidConfig.js`, `mobile/android/`, `mobile/src/share/`, `mobile/app/share.tsx`):**
  - Android `ACTION_SEND` & `ACTION_SEND_MULTIPLE` intent filters, `MbotsShareIntentModule.kt`, `MainActivity.kt` `onNewIntent` forwarding, and Nothing OS destination picker (`M Muse`, Group Channels, or Bots).
- **Mobile Remote Browser Live View (`#11`) (`mobile/app/browser/[minionId].tsx`, `mobile/app/bot/[minionId].tsx`, `mobile/app/chat/[minionId].tsx`):**
  - 1-tap `Browser` entry points, live streamed viewport canvas, tap/scroll/URL/Back/Reload, Watch vs In Control crimson-dot toggle, and collapsible mobile keyboard bar.
- **Verification Gates:** Rust `clippy` (`0` warnings) + `cargo test --locked` (incl. `b9_m08_*`), Mobile `tsc` + Vitest (share parser tests + live E2EE `browser.*` test), Desktop `lint`/`typecheck`/`build` (`0` startup JS bytes added) + Vitest (`50/50`) + Playwright `B9-M01` & `MU-05`, live Android 15 `ACTION_SEND` Share + Remote Browser walkthrough via T3 Code Device panel (`MBots_Pixel_API35`), and `x86_64` + `arm64-v8a` (`< 45 MB`) APKs.
