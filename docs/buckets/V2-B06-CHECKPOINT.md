# M Bots 2.0 · B.06 Local usage records and optional provider history review

**Ready for owner approval · 15 December 2026** · [Explore six views](v2-b06/index.html) · [Approved plan](V2-B06-PLAN.md) · [Section B](../SECTION-B.md)

**Can you audit every provider attempt M Bots runs (chat, delegation, schedules, retries and backup failovers), optionally import outside CLI history for an account twice without double-counting overlaps, reconcile the totals, and remove imported data without losing a single M Bots record?** Start with the [reconciled workspace](v2-b06/captures/reconciled-dark-1100.png). All walkthrough runs, outside history imports and quota states are simulated without touching real CLI folders.

## What to review

1. **Automatic local attempt ledger.** Every provider attempt executed by M Bots — direct chat, manager delegation, delegation synthesis, channel handoffs, scheduled tasks, backup failovers, finish-check retries, Morning Briefing digests and Team Architect proposals — writes one local row in `usage_records` (`source = 'mbots'`) linked to `(computer_id, provider_id, account_id, model_id, external_session_id)`. Open **Usage** on the left rail (or from the bottom of **Settings → AI Providers**) to review [Local usage](v2-b06/captures/overview-dark-1100.png).
2. **Measured, estimated, reported and unknown stay strictly separate.** Codex inclusive-input math (`uncached = input_tokens - cached_input_tokens - cache_write_input_tokens`, with `output_tokens` already including `reasoning_output_tokens`), OpenCode multi-step `step_finish` accumulation deduped by `part.id`, Claude authoritative `result` usage & `total_cost_usd`, and Antigravity honest `unknown` coverage are preserved per row. Built-in transparent rate estimates (`pricing_version = "2026-12-v1"`) and estimated cache savings never overwrite provider-reported charges, and free or unknown models keep estimated cost as `Unknown`.
3. **Opt-in outside provider history with overlap & duplicate reconciliation.** Outside history access defaults to **Off** for every account. Enabling **Allow history** and selecting **Import history** performs a symlink-refusing, read-only metadata scan (`<CODEX_HOME>/sessions/**/*.jsonl`, read-only SQLite `<XDG_DATA_HOME>/opencode/opencode.db`, `<CLAUDE_CONFIG_DIR>/projects/**/*.jsonl`) that never stores prompts, replies, tool inputs or credentials. Running the import twice in [Reconciled totals](v2-b06/captures/reconciled-light-1100.png) skips sessions already recorded by M Bots (`skipped 2 already in M Bots`) and adds `0` duplicates on repeat runs (`skipped 2 duplicates`).
4. **Honest Antigravity status & unified ledger.** Antigravity reports **No local history file** rather than fabricating outside turns and supports on-demand quota refresh via `agy usage --json`. Below the source controls, [Unified ledger](v2-b06/captures/ledger-dark-1100.png) separates **M Bots**, **Imported**, **Backup failover**, **Failed**, **Est.** and **Reported** badges cleanly at both `1100 × 720` and `760 × 520`.
5. **Clean, non-destructive imported history removal.** Turning access off and clicking **Remove imported** opens [Remove imported history](v2-b06/captures/remove-light-1100.png), showing the exact imported count to delete while guaranteeing M Bots local records and provider files remain untouched. Confirming produces [Clean removal](v2-b06/captures/cleaned-dark-1100.png): outside imported drops back to `0` while all 6 M Bots attempts and `9,570` measured tokens survive intact. [First run](v2-b06/captures/setup-light-760.png) displays honest `0` / `Unknown` empty states.

## How this was checked

