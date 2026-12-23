# M Muse — Master Feature Plan (Simple Mode, Orchestrator, Spaces, Voice, Messaging & Companion API)

- **Status:** Active (`MU.01` **Approved** at [MU01-MUSE-CORE-CHECKPOINT.md](file:///C:/AI%20database/Mbot/docs/buckets/MU01-MUSE-CORE-CHECKPOINT.md); `MU.02` **Ready for owner review** at [MU02-SPACES-HEARTBEATS-CHECKPOINT.md](file:///C:/AI%20database/Mbot/docs/buckets/MU02-SPACES-HEARTBEATS-CHECKPOINT.md); `MU.03`–`MU.05` queued behind explicit owner checkpoints)
- **Base Architecture:** M Bots 2.0 (`B.01–B.20`, approved) + B9 Mobile Gateway `M.01` (`1d9da75`, schema v25, `src-tauri/src/mobile_gateway.rs`, `shared/mobile-protocol/index.ts`)
- **Target Experience:** A fast, calm, Meta-Muse-style personal & business AI assistant inside M Bots for people who want a simpler interface — working independently **and** orchestrating every bot, workspace, app, and paired computer in the M-world.

---

## 1. Locked Product Decisions (from Owner Q&A)

| Area | Locked Decision |
|---|---|
| **Name & Identity** | **M Muse** |
| **Entry & Mode Switch** | **1-click Simple Mode switcher** (`M Muse` home ↔ `Full M Bots` workspace). Existing users stay in Full M Bots with a 1-click **M Muse** switch; brand-new installs pick **Simple (M Muse)** or **Full Studio** on first launch. |
| **Capabilities (All 5 in v1 Track)** | 1) Master orchestration of all M-world bots with live Task/Progress Cards; 2) Direct read & act across CRM, Library, Calendar, Schedules, Connected Apps, and Minion Browser; 3) Proactive background **Heartbeats** & dynamic pinned **Spaces** (live custom tracker cards); 4) On-demand auto-hiring of specialist bots & schedule creation (owner-approved); 5) **Voice input & Realtime voice conversation mode**. |
| **WhatsApp & Telegram** | Local-first, OFF by default. **Telegram Bot API** (long-polling, zero port forwarding) + **WhatsApp** (official Cloud API and/or optional personal QR-link bridge), strictly allowlisted to the owner's verified user ID / phone number. |
| **Messaging Approvals** | **Tiered human-in-the-loop security:** Routine/medium-risk actions can be approved/declined in Telegram (inline buttons) or WhatsApp (single-use expiring code like `APPROVE 4821`). **Payments and destructive actions** alert via Telegram/WhatsApp but strictly require confirmation inside **M Bots Desktop or paired M Bots Mobile app**. |
| **Voice Architecture** | **Hybrid zero-cost default:** Instant push-to-talk & hands-free voice loop via native OS/Web speech recognition & TTS out of the box, with optional **offline local speech binaries** (Whisper/Piper) or user-supplied **Cloud Realtime Voice API key** (OpenAI Realtime / Gemini Live) in Settings. |
| **Separate MBOT App Bridge** | Extends M Bots' existing E2EE WebSocket + HTTP mobile gateway (`src-tauri/src/mobile_gateway.rs`, `mbots-mobile-v1`, port `48164`, X25519 + ChaCha20-HMAC-SHA256 over LAN / Tailscale / Cloudflare / Relay) with versioned **`muse.*` RPC & streaming events** plus exported TypeScript + JSON Schema specs in `shared/mobile-protocol/`. |

---

## 2. User Experience Design ("Simple Mode" in Nothing OS Style)

M Muse keeps the **Nothing OS monochrome + red emphasis** design system (Graphite Dark & Ceramic Light, crisp dot-matrix headings, live Colour/Mono pixel avatars, reduced-motion support) while reducing the 8-tab workspace into **one focused layout**:

