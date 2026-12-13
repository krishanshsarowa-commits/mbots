# B7 Runs while you sleep: Checkpoint

Branch: `b7-sleep` (not merged into `main`). Built by **Gemini 4 Neon**, security-audited and UI/UX-polished by **GPT 6.3 Astra**, and re-verified end to end against live signed-in Codex plus Linux, Windows, and macOS CI.

## Verified checks

| Check | Result |
|---|---|
| ESLint, TypeScript typecheck | Pass (0 errors, 0 warnings) |
| Frontend tests (Vitest) | **52/52 pass** (13 test files) |
| `cargo clippy --all-targets -- -D warnings`, `cargo test` | Clean on Linux, Windows & macOS; **84/84 pass** on Linux (`4.11 s` local / `9.55 s` CI), **71/71 pass** on Windows (`11.00 s` CI), plus New York DST scheduler checks |
| Live CLI scheduled automation smoke test (**Codex**) | **Pass** (`12.51 s`, isolated temp dir — real scheduled turn completed cleanly with `finish_check=Some(true)` and populated Morning Briefing with zero orphan processes) |
| GitHub Actions CI (`49121160591` on `4d17492`, Linux + Windows + macOS) | **Green** |
| Windows installer from CI (`M Bots_0.1.0_x64-setup.exe`) | **2.88 MB** (`< 100 MB` PASS; `+0.08 MB` vs B6) |
| Linux installers | `.deb` **4.39 MB** (local & CI), `.AppImage` **78.98 MB** (`< 100 MB` PASS) |
| Entry JS bundle | **92.48 kB gzip** (`automationsStore` `1.70 kB`, `AutomationEditorModal` `3.61 kB`, `MorningBriefingView` `3.68 kB`, `AutomationsView` `4.12 kB`, `browserAutomations` `5.43 kB` lazy-loaded; **zero new Rust crates, zero new npm dependencies**) |
| Cold start (median of 5, 50 minions) | **1573 ms** (`<= 2000 ms` PASS; runs `1881, 1536, 1820, 1573, 1497 ms`; faster than B6's `1606 ms`) |
| Settled Idle RAM PSS (3 proc, 50 minions) | **215.57 MB** (`+1.23 MB` vs B6's `214.34 MB`, tracked & minimized) |
| Layout & host isolation | All 5 screenshots (`docs/buckets/b7/`) visually inspected and verified unclipped at `1100×720` & `760×520`; zero jargon/filenames (`cron`, `AGENTS.md`, etc.) or unmasked secrets; real `~/MBots` & DB untouched; zero stray processes (`CLEAN_NO_MBOTS`) |

## What shipped in B7

- **Plain-English Scheduled Automations & Database Migration 8 (`src-tauri/src/db.rs`, `src-tauri/src/scheduler.rs`, `src/components/AutomationsView.tsx`, `src/components/AutomationEditorModal.tsx`):** Zero cron syntax and zero external crates. Schedule any teammate **Weekdays**, **Every day**, **Weekly** (day chips), **Every few hours**, or **Monthly** in local time, starting from 1-click business templates or custom prompts, with optional saved B6 **Show Me** browser workflows, 12-hour missed-run catch-up, atomic double-fire prevention, and an opt-in **Launch M Bots at sign-in** toggle.
- **Automatic Backup Models & Failover (`src-tauri/src/scheduler.rs`, `src/components/MinionProfile.tsx`, `src/components/ProvidersModal.tsx`):** Configure a backup AI provider & model per minion or app-wide. When the primary CLI fails or hits limits overnight, M Bots retries cleanly on the backup provider (skipping replay if any external side effect or delegation already ran) and labels the run transparently in Morning Briefing.
- **Finish Checks (`src-tauri/src/scheduler.rs`):** Validates non-empty meaningful deliverables and required topics/sections before completing a scheduled run, performing up to 1 safe draft-revision retry when something is missing and reporting the exact result on the run card.
- **Morning Business Briefing (`src/components/MorningBriefingView.tsx`, `src/components/Sidebar.tsx`, `src/components/ProfileMenuItems.tsx`):** Signature Moment #4 — scannable sidebar shortcut with unread counter badge, overnight summary metrics (`Completed`, `Needs approval`, `Used backup`, `Needs attention`), inline **Waiting for your approval** Approval Cards (`Approve & run` / `Decline` directly in the briefing), per-teammate overnight summaries, **Mark all read**, and one-click **Generate executive digest** by your lead minion.

## GPT 6.3 Astra security audit & UI/UX polish highlights (`3a7f1f7`..`4d17492`)

- **Autostart hardening (`3a7f1f7`, `338e2ce`):** Strict Linux `.desktop` and Windows Startup quoting against command/path injection, symlink/hardlink rejection, atomic startup-file replacement, and Windows registry safeguards.
- **Overnight approval & scheduler safety (`e254945`, `456cea5`):** Preserved overnight approval cards for up to 12 hours, enforced approval for scheduled browser interactions, prevented replay after external actions or delegation, added atomic run claims, restart recovery, catch-up safeguards, DST gap/repeat single-run verification, and clean cancellation on Stop/Exit.
- **Frontend reconciliation & UI/UX polish (`f277882`, `4d17492`):** Deferred `automationsStore` loading (trimming entry JS to **92.48 kB gzip** and cold start to **`1573 ms`**), reconciled live runs/approvals/chat updates, improved Briefing & Automations hierarchy (active schedules above starter templates, direct **Review request** / **Stop** controls, sticky modal footer, keyboard focus return, plain-English copy), and regenerated all 5 screenshots.

## Charter §6 security & boundary check

- **Enforced:** Scheduled runs use the restricted `ask` permission profile; sensitive Connected App and Browser actions never fire unattended overnight — they pause up to 12 hours on a single-use Approval Card in Morning Briefing and cleanly cancel on Stop or app exit; backup failover and finish-check retries never duplicate an already-executed external action; autostart entries are strictly opt-in and protected against path injection and symlinks.
- **Honest remaining notes:** Windows and macOS compiled and passed unit tests in CI (`49121160591`), while live interactive Codex execution and native Linux startup ran locally (native Windows startup behavior will be verified during your hands-on post-B7 Windows test). Finish checks validate non-empty output and required terms; the optional quality note guides the model rather than running a separate semantic judge.

## Goal check (Charter §2)

All **four signature moments** (*Hire your AI team*, *Team at work*, *Real actions*, and now *Runs while you sleep*) are complete inside a **`2.88 MB`** Windows / **`4.39 MB`** Linux `.deb` desktop app that cold-starts in **`1.57 s`** with 50 seeded minions and zero new crates or npm dependencies.

## Decision needed from you

- **Approve merging `b7-sleep` into `main`**, which also unlocks the planned **post-B7 full owner hands-on end-to-end test checkpoint** (we can publish a `v0.1.0-b7` preview release with the Windows `.exe`, Linux `.deb`/`.AppImage`, and `SHA256SUMS.txt` so you can test every feature end to end on Windows & Linux before we proceed to **Bucket B8: Ship it**!).
