# Bucket `MU.02` — Owner Checkpoint: Dynamic Spaces & Proactive Background Heartbeats

- **Status:** Ready for owner review (awaiting explicit owner approval before starting `MU.03`)
- **Branch:** `mu-02-spaces-heartbeats` (branched from `mu-01-muse-core` at `b893691`, schema v26 → v27)
- **Plan:** [MU02-SPACES-HEARTBEATS-PLAN.md](file:///C:/AI%20database/Mbot/docs/buckets/MU02-SPACES-HEARTBEATS-PLAN.md)
- **Master Roadmap:** [M-MUSE-PLAN.md](file:///C:/AI%20database/Mbot/docs/M-MUSE-PLAN.md)
- **Visual Gallery:** [docs/buckets/mu-02/index.html](file:///C:/AI%20database/Mbot/docs/buckets/mu-02/index.html)
- **Performance Record:** [docs/buckets/mu-02/performance.json](file:///C:/AI%20database/Mbot/docs/buckets/mu-02/performance.json)

---

## 1. What Shipped in `MU.02`

1. **Additive SQLite Schema Migration `26 → 27` ([db.rs](file:///C:/AI%20database/Mbot/src-tauri/src/db.rs)):**
   - Wrapped in `BEGIN IMMEDIATE`; adds `muse_spaces`, `muse_space_widgets`, `muse_heartbeats`, and `muse_heartbeat_runs` plus 5 indexes (`idx_muse_spaces_pinned_order`, `idx_muse_space_widgets_space`, `idx_muse_heartbeats_enabled_next`, `idx_muse_heartbeat_runs_unread`, `idx_muse_heartbeat_runs_hb`) → **59 tables, 97 verified schema indexes** total.
   - Preserves all 26 prior migrations, defaults `ui_mode` to `"full"`, and keeps all Heartbeats strictly **OFF** by default (`enabled = 0`).
2. **Rust Declarative Spaces & Proactive Heartbeats Engine ([muse_spaces.rs](file:///C:/AI%20database/Mbot/src-tauri/src/muse_spaces.rs), [muse.rs](file:///C:/AI%20database/Mbot/src-tauri/src/muse.rs), [scheduler.rs](file:///C:/AI%20database/Mbot/src-tauri/src/scheduler.rs), [lib.rs](file:///C:/AI%20database/Mbot/src-tauri/src/lib.rs)):**
   - Registers 12 Tauri commands (`list_muse_spaces`, `create_muse_space_from_prompt`, `toggle_muse_space_pin`, `delete_muse_space`, `toggle_muse_checklist_item`, `list_muse_heartbeats`, `save_muse_heartbeat`, `set_muse_heartbeat_enabled`, `delete_muse_heartbeat`, `run_muse_heartbeat_now`, `acknowledge_muse_heartbeat_run`, `get_muse_heartbeat_runs`).
   - **Sandboxed Declarative Spaces:** Plain-English Space creation (from sidebar `+ New` or directly in M Muse chat) creates pinned live dashboards hydrated straight from M Bots' SQLite tables (`kpi_strip`, `crm_deals`, `pending_approvals`, `upcoming_schedules`, `library_recent`, `team_roster`, and persistent interactive `checklist`) — zero arbitrary JS/HTML/eval execution and zero raw user SQL.
   - **Proactive Heartbeats (Quiet When Calm):** Opt-in starter Heartbeats (`Approval nudge`, `Sales pipeline watch`, `Morning pulse`, `Budget watch`, `Schedule digest`) + custom Heartbeats integrated into `scheduler.rs::tick_once` (zero extra threads, fast-path indexed check). Calm checks with `quiet_when_calm = true` update `last_status = "calm"` without emitting noisy unread alerts; attention checks surface actionable `Handle` / `Dismiss` alerts.
3. **Strictly Lazy UI ([MuseSpaceView.tsx](file:///C:/AI%20database/Mbot/src/components/MuseSpaceView.tsx), [MuseHeartbeatsPanel.tsx](file:///C:/AI%20database/Mbot/src/components/MuseHeartbeatsPanel.tsx), [MuseWorkspace.tsx](file:///C:/AI%20database/Mbot/src/components/MuseWorkspace.tsx), [museStore.ts](file:///C:/AI%20database/Mbot/src/stores/museStore.ts), [museApi.ts](file:///C:/AI%20database/Mbot/src/lib/museApi.ts), [browserMuse.ts](file:///C:/AI%20database/Mbot/src/lib/browserMuse.ts)):**
   - All MU.02 UI stays inside the lazy `MuseWorkspace` boundary (`21.30 kB` gzip; **0 bytes** loaded on initial 50-bot Full M Bots startup; entry JS `index-COQVu6K-.js` = `120.29 kB` gzip).
   - Zero new npm or Rust dependencies; zero protected baseline files touched; zero technical jargon anywhere in visible UI.

---

## 2. Verification Summary

| Verification Gate | Result | Exact Evidence |
|---|---|---|
| Rust Clippy (`--locked --all-targets -- -D warnings`) | **PASS** | `0` warnings |
| Rust Unit & Integration Tests (`cargo test --locked`) | **PASS** | **151 / 151 passed** (`7` live-CLI ignored, `0` failed), including `migration_26_to_27_adds_muse_spaces_and_heartbeats_preserving_mu01` & `mu02_spaces_declarative_hydration_checklist_and_quiet_vs_attention_heartbeats` |
| 3-Timezone Rust Checks (`UTC`, `America/New_York`, `Asia/Kolkata`) | **PASS** | `usage_dashboard::tests` (14), `migration_26_to_27`, and `mu02_spaces` passed in all 3 zones |
| Frontend ESLint, TypeScript & Vite Build | **PASS** | `0` ESLint errors, `0` TS errors; `index-COQVu6K-.js` = `120,289 B` gzip; `MuseWorkspace-DmyqPVZG.js` = `21,297 B` gzip |
| Full Vitest Suite (`--maxWorkers=2`) | **PASS** | **47 / 47 files, 203 / 203 tests passed** (including new [MU02SpacesHeartbeats.test.tsx](file:///C:/AI%20database/Mbot/src/MU02SpacesHeartbeats.test.tsx)) |
| Offline Chromium Walkthrough (`docs/buckets/mu-02/verify.mjs`) | **PASS** | `6` checks (`--capture`) + `1` check (`--no-provider --capture`), `0` console/page errors, `0` WCAG contrast issues, `0` overflow/jargon, verified **0 bytes** of M Muse JS loaded on 50-bot Full Team startup; all 6 PNGs visually inspected |
| Prior Bucket Playwright Regressions | **PASS** | All **17** suites passed (`mu-01`, `b9-m01`, `v2-b05`, `v2-b07`, `v2-b07-5`, `v2-b09`–`v2-b20`; `v2-b08` skipped due to frozen 2026-12-20 clock, covered by `B08AutoFallback.test.tsx`) |
| Packaged Windows Build (`npm run tauri build`) | **PASS** | `mbots.exe` = `11,503,616 B` (`10.97 MiB`, SHA-256 `42110b90a734a19e29b951b0eede83bc0ffc60be6b6dc860e82dd9801fe8572a`); NSIS installer `M Bots_0.1.0_x64-setup.exe` = `4.14 MB` (`< 100 MB`, SHA-256 `5fc0b1905b838b9525596ec9f7bb5a6df1da22204f52feb8df63e11dd3005470`) |
| Real Packaged 3-Binary Upgrade & Rollback ([upgrade.py](file:///C:/AI%20database/Mbot/docs/buckets/mu-02/upgrade.py)) | **PASS** | `26 (mbots-mu01.exe) → 27 → reopen with persisted Spaces & Heartbeats → restored 26` (all **55/55** populated prior tables & `16/16` workspace files exact) & `8 (mbots-b7.exe) → 27 → reopen → restored 8` (`16/16` tables exact) |
| Official Scrubbed 50-Bot Windows Perf (`scripts/perf/run.mjs`) | **PASS** | Cold start median **`1,172 ms`** (`[1208, 1142, 1031, 1306, 1172]`, budget `<= 2,000 ms`); installer **`4.14 MB`** (`< 100 MB`); idle RAM **`423.85 MB`** (`mbots.exe` = `30.32 MB`); warm bot switching **`33.1 ms` median / `34.8 ms` p95** (`<= 100 ms`) |

---

## 3. Honest Disclosures & Next Buckets

- **Independent GPT-6.3 Astra Review:** Deferred while the ChatGPT subscription for `codex` is paused (no substitute model was used).
- **Platform Scope:** Native packaged build, real-binary upgrade/rollback, and 50-bot perf were verified on Windows 11 x64 (`win32`); Linux packaging remains to be run on a Linux host.
- **Queued Next (awaiting explicit owner approval):**
  - `MU.03`: Voice Input & Realtime Voice Conversation Mode (native OS/Web Speech zero-cost default + optional offline local Whisper/Piper or cloud Realtime API key in OS SecretStore).
  - `MU.04`: Local-First Telegram & WhatsApp Connectors (allowlisted, tiered approval security).
  - `MU.05`: M Bots Mobile Companion API (`muse.*` over `mbots-mobile-v1` + exported `shared/mobile-protocol/muse-v1.json`).
