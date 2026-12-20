# Bucket B.08 Owner Checkpoint — Automatic Model Selection & Safe Fallback

- **Branch:** `b-v2-08-auto-model-fallback` (commit `2d65095`, branched from `6273e32` on `b-v2-07-5-nothing-ui-picker`)
- **Status:** **Approved by product owner · 20 December 2026**
- **Builder:** Gemini 4 Neon (operating independently per explicit owner authorization while the owner's ChatGPT subscription is paused)
- **Independent GPT-6.3 Astra Review:** **Deferred** — `codex` provider unavailable while owner's ChatGPT subscription is paused; no substitute model was used. Full adversarial self-audit completed below.
- **Archived Windows Reference Binary:** `mbots-b08.exe` (schema 13, `8,807,936` bytes, SHA-256 `6d9af598fd810f5c9b679a09f7f68c687fea0eaf6f80991cbbe4222eadc6da3f`) archived before B.09 planning.
- **Protected Baseline & Dependencies:** Zero new npm or Rust dependencies; `package.json`, `package-lock.json`, `src-tauri/Cargo.toml`, `src-tauri/Cargo.lock`, `src-tauri/tauri.conf.json`, `.github/workflows/*`, and prior bucket artifacts (`v2-b02`–`v2-b07.5`) remain untouched.

---

## 1. What B.08 Delivers

1. **Fixed or Auto model selection across Chat, Hire Step 3, and Bot Profile**
   - Added **Auto** mode alongside **App default** and named fixed accounts inside the custom Nothing OS model picker (`ModelPickerTrigger` / `ModelPickerPopover`), showing live `Current pick`, plain-English selection reason, Auto cost preference badge, safe-fallback explanation, and Effort locked to Default.
   - Backup model pickers (`mode="backup"`) never offer Auto.
   - All existing bots stay strictly `model_selection_mode = 'fixed'` on upgrade (`12 → 13` and `8 → 13`); Fixed bots never silently switch providers and fall back only to an explicit configured backup (and still reject disabled pinned accounts without silent fallback).
2. **Workspace Auto Cost Preference & Per-Account Allow in Auto**
   - Added the **Automatic model selection (Auto)** 3-way segmented control (`Balanced` default, `Save cost`, `Best quality`) in AI Providers (`settings.auto_cost_preference`).
   - Added per-account **Allow in Auto** switches (`provider_accounts.auto_eligible`, default `true` / `1`) with a `Manual only` indicator when excluded — opted-out accounts remain available for manual fixed pinning.
3. **Deterministic Local Auto Router & Plain-English Selection Reasons**
   - Implemented in `src-tauri/src/routing.rs` (and mirrored for offline browser preview in lazy chunk `src/lib/browserRouting.ts`) with zero extra LLM calls and zero fabricated quota/pricing data.
   - Scores eligible ready accounts using task complexity tier (`quick`, `standard`, `deep`, `tool_action`), collapsed B.07 shared-subscription quota limits (skipping sibling accounts sharing a `>= 98%` exhausted `sha256:` fingerprint and reporting `limit unknown` when absent), B.07 open spend budget warnings, Auto cost preference, and 2-minute transient failure cooldowns.
   - Stores bounded plain-English `selection_reason` on `messages`, `channel_messages`, `automation_runs`, and `usage_records` without ever interpolating user prompt text or raw `sha256:` vendor fingerprints.
4. **Unified `FallbackFence` & Hard Stop After Side Effects**
   - Enforced across Chat (`lib.rs`), Delegations (`team.rs`), Channels (`team.rs`), Schedules & Morning Briefing (`scheduler.rs`), and Connected Apps / Payments / Browser mutations (`mcp_gateway.rs`).
   - **Before side effects:** Clean primary failures fall back safely at most once (`used_backup` or `used_auto_fallback`, capped at 2 attempts total), recording every attempt separately in `usage_records` (`chat_failover`, `delegation_failover`, `channel_failover`, `schedule_failover`).
   - **After side effects:** Any external app call, payment attempt, browser mutation, delegation dispatch, CLI tool invocation, owner decline/cancel, or partial output triggers a fail-closed hard stop (`blocked_after_action`) with **zero duplicate action**, persisted across restarts and surfaced via prominent `Stopped — no automatic retry` / `No automatic retry` notices across Chat, Channels, Schedules, Morning Briefing, and Usage Activity.
5. **SQLite Schema Migration 12 → 13**
   - Added `minions.model_selection_mode`, `provider_accounts.auto_eligible`, `selection_mode`/`selection_reason`/`fallback_state`/`fallback_reason` on `messages`, `channel_messages`, and `automation_runs`, and `selection_mode`/`selection_reason`/`fallback_state` on `usage_records`.

---

## 2. Verification Evidence (Strictly Separated by Environment)

### A. Real Packaged Windows 11 Executables (Native Verification)
- **Host:** Microsoft Windows 11 Home Single Language (`10.0.26300`), Intel Core 7 240H (16 logical CPUs), 15.7 GiB RAM.
- **Packaged Windows Release Build (`npm run tauri build`):**
  - `src-tauri/target/release/mbots.exe`: `8,807,936` bytes (`8.40 MiB`), SHA-256 `6d9af598fd810f5c9b679a09f7f68c687fea0eaf6f80991cbbe4222eadc6da3f`.
  - NSIS installer `M Bots_0.1.0_x64-setup.exe`: `3,438,851` bytes (`3.28 MiB`, budget `< 100 MB` **PASS**), SHA-256 `76c3c5dd4aa9f6b1d67750135b4e778473cfae3ec4f2b09cba5b44e58609627c`.
- **Real 3-Binary Upgrade & Rollback (`python docs/buckets/v2-b08/upgrade.py`):**
  - Executables verified (3 distinct SHA-256 digests):
    - Real B7 (schema 8, commit `9655da97`): `bb2331670d67f6136fef8569b1bf5f247ee21f133663d89e980b76822de28bde`
    - Archived B.07.5 (schema 12): `9f8fc6426bcdace4e259e15f56c500673504502ec6a4d73ad94ccb5ba5d5e777`
    - Candidate B.08 (schema 13): `6d9af598fd810f5c9b679a09f7f68c687fea0eaf6f80991cbbe4222eadc6da3f`
  - **`12 → 13 → restored 12`:** Passed all 22 tables exact row equality, all 50 minions kept `model_selection_mode='fixed'` and `reasoning_effort='high'` preserved, all 5 accounts defaulted `auto_eligible=1`, persisted `Auto` + `auto_eligible=0` + `auto_cost_preference='save_cost'` + `blocked_after_action` across candidate reopen without altering `usage_budgets`/`usage_budget_alerts` or 16 workspace file SHA-256 hashes, then restored untouched schema-12 backup cleanly and reopened under archived B.07.5.
  - **`8 → 13 → restored 8`:** Passed all 16 original schema-8 tables exact row equality across `8 → 9 → 10 → 11 → 12 → 13`, all 50 minions kept `model_selection_mode='fixed'`, 16 workspace files unchanged, clean reopen, then restored untouched schema-8 backup cleanly and relaunched real B7.
- **Executable-Isolated Windows 50-Bot Performance (`docs/buckets/v2-b08/performance.json`):**
  - Official scrubbed harness (`scripts/perf/run.mjs --skip-build`): Cold start **`489 ms` median** (`596, 475, 468, 511, 489 ms`, budget `<= 2,000 ms` **PASS**), Idle RAM working set `417.11 MiB` (`mbots.exe` `29.52 MiB` + 6 WebView2 processes), NSIS `3.28 MiB` (**PASS**).
  - Same-session isolated comparison (B.07.5 vs B.08):
    - Standalone 5-run cold start: B.07.5 `533 ms` vs B.08 `545 ms`.
    - Paired 10-pair alternating cold start: B.07.5 `510 ms` vs B.08 `563 ms`.
    - 8 s working set (7 proc): B.07.5 `412.54 MiB` vs B.08 `409.47 MiB` (`-3.07 MiB`).
    - 24 s settled working set (7 proc): B.07.5 `399.20 MiB` (`mbots.exe` `29.36 MiB`) vs B.08 `398.46 MiB` (`mbots.exe` `29.42 MiB`, `-0.74 MiB`).
  - Warm bot switching (50 bots, 20 samples): **`33.3 ms` median / `34.3 ms` p95**.
  - Frontend bundles: Entry JS `113.32 kB` gzip (`+1.28 kB` over B.07.5 `112.04 kB`); lazy chunks `ModelPickerPopover` (`6.76 kB`), `browserRouting` (`4.32 kB`), `UsageView` (`14.15 kB`), `browserUsage` (`12.69 kB`) confirmed unrequested at Team startup.

### B. Native Rust Unit & Cross-Platform Mock-CLI Integration Tests
- `cargo clippy --locked --manifest-path src-tauri/Cargo.toml --all-targets -- -D warnings`: **0 warnings, 0 errors**.
- `cargo test --locked --manifest-path src-tauri/Cargo.toml`: **107 passed; 0 failed; 6 ignored** (including Migration 12→13 validation, fixed-stays-fixed & explicit-backup-only, Auto shared-limit collapse/cost preference/exclusions/budget warnings, cooldown recovery, `FallbackFence` precedence, and cross-platform Windows `.cmd` mock-CLI end-to-end tests proving clean Auto failover + failure-after-side-effect hard stop with zero backup invocation persisting across on-disk SQLite reopen).
- Multi-timezone `usage_dashboard::tests` (`UTC`, `America/New_York`, `Asia/Kolkata`): **14/14 × 3 passed**.

### C. Frontend Static Checks, Vitest & Offline Chromium Playwright Walkthroughs
- `npm run lint`: **0 warnings, 0 errors**.
- `npm run typecheck`: **0 errors**.
- `npx vitest run --maxWorkers=2`: **31/31 test files · 159/159 tests passed** (including 4 new B.08 suites in `src/B08AutoFallback.test.tsx`).
- Offline Chromium Playwright walkthroughs (reduced motion, WCAG contrast, overflow, privacy sentinel & raw fingerprint non-leakage):
  - `docs/buckets/v2-b08/verify.mjs --capture`: **41/41 checks passed, 0 errors** (10 scenes × light/dark × `1100×720`/`760×520` + `880×576` 125% zoom; interactive gallery at `docs/buckets/v2-b08/index.html`).
  - `docs/buckets/v2-b08/verify.mjs --capture --no-provider`: **4/4 checks passed, 0 errors**.
  - Regression suites: `v2-b05/verify.mjs` (`44/44`), `v2-b07/verify.mjs` (`36/36`), `v2-b07-5/verify.mjs` (`56/56`), `v2-b07-5/verify.mjs --no-provider` (`12/12`) — **0 regressions**.

### D. Explicitly Unverified on This Host
- **Linux and macOS native builds / installers** (`.AppImage`, `.deb`, `.dmg`) were not built on this Windows 11 host; cross-platform Rust/SQLite logic is unchanged in platform surface and compiles cleanly on Windows MSVC.
- **6 `#[ignore]` live vendor CLI / live Chromium CDP tests** (intentionally skipped to preserve host/account isolation).
- **Independent GPT-6.3 Astra code review** (temporarily deferred while owner's ChatGPT subscription is paused).

---

## 3. Adversarial Self-Audit Notes (Issues Found & Fixed Before Checkpoint)
1. **Unnecessary CLI probe on scheduled Auto runs (`scheduler.rs:878`):** Caught by the new Windows mock-CLI failover test (`mock-codex-fail.cmd` ran 3× instead of 1× because `detect_provider_accounts` ran when `provider_account_id` was `None` on Auto bots). Fixed by gating `detect_provider_accounts` to `ModelSelectionMode::Fixed` and warming the routing readiness cache when it runs.
2. **Startup lazy-chunk regression (`browserAutomations.ts`):** Caught by `v2-b08/verify.mjs`'s startup network guard (`browserAutomations.ts` statically imported `browserRouting.ts` → `browserUsage.ts`, pulling `43 kB` into Team startup). Fixed by dynamically importing `./browserRouting` inside `runAutomationNow()` and `generateMorningBriefing()`.
3. **Post-delegation synthesis failure usage audit (`team.rs:1510`):** Tightened `delegation_synthesis` error handling so a manager failure after delegations already ran records `fallback_state = "blocked_after_action"` in `usage_records`.
4. **Backward compatibility with B.06/B.07.5 contracts:** Kept `schedule_failover` label `'Backup failover'` in `UsageView.tsx` and preserved 4-arg `setProviderAccount` invocation for Fixed selections so all 155 existing tests pass unmodified.
5. **Visual gallery polish:** Tightened Auto card spacing in `ModelPickerPopover.tsx` so the live pick + `Adjust Auto settings in AI Providers…` link fit cleanly above the fold at `1100 × 720`, and scrolled Usage Activity into view so all 3 attempt rows are clearly visible.

---

## 4. Next Step
**B.08 approved on 20 December 2026.** Planning **Bucket B.09 (Library for uploads and bot outputs)** in [V2-B09-PLAN.md](V2-B09-PLAN.md); awaiting explicit owner approval of the B.09 plan before starting implementation. Do not merge to `main`, bump version, or publish a release without explicit approval.
