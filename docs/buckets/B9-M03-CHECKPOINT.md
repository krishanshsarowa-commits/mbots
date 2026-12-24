# Bucket M.03 Checkpoint — Team Chat, Group Channels, M Muse Bot Chat, Offline Outbox & Voice Dictation (`#7`)

- **Status:** Awaiting Owner Review & Approval
- **Branch:** `b9-m03-chat-channels-muse-voice` (branched from approved `b9-m02-mobile-shell` at `b2ddd29`)
- **Charter:** [B9-MOBILE-CHARTER.md](../B9-MOBILE-CHARTER.md)
- **Approved Plan:** [B9-M03-PLAN.md](./B9-M03-PLAN.md)
- **Date:** 2026-12-24

---

## 1. What Was Built

### A. Desktop E2EE Gateway & Shared Wire Contract (`0` new Rust crates, `0` schema bump, `0` desktop startup bytes)
1. **Shared Wire Protocol ([shared/mobile-protocol/index.ts](../../shared/mobile-protocol/index.ts)):**
   - Added `CHAT_MOBILE_RPC_METHODS` (`chat.threads.list`, `chat.threads.create`, `chat.messages.list`, `chat.send`, `chat.stop`, `channels.list`, `channels.messages.list`, `channels.send`, `channels.stop`) and `CHAT_MOBILE_EVENTS` (`chat.delta`, `chat.done`, `chat.error`, `chat.status`, `channel.delta`, `channel.done`, `channel.error`, `channel.handoff`).
   - Added typed attachment input (`MobileAttachmentInput`), thread/message/channel wire payloads, streaming event payloads, and `clientMessageId` idempotency fields across `chat.send`, `channels.send`, and `muse.send`.
2. **Unified Desktop Chat/Channels Bridge ([src-tauri/src/lib.rs](../../src-tauri/src/lib.rs), [src-tauri/src/mobile_gateway.rs](../../src-tauri/src/mobile_gateway.rs)):**
   - Extracted `send_message_core` and `send_channel_message_core` so desktop Tauri commands and paired phones share the exact same Rust routing, fallback fence, approval hooks, usage ledger, and dual-broadcast encrypted streaming sink (`Desktop UI` + `MobileGatewayRuntime::broadcast_event`).
   - Enforced `full_control` scope checks (`read_only` receives `scope_denied` on all create/send/stop RPCs while retaining read access).
   - Added per-phone `clientMessageId` idempotency cache across `chat.send`, `channels.send`, and `muse.send` so reconnect outbox retries never double-run bots or duplicate rows.
   - Added bounded attachment handling (`<= 3` files, `<= 1.5 MiB` decoded per file, filename & path traversal sanitization saved inside the minion workspace `attachments/` folder).
   - Upgraded `run_mobile_gateway_test_harness()` with seeded threads, `"Executive Room"` channel (`Bramble`, `Penny`, `Mochi`), and a deterministic streaming `MobileChatBridge` for live Rust↔TS and Android 15 emulator testing.

### B. M Bots Mobile (`mobile/`, v0.3.0 / Android `versionCode: 3`)
1. **Offline-First SQLite Cache & FIFO Outbox ([mobile/src/storage/offlineDb.ts](../../mobile/src/storage/offlineDb.ts), [mobile/src/store/mobileStore.ts](../../mobile/src/store/mobileStore.ts)):**
   - Added additive WAL SQLite tables (`cached_threads`, `cached_messages`, `cached_channels`, `cached_channel_messages`, `cached_muse_threads`, `cached_muse_messages`, `cached_muse_tasks`, and `outbound_queue` keyed by `client_message_id`).
   - Offline chat/channel/muse sends queue locally with an optimistic dashed `QUEUED · SENDS ON RECONNECT` bubble and flush strictly sequentially in FIFO order upon reconnect with `clientMessageId` deduplication.
   - Proposals and approvals are **never** queued offline (`resolveMuseProposal` requires a live desktop connection per `D-M4`).
