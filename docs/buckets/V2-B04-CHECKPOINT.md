# M Bots 2.0 · B.04 Connected Apps review

**Approved · 14 December 2026** · [Explore eight views](v2-b04/index.html) · [Approved plan](V2-B04-PLAN.md) · [Section B](../SECTION-B.md)

**Can you find Gmail, see what Bramble may do, and stop a pending send without losing the Northstar draft?** Start with the [compact workspace](v2-b04/captures/apps-light-760.png). All the examples use fictional accounts.

## What to review

1. **Find an app.** Open Apps on the rail. Connected includes apps that need attention. Slack appears once, with a reason and a way to reconnect. Available holds the remaining built-ins. Custom lists Direct MCP connections. Compare [all eight marks and four custom examples](v2-b04/captures/icons-dark-1100.png), including a custom tool also called Gmail.
2. **Check a bot.** Open [Gmail permissions](v2-b04/captures/permissions-dark-1100.png). Search by bot name or role. Off blocks access, Read only permits reads and Can act lets the bot request a change. Sending an email still needs your approval. The same saved choice appears in [Bramble’s profile](v2-b04/captures/profile-dark-760.png).
3. **Stop a send.** Switch Bramble to Read only while the Northstar email is pending. In [the original chat](v2-b04/captures/blocked-light-760.png), approval is disabled and the unsent draft remains. You can open permissions or decline the request. The same restriction applies in Briefing, channels and delegated work. It follows the bot performing the action.
4. **Review the consequences.** [Disconnect Gmail](v2-b04/captures/disconnect-dark-760.png) lists affected bots. Cancel keeps their access. Confirm removes those grants. A new connection starts with every bot Off. An old request cannot use it, even if its name matches. Ask the bot for a fresh request.
5. **Find a custom connection.** Compare [adding a server](v2-b04/captures/custom-light-760.png) with [finding it again](v2-b04/captures/search-light-1100.png). Search uses names and public descriptions. It excludes configuration, credentials and command arguments.

## How this was checked