Per the owner’s continuity instruction while GPT 6.3 Astra waited for its Codex limit reset (2:07 AM IST), Gemini 4 Neon implemented B.06 on `b-v2-06-usage-records`, performed an independent visual & accounting self-audit (fixing headline `Measured tokens` to include cache reads/writes so it always matches the breakdown below it, scoping separate reasoning-token billing to OpenCode only so Codex `output_tokens` is never double-billed, and making the OpenCode SQLite importer test cross-platform on Windows), pushed the [feature commit](https://github.com/krishanshsarowa-commits/mbots/commit/35be5ae2a3a549c63d5a6f81e6f9b0788cc28c14) (`35be5ae`) and [Windows test-only follow-up](https://github.com/krishanshsarowa-commits/mbots/commit/40d38f71c00acc4fce6b4574bc7f4b5b179b353e) (`40d38f7`) to `origin/b-v2-06-usage-records`, and verified packaging, real binary upgrade/rollback, 50-bot performance, live Linux probes, and 3-platform CI. Zero new Rust crates and zero new npm dependencies were added. There is no merge, version bump or release.

| Check | Result |
|---|---|
| [B.06 desktop walkthrough](v2-b06/verify.mjs) | With 50 bots in offline Chromium, all **32 surface checks** passed (28 normal across 6 views + 4 fresh-install `--no-provider`) in light and dark at `1100 × 720` and `760 × 520`, covering delegating chat, backup-failover schedule, keyboard navigation, Escape focus return, draft retention, double overlapping import reconciliation, Antigravity quota check, clean imported-only removal, and zero prompt leakage (`PRIVATE_LAUNCH_NOTE_99`). All **24 captures** and interactive controls in the [six-view gallery](v2-b06/index.html) passed across 5 widths (`320, 360, 550, 728, 1100 px`). |
| Earlier regressions | B.02 (`verify` 48 normal + 12 `--no-provider` surfaces, warm switch `33.3 ms`), B.03 (`appearance`, `faces` 84 Colour + 84 Mono, all 6 `verify` flows), B.04 (`icons` 36 monochrome renders + `verify` 32 surfaces) and B.05 (`verify` 44 normal + 4 `--no-provider` surfaces) all passed. |
| [Real binary Migration 9 → 10](v2-b06/upgrade.py) | Launched the archived B.05 executable (`2fbe991`) to seed 50 bots and populate all 17 schema-9 tables, backed it up, then launched the packaged B.06 executable (`35be5ae`) to migrate schema **9 → 10**. Verified `PRAGMA integrity_check == ok`, zero foreign-key violations, every row across all 17 tables preserved, `usage_records`, `provider_history_access` and `provider_quota_snapshots` created with all 5 accounts defaulting to `enabled = 0`, and full backup restore back to B.05 schema 9. |
| Local build & tests | ESLint, TypeScript (`tsc --noEmit`), **22/22** frontend suites (**105/105** tests), production Vite build, `cargo clippy --locked --all-targets -- -D warnings`, and **96/96** standard Rust tests (including team delegation 4-row usage audit, scheduler backup-failover + retry 3-row usage audit, Migration 9 → 10 CRUD, all 4 CLI stream parsers, symlink refusal, overlap/dedup reconciliation and clean deletion) passed on Linux. |
| Live Linux checks | `installed_provider_account_detection` (`8.06 s`) verified all 4 installed CLIs and disposable unsigned profiles (`codex`, `claude`, `opencode`, `agy`); `live_chromium_cdp_snapshot_click_type_and_show_me_redacts_passwords` passed (`2.73 s`). |
| [Platform CI (`49372915525`)](https://github.com/krishanshsarowa-commits/mbots/actions/runs/49372915525) | **All 3 platforms passed** on `40d38f7`: **Linux** (`22/22` frontend suites / `105/105` tests, `96/96` Rust tests, [4.61 MB `.deb` & 79.18 MB `.AppImage`](https://github.com/krishanshsarowa-commits/mbots/actions/runs/49372915525/artifacts/16799813463)), **Windows** (`22/22` frontend suites / `105/105` tests, `81/81` Rust tests, [3.04 MB NSIS `.exe`](https://github.com/krishanshsarowa-commits/mbots/actions/runs/49372915525/artifacts/16801862009)), and **macOS** (`check-macos` desktop + test target compilation in `8.00 s`). |

## Speed and memory

The [measurement record](v2-b06/performance.json) compares the archived B.05 executable (`2fbe991`, SHA-256 `c166676f...`) and this B.06 build (`35be5ae` / test-only follow-up `40d38f7`, SHA-256 `30257eed...`) back-to-back on the same Linux Mint laptop (Intel Core i5-7300U, 7.6 GiB RAM) with isolated 50-bot workspaces.

| Measurement | B.05 | B.06 |
|---|---:|---:|
| Regular cold startup, 5 launches (median / range) | 2,750 ms (1,837–3,732) | **2,318 ms** (1,588–2,717) |
| Alternating 10-pair comparison (median / range) | 2,313 ms (1,589–3,187) | 2,326 ms (1,370–3,163) |
| Settled memory at 24 seconds (3 app processes, PSS) | 253.49 MB | 254.40 MB |
| Settled memory at 24 seconds (private dirty) | 106.42 MB | 107.07 MB |
| Warm chat switch, median / 95th percentile | 33.4 / 34.1 ms | **33.2** / 36.3 ms |
| Main JavaScript bundle, gzip | 107.46 kB | 107.74 kB (`+0.28 kB`) |
| Local Linux Debian / AppImage | 4.52 / 81.80 MB | 4.61 / 81.90 MB |
| CI Windows installer / Linux Debian / AppImage | 2.97 / 4.52 / 79.08 MB | 3.04 / 4.61 / 79.18 MB |

**Startup and memory notes.** Both B.05 and B.06 exceeded the `<= 2,000 ms` cold-start median under shared-host variance on this 2-core i5-7300U laptop (`1.37–3.19 s` individual launches), while B.06 stayed essentially flat against B.05: `-432 ms` on the 5-launch run (`2,318 ms` vs `2,750 ms`) and `+13 ms` on the 10-pair alternating run (`2,326 ms` vs `2,313 ms`). No usage queries run before `reportReady()`, and `UsageView` (`6.83 kB` gzip) and `browserUsage` (`3.73 kB` gzip) stay 100% lazy-loaded, holding the main JS bundle increase to just **`+0.28 kB`** gzip (`107.74 kB`). At 24 seconds only the three core processes remained (`mbots`, `WebKitNetworkProcess`, `WebKitWebProcess`) at `254.40 MB` PSS (`+0.91 MB` vs B.05). Zero stray `mbots`/WebKit processes remained and `~/MBots` stayed untouched. Installer and memory values use 1,048,576 bytes per MB.

## Repeat the checks

Run from the repository root. Walkthroughs use isolated browser data and the installed Chromium browser. Add `--capture` to refresh B.06 captures.

| Check | Command |
|---|---|
| Frontend | `npm run lint && npx tsc --noEmit && npm test && npm run build` |
| B.06 walkthrough & first run | `node docs/buckets/v2-b06/verify.mjs` and `node docs/buckets/v2-b06/verify.mjs --no-provider` |
| Earlier desktop, avatar, apps & providers flows | Run `v2-b02/verify.mjs`, `v2-b03/{appearance,faces,verify}.mjs`, `v2-b04/{icons,verify}.mjs`, `v2-b05/verify.mjs` |
| Native Rust & detection | `cargo clippy --locked --manifest-path src-tauri/Cargo.toml --all-targets -- -D warnings`, `cargo test --locked --manifest-path src-tauri/Cargo.toml`, and `cargo test --locked --manifest-path src-tauri/Cargo.toml installed_provider_account_detection -- --ignored --nocapture` |
| Real binary 9 → 10 upgrade | `python3 docs/buckets/v2-b06/upgrade.py <b05-mbots-bin> <b06-mbots-bin>` |
| Linux packaging & performance | `APPIMAGE_EXTRACT_AND_RUN=1 npm run tauri build`, then `scripts/perf/run.mjs`, `node docs/buckets/v2-b06/settled.mjs`, `node docs/buckets/v2-b06/compare-startup.mjs`, and `node docs/buckets/v2-b02/verify.mjs --timing-only` |

**Scope and limits.** Walkthrough screens simulate chat turns, delegation, failover schedules, outside history imports and quota checks without touching real CLI files. Native Rust tests exercised synthetic Codex JSONL, OpenCode SQLite and Claude JSONL fixtures plus live host CLI detection and Chromium CDP without inspecting or modifying real user credentials or outside history files. Live interactive Codex turns were not re-run during this window because the Codex account was on its rate-limit cooldown until 2:07 AM IST; real Claude local session logs (signed out with 0 host files on this PC), Windows runtime performance, and macOS signing/packaging remain unverified.

**Owner decision.** Please review the [six-view gallery](v2-b06/index.html) and reply **Approved** (or note any requested adjustments) before we plan **B.07 — Usage dashboard and spend limits** (and hand orchestration back to GPT 6.3 Astra once its 2:07 AM IST reset passes). No merge, version bump or release has been performed.
