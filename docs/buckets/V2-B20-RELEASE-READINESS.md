# M Bots 2.0 — Full Acceptance & Release Readiness Review (Bucket B.20)

- **Date:** 22 December 2026
- **Branch:** `b-v2-20-release-acceptance` (branched from approved B.19 tip `6418f69`)
- **Database Schema:** Locked at **v24** (`47` tables, `83` verified schema indexes, migrations 1–24 tested end-to-end)
- **Dependencies Added in 2.0 (B.08–B.20):** **`0` new npm packages · `0` new Rust crates**
- **Release Readiness Status:** **Windows 11 Desktop RC Verified · Pending Pre-Release External Gates (Linux Native/CI, Physical Two-Machine Hardware Pass, Deferred GPT-6.3 Astra Audit, Code Signing & Owner Merge Approval)**

---

## 1. Five-Minute Walkthrough Acceptance Result

Executed end-to-end verbatim from `docs/SECTION-B.md` on synthetic data (**Northstar Studio** + **Local Test Inbox**) in both Vitest (`src/B20FullAcceptance.test.tsx`) and offline Chromium (`docs/buckets/v2-b20/verify.mjs`):

| Step | Requirement (`docs/SECTION-B.md`) | Verified Evidence | Status |
|---|---|---|---|
| **1** | Empty pipeline → pick/hire Sales bot → add lead **Northstar Studio** | Created `Northstar Studio` company, `Sarah Chen` (`opted_in`), and `$36,500` `Northstar Studio 50-Seat Plan` deal assigned to Sales bot `Bramble` from an empty pipeline (`b20-01-walkthrough-crm-lead-*`) | **PASS** |
| **2** | Grant Sales access to **Library** price sheet (`v1`) → ask for follow-up → live state & citation | Granted `Northstar Price Sheet (v1)` strictly to Sales Executive on an isolated provider; `Bramble` cited `Northstar Price Sheet · v1` inline with clickable Library jump (`b20-02-walkthrough-library-chat-*`) | **PASS** |
| **3** | Inspect draft, source version & recipient → decline v1, revise v2, approve **1** delivery to **Local Test Inbox** | Verified `DECISIONS (2)` (`Rejected · v1` + `Approved · v2` with notes) and `CONFIRMED DELIVERIES (1)` (`Local Test Inbox · v2`, `Northstar Price Sheet (v1)`) strictly separated (`b20-03-walkthrough-review-delivery-*`) | **PASS** |
| **4** | Set **Thursday reminder** → same occurrence on deal & Calendar → full reload/restart recovery | Verified Thursday follow-up appears on both Deal and Calendar as one canonical occurrence and recovers completely after full page reload & full Zustand store reset (`b20-04-walkthrough-calendar-recovery-*`) | **PASS** |
| **5** | Open **Usage** → bot, model, account, computer attribution; measured vs estimated kept separate | Verified `Bramble`, model, account, `This computer`, `Estimated USD` (`Unknown` when unpriced — never invented), and `Reported USD` (`$0.00`) side-by-side (`b20-05-walkthrough-usage-*`) | **PASS** |
| **Fresh Install** | Separate `--no-provider` check: hire a bot, explore destinations, find setup steps | Hired a bot with `0` configured providers, navigated all 8 destinations cleanly, and verified clear install/sign-in setup guidance with honest isolation labels (`b20-06-no-provider-fresh-*`) | **PASS** |
| **Timing & UX** | Timed without coaching; zero dead ends, overflow, contrast defects, or jargon | Automated full 5-step Chromium walkthrough completed in **`2.68 s`** (`25 + 4` checks, `0` console/page errors across dark/light × `1100×720` / `760×520` + `880×576` 125% zoom & reduced motion) | **PASS** |

---

## 2. Protected B7 Signature Workflows Re-Verification

All four protected B7 workflows (`docs/SECTION-B.md`, `docs/buckets/B7-CHECKPOINT.md`) remain intact alongside all 2.0 capabilities:

1. **Hire your AI team (B1/B3):** 3-step Hire modal, Team Architect custom roles & batch hiring, plain-English instructions & memory tabs — verified in `src/App.test.tsx` (`16/16`), `src/components/TeamArchitectModal.test.tsx` (`3/3`), `src/B20FullAcceptance.test.tsx`, and Rust `architect::tests`.
2. **Team at work (B4):** Org Chart reporting lines, manager delegation cards, group Channels with `@mention` handoffs & loop guard — verified in `src/App.test.tsx`, `src/stores/teamwork.test.ts`, and `src/B20FullAcceptance.test.tsx`.
3. **Real actions & Browser (B5/B6):** Connected Apps (`Off` / `Read only` / `Can act`, monochrome icons, revocation), mandatory Approval Cards, Show Me browser workflows & password redaction — verified in `src/B04ConnectedApps.test.tsx`, `src/stores/appsStore.test.ts`, `src/stores/browserStore.test.ts`, and Rust `apps::tests` / `browser::tests` / `cdp::tests`.
4. **Runs while you sleep (B7):** Plain-English Schedules, Morning Briefing overnight summary & inline Approval Cards, safe backup failover without duplicate side effects, finish checks, and DST/month-end handling — verified in `src/stores/automationsStore.test.ts`, `src/B08AutoFallback.test.tsx`, `src/B11Calendar.test.tsx`, `src/B20FullAcceptance.test.tsx`, and Rust `scheduler::tests` (3 timezones).

---

## 3. Packaged Windows 11 Installer Integrity, Upgrade & Recovery

| Artifact / Path | Size | SHA-256 Digest | Budget / Gate |
|---|---|---|---|
| `src-tauri/target/release/mbots.exe` (`mbots-b20-rc.exe`) | `11,054,080 B` (`10.54 MiB`) | `5411cdfa745157b0dfc138b7b96621ff64c21e6389e44049004237d9c8bf7eac` | Clean release build |
| `src-tauri/target/release/bundle/nsis/M Bots_0.1.0_x64-setup.exe` | `4,187,483 B` (`3.99 MB`) | `10ea214664a9cd2bc84d749c4c8bdaaa692c553690e9965232faed7bd1315190` | `< 100 MB` **PASS** *(unsigned — B8 signing separate)* |
| Direct B7 (`mbots-b7.exe`, schema 8) → 2.0 RC (schema 24) → **Restore B7** | 50 bots, all 16 B7 tables, 16 workspace files | `bb233167…` → `5411cdfa…` → `bb233167…` | **PASS** — all 16 B7 tables exact, 47 total tables, 83 indexes, bots default `'fixed'`/`'pinned'`, remote routes & auto-distribute OFF, real B7 relaunch clean |
| B.19 (`mbots-b19.exe`, schema 24) → 2.0 RC (schema 24) **Continuity** | 50 bots, all 47 populated tables, 16 workspace files | `204e50d8…` → `5411cdfa…` | **PASS** — zero drift across two reopens |

---

## 4. Full 2.0 Performance & Lazy-Loading Summary (Windows 11 Native)

| Metric | Measured (2.0 RC) | Reference / Budget | Status |
|---|---|---|---|
| Official scrubbed 50-bot cold start (`scripts/perf/run.mjs --no-build`) | **`501 ms`** median (`487, 527, 458, 507, 501 ms`) | `<= 2,000 ms` (B7 Linux ref: `1,573 ms`) | **PASS** |
| Executable-isolated clean 50-bot cold start | **`486 ms`** median (`505, 464, 512, 486, 448 ms`) | `<= 2,000 ms` | **PASS** |
| **Combined Full 2.0 Stress Workspace** cold start *(50 bots + 120 Library + 950 CRM + 60 schedules/200 runs + 6 paired incl. 1 unavailable peer + 300 workload + 400 net log)* | **`466 ms`** median (`437, 463, 500, 505, 466 ms`) | `<= 2,000 ms` (zero degradation vs clean) | **PASS** |
| Settled 24 s working set RAM (7 proc, clean vs full 2.0 stress) | **`407.21 MiB`** clean (`mbots.exe` `29.88 MiB`) vs **`407.92 MiB`** stress (`mbots.exe` `30.43 MiB`) | Tracked & minimized (`+0.71 MiB` delta; B7 Linux PSS ref `215.57 MB`) | **TRACKED** |
| Warm bot switching (`50` bots, `20` switches) | **`33.2 ms`** median / **`34.2 ms`** p95 | Fast interactive switching | **PASS** |
| Main entry JS gzip (`dist/assets/index-*.js`) | **`116.5 KiB`** (`119,329 B`) | `0` bytes of CRM/Library/Calendar/Usage/Computers loaded at startup | **PASS** |

---

## 5. Complete Bucket Traceability (B.01–B.20)