2. **Team Home ([mobile/app/(tabs)/index.tsx](../../mobile/app/(tabs)/index.tsx), [AvatarGroup.tsx](../../mobile/src/components/AvatarGroup.tsx), [MinionRow.tsx](../../mobile/src/components/MinionRow.tsx)):**
   - Added **Group Channels** section with stacked 1–3 mini pixel avatars (`AvatarGroup`), live bot expressions (`thinking`/`working`/`error`/`idle`), queued outbox banner, and direct navigation to 1-on-1 Chat, Group Channels, and M Muse Chat.
3. **1-on-1 Bot Chat ([mobile/app/chat/[minionId].tsx](../../mobile/app/chat/[minionId].tsx)):**
   - Multi-thread switcher modal + `+ New` thread creation, cached history, live streaming tokens, `Stop` button, photo/document attachments, offline queued bubbles, and native Voice Dictation (`#7`).
4. **Group Channels ([mobile/app/channel/[channelId].tsx](../../mobile/app/channel/[channelId].tsx), [mentions.ts](../../mobile/src/lib/mentions.ts)):**
   - Stacked member header, per-bot pixel avatars + role tags, explicit Nothing Red `HANDOFF FROM <BOT>` badges, `@mention` quick-pick strip, live streaming, `Stop`, attachments, offline queue, and Voice Dictation (`#7`).
5. **Dedicated M Muse Bot Section ([mobile/app/muse/index.tsx](../../mobile/app/muse/index.tsx)):**
   - Conversation thread switcher + `+ New Conversation`, starter intent chips, `muse.send` replies with citations, inline Live Task cards (`Stop`), and inline Hire Bot / Schedule Proposal cards (`Approve & Hire` / `Approve & Schedule` / `Decline` — disabled with explanation when offline or `read_only`).
6. **Native Android Voice Dictation (`#7`, [ChatComposer.tsx](../../mobile/src/components/ChatComposer.tsx)):**
   - Wired `expo-speech-recognition@58.2.0` (`RECORD_AUDIO` permission) with live interim transcript preview, haptic feedback, and graceful fallback when speech services are unavailable.

---

## 2. Verification Matrix

| Gate | Command / Harness | Result | Key Metrics |
| --- | --- | --- | --- |
| Rust clippy | `cargo clippy --locked --all-targets -- -D warnings` | **PASS** | `0` warnings, `0` new crates (`Cargo.toml` / `Cargo.lock` untouched) |
| Rust full tests | `cargo test --locked -- --test-threads=4` | **PASS** | **157 passed, 0 failed** (7 live external-CLI ignored); includes new `b9_m03_chat_channels_streaming_scope_lock_attachments_and_client_id_dedup` |
| Desktop lint & tsc | `npm run lint && npm run typecheck` | **PASS** | `0` errors / `0` warnings |
| Desktop Vite build | `npm run build` | **PASS** | Entry chunk `index-BmeTwiK_.js`: `422.85 kB` / `120.57 kB` gzip (**0 bytes added**) |
| Desktop Vitest | `npx vitest run --maxWorkers=2` | **PASS** | **50/50** test files (**208/208** tests) |
| Playwright B9-M01 | `node docs/buckets/b9-m01/verify.mjs` | **PASS** | **15/15** checks, `0` errors |
| Playwright MU-05 | `node docs/buckets/mu-05/verify.mjs` | **PASS** | **6/6** checks, entry JS `120,338 B` gzip |
| Mobile TypeScript | `cd mobile && npm run typecheck` | **PASS** | `0` errors |
| Mobile Vitest (unit + live Rust↔TS E2EE) | `cd mobile && npm test` | **PASS** | **14/14** tests across 4 files — live Rust↔TS `chat.*`, `channels.*`, `@mention` handoff, `muse.send` + `muse.proposals.resolve` hiring 4th bot, `clientMessageId` dedup, zero canary secret leaks |
| Android 15 Emulator Live Walkthrough | `scratch/test-emulator-m03.mjs` on `MBots_Pixel_API35` (`emulator-5554`) | **PASS** | **10/10** flows verified, **`0` logcat crashes**, cold start **`865 ms`** online / **`1,205 ms`** offline SQLite (`< 1,500 ms` budget), `USER_BUBBLE_COUNT_AFTER_FLUSH: 1` (zero duplicates), native mic permission + active `LISTENING` state verified |
| Android Release APKs | `mobile/scripts/build-android-apk.ps1` (`--max-workers=2`) | **PASS** | `arm64-v8a`: **`36.27 MB`** (`< 45 MB` budget); `x86_64`: **`37.93 MB`** |

