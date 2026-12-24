# Bucket B9 & M Bots Mobile — Charter (Approved 2026-12-22; Updated 2026-12-24)

- **Original Base Branch:** `b-v2-20-release-acceptance` (`d7e3645`, Section B M Bots 2.0 approved 22 December 2026)
- **Active M.02+ Base Branch:** `mu-05-mobile-companion-api` (`c6381fd`, schema v28 — includes approved B9 M.01 `1d9da75` + M Muse `MU.01`–`MU.05`)
- **Active Track Branch Prefix:** `b9-m01-*` through `b9-m09-*`
- **Owner Approvals:** Checkpoint 0 approved 22 Dec 2026 · Bucket M.01 approved 24 Dec 2026 · M Muse Bot Section addendum & Bucket M.02 Plan approved 24 Dec 2026

---

## 1. Goal
Build **M Bots Mobile** (Android first, iOS-ready) and desktop **Phone Access** so a business owner can step away from their desk and reliably **run, supervise, and grow their AI minion team from their phone** — chatting and dictating to bots, approving real actions and briefings, tracking **Usage**, **hiring/creating new bots**, managing **CRM** and **Connected Apps**, sharing content directly from Android apps, and taking over a minion's **Remote Browser** over any network (**LAN Wi-Fi, Tailscale, Cloudflare Tunnel, or self-hostable zero-knowledge E2EE Relay**).

## 2. The Core Decision This Project Drives
> **Can a business owner step away from their laptop and genuinely run and grow their AI minion team from their phone — reliably, securely, and without friction — as their daily mobile command center?**

Every bucket is checked against this test before we move on. If a feature does not strengthen away-from-desk control, speed, or trust, it waits.

## 3. Target Verification Walkthrough ("Away-from-Desk 5-Minute Test")
On a real Android phone paired to M Bots Desktop:
1. Scan the desktop QR code → see paired computer(s) and live Nothing OS team appear.
2. Dictate a message to a minion (and share a link/image from Chrome via Android Share) → watch live streaming replies & pixel avatar expressions.
3. Hire a new bot from the phone and adjust its Connected App permission (`Off / Read only / Can act`).
4. Receive an alert for a sensitive CRM follow-up / action → inspect recipient, draft, and source version → Approve once.
5. Open a minion's **Remote Browser Live View** → take control, tap/type, release control.
6. Check **Usage** (cost, tokens, quotas by bot/model/account/computer), switch to cellular via the **E2EE Relay**, test **Airplane Mode** cached reading & queued send, and verify instant device **Revocation**.

---

## 4. Reference Architecture Grounding (Pre-Code Static Inspection)
Before planning, two shipped reference mobile APKs were inspected statically with REA (`rea-agents@6.0.0`) plus static Android SDK (`aapt2`) and Hermes bytecode (HBC v99) analysis (no execution):
- **`OpenBot.apk`** (`run.openbot.mobile` v1.4.18, SHA-256 `4ED69AF35171B94A40B3044D5C770DF6AC0637538F31480E86F4596810D89114`, REA Evidence `ev_acc755f688d135d51885b1d1af6168e0bffe36ca81cc3d31bed72ac3936c342f`)
- **`T3 Code.apk`** (`com.t3tools.t3code` v2.6.2, REA Evidence `ev_29deb779b55211c8c983a78c94d758b3cef7abcd25e5045545aee8d7c6be6393`)

**Key architectural lessons adopted for M Bots Mobile:**
- **Expo + React Native (New Arch, Hermes, TypeScript, Tailwind/Uniwind, Expo Router)** — proven foundation in both reference apps for native feel, Android/iOS portability, camera QR scanning, Keystore storage, notifications, and native share/speech plugins.
- **Offline-first `expo-sqlite` (WAL mode) + outbound queue** — proven in T3 Code so mobile launches instantly even when desktop is asleep or phone is offline.
- **QR/code pairing + fingerprint verification + unified WebSocket/HTTP transport** — both apps use HTTP(S)/WebSocket (never raw custom TCP sockets on mobile) so LAN, Tailscale, Cloudflare Tunnel, and Relay share one clean wire protocol.
- **Pure-Rust CDP screencast over E2EE WebSocket** — reuses M Bots' existing `src-tauri/src/cdp.rs` engine to deliver OpenBot-style remote browser viewing & takeover without heavy WebRTC/TURN server infrastructure.

