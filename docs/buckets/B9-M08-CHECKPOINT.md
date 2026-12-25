# Bucket M.08 Checkpoint — Share-to-M-Bots (`#8`) & Remote Browser Live View (`#11`)

- **Status:** Complete — **Awaiting Owner Review & Explicit Approval** before Bucket M.09 planning
- **Branch:** `b9-m08-share-remote-browser` (from approved M.07 `630cc63`, schema v28 — `0` schema bump, `0` new Rust crates, `0` new npm packages, `0` desktop startup JS bytes added)
- **Mobile Version:** `0.8.0` (Android `versionCode: 8`)
- **Plan:** [B9-M08-PLAN.md](B9-M08-PLAN.md)
- **Charter:** [B9-MOBILE-CHARTER.md](../B9-MOBILE-CHARTER.md)

---

## 1. What Was Built

### 1.1 Desktop Pure-Rust CDP Screencast & Mobile Remote Browser (`#11`)
- [cdp.rs](../../src-tauri/src/cdp.rs): Added dedicated `SUBSCRIBER_SCREENCAST` slot (`Page.screencastFrame`) with backpressure frame dropping so remote screencast coexists cleanly alongside request interception and Show Me recording.
- [browser.rs](../../src-tauri/src/browser.rs): Added pure-Rust CDP screencast streaming (`Page.startScreencast` JPEG quality 68 + `Page.screencastFrameAck` + initial `Page.captureScreenshot` frame) and owner interactive control primitives (`remote_nav_info`, `remote_tap`, `remote_scroll`, `remote_insert_text`, `remote_press_key`, `remote_navigate_url` validated via `validate_owner_start_url`, `remote_history` Back/Forward/Reload).
- [lib.rs](../../src-tauri/src/lib.rs) & [mobile_gateway.rs](../../src-tauri/src/mobile_gateway.rs):
  - Wired `BrowserManager` into `MobileGatewayRuntime` (`set_browser_manager`), added 6 encrypted `browser.*` RPCs (`browser.status`, `browser.open`, `browser.control`, `browser.input`, `browser.stop_stream`, `browser.close`) + live `browser.frame` / `browser.status` push events (`shared/mobile-protocol/index.ts`).
  - Enforces `full_control` scope (`read_only` denied with `scope_denied`), starts in **Watch Only** mode (`control_required` until explicit `Take Control`), never logs typed browser text to SQLite/activity logs, keeps browser cookies/profiles strictly on desktop, and automatically releases control & halts streaming on phone disconnect, revocation, or shutdown.
  - Added pure-Rust interactive PNG mock browser engine for `mobile_gateway_harness.exe` + unit test `b9_m08_remote_browser_screencast_control_scope_and_revoke_cleanup`.

### 1.2 Android Share-to-M-Bots (`#8`)
- [withMbotsAndroidConfig.js](../../mobile/plugins/withMbotsAndroidConfig.js) & Android native files (`AndroidManifest.xml`, `MainActivity.kt`, `MainApplication.kt`, `MbotsShareIntentModule.kt`):
  - Registered `ACTION_SEND` (`text/plain`, `image/*`, `application/pdf`, `*/*`) and `ACTION_SEND_MULTIPLE` (`image/*`, `*/*`) intent filters with `onNewIntent` forwarding and memory-safe attachment extraction (up to 3 files, `<= 1.5 MiB` each, `0` new npm packages).
- [shareIntent.ts](../../mobile/src/share/shareIntent.ts), [shareIntent.test.ts](../../mobile/src/share/shareIntent.test.ts), [share.tsx](../../mobile/app/share.tsx), [_layout.tsx](../../mobile/app/_layout.tsx):
  - Nothing OS **Share to M Bots** picker displaying shared subject/link/attachments, optional custom instruction, and 1-tap routing into **M Muse**, any **Group Channel**, or any **Bot** (delivering live over E2EE or queueing in FIFO outbox when offline per `D-M4`).

### 1.3 Mobile Remote Browser Live View (`#11`)
- [browser/[minionId].tsx](../../mobile/app/browser/[minionId].tsx), [chat/[minionId].tsx](../../mobile/app/chat/[minionId].tsx), [bot/[minionId].tsx](../../mobile/app/bot/[minionId].tsx), [gatewayClient.ts](../../mobile/src/net/gatewayClient.ts), [mobileStore.ts](../../mobile/src/store/mobileStore.ts):
  - 1-tap **`Browser`** (`Globe`) entry buttons in Bot Chat and Bot Profile headers.
  - Live streamed E2EE viewport canvas with normalized `(xNorm, yNorm)` tap targeting + crimson tap ripple, `WATCHING` / `IN CONTROL` crimson-dot status indicator, URL bar + Back/Forward/Reload, Scroll Up/Down, collapsible E2EE keyboard/text bar (`Enter`, `Backspace`, `Tab`, `Esc`), **`Take Control` / `Release Control`** toggle, and automatic stream teardown on exit.

