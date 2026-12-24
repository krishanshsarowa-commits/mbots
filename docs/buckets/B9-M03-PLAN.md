# Bucket M.03 Plan — Team Chat, Group Channels, M Muse Bot Chat, Offline Outbox & Voice Dictation (`#7`)

- **Status:** Approved by owner (2026-12-24)
- **Branch:** `b9-m03-chat-channels-muse-voice` (branched from approved `b9-m02-mobile-shell` at `b2ddd29`, schema v28 — zero schema bump)
- **Charter:** [B9-MOBILE-CHARTER.md](../B9-MOBILE-CHARTER.md)

---

## 1. Goal & Core-Decision Alignment
Deliver the daily mobile command loop: streaming 1-on-1 bot chat & threads, Group Channels with stacked pixel avatars & `@mention` handoffs, dedicated **M Muse** bot chat with live Task & Proposal cards, offline-first reading & FIFO queued outbox with no-duplicate flush on reconnect (`D-M4`), bounded attachments, live pixel bot expressions, and native Android Voice Dictation (`#7`, `D-M6`).

## 2. Deliverables

### A. Desktop E2EE Gateway & Shared Wire Protocol (`0` new Rust crates, `0` schema bump, `0` startup bytes)
1. **Shared Contract (`shared/mobile-protocol/index.ts`):**
   - Read RPCs (`read_only` & `full_control`): `chat.threads.list`, `chat.messages.list`, `channels.list`, `channels.messages.list`.
   - Control RPCs (`full_control` strictly required; `read_only` returns `scope_denied`): `chat.threads.create`, `chat.send`, `chat.stop`, `channels.send`, `channels.stop`, plus `clientMessageId` idempotency across `chat.send`, `channels.send`, and `muse.send`.
   - Encrypted Push Events: `chat.delta`, `chat.done`, `chat.error`, `chat.status`, `channel.delta`, `channel.done`, `channel.error`, `channel.handoff`.
2. **Rust Gateway (`src-tauri/src/mobile_gateway.rs`, `src-tauri/src/lib.rs`):**
   - Reuse desktop's real `send_message` and `send_channel_message` execution engines (same routing, fallback fence, approval hooks, and usage tracking) via a shared dispatch hook + dual-broadcast streaming sink so Desktop UI and paired phones stream in lockstep.
   - Enforce per-phone `clientMessageId` idempotency so reconnect outbox retries never create duplicate messages or double-run bots.
   - Support safe bounded file/image attachments within the 4 MiB E2EE frame cap, saved inside the bot's workspace attachments folder.

### B. M Bots Mobile (`mobile/`)
1. **Team Home (`mobile/app/(tabs)/index.tsx`):** Live pixel expressions on minions + **Channels** section with stacked 1–3 mini pixel avatars (`AvatarGroup`) + tappable **M Muse** card opening M Muse chat.
2. **1-on-1 Bot Chat (`mobile/app/chat/[minionId].tsx`):** Thread switcher & `+ New Thread`, cached paginated history, live streaming tokens, `Stop` button, attachment picker, and Voice Dictation (`#7`).
3. **Group Channel (`mobile/app/channel/[channelId].tsx`):** Stacked member avatars, multi-bot message bubbles with per-bot avatars, `@mention` quick-pick bar, live streaming handoffs, `Stop` button, attachments, and Voice Dictation (`#7`).
4. **M Muse Bot Chat (`mobile/app/muse/index.tsx`):** Thread list & `+ New Conversation`, `muse.send` streaming, inline Live Task/Orchestration progress cards (`muse.tasks.stop`), and inline Hire Bot / Schedule Proposal cards (`muse.proposals.resolve` — live-verified only, never queued offline).
5. **Offline SQLite Cache & FIFO Outbox (`mobile/src/storage/offlineDb.ts`, `mobile/src/store/mobileStore.ts`):** Caches threads, messages, channels, channel messages, M Muse threads/messages/tasks, plus `outbound_queue` flushing strictly in FIFO order on reconnect with `clientMessageId` dedup.
6. **Native Android Voice Dictation (`#7`, `expo-speech-recognition@58.2.0`):** Shared composer Mic button with live interim transcript preview, haptic cues, and zero API keys/cost.

## 3. Verification Gates
- **Desktop:** `cargo clippy --locked --all-targets -- -D warnings` (`0` warnings), full `cargo test --locked` (including `chat.*`/`channels.*` RPCs, `scope_denied`, `clientMessageId` dedup, zero-secret canary), desktop lint/tsc/Vite build (`0` startup bytes added), desktop Vitest (`50/50`), Playwright B9-M01 + MU-05 regressions.
- **Mobile Automated:** `npm run typecheck` (`0` errors), Vitest unit tests (SQLite cache, FIFO outbox dedup, `@mention` helper) + live Rust↔TS E2EE integration test covering `chat.*`, `channels.*`, `muse.*`, `muse.proposals.resolve`, and `clientMessageId` idempotency.
- **Native APKs & Live Android 15 Emulator Walkthrough:** Rebuild `arm64-v8a` (`< 45 MB` budget) and `x86_64` APKs, verify Bot Chat, Group Channel, M Muse Chat + Proposal approve, offline queued send → reconnect flush with zero duplicates, Voice Dictation UI, Dark & Light screenshots, **`0` crashes**.
