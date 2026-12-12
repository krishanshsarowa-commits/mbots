# B1 Fix Brief: checkpoint findings + Windows download release

You are the **Builder** for M Bots. The Orchestrator reviews everything and re-runs every check, so report honestly, including anything not finished or not verified.

Read first: `/home/kris/mbots/docs/buckets/B1-CHECKPOINT.md` (findings F1 to F4), `B1-PLAN.md`, `B1-BRIEF.md`. The B1 hard rules still apply:
- Work only in `/home/kris/mbots`. Never touch `/home/kris/universalki*`.
- Stay on branch **`b1-minions`**, small commits, push the branch. **Do not merge or push to `main`. Do not create tags or GitHub Releases** (the Orchestrator does that after merge).
- No `sudo`. `source ~/.cargo/env` first. `CARGO_BUILD_JOBS=2` for release builds.
- Tests and perf must never touch the real `~/MBots` or the real app data dir.

## Part A: fix the checkpoint findings

### F1. Instructions editor shows raw file formatting (most important)
The owner must see only plain instruction text, never `# Name`, `**Role:**` or `---`.
- `AGENTS.md` gets an **app-managed header** between explicit markers, then the body:
  ```
  <!-- mbots:header:start -->
  # <Name>
  **Role:** <Role name>
  **Purpose:** <Role purpose>

  <short fixed paragraph for the AI: your workspace is this folder; keep MEMORY.md up to date with what you learn about the business, ongoing work and things to remember; never delete files in this folder>
  <!-- mbots:header:end -->

  <body: the instructions the owner writes>
  ```
- `get_minion_instructions` returns **only the body**. `set_minion_instructions` writes header + body.
- `update_minion` (rename, role or look change) **regenerates the header** with the current name/role/purpose and leaves the body untouched. This keeps decision "changing role does not rewrite instructions" (the body is the instructions), while the file never shows a stale name.
- Tolerance: if a file has no markers (edited by hand or older), treat the whole file as body and add the header on next save. If the file is missing, recreate it as today.
- Update the hire flow and role templates so the body never contains the header.
- Rust tests: header markers written; body round-trip excludes header; rename regenerates header and keeps body byte-for-byte; file without markers is handled.

### F4. File names visible to the owner
Remove "MEMORY.md" (and any other file name) from the 8 built-in role templates' text. The memory instruction now lives in the app-managed header (F1). Keep each role's guidance on *what* to remember, in plain words (e.g. "Remember: company goals, key decisions, recurring blockers."). Check that no file name appears anywhere in the hire flow, the profile or the roles modal.

### F2. Role library "Save template" button clipped
At the default window size (1100×720) and the minimum (760×520), every modal (Roles, Hire, Edit, Let go confirm) must show its footer buttons fully. Make modal bodies scroll inside a max height with the header and footer fixed. Verify with screenshots at both sizes.

### F3. Let-go timestamp in local time
The `.let-go/<folder>-<YYYYMMDD-HHMMSS>` stamp must use the user's **local** time, not UTC. Preferred: `chrono` with `default-features = false, features = ["clock"]`. Name any crate you add. Keep a test.

## Part B: Windows (and Linux) download on the private repo

Add `.github/workflows/release.yml`:
- Triggers: `push` of tags matching `v*`, and `workflow_dispatch`.
- Matrix: `windows-latest` (NSIS `.exe`) and `ubuntu-22.04` (`.deb` + `.AppImage`), same setup steps as `ci.yml` (reuse them; do not change `ci.yml` behaviour).
- Use `tauri-apps/tauri-action` (pin a released major version) with `permissions: contents: write` to create **one GitHub Release per tag**, marked **prerelease**, named `M Bots v__VERSION__ (preview)`, with all three installers attached.
- Also attach a `SHA256SUMS.txt` covering every installer (a final job that downloads the assets and uploads the checksums is fine).
- Release body (plain English, short): what this preview contains, how to install on Windows and Linux, and that the Windows installer is **not code-signed yet**, so Windows SmartScreen will show "Windows protected your PC": click **More info → Run anyway**. Mention that it downloads Microsoft WebView2 if missing.
- Add a "Download" section to `README.md` pointing to the repo's Releases page and summarising the same install steps.
- You cannot test the tag trigger (no tags allowed). Validate the YAML as far as you can (e.g. `npx --yes @action-validator/cli` or careful review) and say exactly what was and was not validated.

## Part C: re-verify and document
- All gates: `npm run lint`, `npm run typecheck`, `npm test`, `cargo clippy -- -D warnings`, `cargo test`.
- Local `npm run tauri build` and `npm run perf` (50 seeded minions, temp dirs). All budgets must still pass. Report the RAM number.
- Re-capture screenshots in `docs/buckets/b1/` (`npm run screenshots`): profile (light + dark) showing clean instructions, roles modal with visible footer, and add `roles-min-size-light.png` at 760×520.
- Append a "Fix pass" section to `docs/buckets/B1-RESULTS.md`: what changed per finding, commands and results, perf table.
- Push `b1-minions` and confirm CI is green on Linux and Windows.

## Done means
Final message lists: commits, every command run with its result, the perf table, CI run id and status, crates added, deviations, and open issues.
