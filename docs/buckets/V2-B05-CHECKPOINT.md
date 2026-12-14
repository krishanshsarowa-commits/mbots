# M Bots 2.0 · B.05 Providers by computer and account review

**Approved · 15 December 2026** · [Explore ten views](v2-b05/index.html) · [Approved plan](V2-B05-PLAN.md) · [Section B](../SECTION-B.md)

**Can you see which AI accounts are ready on this computer, add a second isolated account on a supported provider, assign it to a bot or schedule, and recover cleanly when an account or operation isn’t supported?** Start with the [compact workspace](v2-b05/captures/providers-light-760.png). All walkthrough accounts, sign-ins and expired sessions are simulated.

## What to review

1. **See what’s ready on this computer.** Open **Settings → AI Providers** to view [This computer](v2-b05/captures/providers-dark-1100.png) with every provider’s named accounts and clear statuses (**Ready**, **Needs sign-in**, **Not installed**, **Disabled**, **Needs attention**). OpenCode distinguishes public models from an authenticated login (*Signed out · Public models available*).
2. **Add an isolated second account.** Open [Add AI account](v2-b05/captures/add-light-1100.png), create **Codex · Work** with optional model `gpt-5`, sign in, make it default and run **Test** in [Two accounts](v2-b05/captures/work-dark-1100.png). Codex (`CODEX_HOME`), Claude Code (`CLAUDE_CONFIG_DIR`) and OpenCode (`XDG_*` + `--standalone`) each run in a locked managed folder outside `/tmp` (`0700` Unix, symlink-refused) and discard inherited login overrides.
3. **Assign per bot and switch directly in chat.** Open [Bramble’s profile](v2-b05/captures/profile-dark-1100.png) to set **Codex · Work** as primary and **Codex (System)** as scheduled backup, or switch directly from the [chat header](v2-b05/captures/chat-light-760.png). Switching accounts keeps the unsent composer draft intact and starts a separate provider session so Account B never tries to resume Account A’s CLI session ID.
4. **Recover from expired sessions and unsupported operations.** When a bot’s assigned account expires, selecting **Fix in AI Providers** lands straight on the [Sign in recovery card](v2-b05/captures/repair-dark-760.png) instead of burying it behind an edit modal. Selecting Antigravity inside Add Account displays the honest [Single-account switch guide](v2-b05/captures/guide-light-1100.png) rather than creating a fake shared label.
5. **Configure safely and remove with full visibility.** [Advanced setup](v2-b05/captures/advanced-dark-760.png) stays collapsed until needed (custom validated executable path, isolated profile folder, diagnostics, sign-out and removal). [Remove account](v2-b05/captures/remove-light-760.png) lists every affected bot before reverting assignments and optionally deleting the isolated folder. [First run](v2-b05/captures/setup-dark-1100.png) handles zero installed providers cleanly.

## How this was checked

