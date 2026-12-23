# Bucket `MU.01` — Owner Checkpoint: M Muse Simple Mode, M-World Orchestrator & Live Task Cards

- **Status:** Ready for owner review (awaiting explicit owner approval before starting `MU.02`)
- **Branch:** `mu-01-muse-core` (branched from `b9-m01-mobile-gateway` at `1d9da75`, schema v25 → v26)
- **Master Plan:** [M-MUSE-PLAN.md](file:///C:/AI%20database/Mbot/docs/M-MUSE-PLAN.md)
- **Visual Gallery:** [docs/buckets/mu-01/index.html](file:///C:/AI%20database/Mbot/docs/buckets/mu-01/index.html)
- **Performance Record:** [docs/buckets/mu-01/performance.json](file:///C:/AI%20database/Mbot/docs/buckets/mu-01/performance.json)

---

## 1. What Shipped in `MU.01`

1. **Additive SQLite Schema Migration `25 → 26` ([db.rs](file:///C:/AI%20database/Mbot/src-tauri/src/db.rs)):**
   - Wrapped in `BEGIN IMMEDIATE`; adds `muse_threads`, `muse_messages`, `muse_tasks`, and `muse_task_steps` plus 5 indexes (`idx_muse_threads_updated`, `idx_muse_messages_thread`, `idx_muse_tasks_thread`, `idx_muse_tasks_status`, `idx_muse_task_steps_task`) → **55 tables, 92 verified schema indexes** total.
   - Preserves all 25 prior migrations (including B9 M.01 mobile gateway tables) and defaults existing workspaces strictly to `ui_mode = "full"`.
2. **Rust M Muse Core & M-World Orchestrator ([muse.rs](file:///C:/AI%20database/Mbot/src-tauri/src/muse.rs), [lib.rs](file:///C:/AI%20database/Mbot/src-tauri/src/lib.rs)):**
   - Registers 10 Tauri commands (`get_ui_mode`, `set_ui_mode`, `get_muse_overview`, `create_muse_thread`, `delete_muse_thread`, `toggle_muse_thread_pin`, `get_muse_messages`, `send_muse_message`, `stop_muse_task`, `resolve_muse_proposal`) emitting `muse:updated`.
   - **Direct Mode:** Answers workspace questions from live CRM deals/follow-ups, Library files, active Schedules, Pending Approvals, and Team state with clickable citations.
   - **M-World Orchestration Mode:** Selects matching specialist bots, logs ordered `muse_task_steps` with per-computer attribution (`This computer` or paired peer name), synthesizes one plain-English answer, and enforces side-effect fencing (`stop_muse_task` marks active side-effecting tasks `needs_review` and never retries automatically).
   - **Owner-Approved Proposals:** Requests to hire a new specialist bot or create a recurring schedule produce explicit `awaiting_approval` Proposal Cards (`hire_bot` / `create_schedule`) that only invoke `service::create_minion_with_choice_impl` or `db.save_automation` after explicit owner approval (`resolve_muse_proposal`).
3. **Strictly Lazy Simple Mode UI & 1-Click Switcher:**
   - New lazy modules: [MuseWorkspace.tsx](file:///C:/AI%20database/Mbot/src/components/MuseWorkspace.tsx), [museStore.ts](file:///C:/AI%20database/Mbot/src/stores/museStore.ts), [museApi.ts](file:///C:/AI%20database/Mbot/src/lib/museApi.ts), [browserMuse.ts](file:///C:/AI%20database/Mbot/src/lib/browserMuse.ts) (`MuseWorkspace` builds as its own `13.58 kB` gzip chunk and loads **0 bytes** on initial 50-bot Full M Bots startup).
   - 1-click **M Muse ↔ Full M Bots** switcher wired into [Sidebar.tsx](file:///C:/AI%20database/Mbot/src/components/Sidebar.tsx) (reusing the top emblem slot so `760×520` rail height never clips), [ProfileMenuItems.tsx](file:///C:/AI%20database/Mbot/src/components/ProfileMenuItems.tsx), [EmptyState.tsx](file:///C:/AI%20database/Mbot/src/components/EmptyState.tsx), and [App.tsx](file:///C:/AI%20database/Mbot/src/App.tsx).
   - Surfaces real M Bots pending Connected App `<ActionApprovalCard />` items inline inside M Muse and keeps zero developer jargon (`CLI`, `JSON`, `SQL`, `sqlite`, `slug`, `MCP`, `AGENTS.md`).
4. **Zero New Dependencies & Zero Protected-File Edits:**
   - `package.json`, `package-lock.json`, `src-tauri/Cargo.toml`, `src-tauri/Cargo.lock`, `src-tauri/tauri.conf.json`, `.github/workflows/*`, `scripts/perf/*`, `perf-results/*`, and prior bucket docs remained untouched.

---

## 2. Verification Summary

| Verification Gate | Result | Exact Evidence |
|---|---|---|
| Rust Clippy (`--locked --all-targets -- -D warnings`) | **PASS** | `0` warnings |
| Rust Unit & Integration Tests (`cargo test --locked`) | **PASS** | **149 / 149 passed** (`7` live-CLI ignored, `0` failed), including `migration_25_to_26_adds_muse_tables_and_preserves_b9_mobile` & `mu01_muse_direct_orchestrated_hire_schedule_proposals_and_stop_safety` |
| 3-Timezone Rust Checks (`UTC`, `America/New_York`, `Asia/Kolkata`) | **PASS** | `usage_dashboard::tests` (14), `migration_25_to_26`, and `mu01_muse_direct` passed in all 3 zones |
| Frontend ESLint, TypeScript & Vite Build | **PASS** | `0` ESLint errors, `0` TS errors; `index-CbwruGuS.js` = `120,233 B` gzip (`422,656 B` raw); `MuseWorkspace-BBREwaG7.js` = `13,582 B` gzip (`51,760 B` raw) |
| Full Vitest Suite (`--maxWorkers=2`) | **PASS** | **46 / 46 files, 202 / 202 tests passed** (including new [MU01MuseCore.test.tsx](file:///C:/AI%20database/Mbot/src/MU01MuseCore.test.tsx)) |
| Offline Chromium Walkthrough (`docs/buckets/mu-01/verify.mjs`) | **PASS** | `10` checks (`--capture`) + `3` checks (`--no-provider --capture`), `0` console/page errors, `0` WCAG contrast issues, `0` overflow/rail clipping, verified **0 bytes** of M Muse JS loaded on 50-bot Full Team startup; all 7 PNGs visually inspected |
| Prior Bucket Playwright Regressions | **PASS** | All **16** suites passed (`b9-m01`, `v2-b05`, `v2-b07`, `v2-b07-5`, `v2-b09`–`v2-b20`; `v2-b08` skipped due to frozen 2026-12-20 clock, covered by `B08AutoFallback.test.tsx`) |
| Packaged Windows Build (`npm run tauri build`) | **PASS** | `mbots.exe` = `11,375,104 B` (`10.85 MiB`, SHA-256 `12cff2d873c7a99017603b345f78a443df6aae97ad4ea95dd4ea59ab1a56faa0`); NSIS installer `M Bots_0.1.0_x64-setup.exe` = `4.10 MB` (`< 100 MB`, SHA-256 `9f031ce7926e63f11b09f3461197860743025c67986460495177627c9c4b4ffe`) |
| Real Packaged 3-Binary Upgrade & Rollback ([upgrade.py](file:///C:/AI%20database/Mbot/docs/buckets/mu-01/upgrade.py)) | **PASS** | `24 (mbots-b20-rc.exe) → 26 → reopen with persisted Muse rows → restored 24` (47 tables exact, 55 v26 tables, 92 indexes, 16 workspace files exact) & `8 (mbots-b7.exe) → 26 → reopen → restored 8` (16 tables exact); `25 → 26` verified in Rust unit test |
| Official Scrubbed 50-Bot Windows Perf (`scripts/perf/run.mjs`) | **PASS** | Cold start median **`1,212 ms`** (`[1086, 1212, 1047, 1246, 1368]`, budget `<= 2,000 ms`); installer **`4.10 MB`** (`< 100 MB`); idle RAM **`422.71 MB`** (`mbots.exe` = `30.24 MB`); warm bot switching **`33.1 ms` median / `34.2 ms` p95** (`<= 100 ms`) |

---

## 3. Honest Disclosures & Deferred Items

- **Independent GPT-6.3 Astra Review:** Deferred while the ChatGPT subscription for `codex` is paused (no substitute model was used).
- **Platform Scope:** Native packaged build, real-binary upgrade/rollback, and 50-bot perf were verified on Windows 11 x64 (`win32`); Linux packaging remains to be run on a Linux host.
- **Deferred to Subsequent M Muse Buckets:**
  - `MU.02`: Dynamic Pinned Spaces (declarative live tracker cards) & Proactive Background Heartbeats.
  - `MU.03`: Voice Input & Realtime Voice Conversation Mode.
  - `MU.04`: Local-First Telegram & WhatsApp Connectors (allowlisted, tiered approval security).
  - `MU.05`: M Bots Mobile Companion `muse.*` RPC & streaming events over `mbots-mobile-v1` + exported `shared/mobile-protocol/muse-v1.json`.
