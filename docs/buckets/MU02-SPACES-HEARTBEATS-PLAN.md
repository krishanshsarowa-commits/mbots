# Bucket `MU.02` — Plan: Dynamic Spaces & Proactive Background Heartbeats

- **Status:** Approved via Master Plan ([M-MUSE-PLAN.md](file:///C:/AI%20database/Mbot/docs/M-MUSE-PLAN.md)) & `MU.01` owner sign-off; implementing on `mu-02-spaces-heartbeats`
- **Base:** `mu-01-muse-core` (`b893691`, schema v26)

## 1. Scope & Safety Guarantees
1. **Additive SQLite Migration `26 → 27` (`src-tauri/src/db.rs`):**
   - Adds 4 tables (`muse_spaces`, `muse_space_widgets`, `muse_heartbeats`, `muse_heartbeat_runs`) and 5 indexes → **59 tables, 97 verified schema indexes**.
   - Preserves all 26 prior migrations, defaults `ui_mode` to `"full"`, and keeps all Heartbeats strictly **OFF** by default (`enabled = 0`) so existing 50-bot Full workspaces experience zero background noise or startup overhead.
2. **Declarative Sandboxed Dynamic Spaces (`src-tauri/src/muse_spaces.rs`):**
   - Plain-English Space builder (from sidebar `+ New Space` or directly in M Muse chat via *"Build a Space to track..."*) creates pinned declarative Spaces hydrated live from M Bots' SQLite tables (CRM deals, Pending Approvals, Schedules, Library, Team roster, KPI strips, and persistent interactive Checklists).
   - Strictly declarative typed widgets — **zero arbitrary JS/HTML/eval execution** and **zero raw user SQL**.
3. **Proactive Background Heartbeats (`src-tauri/src/muse_spaces.rs` + `scheduler.rs`):**
   - Starter Heartbeats (`Approval nudge`, `Morning pulse`, `Sales pipeline watch`, `Budget watch`, `Schedule digest`) + custom Heartbeats, all OFF until enabled by owner.
   - Honors **`quiet_when_calm`** strictly: when everything is calm, the check records `last_status = "calm"` and creates **no noisy unread alert**. When attention is needed, creates an actionable `MuseHeartbeatRun` with 1-click **"Ask M Muse to handle"** or **"Dismiss"**.
   - Reuses existing `scheduler.rs` background tick (`MBOTS_PERF_EXIT`-safe, zero extra threads).
4. **Strictly Lazy UI (`MuseWorkspace.tsx` + `MuseSpaceView.tsx` + `MuseHeartbeatsPanel.tsx`):**
   - `0` bytes loaded on initial 50-bot Full M Bots startup; zero new npm or Rust dependencies; zero protected baseline files touched.
5. **Verification:**
   - Rust Clippy (`--all-targets -- -D warnings`), full Cargo tests + 3-TZ verification (`UTC`, `America/New_York`, `Asia/Kolkata`), `MU02SpacesHeartbeats.test.tsx` + full Vitest suite, `docs/buckets/mu-02/verify.mjs` (`--capture` & `--no-provider --capture`, visual inspection of all screenshots), all 17 prior Playwright regressions (`mu-01`, `b9-m01`, `v2-b05..v2-b20`), packaged Windows build, real 3-binary upgrade/rollback (`26 → 27 → restored 26` and `8 → 27 → restored 8`), and official scrubbed 50-bot Windows perf.