- **Top Bar:** `M Muse` header · Active live status pill · **1-click `Switch to Full M Bots` toggle** · Voice orb button · Quick Settings.
- **Compact Left Sidebar (Collapsible):**
  - **New conversation** button
  - **Pinned Spaces** (live custom mini-app tracker cards created in plain English)
  - **Recent conversations**
  - **Needs You** badge (pending Approvals & Heartbeats)
- **Central Stage:**
  - Clean conversational composer with 1-click starter intents (*"Catch me up"*, *"Follow up with leads"*, *"Build a tracker Space"*, *"Check today's schedule & spend"*)
  - Inline **Live Task & Orchestration Cards** (step-by-step status: *Planning → Delegating to Sales & CFO → Waiting for approval → Done*)
  - Inline **Approval Cards** (exact action, target app/recipient, source file version, Approve / Edit / Decline)
  - Inline **Hire / Schedule Proposal Cards** when M Muse recommends adding a specialist bot or recurring check-in
- **Right Context & Activity Drawer (Collapsible):** Ongoing background tasks, proactive Heartbeat cards, and quick permissions summary.

---

## 3. Phased Delivery Roadmap (`MU.01` – `MU.05`)

Each bucket follows the cycle **Plan → Owner Approval → Build & Verify → Owner Checkpoint** so every milestone is fast, testable, reversible, and keeps M Bots' 50-bot cold start `<= 2,000 ms` (`0` bytes of M Muse loaded when starting in Full mode).

| Bucket | Title | Core Deliverables | Schema / Protocol |
|---|---|---|---|
| **`MU.01`** | **M Muse Simple Mode, M-World Orchestrator & Live Task Cards** | 1-click `M Muse` ↔ `Full M Bots` mode switcher + new-user onboarding choice; lazy `MuseWorkspace` UI; Rust M Muse orchestrator (`src-tauri/src/muse.rs`) that answers directly OR delegates to existing bots/paired computers, reads/acts across CRM, Library (with B.10 isolation), Calendar, Schedules, Apps, Browser & Usage, streams live Task Cards, renders inline Approval Cards, and proposes on-demand bot hiring / schedule creation (behind owner approval). | Migration `25 → 26`: `muse_threads`, `muse_messages`, `muse_tasks`, `muse_task_steps`, `settings.ui_mode` (`'full'` default for existing users) |
| **`MU.02`** | **Dynamic Spaces & Proactive Heartbeats** | Plain-English Space builder creating declarative, sandboxed live dashboard cards (KPIs, filtered CRM/Calendar/Library/Usage lists, quick actions — zero arbitrary code execution) pinned to M Muse's sidebar; background **Heartbeats** integrated with `scheduler.rs` (morning pulse, stale leads, budget watch, approval nudges) that stay silent when everything is calm. | Migration `26 → 27`: `muse_spaces`, `muse_space_widgets`, `muse_heartbeats`, `muse_heartbeat_runs` |
| **`MU.03`** | **Voice Input & Realtime Voice Conversation Mode** | Push-to-talk & hands-free voice loop with live audio visualizer, barge-in interruption, and saved chat transcripts; zero-setup native OS/Web Speech default + optional offline local Whisper/Piper paths and optional user-supplied OpenAI Realtime / Gemini Live API key (stored in OS SecretStore) in Settings. | Settings + SecretStore keys (no schema bump required unless voice prefs table needed) |
| **`MU.04`** | **Local-First Telegram & WhatsApp Connectors** | Strictly OFF by default (`0` startup sockets). Pure-Rust Telegram Bot API long-polling (`getUpdates`) with 6-digit desktop pairing code, owner allowlist, voice note support, and inline Approve/Decline buttons; WhatsApp connector (official Cloud API + optional local QR-link bridge with explicit disclosure) with owner phone allowlist & single-use confirmation codes (`APPROVE 4821`); hard server-side lock keeping payments & destructive actions strictly desktop/mobile-app only. | Migration `27 → 28`: `muse_messengers`, `muse_messenger_sessions`, `muse_messenger_approvals`, `muse_messenger_log` |
| **`MU.05`** | **M Bots Mobile Companion API (`muse.*` over `mbots-mobile-v1`)** | Extends `src-tauri/src/mobile_gateway.rs` with E2EE `muse.*` RPC methods (`muse.overview`, `muse.threads.list`, `muse.messages.list`, `muse.send`, `muse.tasks.*`, `muse.spaces.*`, `muse.approvals.resolve`) and live push events (`muse.delta`, `muse.task.updated`, `muse.heartbeat`, `muse.approval.requested`); exports versioned TypeScript + JSON Schema spec (`shared/mobile-protocol/muse-v1.json`) for the separate MBOT mobile app project. | Protocol extension `mbots-mobile-v1` (`muse.*` namespace) + exported `shared/mobile-protocol/muse-v1.json` |

