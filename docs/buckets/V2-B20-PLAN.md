# Bucket B.20 Plan — Full 2.0 Acceptance and Release Review

- **Status:** Proposed (awaiting explicit owner approval before branching `b-v2-20-release-acceptance`)
- **Depends on:** B.01–B.19 (all approved; schema locked at **v24**, 47 tables, 83 verified schema indexes)
- **Owner Checkpoint (verbatim from `docs/SECTION-B.md`):**
  > *Repeat the five-minute walkthrough, all four B7 workflows, upgrade and recovery on Windows and Linux. Review performance, installer integrity, unresolved issues and release readiness.*

## 1. Scope & Guiding Rules

Bucket B.20 is a **pure acceptance, verification, stabilization, and release-readiness audit** across the entire M Bots 2.0 desktop stack (B.01–B.19) — **not** a feature bucket:
- **Zero schema changes** (stays strictly at SQLite schema v24: 47 tables, 83 indexes).
- **Zero new dependencies** (`package.json`, `package-lock.json`, `Cargo.toml`, `Cargo.lock` untouched).
- **Targeted defect fixes only** if an acceptance test uncovers a real defect or UX roughness; every fix is re-verified end-to-end.
- **Honest platform and review boundary:** Clearly separate everything verified live natively on this Windows 11 host from items that require a Linux host / GitHub Actions CI, two physical machines, live vendor CLI logins, or deferred independent **GPT-6.3 Astra** review.

## 2. Verification & Acceptance Plan

### A. Repeat the Five-Minute Walkthrough (Timed, Synthetic Data, Empty Pipeline + Fresh No-Provider Install)
Build an end-to-end acceptance suite (`src/B20FullAcceptance.test.tsx` + `docs/buckets/v2-b20/verify.mjs`) executing every step of `docs/SECTION-B.md`'s five-minute walkthrough verbatim using synthetic data (**Northstar Studio** + **Local Test Inbox**, incapable of sending real mail):
1. **Lead & Sales Bot:** Start from an empty CRM pipeline, pick or hire a Sales bot, and add **Northstar Studio** (company + primary contact + deal).
2. **Library Access & Live State:** Upload a price sheet into **Library**, grant Sales access (version `v1`), ask for a follow-up using that sheet, and verify live avatar state progression (`thinking` / `working` → `waiting for approval`, with colour/mono & reduced-motion support).
3. **Draft Inspection, Decline, Revise, Invalidate & Single Delivery:** Inspect the draft, source version (`v1`), customer, and recipient; **decline** v1, **revise** to v2 (verifying v1 approval is invalidated), **approve** v2 for a single delivery to the **Local Test Inbox**, and confirm both decisions (`rejected`, `approved`) and **exactly 1 delivery** in the customer history.
4. **Thursday Reminder & Full Restart Recovery:** Set a linked follow-up reminder for **Thursday**, confirm the **same occurrence** appears on both the **deal** and the **Calendar**, reload/reopen M Bots, and verify full recovery of the draft, deal, history, and Thursday reminder.
5. **Usage Attribution & Transparency:** Open **Usage** and verify which **bot**, **model**, **account**, and **computer** performed the work, with **measured** tokens clearly separated from **estimated** cost.
6. **Separate Fresh No-Provider Install (`--no-provider`):** Launch a fresh workspace with zero configured AI providers; verify the owner can still hire a bot, explore all 8 destinations (Team, Briefing, Calendar, Library, CRM, Connected Apps, Usage, Settings), and see clear next setup steps with zero console/page errors.
7. **Timed Walkthrough & Visual Gallery (`docs/buckets/v2-b20/index.html`):** Record end-to-end automated walkthrough timing, capture screenshots across **ceramic light** and **graphite dark** themes at `1100 × 720` and `760 × 520` (plus `880 × 576` 125% zoom + reduced motion, WCAG contrast, keyboard navigation, zero horizontal overflow, zero technical jargon or internal workspace filenames).

### B. Repeat All Four Protected B7 Signature Workflows
Confirm zero regressions across every B7 signature workflow end-to-end (Rust + Vitest + Chromium):
1. **Hire your AI team:** 3-step Hire modal, Team Architect custom roles & batch creation, plain-English instructions & memory tabs.
2. **Team at work:** Org Chart reporting lines, manager delegation cards, group Channels with `@mention` handoffs & loop guard.
3. **Real actions:** Connected Apps (`Off` / `Read only` / `Can act`, monochrome icons, revocation), mandatory Approval Cards, Minion Browser Show Me workflows & password redaction.
4. **Runs while you sleep:** Plain-English Schedules, Morning Briefing overnight summary & inline Approval Cards, automatic backup failover without repeating side effects, and finish checks.

