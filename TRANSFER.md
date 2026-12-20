# M Bots — Device Transfer & Next-Session Handover Guide

- **Prepared:** 20 December 2026
- **Private Repository:** `https://github.com/krishanshsarowa-commits/mbots.git`
- **Active Branch:** `b-v2-07-5-nothing-ui-picker`
- **Current Gate:** **B.07.5 is `APPROVED` by GPT-6.3 Astra (Review #5) and STOPPED awaiting explicit owner acceptance before planning or starting B.08.**

> **Security notice:** Zero secrets, API keys, OAuth tokens, CLI credential files, or personal `~/MBots` runtime data are stored in this repository. All 16 project branches and tags have been pushed cleanly to `origin`.

---

## 1. Exact State & Branch Map

### B.07.5 Approved Candidate Summary
- **Active branch:** `b-v2-07-5-nothing-ui-picker` (branched from approved B.07.5 plan commit `60f8949a1acfec1c244e71ed17d6738160febca3`, which sits atop approved B.07 `5437b37`).
- **Astra-approved code & binary commit:** `2d16e09a375e596253e974178e1cb5837a53b06d`
  - Packaged Linux binary SHA-256 (`src-tauri/target/release/mbots`): `0ab019847f7d379fc1212e3b74ad94cf4a3842d6f48a7ad0f8e094424c7c6cd9`
  - Installers: `.deb` `4.87 MiB` (`5,102,318 B`), `.AppImage` `82.12 MiB` (`86,112,760 B`)
- **Astra-approved checkpoint/perf/gallery commit (Review #5 `APPROVED`):** `25bad79534ff2df31450e4b8332fa02dba54ffc9`
  - Reviewed independently by GPT-6.3 Astra across 5 full rounds (`#1`–`#5`). Review #5 confirmed **0 High**, **0 Medium**, and 2 optional non-blocking Low observations (recorded below for B.08 cleanup without invalidating `25bad79`).
- **Handover commit:** Adds only this `TRANSFER.md` file atop `25bad79` with zero code, test, checkpoint, or binary changes.
- **Verification status on `2d16e09` / `25bad79`:**
  - Frontend: ESLint `0`, `tsc --noEmit` `0`, Vitest **30/30 files / 155/155 tests**, Vite build `0`.
  - Rust (unchanged since `ef2fff0`): `cargo clippy --locked --all-targets -- -D warnings` (`0` warnings), `cargo test --locked` (`116 passed; 0 failed; 7 #[ignore]` live tests), `usage_dashboard::tests` `14/14` in `UTC`, `America/New_York`, and `Asia/Kolkata`.
  - Playwright (offline Chromium): B.02–B.07.5 suites passing (**56 + 12** B.07.5 checks including `880 × 576` 125% effective viewport checks, **36 + 8** B.07 checks, **44** B.05 checks, and 60-image gallery verified at `320, 520, 760, 1100 px`).
  - Real 3-binary upgrade & rollback (`docs/buckets/v2-b07-5/upgrade.py`): **PASS** across real `mbots-b7` (schema 8), archived `mbots-b07` (schema 11), and candidate (schema 12).
  - Executable-isolated 50-bot Linux perf (`docs/buckets/v2-b07-5/performance.json`): paired cold start **`1,678.5 ms`** (`-117.0 ms` faster than same-session B.07 `1,795.5 ms`), standalone `1,812 ms`, regular harness `1,662 ms`, 8 s PSS `254.15 MiB` (3 app processes), 24 s settled PSS **`251.72 MiB`** (`-4.75 MiB` vs same-session B.07), warm switch **`33.3 ms` med / `35.7 ms` p95**.
  - **Unverified:** 7 `#[ignore]` live vendor/CDP smoke tests and GitHub Actions CI (`50602510285` on `2d16e09` and `50602720360` on `25bad79` were blocked at 0 steps before job start by the GitHub account billing/spending limit; Windows NSIS packaging and macOS compile checks remain unverified until CI billing is unblocked or built natively).

### Complete Synced Branch & Tag Inventory (`origin`)

Every local branch and tag is synced with `origin` (zero unpushed commits, zero stashes):

| Branch / Tag | Synced SHA | Role & Status |
|---|---|---|
| `b-v2-07-5-nothing-ui-picker` | `25bad79` (+ `TRANSFER.md`) | **Active branch** — B.07.5 Astra Review #5 `APPROVED`, awaiting **owner acceptance** |
| `b-v2-07-usage-dashboard` | `60f8949` | B.07 approved (`5437b37`) + approved B.07.5 plan (`60f8949`) |
| `b-v2-06-usage-records` | `be1b5b3` | B.06 approved + B.07 plan |
| `b-v2-05-providers` | `48dec7c` | B.05 approved + B.06 plan |
| `b-v2-04-connected-apps` | `0991237` | B.04 approved + B.05 plan |
| `b-v2-03-avatars` | `17927f4` | B.03 approved + B.04 plan |
| `b-v2-02-desktop` | `98f88c4` | B.02 approved + B.03 plan |
| `b7-sleep` | `9655da9` | **Schema-8 reference build** (B7 Runs while you sleep; unmerged by design) |
| `main` | `6b0673f` | Stable v1 trunk through B6 merged (do **not** merge v2 or bump version without owner approval) |
| `b0-foundation` .. `b6-browser` | `8467f0f` .. `f5ea118` | Historical v1 bucket branches |
| Tag `v0.1.0-b1` | `v0.1.0-b1` | Historical B1 preview release tag |

### Two Non-Blocking Optional Follow-Ups Noted in Astra Review #5
1. `docs/buckets/v2-b07-5/index.html:138`: change gallery memory unit labels from `MB` to `MiB` to match `docs/buckets/v2-b07-5/performance.json:4` (numbers already match).
2. `src/B075Picker.test.tsx:1072-1075`: add `clearBrowserDbMemoryCacheForTests()` + `useProvidersStore.getState().reset()` + `recheckAccounts()` reload assertion after the same-account deletion check (already present on the sibling-deletion check; Astra verified it passes).

---

## 2. Project Governance, Roles & Hard Rules

Future AI sessions **must** follow these locked rules (see also `docs/CHARTER.md`, `docs/SECTION-B.md`, and `docs/STATUS-AND-DECISIONS.md`):

1. **Roles:**
   - **Builder:** **Gemini 4 Neon** (main thread).
   - **Independent Reviewer & Orchestrator:** **GPT-6.3 Astra** (`providerInstanceId: "codex"`, `model: "gpt-6.3-astra"`, `reasoningEffort: "high"`).
   - **Approver:** The product owner.
2. **Reviewer Protocol:**
   - Always launch a **fresh, read-only** `delegate_task` for every independent review round (never reuse an old review thread via `t3_thread_send`).
   - Never switch away from GPT-6.3 Astra unasked. Never poll running delegated tasks.
3. **Approval Gates (Strict):**
   - Each bucket follows: **Plan (owner approves) → Build → Independent Astra Review (`APPROVED`) → Owner Checkpoint (owner accepts)**.
   - Roadmap approval alone **never** starts implementation.
   - **Do NOT start B.08** until the owner explicitly accepts **B.07.5** and explicitly approves a **B.08** plan.
   - Never merge to `main`, bump app version, or publish a release without separate explicit owner approval.
4. **Hard Technical & Safety Boundaries:**
   - **Never** inspect, read, or modify `~/MBots`, live OS app-data directories, or live vendor CLI credential/history folders (`~/.codex`, `~/.claude`, `~/.opencode`, `~/.gemini`, etc.).
   - **Zero new dependencies** (zero new Rust crates, zero new npm packages), **zero remote fonts or CDNs**, and zero edits to protected files (`package.json`, `package-lock.json`, `src-tauri/Cargo.toml`, `src-tauri/Cargo.lock`, `src-tauri/tauri.conf.json`, `.github/workflows/*`, `scripts/perf/*`, or prior bucket checkpoints/captures) unless explicitly approved in a bucket plan.
   - **Honest verification:** Never relax perf budgets, never waive regressions without transparent reporting, never skip/weaken existing tests, and never substitute older CI runs for the final commit SHA.

---

## 3. Essential Documentation Inside This Repo

Start any new session by reading these tracked files:
- `docs/CHARTER.md` — Approved product charter, architecture principles, and non-negotiables.
- `docs/SECTION-B.md` — M Bots 2.0 roadmap (**B.01–B.20**), governance, and engineering decisions (next bucket after B.07.5 acceptance is **B.08: Automatic model selection and safe fallback**).
- `docs/STATUS-AND-DECISIONS.md` — Locked decisions (`DEC-1` through `DEC-14`) and v1 history (`B0–B7`).
- `docs/buckets/V2-B07.5-PLAN.md` — Approved B.07.5 specification.
- `docs/superpowers/plans/2026-12-15-b07-5-nothing-ui-picker.md` — B.07.5 implementation checklist.
- `docs/buckets/V2-B07.5-CHECKPOINT.md` — Complete B.07.5 owner review report (evidence, CLI effort matrix, upgrade/rollback results, perf metrics, CI status).
- `docs/buckets/v2-b07-5/index.html` — Offline 15-scene / 60-screenshot interactive visual walkthrough (light & dark, `1100 × 720` & `760 × 520`).
- `docs/buckets/v2-b07-5/performance.json` — Complete executable-isolated Linux benchmark data for B.07 vs B.07.5.

---

## 4. Second-Device Setup Checklist

### Step 1: Clone & Checkout
```bash
git clone https://github.com/krishanshsarowa-commits/mbots.git
cd mbots
git checkout b-v2-07-5-nothing-ui-picker
```
*(Optional: fetch all historical branches locally with `git fetch --all --tags`.)*

### Step 2: Install Prerequisites
- **Common (Linux & Windows):**
  - Git & GitHub CLI (`gh auth login`)
  - Node.js 20+ LTS & npm (`npm ci` — do **not** run `npm install` that mutates `package-lock.json`)
  - Playwright Chromium browser (`npx playwright install chromium`)
  - Rust stable toolchain via `rustup` (uses pinned `src-tauri/Cargo.lock` with `--locked`)
  - Python 3 (for `docs/buckets/v2-b07-5/upgrade.py`)
- **Linux (Ubuntu / Debian / Mint) Tauri 2 system libraries:**
  ```bash
  sudo apt-get update && sudo apt-get install -y \
    build-essential curl wget file pkg-config libssl-dev \
    libgtk-3-dev libwebkit2gtk-4.1-dev libayatana-appindicator3-dev \
    librsvg2-dev patchelf libsqlite3-dev
  ```
- **Windows Tauri 2 prerequisites:**
  - Microsoft Visual Studio Build Tools (Desktop development with C++)
  - Microsoft Edge WebView2 Runtime (usually pre-installed on Windows 10/11)
  - NSIS (installed automatically by Tauri bundler or via winget/choco)

### Step 3: Verify Clean Build & Tests
Never run Cargo and Vitest/Playwright concurrently on low-RAM / 2-core machines; cap `CARGO_BUILD_JOBS` to physical cores.

```bash
# Frontend lint, typecheck, unit tests (30/30 files, 155/155 tests), and Vite build
npm run lint && npm run typecheck && npm test && npm run build

# Native Rust Clippy + unit/integration tests + 3-timezone usage dashboard checks
CARGO_BUILD_JOBS=2 cargo clippy --locked --manifest-path src-tauri/Cargo.toml --all-targets -- -D warnings
CARGO_BUILD_JOBS=2 cargo test --locked --manifest-path src-tauri/Cargo.toml
for zone in UTC America/New_York Asia/Kolkata; do
  TZ="$zone" CARGO_BUILD_JOBS=2 cargo test --locked --manifest-path src-tauri/Cargo.toml usage_dashboard::tests -- --nocapture
done

# Offline Chromium Playwright checks
node docs/buckets/v2-b05/verify.mjs
node docs/buckets/v2-b07/verify.mjs
node docs/buckets/v2-b07/verify.mjs --no-provider
node docs/buckets/v2-b07-5/verify.mjs
node docs/buckets/v2-b07-5/verify.mjs --no-provider

# Packaged desktop release build
# Linux (set APPIMAGE_EXTRACT_AND_RUN=1 if FUSE is unavailable):
APPIMAGE_EXTRACT_AND_RUN=1 CARGO_BUILD_JOBS=2 npm run tauri build
# Windows (PowerShell):
# npm run tauri build
```

### Step 4: Rebuilding Archived Reference Binaries for Future Upgrade & Perf Checks
On the original device, `mbots-b7` (schema 8) and `mbots-b07` (schema 11) were kept in a scratch folder outside the repo. On a new Linux device, you can recreate them cleanly anytime via `git archive` into a disposable directory (never disturbing your working tree):

| Reference binary | Exact Git commit | Schema | Original reference SHA-256 (for provenance) |
|---|---|---:|---|
| `mbots-b7` | `9655da97ac4f880c70383c4fe9407d006c146565` | 8 | `6c83c6ce251ec275611325a03541a7a3f06c8123f2a7a3e77e47b6ab35db9937` |
| `mbots-b07` | `37368993eb68ff5e9c14e6c7d376493bd33c0426` | 11 | `70fafa5fa9c61d5954f43c8bf6ac58406a3d5f2c43e25b654685d9b5a9201fb1` |

```bash
# Example: build a disposable reference binary from a historical commit
REF_DIR="$(mktemp -d)"
git archive 37368993eb68ff5e9c14e6c7d376493bd33c0426 | tar -x -C "$REF_DIR"
(cd "$REF_DIR" && npm ci && npm run build && CARGO_BUILD_JOBS=2 cargo build --release --locked --manifest-path src-tauri/Cargo.toml)
# Copy "$REF_DIR/src-tauri/target/release/mbots" to your scratch folder, then rm -rf "$REF_DIR"
```
*(Note: recompiling on a different OS/compiler version produces a different binary SHA-256; update the expected baseline SHA if re-running `upgrade.py` on a freshly built reference binary.)*

### Step 5: Executable-Isolated Performance Benchmarking Recipe (Linux)
Always run packaged-binary performance checks (`sample.mjs`, `settled.mjs`, `compare-startup.mjs`, disposable `PERF_ROOT` `scripts/perf/run.mjs`) with an executable-isolated `PATH` containing only Node + standard system utils (`/usr/bin:/bin`) verified to exclude `codex`, `claude`, `opencode`, and `agy`, so zero external CLI probe subprocesses contaminate 8 s or 24 s memory readings.

### Step 6: Unblocking GitHub Actions Multi-Platform CI
GitHub Actions runs on `krishanshsarowa-commits/mbots` are currently blocked at `0` steps due to the GitHub account billing/spending limit (see runs `50602510285` and `50602720360`). Raising/resetting the GitHub Actions spending limit will immediately restore automated Linux, Windows (`.exe` NSIS), and macOS (`check-macos`) CI verification on push.

---

## 5. Optional Offline Backup of Personal Runtime Data (NOT in Git)

Nothing personal lives in Git. Before wiping the old device, **only if you want to preserve your personal M Bots bots, chats, or workspaces**, manually copy them to encrypted offline storage:
- **Personal workspaces:** `~/MBots` (Linux) or `%USERPROFILE%\MBots` (Windows)
- **App SQLite database & local state:**
  - Linux: `~/.local/share/com.mbots.desktop/` (check for `mbots.db`, plus any `-wal`/`-shm` files — close M Bots first so SQLite checkpoints cleanly!)
  - Windows: `%APPDATA%\com.mbots.desktop\`
- **Vendor CLI accounts (`codex`, `claude`, `opencode`, `agy`):** Do **not** copy raw vendor credentials into Git or unencrypted backups. On the new device, install the CLIs you want and sign in cleanly via each vendor's official login command (`codex login`, `claude auth login`, `opencode auth login`, `agy auth login`).

---

## 6. Ready-to-Paste Next-Session Resume Prompt

Paste the prompt below into a brand-new session on your second device after cloning the repo:

```text
We are continuing the M Bots desktop app project in this repository on branch `b-v2-07-5-nothing-ui-picker`.

First, read `TRANSFER.md`, `docs/SECTION-B.md`, `docs/CHARTER.md`, `docs/STATUS-AND-DECISIONS.md`, and `docs/buckets/V2-B07.5-CHECKPOINT.md` before doing anything else.

Key status & rules:
- Bucket B.07.5 (`2d16e09` code / `25bad79` checkpoint docs) has already passed independent GPT-6.3 Astra Review #5 (`APPROVED`) and is awaiting my explicit owner acceptance.
- Do NOT start implementing B.08, do NOT merge to `main`, and do NOT touch `~/MBots` or any live vendor CLI directories (`~/.codex`, `~/.claude`, `~/.opencode`, `~/.gemini`).
- Preserve our governance: Builder = Gemini 4 Neon, Independent Reviewer = GPT-6.3 Astra (fresh read-only `delegate_task` per review round), zero new dependencies, zero remote fonts/CDNs, and strict owner approval gates (Plan -> Build -> Astra APPROVED -> Owner Acceptance).

Right now, confirm our git branch/commit, verify the local toolchain on this new device if needed, and help me review the B.07.5 checkpoint (`docs/buckets/V2-B07.5-CHECKPOINT.md` and `docs/buckets/v2-b07-5/index.html`) so I can decide whether to accept B.07.5 and move on to planning B.08 (Automatic model selection and safe fallback).
```