---

## 4. Bucket `MU.01` Detailed Scope (First Deliverable)

1. **Zero Regression for Existing Users:**
   - Additive SQLite Migration `25 → 26` wrapped in `BEGIN IMMEDIATE` (preserving all 25 prior migrations including B9 M.01 phone tables; reversible to v25 and v8).
   - Existing workspaces keep `ui_mode = 'full'` until the owner clicks **M Muse** in the top rail / Settings.
   - `MuseWorkspace` and `museApi` stay strictly lazy (`0` bytes loaded on initial 50-bot Full startup).
2. **Rust Orchestrator (`src-tauri/src/muse.rs`):**
   - **Direct Mode:** Handles questions, summaries, and cross-workspace queries (CRM deals/contacts, Calendar upcoming runs, Library search respecting B.10 isolation, Usage summary) directly with low latency using the workspace's Auto or preferred provider account.
   - **Orchestrator Mode:** Plans multi-step tasks, delegates to matching specialist bots in the team (using existing `team.rs` / `routing.rs` / `workload.rs`), tracks each step durably in `muse_tasks` / `muse_task_steps`, streams live progress events, synthesizes one clear answer, and honors the unified B.08/B.19 side-effect fence (never auto-retries after external actions or payments).
   - **Safe Proposal Actions:** When a request benefits from hiring a new specialist bot or adding a recurring schedule, M Muse emits a structured **Proposal Card** (`Approve & Hire` / `Approve & Schedule` / `Decline`) — never silently mutating the team or schedules without owner consent.
3. **Fast, Simple UI (`src/components/MuseWorkspace.tsx`, `src/stores/museStore.ts`, `src/lib/museApi.ts`, `src/lib/browserMuse.ts`):**
   - 1-click **M Muse ↔ Full M Bots** mode switcher in Sidebar & M Muse header.
   - Clean Meta-Muse-inspired layout: collapsible conversation rail, calm centered composer with starter chips, live Task/Orchestration progress cards, inline Approval & Proposal cards, and collapsible live Activity panel.
   - Full browser-preview parity, Vitest suite (`src/MU01MuseCore.test.tsx`), offline Chromium walkthrough (`docs/buckets/mu-01/verify.mjs`, light & dark × `1100×720` & `760×520` + reduced motion), real packaged Windows upgrade/rollback (`25 → 26 → 25`), and 50-bot perf verification.

---

## 5. Architecture & Safety Invariants
- **Reuses M Bots Core:** Zero duplicated bot execution, approval, CRM, Library, or crypto stacks — M Muse is an orchestration & simplicity layer over M Bots' proven Rust engines.
- **Zero External Cloud Dependency:** Works 100% locally on Windows & Linux out of the box.
- **Credentials Stay on Host:** Provider tokens, Connected App secrets, Telegram/WhatsApp tokens, and optional voice API keys stay exclusively in OS SecretStore (DPAPI / `0600`) and never cross the mobile API.
- **Honest Verification:** Every bucket reports live native checks vs simulated/mock-transport checks transparently at its Owner Checkpoint.