| Range | Buckets | Verification Summary |
|---|---|---|
| **Foundation & UI** | B.01–B.04 | Approved; Nothing OS monochrome/red design, Colour/Mono live pixel avatars, Connected Apps monochrome icons & revocation |
| **Providers, Usage & Auto** | B.05–B.08 (incl. B.07.5) | Approved; multi-account isolation, auditable local/imported usage, budgets & shared quota collapse, custom picker, deterministic Auto & side-effect fence |
| **Library & Knowledge** | B.09–B.10 | Approved; managed Library previews, versions/restore, role/bot ACLs, execution isolation blocking non-isolated CLIs on protected files |
| **Calendar & CRM** | B.11–B.15 | Approved; unified Day/Week/Month Calendar (3-TZ tested), Contacts/Companies/History, Deals Kanban & List, Automated Follow-ups with Local Test Inbox, AI Research/Scoring/Forecasts/Reports |
| **Multi-Computer** | B.16–B.19 | Approved; encrypted X25519/ChaCha20-HMAC-SHA256 LAN pairing, remote execution & mid-approval disconnect reconciliation, optional Tailscale/Cloudflare routes with independent LAN, automatic workload distribution with offline safety & no duplicate actions |
| **Release Review** | **B.20** | **Ready for owner review** — 142 Rust tests (+ `20 × 3` 3-TZ), 43 Vitest files (194 tests), 15 Playwright suites (421 checks, 0 errors), real Windows upgrade/rollback & combined full 2.0 stress performance verified |

---

## 6. Unresolved Issues & Explicit Pre-Release Gates Register

No critical or blocking functional regressions were found on Windows 11. The following items remain **explicitly open** before any public or private 2.0 release:

| # | Gate / Known Item | Current Status | Owner / Next Action Required |
|---|---|---|---|
| **G1** | **Linux native packaging, upgrade/rollback & perf (`.deb` / `.AppImage`)** | Not run on this single Windows 11 machine | Run `cargo clippy/test`, `npm run tauri build`, `docs/buckets/v2-b20/upgrade.py`, and `scripts/perf/run.mjs` on Linux hardware or GitHub Actions CI (`ci.yml`) |
| **G2** | **Physical two-machine Windows ↔ Linux multi-computer runs** | Verified on Windows 11 over live encrypted loopback TCP & mock-CLI route probes; untested across two physical hosts | Run physical Windows ↔ Linux pairing, remote execution, Tailscale Grants, Cloudflare Tunnel + Access, and two-machine workload offline test when second host is ready |
| **G3** | **Live signed-in 4-CLI vendor & live Chromium CDP smoke tests (`7 #[ignore]` tests)** | Intentionally skipped in unattended runs to avoid touching personal accounts | Run `cargo test -- --ignored --nocapture` manually with disposable test accounts before public ship |
| **G4** | **Independent GPT-6.3 Astra audit (B.08–B.20)** | Explicitly deferred per owner instruction while ChatGPT subscription is paused (no substitute reviewer used) | Trigger GPT-6.3 Astra review across `6273e32..HEAD` once subscription resumes |
| **G5** | **Historical `docs/buckets/v2-b08/verify.mjs` wall-clock fixture expiry** | Protected prior-bucket script hardcoded `ANCHOR_MS = 2026-12-20T10:30:00Z` (expired 2026-12-21); left untouched per protected-files rule; all B.08 logic passes in `B08AutoFallback.test.tsx` | Optional post-acceptance cleanup if owner wants historical `v2-b08/verify.mjs` updated to relative timestamps |
| **G6** | **B8 Code Signing & Verified Auto-Updates** | Windows NSIS installer (`3.99 MB`) is currently **unsigned** (`signed: false`); SHA-256 recorded | Complete **Bucket B8** (signing certificates, SHA-verified updater with rollback) prior to public distribution |
| **G7** | **B9 Phone Access Coordination** | `local_device_identity` device ID, fingerprint, and X25519/ChaCha20-HMAC-SHA256 pairing protocol are in place and compatible; no phone build or cloud relay included | Coordinate B9 Android/relay access in its dedicated bucket |
| **G8** | **Merge to `main`, Version Bump (`0.1.0 → 2.0.0`), and Release Tag** | Still on feature branch `b-v2-20-release-acceptance`; `main` untouched | Requires separate explicit owner Go / No-Go approval |