### C. Full Cross-Bucket Code & Test Regression Matrix
- **Rust:** `cargo clippy --locked --all-targets -- -D warnings` (`0` warnings), full `cargo test --locked`, and **3-timezone determinism** (`UTC`, `America/New_York`, `Asia/Kolkata`) covering `usage_dashboard`, `b11_calendar`, `b16_lan`, `b17_remote`, `b18_tailscale`, and `b19_auto_distribute`.
- **Frontend:** `npm run lint` (`0`), `npm run typecheck` (`0`), `npm run build` (strict lazy chunk verification confirming `0` bytes of CRM, Library, Calendar, Usage, Computers/Workload JS load on initial 50-bot Team startup), full **43-file Vitest suite**, and **all prior Playwright regression suites** (`v2-b02` through `v2-b19`, honestly documenting protected `v2-b08`'s frozen 2026-12-20 clock covered by `B08AutoFallback.test.tsx`).

### D. Real Packaged Upgrade, Recovery & Installer Integrity (`docs/buckets/v2-b20/upgrade.py`)
- **Direct B7 → 2.0 RC → Rollback to B7 (`8 → 24 → restored 8`):** Launch real archived B7 (`mbots-b7.exe`, schema 8), populate all 16 B7 tables + workspace files, back up, upgrade directly under the packaged 2.0 RC binary (`mbots.exe`), verify all 16 original tables + 16 workspace files byte-identical, all 47 tables & 83 indexes created, all existing bots default strictly to `'fixed'` model + `'pinned'` computer + remote routes/auto-distribute OFF, reopen 2.0 RC cleanly, then restore the untouched v8 backup and relaunch `mbots-b7.exe`.
- **B.19 → 2.0 RC Continuity (`24 → 24`):** Verify archived `mbots-b19.exe` workspaces open identically under 2.0 RC with zero drift across all 47 tables.
- **Installer Integrity & Checksums:** Build fresh `npm run tauri build`, verify NSIS installer `< 100 MB`, record exact byte sizes and SHA-256 digests (`mbots.exe` + `M Bots_0.1.0_x64-setup.exe`), and audit Windows build reproducibility / B8 signing & verified-updater handoff readiness.

### E. Full Populated 2.0 Performance Benchmark (`docs/buckets/v2-b20/performance.json`)
Measure on an idle Windows 11 host with scrubbed `PATH` and nonexistent `MBOTS_CLI_*` overrides:
1. **Official scrubbed 50-bot harness** (`scripts/perf/run.mjs --no-build --json`): verify cold start `<= 2,000 ms` and installer `< 100 MB` (remove temporary `perf-results/win32.json` afterwards).
2. **Clean 50-bot vs Fully Populated 2.0 Stress Workspace:** Compare clean 50-bot cold start & `8 s` / `24 s` working set RAM against a **combined fully populated 2.0 workspace** containing:
   - `50` bots (`25` Auto / `25` Pinned),
   - `120` versioned & shared **Library** items + access grants/events,
   - `950` **CRM** records (companies, contacts, activities, deals, follow-ups, research notes, scores),
   - `60` **Schedules** + `200` scheduled runs,
   - `6` paired computers (**including an offline/unavailable computer**) + `300` `workload_queue_items` + `400` network activity entries.
3. **Warm bot switching** (`node docs/buckets/v2-b02/verify.mjs --timing-only`, 50 bots / 20 switches).
4. Record side-by-side comparison against the B7 Linux reference (`perf-results/linux.json`: `1,573 ms` cold start, `215.57 MB` PSS) and B.07.5–B.19 Windows progression.

### F. Unresolved Issues Register & Release Readiness Package
Write **`docs/buckets/V2-B20-CHECKPOINT.md`** and **`docs/buckets/V2-B20-RELEASE-READINESS.md`** covering:
- Complete B.01–B.20 traceability table,
- Exact **Verified on Windows 11** vs **Pending Linux Hardware / CI** vs **Pending Physical Two-Machine & Live 4-CLI Vendor Checks** vs **Pending Deferred GPT-6.3 Astra Audit (B.08–B.20)** register,
- **B8 (Code Signing & Verified Auto-Updates)** and **B9 (Phone Access Device Identity)** handoff alignment checklist,
- Explicit Go / No-Go release readiness summary for the product owner.

## 3. Exclusions (Out of Scope for B.20)
- Merging to `main`, tagging a release, bumping app version (`0.1.0 → 2.0.0`), or publishing GitHub release artifacts (requires separate explicit owner approval).
- Implementing B8 code-signing certificates/auto-updater or B9 Android/relay phone access.
- Running live vendor CLIs against personal accounts or faking Linux/two-machine hardware checks on a single Windows laptop.
