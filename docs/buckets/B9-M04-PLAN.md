# Bucket M.04 Plan — Briefing, Unified Approval Cards, Heartbeats, Zero-Cloud Alerts (`#6`) & M Bots / M Muse Top-Left Area Switcher

- **Status:** Approved by owner (2026-12-24, with owner UX amendment: top-left `• M BOTS` brand button switches cleanly between **M Bots** and **M Muse** as separate areas)
- **Branch:** `b9-m04-briefing-approvals-alerts` (branched from approved `b9-m03-chat-channels-muse-voice` at `084e494`, schema v28 — zero schema bump)
- **Charter:** [B9-MOBILE-CHARTER.md](../B9-MOBILE-CHARTER.md)

---

## 1. Deliverables

### A. Desktop E2EE Gateway & Shared Wire Protocol (`0` new Rust crates, `0` schema bump, `0` desktop startup bytes)
1. **Shared Protocol (`shared/mobile-protocol/index.ts`):**
   - Read RPCs (`read_only` & `full_control`): `briefing.get`, `approvals.list`, plus existing `muse.heartbeats.list`.
   - Control RPCs (`full_control` strictly required; `read_only` returns `scope_denied`): `briefing.acknowledge`, `approvals.decide`, plus existing `muse.heartbeats.acknowledge`.
   - Encrypted Push Events: `approval.requested`, `approval.resolved`, `briefing.updated` (alongside existing `muse.approval.requested` and `muse.heartbeat`).
2. **Rust Gateway & Live Desktop Hooks (`src-tauri/src/mobile_gateway.rs`, `src-tauri/src/lib.rs`):**
   - Wire `briefing.get` -> `scheduler::build_morning_briefing`, `briefing.acknowledge` -> `db.acknowledge_briefing_runs`, `approvals.list` -> unified pending approvals (`actionApprovals`, `pendingProposals`, `highRiskMessengerLocks`), `approvals.decide` -> unified resolution (`broker.decide` / `db.update_action_approval_status`, `muse::resolve_muse_proposal`, `muse_messengers::resolve_high_risk_approval_from_trusted_app` + real underlying target execution).
   - Broadcast encrypted `approval.requested`, `approval.resolved`, and `briefing.updated` events from desktop hooks to connected paired phones.
   - Seed pending Stripe `action_approval`, Telegram `messenger_high_risk` lock, Morning Briefing run, unread Heartbeat run, and live push triggers in `run_mobile_gateway_test_harness()`.

### B. M Bots Mobile (`mobile/`, v0.4.0 / Android `versionCode: 4`)
1. **Top-Left `• M BOTS ⇄ M MUSE` Area Switcher (`mobile/app/(tabs)/index.tsx`):**
   - Per owner direction: tapping the top-left `• M BOTS` / `• M MUSE` brand button switches cleanly between **M Bots** (dedicated team + Group Channels area, without the embedded M Muse card cluttering M Bots) and **M Muse** (dedicated M Muse assistant area with Pulse metrics, M Muse Chat entry, starter chips, recent conversations, and Heartbeats pulse). Persisted in SQLite preferences (defaults to `M BOTS`).
2. **New `INBOX` Primary Tab (`mobile/app/(tabs)/inbox.tsx`, `_layout.tsx`):**
   - 4 primary tabs (`TEAM` · `INBOX` with live Nothing Red badge · `COMPUTERS` · `SETTINGS`).
   - Three segments: **Needs You** (High-Risk Messenger Locks + Connected App Action Approvals with full `summaryFields` & optional decline note + M Muse Proposals; strictly live-only, disabled offline per `D-M4`), **Briefing** (greeting, 4-metric tiles, latest digest, runs, `Mark All Read`), and **Heartbeats** (unread findings with `Mark Read` + monitor status).
3. **Zero-Cloud Alerts (`#6`, `D-M5`):**
   - Local Android notifications via `expo-notifications` (`POST_NOTIFICATIONS`) fired directly from live E2EE WebSocket events (`approval.requested`, `muse.approval.requested`, `muse.heartbeat`, `briefing.updated`), tapping opens `INBOX`.
   - Opt-in lightweight Android Foreground Service (`MbotsAlertService`, `FOREGROUND_SERVICE_DATA_SYNC`, Android 14/15 compliant, **OFF by default** in `Settings → Alerts`) displaying a persistent Live Update status notification (`"M Bots · Connected to <PC> · X waiting"`), plus a `Send Test Local Alert` button.
4. **Offline Cache & Markdown Polish:**
   - Additive WAL SQLite tables (`cached_approvals`, `cached_briefing`, `cached_heartbeats`) + lightweight inline bold Markdown renderer (`RichText.tsx`) for M Muse bubbles.

## 2. Verification Gates
- Rust clippy (`0` warnings), full `cargo test --locked`, desktop lint/tsc/build (`0` startup JS bytes added), desktop Vitest (`50/50`), Playwright B9-M01 + MU-05 regressions.
- Mobile `tsc` (`0` errors), Vitest unit + live Rust↔TS E2EE test covering M.04 RPCs & live push events.
- Native `x86_64` & `arm64-v8a` (`< 45 MB`) APKs + live Android 15 walkthrough verifying the `• M BOTS ⇄ M MUSE` area switcher, `INBOX` approvals (Stripe + Telegram high-risk lock), Briefing & Heartbeats acknowledge, real Android system notifications (`dumpsys notification`), offline approval lock-out, Background Alerts toggle, Dark & Light themes, **`0` logcat crashes**.