Gemini 4 Neon built B.05 on `b-v2-05-providers`. GPT 6.3 Astra independently reviewed the implementation and fixed isolated-process environment leaks, raw CLI diagnostic scrubbing, backup-profile fallback routing, stale CLI session clearing on account switch, symlinked custom executable checks, compact 760 px button wrapping, direct repair navigation, stale scan race conditions, inconclusive sign-out detection, and inline chat-header account switching. After GPT 6.3 Astra reached its usage limit (resetting at 2:07 AM), Gemini 4 Neon fixed a compact 760 px chat-header side-thread wrap caught by the B.02 regression suite, pushed the [application commit](https://github.com/krishanshsarowa-commits/mbots/commit/2fbe9915168b2816c151e93a019b1e2d7665f1a2) (`2fbe991`) to `origin/b-v2-05-providers`, and completed the final captures, binary upgrade test, packaging, 50-bot benchmarks and live checks on that exact build. Zero new Rust crates and zero new npm dependencies were added. There is no merge or release.

| Check | Result |
|---|---|
| [B.05 desktop walkthrough](v2-b05/verify.mjs) | With 50 bots in offline Chromium, all 48 surface checks passed (44 normal + 4 fresh-install `--no-provider`) across light and dark at `1100 × 720` and `760 × 520`, covering keyboard operation, focus return, draft retention, add/sign-in/test/disable/enable/configure/remove, profile & chat-header switching, expired-session repair, and Antigravity recovery. All **40 captures** and interactive controls in the [ten-view gallery](v2-b05/index.html) passed at 5 widths (`320–1100 px`). |
| Earlier regressions | B.04 (`icons` 36 monochrome renders + `verify` 32 surfaces), B.02 (`verify` 48 normal + 12 missing-provider surfaces, catching and verifying the 760 px side-thread wrap fix) and B.03 (`appearance`, `faces` 84 unique Colour + 84 unique Mono, and all 6 `verify` flows) all passed. |
| [Real binary Migration 8 → 9](v2-b05/upgrade.py) | Launched the archived B.04 executable (`362ddba`) to seed 50 bots and populate all 16 schema-8 tables, backed it up, then launched the packaged B.05 executable (`2fbe991`) to migrate schema **8 → 9**. Verified `PRAGMA integrity_check == ok`, zero foreign-key violations, every row across all 16 tables preserved, all 4 built-in `sys-*` accounts seeded on `'local'`, `default_provider_account_id`, `backup_provider_account_id`, `minions` and `threads.cli_account_id` mapped accurately, and full backup restore back to B.04 schema 8. |
| Local build & tests | ESLint, TypeScript (`tsc --noEmit`), **20/20** frontend suites (**101/101** tests), production Vite build, `cargo clippy --locked --all-targets -- -D warnings`, and **91/91** standard Rust tests passed on Linux. |
| Live Linux provider & feature checks | On `2fbe991`, `installed_provider_account_detection` (`8.48 s`) verified all 4 installed CLIs (`codex`, `claude`, `opencode`, `agy`) and confirmed disposable unsigned `codex`/`claude` profiles report `needs_sign_in` (`signed_in=false`) and disposable `opencode` reports public models with `signed_in=false`; `live_chromium_cdp_snapshot_click_type_and_show_me_redacts_passwords` passed (`2.78 s`). `live_scheduled_automation_smoke` (`15.95 s`), `live_team_delegation_and_handoff_smoke` (`82.24 s`) and `live_mcp_approval_smoke` (`28.57 s`) passed against disposable data and the mock connector just prior to the final inconclusive sign-out unit test. |
| [Platform CI (`49334043709`)](https://github.com/krishanshsarowa-commits/mbots/actions/runs/49334043709) | **Linux** passed (`20/20` frontend suites, `91/91` Rust tests, [4.52 MB `.deb` & 79.08 MB `.AppImage`](https://github.com/krishanshsarowa-commits/mbots/actions/runs/49334043709/artifacts/16781581631)). **Windows** passed (`20/20` frontend suites, `77/77` Rust tests, [2.97 MB NSIS `.exe`](https://github.com/krishanshsarowa-commits/mbots/actions/runs/49334043709/artifacts/16780823105)). **`check-macos`** timed out waiting for a GitHub macOS runner (`cancelled` on both queue attempts). |

## Speed and memory

The [measurement record](v2-b05/performance.json) compares the archived B.04 executable (`362ddba`) and this B.05 build (`2fbe991`) on the same Linux Mint laptop (Intel Core i5-7300U, 7.6 GiB RAM) with isolated 50-bot workspaces.

| Measurement | B.04 | B.05 |
|---|---:|---:|
| Regular cold startup, initial 5 launches (median / range) | 2,044 ms (1,669–2,234) | 2,211 ms (1,688–2,454) |
| Regular cold startup, repeat 5 launches (median / range) | 2,134 ms (1,948–2,665) | **1,890 ms** (1,557–2,267) |
| Alternating 10-pair comparison (median / range) | 2,084 ms (1,426–2,381) | 2,181 ms (1,408–2,536) |
| Settled memory at 24 seconds (3 app processes, PSS) | 246.80 MB | 256.84 MB |
| Settled memory at 24 seconds (private dirty) | 105.47 MB | 104.12 MB |
| Warm chat switch, median / 95th percentile | 33.4 / 35.0 ms | 33.4 / 34.1 ms |
| Main JavaScript bundle, gzip | 103.40 kB | 107.65 kB |
| Local Linux Debian / AppImage | 4.40 / 81.72 MB | 4.52 / 81.80 MB |
| CI Windows installer / Linux Debian / AppImage | 2.89 / 4.41 / 79.00 MB | 2.97 / 4.52 / 79.08 MB |

**Startup and memory notes.** Both builds experienced shared-host load variance on this 2-core laptop (`1.41–2.54 s` individual launches). B.05 passed the two-second target on the repeat 5-launch run (`1,890 ms` vs B.04 `2,134 ms`), missed on the initial run (`2,211 ms` vs B.04 `2,044 ms`), and averaged `+97 ms` across ten alternating pairs (`2,181 ms` vs `2,084 ms`). Provider account discovery remains deferred until after `reportReady()`. At 24 seconds only the three app processes remained (`mbots`, `WebKitNetworkProcess`, `WebKitWebProcess`), settling at `256.84 MB` PSS (`+10.04 MB`, with private dirty `-1.35 MB`). Warm chat switching stayed flat (`33.4 ms` median, `34.1 ms` p95). The main JS bundle grew by `4.25 kB` gzip for account store/API support and the inline chat-header switcher (`ProvidersView` is lazy-loaded at `10.37 kB` gzip and `browserProviders` at `5.43 kB` gzip). Zero stray `mbots`/WebKit processes remained and `~/MBots` stayed untouched. Installer and memory values use 1,048,576 bytes per MB.

## Repeat the checks

Run from the repository root. Walkthroughs use isolated browser data and the installed Chromium browser. Add `--capture` to refresh B.05 captures.

| Check | Command |
|---|---|
| Frontend | `npm run lint && npm run typecheck && npm test && npm run build` |
| B.05 walkthrough & first run | `node docs/buckets/v2-b05/verify.mjs` and `node docs/buckets/v2-b05/verify.mjs --no-provider` |
| Earlier desktop, avatar & apps flows | Run `v2-b02/verify.mjs`, `v2-b03/appearance.mjs`, `v2-b03/faces.mjs`, `v2-b03/verify.mjs`, `v2-b04/icons.mjs`, `v2-b04/verify.mjs` |
| Native Rust & detection | `cargo clippy --locked --manifest-path src-tauri/Cargo.toml --all-targets -- -D warnings`, `cargo test --locked --manifest-path src-tauri/Cargo.toml`, and `cargo test --locked --manifest-path src-tauri/Cargo.toml installed_provider_account_detection -- --ignored --nocapture` |
| Real binary 8 → 9 upgrade | `python3 docs/buckets/v2-b05/upgrade.py <b04-mbots-bin> <b05-mbots-bin>` |
| Linux packaging & performance | `APPIMAGE_EXTRACT_AND_RUN=1 npm run tauri build`, then `scripts/perf/run.mjs`, `node docs/buckets/v2-b05/settled.mjs`, `node docs/buckets/v2-b05/compare-startup.mjs`, and `node docs/buckets/v2-b02/verify.mjs --timing-only` |

**Scope and limits.** Walkthrough screens simulate provider accounts, sign-ins, expired sessions and removal. Native Linux tests verified real CLI detection and disposable unsigned profiles (`codex`, `claude`, `opencode`, `agy`), mock multi-account isolation, real binary schema 8 → 9 upgrade/rollback, and isolated smoke connectors without touching real user credentials or sending external mail/payments. Interactive third-party OAuth browser sign-in into a real second vendor account, Windows installation and runtime performance, and macOS compilation (`check-macos` still queued on GitHub Actions) remain unverified.

**Owner decision.** B.05 is approved (15 December 2026). Drafted [B.06 Local usage records and optional provider history](V2-B06-PLAN.md) for owner approval before implementation. No merge, version bump or release is included.
