# Bucket B.20 Owner Checkpoint — Full 2.0 Acceptance and Release Review

- **Status:** Approved by product owner (archived Windows 2.0 RC binary `mbots-b20-rc.exe`, SHA-256 `5411cdfa745157b0dfc138b7b96621ff64c21e6389e44049004237d9c8bf7eac`; NSIS installer `M Bots_0.1.0_x64-setup.exe`, `3.99 MB`, SHA-256 `10ea214664a9cd2bc84d749c4c8bdaaa692c553690e9965232faed7bd1315190`)
- **Branch:** `b-v2-20-release-acceptance`
- **Approved Plan:** [V2-B20-PLAN.md](V2-B20-PLAN.md)
- **Release Readiness & Unresolved Issues Register:** [V2-B20-RELEASE-READINESS.md](V2-B20-RELEASE-READINESS.md)
- **Interactive Gallery:** [v2-b20/index.html](v2-b20/index.html) (`6` scenes × dark/light × `1100×720` and `760×520`)
- **Performance Record:** [v2-b20/performance.json](v2-b20/performance.json)

## Owner Checkpoint Criteria

> *Repeat the five-minute walkthrough, all four B7 workflows, upgrade and recovery on Windows and Linux. Review performance, installer integrity, unresolved issues and release readiness.*

## What Was Delivered & Verified

- **Zero Schema Changes & Zero New Dependencies:** Schema remains locked at **v24** (`47` tables, `83` verified schema indexes); `0` new npm packages and `0` new Rust crates; zero defects surfaced in production code during acceptance testing.
- **Timed Five-Minute Walkthrough (`src/B20FullAcceptance.test.tsx`, `docs/buckets/v2-b20/verify.mjs`):** Repeated all 5 steps verbatim on synthetic **Northstar Studio** data (empty pipeline → Sales bot + lead → Library `Northstar Price Sheet v1` citation → decline v1, revise v2, **1 confirmed delivery** to **Local Test Inbox** with separate Decisions & Deliveries → linked **Thursday reminder** on both Deal & Calendar surviving full reload/restart → **Usage** attribution keeping `Estimated USD` and `Reported USD` separate) in **`2.68 s`** automated Chromium time, plus a separate **`--no-provider`** fresh install check.
- **All Four Protected B7 Signature Workflows:** Re-verified Hiring/Architect, Team at Work (Org Chart/delegation/channels), Connected Apps & Browser Show Me, and Schedules & Morning Briefing across Rust, Vitest, and Playwright.
- **Full Stack Regression Matrix (Windows 11 Native):**
  - **Rust:** `cargo clippy --locked --all-targets -- -D warnings` (`0` warnings), `cargo test --locked` (**142 passed; 0 failed; 7 ignored**), and **3-timezone determinism** (`UTC`, `America/New_York`, `Asia/Kolkata`: `20 × 3` tests passed).
  - **Frontend:** `npm run lint` (`0`), `npm run typecheck` (`0`), `npm run build` (`0` warnings, `116.5 KiB` entry JS gzip, `0` startup bytes for CRM/Library/Calendar/Usage/Computers), **43/43 Vitest files (194/194 tests passed)**, and **15 offline Chromium suites (`v2-b05`, `v2-b07`, `v2-b07-5`, `v2-b09`–`v2-b20`: 421 checks, 0 errors)**.
- **Real Packaged Upgrade, Recovery & Installer Integrity (`docs/buckets/v2-b20/upgrade.py`):**
  - Packaged Windows 2.0 RC `mbots.exe` (`10.54 MiB`, SHA-256 `5411cdfa…`) and NSIS installer `M Bots_0.1.0_x64-setup.exe` (**`3.99 MB`**, `< 100 MB` **PASS**, SHA-256 `10ea2146…`, currently unsigned pending B8).
  - Verified direct **B7 (`8`) → 2.0 RC (`24`) → restored B7 (`8`)** (all 16 B7 tables exact, 47 total tables, 83 indexes, 16 workspace files byte-identical, bots default `'fixed'`/`'pinned'`, remote routes & auto-distribute OFF, real B7 relaunch clean) and **B.19 (`24`) → 2.0 RC (`24`)** zero-drift continuity across all 47 populated tables.
- **Combined Fully Populated 2.0 Stress Performance (`docs/buckets/v2-b20/performance.json`):**
  - Official scrubbed 50-bot cold start **`501 ms`** median (`<= 2,000 ms` **PASS**).
  - Isolated clean 50-bot **`486 ms`** / `407.21 MiB` 24 s RAM vs **Combined Full 2.0 Stress Workspace** (`50` bots + `120` Library + `950` CRM + `60` schedules/`200` runs + `6` paired computers incl. 1 unavailable peer + `300` workload items + `400` network log rows): **`466 ms`** cold start / **`407.92 MiB`** 24 s RAM (`mbots.exe` `30.43 MiB`), warm bot switch **`33.2 ms`** median.

## Honest Pre-Release Gates (Tracked in `V2-B20-RELEASE-READINESS.md`)

- **Deferred / Not Run on This Windows Laptop:** Native Linux build/upgrade/perf (`.deb`/`.AppImage`), physical two-machine Windows ↔ Linux LAN/Tailscale/Cloudflare hardware pass, the 7 `#[ignore]` live vendor CLI / Chromium CDP tests, independent **GPT-6.3 Astra** audit (B.08–B.20, paused with ChatGPT subscription), B8 code signing & auto-updater, and separate owner approval for merging to `main`, bumping version, or publishing a release.
