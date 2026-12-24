# Bucket M.05 Plan — Hire / Create Bots, Bot Management, M Muse Pinned Spaces & Connected Apps (`#4`)

- **Status:** Approved by owner (2026-12-24)
- **Branch:** `b9-m05-hire-bots-apps-spaces` (branched from approved `b9-m04-briefing-approvals-alerts` at `101f20a`, schema v28 — zero schema bump)
- **Charter:** [B9-MOBILE-CHARTER.md](../B9-MOBILE-CHARTER.md)

---

## 1. Deliverables

### A. Desktop E2EE Gateway & Shared Wire Protocol (`0` new Rust crates, `0` schema bump, `0` desktop startup bytes)
1. **Shared Contract (`shared/mobile-protocol/index.ts`):**
   - Read RPCs (`read_only` & `full_control`): `roles.list`, `minions.profile.get`, `apps.list`, plus existing `muse.spaces.list`.
   - Control RPCs (`full_control` strictly required; `read_only` returns `scope_denied`): `roles.create`, `minions.create`, `minions.update`, `minions.instructions.set`, `minions.memory.set`, `apps.permission.set`, `muse.spaces.toggle_pin`, `muse.spaces.delete`, plus existing `muse.spaces.create` & `muse.spaces.toggle_checklist`.
2. **Rust Gateway (`src-tauri/src/mobile_gateway.rs`):**
   - Reuses desktop's exact `service::create_minion_impl`, `update_minion_impl`, `get/set_minion_instructions_impl`, `get/set_minion_memory_impl`, `get_minion_run_log_impl`, `db.set_minion_permission`, `db.set_minion_primary_choice`, `db.set_minion_assigned_computer`, `db.set_minion_pinned`, `db.set_minion_app_permission`, and `muse_spaces::*`.
   - **Strict Secrets Boundary (`D-M5`):** `apps.list` projects ONLY safe metadata (`id, kind, slug, name, category, iconKey, status, toolCount, lastTestedAt, lastError`) — raw `configJson`, OAuth tokens, Composio keys, and MCP env/headers never cross the wire.
   - Seeds `Gmail`, `Stripe`, and `Slack` Connected Apps + initial bot permissions into `run_mobile_gateway_test_harness()`.

### B. M Bots Mobile (`mobile/`, v0.5.0 / Android `versionCode: 5`)
1. **Hire / Create Bot (`mobile/app/hire-bot.tsx`):** Opened from `+ Hire Bot` in the M Bots area; name, Role picker + inline `+ Custom Role`, interactive 12-character × 9-palette Pixel Look Picker, permission level, model/Auto mode, computer assignment, and initial Instructions.
2. **Bot Profile & Management (`mobile/app/bot/[minionId].tsx`):** Rename, role, pixel look, permission level, model/Auto, computer assignment, pin toggle, per-bot Connected App permissions (`Off` / `Read only` / `Can act`), Instructions (`AGENTS.md`), Memory (`MEMORY.md`), and Run Log (`RUN-LOG.md`).
3. **Connected Apps Overview (`mobile/app/apps.tsx`):** Live desktop app health, tool counts, desktop-only credential notice, and fast per-bot `Off` / `Read only` / `Can act` controls.
4. **M Muse Pinned Spaces (`mobile/app/(tabs)/index.tsx` M Muse area + `mobile/app/spaces/[spaceId].tsx`):** Live Pinned Spaces cards directly inside the separate `• M MUSE ⇄` area, interactive checklist toggling, metric/list widgets, `+ New Space` prompt creator, and Pin/Delete controls.
5. **Offline SQLite Cache (`mobile/src/storage/offlineDb.ts`):** Additive WAL tables (`cached_roles`, `cached_apps`, `cached_muse_spaces`); all write mutations strictly live-verified (`D-M4`).

## 2. Verification Gates
- Rust clippy (`0` warnings), full `cargo test --locked`, desktop lint/tsc/build (`0` startup JS bytes added), desktop Vitest (`50/50`), Playwright B9-M01 + MU-05 regressions.
- Mobile `tsc` (`0` errors), Vitest unit + live Rust↔TS E2EE test covering M.05 RPCs & zero secret leakage.
- Native `x86_64` & `arm64-v8a` (`< 45 MB`) APKs + live Android 15 walkthrough verifying hiring a new bot, editing its instructions & Connected App permission (`Off → Can act`), viewing Connected Apps (`#4`), switching top-left to `M MUSE`, creating a Space & toggling a live checklist item, Dark & Light themes, **`0` crashes**.