---

## 5. Locked Decisions (`D-M1` – `D-M7`)

| ID | Area | Locked Decision |
|---|---|---|
| **D-M1** | **Mobile Foundation & Platform** | **Expo / React Native** (New Architecture, Hermes, TypeScript, Tailwind/Uniwind, Expo Router, `expo-sqlite`, `expo-secure-store`), **Android first (iOS-ready)**. |
| **D-M2** | **Connectivity & Relay** | Unified E2EE WebSocket + HTTP mobile bridge on M Bots desktop reusing M Bots' device identity & RFC-verified `X25519` + `ChaCha20-HMAC-SHA256` crypto (`lan_crypto.rs`). Supports **LAN Wi-Fi, Tailscale, Cloudflare Tunnel** (zero cloud required) **+ Zero-Knowledge Self-Hostable E2EE Relay** (`relay/`), with QR/code pairing, host fingerprint verification, and automatic 4-route waterfall. |
| **D-M3** | **Feature Scope (In vs Out)** | **In (Primary — Full M Bots Business Control):** Pairing & multi-computer, Team Chat + Channels, Briefing + Approval Cards, Hire/Create Bots, Usage, **#1 CRM**, **#4 Connected Apps**, **#6 Approval & Briefing Alerts (incl. Live Updates)**, **#7 Voice Dictation**, **#8 Share-to-M-Bots**, **#11 Remote Browser Live View**.<br>**In (Addendum — M Muse Bot Section, approved 2026-12-24):** Dedicated **M Muse** bot section inside M Bots Mobile consuming desktop's `muse-v1` E2EE API (M Muse Chat + Live Task/Proposal Cards in M.03, unified Telegram/WhatsApp `messenger_high_risk` confirmation & Heartbeat alerts in M.04, Pinned Spaces in M.05).<br>**Explicitly deferred:** Full Calendar/Automations view, full Library browser, Team Architect, Home Screen Widgets, in-app Biometric/PIN App Lock. |
| **D-M4** | **Offline & Multi-Computer** | **Offline-first `expo-sqlite` cache** (WAL mode) for instant startup, offline reading, and queued outbound messages (auto-send on reconnect; approvals always live-verified). **Multi-computer pairing** on one phone, defaulting to the Home computer. |
| **D-M5** | **Security & Alert Delivery** | **Desktop-only secrets boundary:** AI provider logins, Connected App OAuth/tokens, and browser cookies/profiles never leave the desktop host. Full verification card + Approve/Decline (no redundant in-app PIN/biometric lock). **Zero-cloud alerts first** (live WS + Android Live Updates + opt-in lightweight Foreground Service) with an optional encrypted FCM wake-ping hook in `relay/`. |
| **D-M6** | **Remote Browser & Voice** | **Remote Browser (`#11`):** Pure-Rust CDP screencast frames + Take/Release Control, tap/scroll/URL/keyboard bar over our E2EE WebSocket (zero WebRTC/TURN servers). **Voice (`#7`):** Android native speech recognition (`expo-speech-recognition`), zero API keys/cost. |
| **D-M7** | **Design, Budgets & Layout** | **Nothing OS** light/dark monochrome + red emphasis + Colour/Mono live pixel minion avatars. Budgets: **arm64 APK < 45 MB**, **cold start < 1.5 s**, **reconnect < 2 s**, **desktop 50-bot cold start <= 2 s** (Phone Access OFF by default at startup). **Monorepo** (`src-tauri/`, `src/`, `mobile/`, `relay/`, `shared/mobile-protocol/`) on feature branches from `mu-05-mobile-companion-api` (schema v28), verified on a **physical Android phone**. |

---

## 6. Agile Bucket Roadmap (`M.01` – `M.09`)

Each bucket follows the strict cycle: **Bucket Plan → Owner Approval → Build & Verify → Checkpoint Review & Decision-Drift Check → Next Bucket.** A roadmap approval alone never starts implementation.

