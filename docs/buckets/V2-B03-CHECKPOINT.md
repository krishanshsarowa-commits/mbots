# M Bots 2.0 · B.03 avatar review

**Approved · 14 December 2026** · [Explore 14 scenes](v2-b03/index.html) · [Approved plan](V2-B03-PLAN.md) · [Section B](../SECTION-B.md)

**Can you tell who needs your approval, who is still working and whose task failed without opening a chat?** Try the compact views with motion off. Look first at Bramble, Cobalt and Mochi in the pinned row, then check their labels under Team.

Gemini 4 Neon built the avatar changes. The provider identified the running model as `gemini-4-neon-high`. GPT 6.3 Astra reviewed the implementation, corrected timing, status and alert handling, and verified the [application commit](https://github.com/krishanshsarowa-commits/mbots/commit/1791d44fb3b38dbfa32d92a63a5e7112a6d9b71c) on `b-v2-03-avatars`. This branch preserves B.02. There is no database migration, merge or release.

## What to try

1. **Read a busy team.** In [Two requests](v2-b03/captures/concurrent-dark-760.png), Cobalt has finished and Bramble is still waiting. Declining one request leaves the other in place. Follow the second through Briefing to [Team HQ](v2-b03/captures/declined-dark-760.png). Declining it ends the wait without a success smile.
2. **Watch one bot.** Compare [Thinking](v2-b03/captures/thinking-light-760.png), [Working](v2-b03/captures/working-light-760.png), [Stopped](v2-b03/captures/stopped-light-760.png) and [Completed](v2-b03/captures/completed-light-760.png). Teammate 4 shares Bramble’s artwork but has its own state. Only thinking and working can move. A completed task shows a two-second smile. Sleeping starts after 15 minutes of observed inactivity, including those two seconds. A new request [wakes Bramble](v2-b03/captures/mono-wake-dark-760.png) immediately.
3. **Recover a failed action.** In [Failed delivery](v2-b03/captures/failure-dark-760.png), Bramble’s face, label and request agree. The test connector sent an outdated pending event after failing. The failed outcome held. Dismissing the alert preserved the explanation. The identical draft [needed a fresh approval](v2-b03/captures/retry-dark-760.png).
4. **Change the appearance.** Open [Settings → Appearance](v2-b03/captures/mono-settings-light-760.png). Choose Colour or Mono and Standard or Static. Restart and switch back. Character and palette IDs persist. The artwork refreshes the swatch shades, and Lilac joins the previous eight choices. New Brambles default to sky blue, Cobalts to yellow and Mochis to lilac. Older bots keep their selected swatch, so the existing Mochi in the walkthrough stays berry pink.

## Verification

| Area | Evidence |
|---|---|
| Small faces | Compare all 12 characters and seven states at 28 px in [Colour](v2-b03/captures/faces-color-dark-760.png) or [Mono](v2-b03/captures/faces-mono-light-760.png). Each of 16 combinations of size, theme and palette yielded 84 distinct renderings. The raster check covered 22, 28, 42 and 80 px. The test sheet mounts the production avatar component. Actual channel stacks stay neutral and static. |
| Activity | The built frontend ran with 50 fictional bots and an offline adapter. Tests covered simultaneous requests, a channel handoff, delegated work, stopping, a completed acknowledgement after a decline, sleep and wake, and pending work after reload. A controlled clock checked both timing boundaries. Activity comes from event types and task identifiers. |
| Accessibility and recovery | Keyboard selection, focus return, persisted appearance, motion when enabled, and reduced motion during work passed at 1100 × 720 and 760 × 520 in light and dark. With no configured provider, all 50 faces stayed neutral after 30 simulated minutes and chat showed [Setup needed](v2-b03/captures/setup-light-760.png). |
| Regression checks | The [B.02 walkthrough](v2-b02/verify.mjs) passed 48 normal and 12 missing-provider surface checks, plus 14 header checks. All 112 images in the B.03 gallery loaded. View selection and zoom passed at five widths from 320 to 1100 px. |
| Local checks | Lint, TypeScript, 71 frontend tests, production build, Rust Clippy with warnings denied and 85 standard Rust tests passed. The live tests below are separate from the standard suite. |
| Native Linux smoke tests | Chromium interaction and password redaction, plus team delegation and handoff, passed on the first attempt. The CLI approval and scheduled-work tests failed initially and passed on an unchanged retry. The first approval reached the mock connector and returned an error. The first scheduled run failed its finish check. The logs do not establish a cause. No real customer email or payment was sent. |
| [Platform CI](https://github.com/krishanshsarowa-commits/mbots/actions/runs/49253280956) | All three jobs passed. Windows and Linux each passed 71 frontend tests. Linux passed 85 Rust tests and built the [4.40 MB Debian package and 78.99 MB AppImage](https://github.com/krishanshsarowa-commits/mbots/actions/runs/49253280956/artifacts/16735800797). Windows passed 72 Rust tests and built the [2.89 MB installer](https://github.com/krishanshsarowa-commits/mbots/actions/runs/49253280956/artifacts/16735625830). macOS compiled the desktop and test targets. These private CI artifacts can expire. |

## Speed and memory

The [measurement record](v2-b03/performance.json) covers the approved B.02 executable and this B.03 build on the same Linux Mint laptop with an Intel Core i5-7300U and 7.6 GiB RAM. Each regular startup sample uses five launches in an isolated 50-bot workspace. The first runs were hours apart. The repeat ran B.02 and B.03 back to back after local packaging finished.

| Measurement | B.02 | B.03 |
|---|---:|---:|
| First median startup | 1,398 ms | 2,104 ms |
| Repeat median startup | 1,551 ms | 1,862 ms |
| Alternating launches, median of ten | 1,880.5 ms | 1,713 ms |
| Settled memory at 24 seconds, first / repeat | 218.64 / 251.76 MB | 240.38 / 243.30 MB |
| Warm chat switch, median / 95th percentile, first | 33.4 / 35.4 ms | 33.9 / 50.1 ms |
| Warm chat switch, median / 95th percentile, repeat | 33.4 / 33.5 ms | 33.2 / 36.5 ms |
| Main JavaScript bundle, gzip | 95.49 kB | 102.24 kB |
| Local Linux Debian / AppImage | 4.39 / 81.70 MB | 4.40 / 81.71 MB |

**Startup varied.** The first B.03 median missed the two-second target by 104 ms. Its repeat met the target with two of five individual launches over two seconds. The [alternating check](v2-b03/compare-startup.mjs) shared a disposable B.02 workspace across ten pairs, reversing the starting order in each pair. All ten B.03 launches in this check were under two seconds, ranging from 1,436 to 1,975 ms. Three B.02 launches exceeded two seconds. The ranking changed between samples, so these measurements alone cannot establish whether B.03 is faster.

**Memory and response.** Both 24-second B.03 samples included only the app, WebKit networking and WebKit content. The change in proportional set size was +21.74 MB on the first run and −8.46 MB on the repeat. At eight seconds some launches still included provider discovery processes. Those samples are retained separately. The chat test times 20 switches after six warm-ups, ending one frame after the composer is ready. It excludes AI reply latency. The main bundle grew by 6.75 kB compressed. No dependency was added. Installer and memory values use 1,048,576 bytes per MB.

## Repeat the checks

From the project root, build the frontend with `npm run build`. The walkthroughs use Playwright with local assets, isolated storage and networking disabled. Add `--capture` to the B.03 commands to regenerate their images. Keep the approved B.02 captures unchanged.

| Check | Command |
|---|---|
| Desktop regressions | `node docs/buckets/v2-b02/verify.mjs` and repeat with `--no-provider` |
| Face rendering | `node docs/buckets/v2-b03/faces.mjs` |
| Keyboard, settings, and motion | `node docs/buckets/v2-b03/appearance.mjs` |
| Activity and two requests | `node docs/buckets/v2-b03/verify.mjs` |
| Delivery failure, late event, and fresh approval | `node docs/buckets/v2-b03/verify.mjs --failed-send` |
| Missing provider | `node docs/buckets/v2-b03/verify.mjs --no-provider` |

Repeat the last three commands with `--mono`. The [shared fixture](desktop-fixture.mjs) builds the simulated failure and missing-provider cases in temporary directories. The production app contains no test connector controls. Run the [native harness](../../scripts/perf/run.mjs) on a packaged build for startup and memory. Use `node docs/buckets/v2-b02/verify.mjs --timing-only` for warm switching.

**Limits** — The gallery shows Chromium captures of the desktop frontend. The native smoke tests exercised Linux services with isolated data. Windows installation, Windows startup and memory, and a hands-on cross-platform desktop walkthrough remain unverified. The macOS job checks compilation only. No real account delivery, customer data, public preview, release or merge was included.

**Owner decision** — B.03 is approved. The [B.04 Connected Apps plan](V2-B04-PLAN.md) is ready for review. Implementation needs a separate decision.