---

## 2. Verification Results

| Gate | Result | Details |
| --- | --- | --- |
| Rust `cargo clippy --locked --all-targets -- -D warnings` | **PASS** | `0` warnings, `0` new crates (`Cargo.toml`/`Cargo.lock` untouched), schema v28 unchanged |
| Rust `cargo test --locked -- --test-threads=4` | **PASS** | `162/162` passed (`0` failed), incl. `b9_m08_remote_browser_screencast_control_scope_and_revoke_cleanup` |
| Mobile TypeScript + Vitest (incl. Live E2EE Remote Browser) | **PASS** | `tsc --noEmit` (`0` errors), `7/7` files (`28/28` tests), incl. `shareIntent.test.ts` + live `browser.open/control/tap/type/navigate/back/close` (`2.15 s`) & 3-process Relay failover (`1.40 s`) |
| Desktop `lint` + `typecheck` + `build` | **PASS** | `dist/assets/index-PyQPiqeh.js` = **`422.85 kB`** (`120,331 B` gzip) — **`0` startup JS bytes added** |
| Desktop Vitest + Playwright `B9-M01` & `MU-05` | **PASS** | Vitest `50/50` files (`208/208` tests); Playwright `B9-M01` `15/15` (`0` errors) & `MU-05` `6/6` |
| Live Android 15 Walkthrough (`MBots_Pixel_API35` / `agent-device`) | **PASS** | Cold start **`1,091 ms`** (`< 1,500 ms` budget), **`0` crashes**; Remote Browser Watch → `Take Control` → live canvas tap flipped `STATUS: PENDING` → `STATUS: CONFIRMED` (`QUOTE APPROVED`) → typed `Net-30 signed` → navigated to `https://stripe.com/billing` (`PAGE 2/2`) → Back → `Release Control` → Ceramic Light verified; external Android `ACTION_SEND` opened `Share to M Bots`, delivered into Bramble's chat, and received live streamed E2EE reply |
| Android `x86_64` Release APK | **PASS** | `38.57 MB` (`40,442,105 B`), SHA-256 `95C6031DEF1221E37D16B6FE29373E1078D0DCDFF10FBA401382B007D6C98C6E` |
| Android `arm64-v8a` Physical-Phone APK | **PASS** | **`36.91 MB`** (`38,702,700 B`, well under `< 45 MB` budget), SHA-256 `C4E7040ED268DA3E3EF90477D16099F9AE08C815873F0FB119C9020784D2A555` |

---

## 3. Charter & Decision-Drift Check (`D-M1`–`D-M7`)
- **D-M3 & D-M6:** Both **Share-to-M-Bots (`#8`)** and **pure-Rust CDP Remote Browser Live View (`#11`)** delivered cleanly with zero WebRTC/TURN servers and zero new native packages.
- **D-M4:** Share-to-M-Bots integrates seamlessly with the offline FIFO outbox; Remote Browser stays strictly live-only (`not_connected` guard offline).
- **D-M5:** Starts in Watch Only mode with explicit `Take Control`; `read_only` phones strictly blocked; cookies/logins stay on desktop; typed input never logged; instant cleanup on disconnect/revocation.
- **D-M7:** `arm64-v8a` APK `36.91 MB` (`< 45 MB`), cold start `1,091 ms` (`< 1.5 s`), `0` new Rust crates, `0` schema bump, `0` desktop startup JS bytes added.

---

## 4. Visual Captures (Android 15 — `MBots_Pixel_API35`)
- [m08-01-browser-watching.png](b9-m08/captures/m08-01-browser-watching.png) — Remote Browser Watch Only mode (`FRAME #1`)
- [m08-02-browser-in-control.png](b9-m08/captures/m08-02-browser-in-control.png) — Active `IN CONTROL` crimson-dot mode (`FRAME #2`)
- [m08-03-browser-interacted.png](b9-m08/captures/m08-03-browser-interacted.png) — After live canvas tap (`STATUS: CONFIRMED`, `QUOTE APPROVED`) + keyboard input (`NET-30 SIGNED`)
- [m08-04-browser-navigated.png](b9-m08/captures/m08-04-browser-navigated.png) — Live URL navigation (`https://stripe.com/billing`, `PAGE 2/2`, Back enabled)
- [m08-05-share-sheet-dark.png](b9-m08/captures/m08-05-share-sheet-dark.png) — Android `ACTION_SEND` Share-to-M-Bots destination picker
- [m08-06-share-delivered-chat.png](b9-m08/captures/m08-06-share-delivered-chat.png) — Shared link + instruction delivered into Bramble's Chat with live E2EE reply
- [m08-07-browser-light.png](b9-m08/captures/m08-07-browser-light.png) — Remote Browser Live View in Ceramic Light mode
