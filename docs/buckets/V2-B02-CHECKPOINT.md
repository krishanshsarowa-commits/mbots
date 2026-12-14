# M Bots 2.0 · B.02 desktop review

**Approved · 14 December 2026** · [Compare all 14 screens](v2-b02/index.html) · [Approved plan](V2-B02-PLAN.md) · [Section B](../SECTION-B.md)

**Decision for the owner** — Can you deal with two requests, find their original conversations and return to an unfinished message comfortably at the smallest desktop size?

Gemini 4 Neon built the desktop changes. GPT 6.3 Astra reviewed them, fixed compact layout and navigation issues and ran the checks below. [The reviewed application](https://github.com/krishanshsarowa-commits/mbots/commit/f6047d748b7397c42223fd4c0af125f49b5946f9) is on `b-v2-02-desktop`, based on B7 at `9655da9`. Both `main` and `b7-sleep` remain unchanged. There is no release, merge or data migration.

## What to try

1. **Switch conversations.** Leave an unsent note for Bramble. Open Team HQ, type a separate draft and return via Cobalt. Open Bramble’s profile, then go back to chat. Each composer should keep its own words. Collapse and reopen the list.
2. **Review a decision.** With two requests open, decline the Northstar email and add a reason. The pending count falls to one. The decision and reason stay in Briefing for that visit. **Review in chat** returns to Bramble’s exact Northstar thread. The other request opens Team HQ with the channel draft intact.
3. **Check the failure case.** Try a long request whose source was removed. Its own controls stay together while the message scrolls. The owner stays in Briefing, sees why the conversation is unavailable and retains the pending request.
4. **Check everyday tools.** Hire Sales, inspect a delegation, review a Show Me recording and save a schedule. Reopen the workspace to check the schedule and appearance. With no AI provider, hire a bot, type a note and escape from setup. The note stays in the composer.

The linked gallery contains screenshots of the desktop frontend with isolated, fictional data. Its controls change screen, theme, size and zoom. The owner approved this checkpoint. A separate hands-on Windows and Linux walkthrough remains open.

| View | 1100 × 720 | 760 × 520 |
|---|---|---|
| Team chat | [Light](v2-b02/captures/team-light-1100.png) · [Dark](v2-b02/captures/team-dark-1100.png) | [Light](v2-b02/captures/team-light-760.png) · [Dark](v2-b02/captures/team-dark-760.png) |
| Briefing | [Light](v2-b02/captures/briefing-light-1100.png) · [Dark](v2-b02/captures/briefing-dark-1100.png) | [Light](v2-b02/captures/briefing-light-760.png) · [Dark](v2-b02/captures/briefing-dark-760.png) |
| After declining | [Light](v2-b02/captures/decision-light-1100.png) · [Dark](v2-b02/captures/decision-dark-1100.png) | [Light](v2-b02/captures/decision-light-760.png) · [Dark](v2-b02/captures/decision-dark-760.png) |
| Team channel | [Light](v2-b02/captures/channel-light-1100.png) · [Dark](v2-b02/captures/channel-dark-1100.png) | [Light](v2-b02/captures/channel-light-760.png) · [Dark](v2-b02/captures/channel-dark-760.png) |
| Missing conversation | [Light](v2-b02/captures/recovery-light-1100.png) · [Dark](v2-b02/captures/recovery-dark-1100.png) | [Light](v2-b02/captures/recovery-light-760.png) · [Dark](v2-b02/captures/recovery-dark-760.png) |
| Collapsed list | [Light](v2-b02/captures/collapsed-light-1100.png) · [Dark](v2-b02/captures/collapsed-dark-1100.png) | [Light](v2-b02/captures/collapsed-light-760.png) · [Dark](v2-b02/captures/collapsed-dark-760.png) |
| Hiring | [Light](v2-b02/captures/hire-light-1100.png) · [Dark](v2-b02/captures/hire-dark-1100.png) | [Light](v2-b02/captures/hire-light-760.png) · [Dark](v2-b02/captures/hire-dark-760.png) |
| Delegation | [Light](v2-b02/captures/delegation-light-1100.png) · [Dark](v2-b02/captures/delegation-dark-1100.png) | [Light](v2-b02/captures/delegation-light-760.png) · [Dark](v2-b02/captures/delegation-dark-760.png) |
| Show Me | [Light](v2-b02/captures/show-me-light-1100.png) · [Dark](v2-b02/captures/show-me-dark-1100.png) | [Light](v2-b02/captures/show-me-light-760.png) · [Dark](v2-b02/captures/show-me-dark-760.png) |
| Schedule editor | [Light](v2-b02/captures/schedule-light-1100.png) · [Dark](v2-b02/captures/schedule-dark-1100.png) | [Light](v2-b02/captures/schedule-light-760.png) · [Dark](v2-b02/captures/schedule-dark-760.png) |
| Schedules | [Light](v2-b02/captures/schedules-light-1100.png) · [Dark](v2-b02/captures/schedules-dark-1100.png) | [Light](v2-b02/captures/schedules-light-760.png) · [Dark](v2-b02/captures/schedules-dark-760.png) |
| Connected Apps | [Light](v2-b02/captures/apps-light-1100.png) · [Dark](v2-b02/captures/apps-dark-1100.png) | [Light](v2-b02/captures/apps-light-760.png) · [Dark](v2-b02/captures/apps-dark-760.png) |
| First launch | [Light](v2-b02/captures/no-provider-light-1100.png) · [Dark](v2-b02/captures/no-provider-dark-1100.png) | [Light](v2-b02/captures/no-provider-light-760.png) · [Dark](v2-b02/captures/no-provider-dark-760.png) |
| Provider setup | [Light](v2-b02/captures/setup-light-1100.png) · [Dark](v2-b02/captures/setup-dark-1100.png) | [Light](v2-b02/captures/setup-light-760.png) · [Dark](v2-b02/captures/setup-dark-760.png) |

## What changed during review

- **Compact layout.** Team names keep their own line when approval and draft labels coincide. The chat header wraps optional labels at intermediate widths. A scrollable request body keeps the controls inside the right card. Buttons from a second request no longer appear over the first.
- **Navigation.** Selecting the active bot with a pending side thread loads that thread. A slow lookup finishing after the owner leaves Briefing cannot reopen an old conversation. Escape restores focus after search or a decline note.
- **Decisions.** Repeated clicks share a single decision. Delayed history and events cannot undo a confirmed outcome. Resolved requests leave the pending count even if history arrives before the event.
- **Design.** Light, Dark and System use the approved neutral surfaces, local dot lettering and text labels. Existing palette choices and saved characters remain intact. Colour dots on role labels reflect the user’s swatch. The [approved expressive faces](V2-B01-CHECKPOINT.md) belong to B.03. The catalogue and individual app marks belong to B.04. Schedules opens existing automations until calendar views arrive in B.11.

## What we verified

| Evidence | Result |
|---|---|
| Frontend | ESLint, typecheck, 59 tests across 14 files and production build passed. [Desktop regression tests](../../src/B02Desktop.test.tsx) cover simultaneous requests, delayed navigation and missing destinations. [Store tests](../../src/stores/appsStore.test.ts) cover duplicates and late history. |
| Offline desktop scenarios | [Reproducible checks](v2-b02/verify.mjs) passed 48 screen checks with simulated providers, 12 with no provider and 14 chat header checks at seven widths from 760 to 1280 px. The suite covers separate drafts, two approvals, persistent schedules and themes, long names, long requests, keyboard scrolling, focus return, Escape and reduced motion. |
| Reload check | At both sizes and in both themes, reloading kept the same team, messages and decision records. Briefing showed only the pending request. Opening the original side thread restored the decline reason. |
| Additional layout review | Checked empty workspace, org chart, channel creation, Architect, roles, providers and six profile tabs in both themes and sizes. Settings opens outside the rail. A separate check verified all ten menu controls were inside the window and clickable at their centres. Escape returned focus to Settings. |
| Linux backend | Clippy with all targets and warnings treated as errors passed. 84 standard Rust tests passed. Six opt-in tests were skipped by the default command. Four were run separately. |
| Live checks | Chromium recorded a local Show Me workflow with password redaction. Codex completed a scheduled task with a finish check and a two-bot delegation with channel handoff. The MCP approval smoke test used a disposable Gmail substitute that writes a local marker. No customer email was sent. These tests use the unchanged native backend. |
| [Platform CI](https://github.com/krishanshsarowa-commits/mbots/actions/runs/49208032081) | All three jobs passed on `f6047d7`. Both Linux and Windows ran 59 frontend tests, lint, type checks and Clippy. Linux passed 84 Rust tests and built the [4.39 MB Debian package and 78.98 MB AppImage](https://github.com/krishanshsarowa-commits/mbots/actions/runs/49208032081/artifacts/16715826828). Windows passed 71 Rust tests and built the [2.88 MB installer](https://github.com/krishanshsarowa-commits/mbots/actions/runs/49208032081/artifacts/16715942708). macOS compiled desktop and test targets. These are private CI artifacts and can expire. |

To repeat the offline checks, run `npm run build` followed by `node docs/buckets/v2-b02/verify.mjs` and `node docs/buckets/v2-b02/verify.mjs --no-provider`. Add `--capture` to refresh the paired images. The no-provider run uses a disposable browser adapter. The production provider and scheduler behaviour is unchanged.

## Speed and footprint

The [measurement record](v2-b02/performance.json) compares the original B7 and B.02 executables on the same Linux Mint laptop with an Intel Core i5-7300U and 7.6 GiB RAM. Each native run seeded 50 bots in isolated storage. The first and repeat runs use the same [performance harness](../../scripts/perf/run.mjs) and limits. The harness reports MB in units of 1,048,576 bytes.

| Measurement | B7 | B.02 |
|---|---:|---:|
| Cold start, median of five | 1,886 ms | **1,725 ms** |
| Cold start, repeat median of five | 2,147 ms | **1,710 ms** |
| Settled memory at 24 seconds, first / repeat | 207.32 / 217.52 MB | 219.12 / 221.58 MB |
| Warm chat switch, median / 95th percentile | 33.2 / 33.4 ms | 33.4 / 34.2 ms |
| Main JavaScript bundle, gzip | 92.48 kB | 95.49 kB |
| Local Linux Debian / AppImage | 4.39 / 80.43 MB | 4.39 / 81.70 MB |

- **Startup** met the two-second median target in both B.02 runs. Eight of ten individual launches were under two seconds. The exceptions were 2,054 and 2,189 ms. B7 exceeded the target in its repeat run. The [older B7 result](../../perf-results/linux.json) was 1,573 ms. The spread limits conclusions about speed improvements.
- **Memory** rose by 11.80 MB on the first comparison and 4.06 MB on the repeat. At eight seconds, the process tree sometimes still included provider discovery. Each separate 24-second idle check had only the native app, WebKit networking and WebKit content processes. The increase on the repeat was concentrated in the content process. No dependency was added. The current plan tracks memory without a hard limit.
- **Chat switching** measured 20 switches between three pinned bots after six warm-ups. The offline test waits for the next frame after the target composer is ready. It measures UI response and excludes AI reply time.
- **Packaging** passed the 100 MB installer limit. After the first local compile stopped, a one-job retry reused the freshly built frontend and rebuilt both Linux packages. CI ran the complete build independently.

**Limits** — The screenshot walkthrough used Chromium and the browser adapter. Linux startup and memory used the native desktop executable. Windows startup, memory and a hands-on Windows walkthrough remain unmeasured. macOS CI compiles desktop and test targets. No live third-party app account, real payment, customer delivery or release was part of this checkpoint.

**Owner decision** — B.02 is approved. Review the [B.03 plan for expressive avatars](V2-B03-PLAN.md) before implementation. The B7 merge and private preview remain separate owner decisions.