Gemini 4 Neon built the changes. The provider reported `gemini-4-neon-high`. GPT 6.3 Astra reviewed the implementation, corrected clipped rows, profile scrolling, keyboard return, stale permission displays, custom name conflicts and simulated actions choosing unrelated apps, and pushed the [application commit](https://github.com/krishanshsarowa-commits/mbots/commit/362ddba8be145fc465cbff1e1cf8a0650e50261c) on `b-v2-04-connected-apps`. After GPT 6.3 Astra reached its usage limit mid-verification, Gemini 4 Neon finished the remaining local Linux packaging, 50-bot performance benchmark, gallery check and live team smoke recheck on the unmodified `362ddba` build. Existing saved connections, bot IDs and the database schema were preserved. There is no merge or release.

| Check | Result |
|---|---|
| [Desktop walkthrough](v2-b04/verify.mjs) | With 50 bots in offline Chromium, all 12 runs passed across light and dark at 1100 × 720 and 760 × 520. The 32 screen checks covered setup, keyboard return, a saved draft, approval changes, failed Slack sign-in and repair, reconnect, long names and a reload. The app list also passed seven widths from 760 to 1280 px. |
| [Icons](v2-b04/icons.mjs) | All 12 cases at 40, 26 and 14 px were distinct in both themes and window sizes. Changing the bot palette to Mono left their artwork unchanged. The gallery uses the production component for the icon sheet and captures from the built frontend for the other seven views. All 32 gallery images and controls passed at five widths from 320 to 1100 px. |
| [Pending work](../../src/B04ConnectedApps.test.tsx) | Revocation blocked the acting bot across views. A different bot’s request stayed available. Decline preserved the outcome and the link to the right thread or channel. Failed saves kept the previous grant visible. A delayed load could no longer restore a previous grant. |
| Earlier regressions | The [B.02 walkthrough](v2-b02/verify.mjs) passed 48 normal and 12 missing-provider surface checks. The [B.03 face, appearance and activity checks](v2-b03/verify.mjs) passed all 84 unique faces across 16 combos, keyboard/motion persistence, and both Colour and Mono activity and failed-send flows. |
| [Native dispatch](../../src-tauri/src/mcp_gateway.rs) | Rust exercised a disposable connector. Read only allowed reads. A decline, a downgrade during approval and a disconnect during approval each produced zero deliveries. A fresh approved request produced exactly one entry in the local test inbox. |
| Local build | Lint, TypeScript, all 88 frontend tests, the production build, Rust Clippy with warnings denied and 86 standard Rust tests passed. The standard run excludes six opt-in live tests. The repository-wide Rust formatting check still reports pre-existing differences; comparing all three edited Rust files with the base found no new formatting differences. |
| Native Linux smoke tests | `live_mcp_approval_smoke` (`26.93 s`, isolated mock connector), `live_chromium_cdp_snapshot_click_type_and_show_me_redacts_passwords` (`5.08 s`) and `live_scheduled_automation_smoke` (`21.71 s`) passed. `live_team_delegation_and_handoff_smoke` failed under default Codex because the local Codex account hit its usage limit (`try again at 8:51 PM`); running the unmodified `362ddba` binary against OpenCode (`MBOTS_CLI_CODEX=/bin/false`) passed in `80.31 s` (verified Cobalt → Mochi delegation + synthesis and automatic `@Mochi` channel handoff). No real customer email or payment was sent. |
| [Platform CI](https://github.com/krishanshsarowa-commits/mbots/actions/runs/49272854402) | All three jobs passed on `362ddba`. Linux and Windows each passed 88 frontend tests. Linux passed 86 Rust tests and built the [4.41 MB Debian package and 79.00 MB AppImage](https://github.com/krishanshsarowa-commits/mbots/actions/runs/49272854402/artifacts/16743557549). Windows passed 73 Rust tests and built the [2.89 MB installer](https://github.com/krishanshsarowa-commits/mbots/actions/runs/49272854402/artifacts/16745185300). macOS compiled the desktop and test targets. These private CI artifacts can expire. |

## Speed and memory

The [measurement record](v2-b04/performance.json) compares the archived B.03 executable (`1791d44`) and this B.04 build (`362ddba`) on the same Linux Mint laptop with an Intel Core i5-7300U and 7.6 GiB RAM. Each startup sample uses five cold launches in an isolated 50-bot workspace.

| Measurement | B.03 | B.04 |
|---|---:|---:|
| Median cold startup (5 launches, 50 bots) | 1,814 ms | 1,824 ms |
| Individual cold startup range | 1,630–2,154 ms (1 over 2 s) | 1,681–2,051 ms (1 over 2 s) |
| Settled memory at 24 seconds (3 app processes, PSS) | 242.16 MB | 245.66 MB |
| Warm chat switch, median / 95th percentile | 33.3 / 34.1 ms | 33.4 / 34.4 ms |
| Main JavaScript bundle, gzip | 102.24 kB | 103.40 kB |
| Local Linux Debian / AppImage | 4.40 / 81.71 MB | 4.40 / 81.72 MB |
| CI Windows installer / Linux Debian / AppImage | 2.89 / 4.40 / 78.99 MB | 2.89 / 4.41 / 79.00 MB |

**Startup and memory.** B.04 met the two-second median target (`1,824 ms`, runs `1,681, 1,824, 2,051, 1,826, 1,823 ms`, +10 ms vs B.03, with one individual launch at `2,051 ms`). At 8 seconds both builds still had transient provider discovery processes running (`727.58 MB` PSS in B.03; `511.47 MB` PSS in B.04). At 24 seconds only the three app processes remained (`mbots`, `WebKitNetworkProcess`, `WebKitWebProcess`), settling at `245.66 MB` PSS (+3.50 MB vs B.03). Warm chat switching stayed flat (`33.4 ms` median, `34.4 ms` p95). The main JS bundle grew by `1.16 kB` gzip (`ConnectedAppsView` is lazy-loaded at `8.97 kB` gzip). No dependency was added. Zero stray `mbots` processes remained and `~/MBots` stayed untouched. Installer and memory values use 1,048,576 bytes per MB.

## Repeat the checks

Run from the repository root. The walkthroughs use isolated browser data and the installed Chromium browser. Add `--capture` to either B.04 walkthrough to refresh its images.

| Check | Command |
|---|---|
| Frontend | `npm run lint && npm run typecheck && npm test && npm run build` |
| Connected Apps and icons | `node docs/buckets/v2-b04/verify.mjs` and `node docs/buckets/v2-b04/icons.mjs` |
| Earlier desktop and avatar flows | Follow the [B.03 walkthrough commands](V2-B03-CHECKPOINT.md#repeat-the-checks) on the B.04 build |
| Native | `cargo clippy --locked --manifest-path src-tauri/Cargo.toml --all-targets -- -D warnings` and `cargo test --locked --manifest-path src-tauri/Cargo.toml` |
| Disposable approval connector | `cargo test --locked --manifest-path src-tauri/Cargo.toml live_mcp_approval_smoke -- --ignored` requires a configured CLI |
| Linux | `APPIMAGE_EXTRACT_AND_RUN=1 npm run tauri build`, then the [performance harness](../../scripts/perf/run.mjs) with isolated output, `node docs/buckets/v2-b04/settled.mjs` and `node docs/buckets/v2-b02/verify.mjs --timing-only` |

**Scope.** The screens use simulated Gmail, Slack, Composio and custom connections. The Linux service checks used isolated test data. No customer email or payment was sent. Real third-party sign-in, live customer accounts, Windows installation and performance, and hands-on macOS testing remain unverified.

**Owner decision.** B.04 is approved (14 December 2026). Drafted [B.05 Providers by computer and account](V2-B05-PLAN.md) for owner approval before implementation. No merge or release is included.