| Bucket | Title | Owner Checkpoint Deliverable |
|---|---|---|
| **M.01** | **Desktop Mobile Bridge, Pairing & Phone Access UI** | *(Approved 2026-12-24)* Desktop `Settings → Phone Access` with live QR + pairing code, paired-phones list & instant Revoke; Rust E2EE WebSocket + HTTP gateway (`mobile_gateway.rs`, OFF by default); `shared/mobile-protocol/` contract; live E2EE handshake & revocation tests; schema 24 → 25 upgrade/rollback; desktop 50-bot perf unchanged (`<= 2 s`). |
| **M.02** | **Expo Mobile Shell, Nothing OS Theme, QR Pairing & Offline Store** | First installable arm64 Android `.apk` on physical phone (monorepo `mobile/`): Nothing OS light/dark design system + Colour/Mono pixel avatars, `expo-camera` QR scanner + manual code entry, `expo-sqlite` offline cache + Keystore credentials, multi-computer list, live LAN/Tailscale/Cloudflare connection status, pinned **M Muse** read-only pulse card, offline reopen `< 1.5 s`, plus 2 targeted desktop Rust safety fixes (E2EE broadcast lock ordering & `messenger_high_risk` approval execution). |
| **M.03** | **Team Chat, Group Channels, M Muse Bot Chat, Offline Outbox & Voice Dictation (`#7`)** | Pinned minions with live expressions, streaming 1-on-1 chat & threads, group Channels with stacked avatars & `@mention` handoffs, dedicated **M Muse Bot Chat + Live Task/Proposal Cards** (`muse-v1`), attachments, offline queued outbox that flushes without duplicates on reconnect, native Android Voice Dictation (`#7`). |
| **M.04** | **Briefing, Unified Approval Cards, Heartbeats & Zero-Cloud Alerts (`#6`)** | Mobile Briefing & "Needs You" inbox, full Approval Cards (Connected App actions + M Muse proposals + **Telegram/WhatsApp `messenger_high_risk` mobile confirmation**), proactive **M Muse Heartbeat Alerts**, Android local notifications + Live Update ongoing notification, opt-in lightweight Foreground Service for background alerts without cloud accounts. |
| **M.05** | **Hire / Create Bots, Bot Management, M Muse Spaces & Connected Apps (`#4`)** | Create/hire new bots from phone (role library + custom role, avatar, model/Auto, computer assignment, instructions), edit bot instructions/memory/run-log, **M Muse Pinned Spaces** (live declarative trackers & interactive checklists), Connected Apps (`#4`) health + per-minion `Off / Read only / Can act` switches (secrets stay strictly on desktop). |
| **M.06** | **Usage Dashboard & Mobile CRM (`#1`)** | Usage dashboard (measured tokens, estimated vs reported cost, subscription quotas & shared-quota collapse, bot/model/account/computer breakdown, budget alerts) + Mobile CRM (`#1`: leads, deals pipeline, contacts/history, bot assignment, inspect/reject/revise/approve customer follow-ups). |
| **M.07** | **Zero-Knowledge E2EE Relay (`relay/`) & 4-Route Waterfall** | Lightweight self-hostable E2EE Relay (`relay/`, Cloudflare Worker + standalone server modes) forwarding only encrypted frames, optional encrypted FCM wake-ping hook (disabled by default), Relay URL settings on desktop & phone, and automatic 4-route failover/upgrade (**LAN → Tailscale → Cloudflare → Relay**) tested live on cellular. |
| **M.08** | **Share-to-M-Bots (`#8`) & Remote Browser Live View (`#11`)** | Android `ACTION_SEND` / `ACTION_SEND_MULTIPLE` Share-to-M-Bots (`#8`) into any bot, channel, or M Muse + Desktop pure-Rust CDP screencast & Mobile Remote Browser Live View (`#11`) with Take/Release Control, tap/scroll, URL bar, Back/Reload, and mobile input bar. |
| **M.09** | **Full Mobile Acceptance, Hardening & Release APK** | Timed 5-Minute Away-from-Desk Walkthrough on physical Android phone (dark/light, Full M Bots + M Muse + high-risk Messenger approval escalation, cellular Relay, Airplane Mode, disconnect-during-approval recovery, instant revocation), desktop upgrade/rollback & 50-bot perf verification, and final arm64 `.apk` meeting all budgets (`< 45 MB`, `< 1.5 s` cold start, `< 2 s` reconnect). |