### Release APK Artifacts
- **Physical Android Phone (`arm64-v8a`):** `mobile/dist-apk/mbots-mobile-arm64-v8a.apk`
  - Size: **`36.27 MB`** (`38,032,959 bytes` — well under `< 45 MB` charter budget)
  - SHA-256: `996273E060A2E1F6739F7379DEA48C305390EA25FA20B6A3B8DC6AA76965C0EB`
- **Android 15 Emulator (`x86_64`):** `mobile/dist-apk/mbots-mobile-x86_64.apk`
  - Size: **`37.93 MB`** (`39,772,367 bytes`)
  - SHA-256: `22BBDAB834B44C8D1FD96A14CFF7BF6324011118B5BEB5F3FFEED02ACE09AC4A`

---

## 3. Charter & Decision-Drift Audit (`D-M1`–`D-M7`)

| Decision | Status | Evidence |
| --- | --- | --- |
| **D-M1** — Expo React Native + Nothing OS Dark/Light + pixel avatars | **Aligned** | Dark & Ceramic Light verified on Android 15; stacked pixel `AvatarGroup` + live expressions |
| **D-M2** — Direct E2EE (`mbots-mobile-v1`, X25519 + ChaCha20-HMAC-SHA256) | **Aligned** | All `chat.*`, `channels.*`, `muse.*` RPCs and stream events run strictly over E2EE binary frames |
| **D-M3** — Full M Bots business control primary + additive M Muse Bot Section (no full Calendar/Library) | **Aligned** | Team Home foregrounds Bots + Group Channels + pinned M Muse card opening dedicated M Muse chat; no Calendar/Library screens added |
| **D-M4** — Offline SQLite cache, FIFO outbox with dedup, approvals/proposals NEVER queued offline | **Aligned** | Live emulator verified offline queued send → reconnect flush (`USER_BUBBLE_COUNT_AFTER_FLUSH: 1`); `resolveMuseProposal` hard-disabled offline |
| **D-M5** — OS-level App Lock only, strict desktop-only secrets boundary | **Aligned** | Zero canary secrets across all new chat/channel/muse wire responses; zero custom PIN screens added |
| **D-M6** — Native OS Voice Dictation (`#7`) | **Aligned** | `expo-speech-recognition@58.2.0` wired with live interim transcript, zero cloud voice API keys |
| **D-M7** — Monorepo `mobile/` inside `C:\AI database\Mbot` | **Aligned** | All code inside `C:\AI database\Mbot`, `0` new Rust crates, `0` schema bump (v28), Phone Access still OFF by default |

---

## 4. Honest Disclosures / Limitations
1. **Live voice audio transcription on emulator:** Native Android microphone permission and `ExpoSpeechRecognitionModule.start()` active `LISTENING` state (plus Android 15 system green mic privacy dot) were verified on `MBots_Pixel_API35`, while live spoken-word transcription accuracy requires real microphone speech on a physical Android device (`arm64-v8a` APK ready to sideload).
2. **Deterministic harness vs live CLI provider:** Live emulator and Rust↔TS interop tests ran against `mobile_gateway_harness` with a deterministic streaming `MobileChatBridge`; production desktop wires the exact same `MobileChatBridge` directly into `send_message_core` and `send_channel_message_core` in `src-tauri/src/lib.rs` (verified by Rust clippy + 157 unit tests).
3. **Markdown bold markers in M Muse text bubbles:** M Muse proposal text currently displays plain text (e.g. `**Clover (Marketing Lead)**`); lightweight inline Markdown rendering can be polished alongside approval cards in M.04 if desired.

---

## 5. Checkpoint Sign-Off
- [ ] **Owner approved Bucket M.03** — proceed to present the plan for **Bucket M.04 (Approvals, High-Risk Messenger Locks, Briefings, Activity & Zero-Cloud Alerts `#6`)**.
