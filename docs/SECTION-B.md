# Section B · M Bots 2.0

**Roadmap, [B.01 design](buckets/V2-B01-CHECKPOINT.md), [B.02 desktop](buckets/V2-B02-CHECKPOINT.md), [B.03 avatars](buckets/V2-B03-CHECKPOINT.md), [B.04 Connected Apps](buckets/V2-B04-CHECKPOINT.md), [B.05 Providers](buckets/V2-B05-CHECKPOINT.md), [B.06 Usage records](buckets/V2-B06-CHECKPOINT.md), [B.07 Usage dashboard](buckets/V2-B07-CHECKPOINT.md), [B.07.5 Nothing OS & picker](buckets/V2-B07.5-CHECKPOINT.md), [B.08 Auto & fallback](buckets/V2-B08-CHECKPOINT.md), [B.09 Library](buckets/V2-B09-CHECKPOINT.md), [B.10 Versions & Knowledge](buckets/V2-B10-CHECKPOINT.md), [B.11 Calendar](buckets/V2-B11-CHECKPOINT.md), [B.12 Contacts & Companies](buckets/V2-B12-CHECKPOINT.md), [B.13 Leads & Deals](buckets/V2-B13-CHECKPOINT.md), [B.14 Follow-ups](buckets/V2-B14-CHECKPOINT.md), [B.15 Reports & Scoring](buckets/V2-B15-CHECKPOINT.md), [B.16 LAN Pairing](buckets/V2-B16-CHECKPOINT.md), [B.17 Remote Execution](buckets/V2-B17-CHECKPOINT.md), [B.18 Optional Routes](buckets/V2-B18-CHECKPOINT.md) and [B.19 Workload Distribution](buckets/V2-B19-CHECKPOINT.md) approved · 22 December 2026** · [Proposed B.20 plan](buckets/V2-B20-PLAN.md)

**Orchestrator and reviewer** — GPT 6.3 Astra · **Builder** — Gemini 4 Neon · **Approver** — the product owner

## What the upgrade should prove

Can a founder trust M Bots to take a lead from first contact to a reviewed follow-up, find the work again and understand the cost, without learning how to manage AI infrastructure?

M Bots should serve as a personal AI team, a place to run a small business and a way to manage work across computers. Design for a founder on one laptop first. Keep the same workflows as people add bots, files, providers and computers. Make **speed, reliability and ease of use** the test for every decision.

### The five-minute walkthrough

Use a fictional customer, a configured test provider and a local test inbox that cannot deliver real mail. Start with an empty pipeline.

1. Open M Bots, pick a Sales bot or hire one, and add a lead called Northstar Studio.
2. Give Sales access to a price sheet in Library. Ask for a follow-up using that sheet. See when the bot is working and when it needs a decision.
3. Check the draft, its source version, the customer and recipient. Decline it, revise it and approve one delivery to a test inbox. Verify both decisions and exactly one delivery in the customer history.
4. Set a reminder for Thursday. Find the same follow-up on the deal and on the calendar. Reopen M Bots and recover the draft, deal and reminder.
5. Open Usage to see which bot, model, account and computer did the work. Tell what was measured and what was estimated.

Time the walkthrough without coaching. Record any confusion, unexpected waits or lost context. Test a fresh install with no provider separately. The owner should still be able to hire a bot, explore and find the next setup step.

## Starting point and decision boundaries

This is a fresh **2.0 roadmap**. The dotted numbers below belong to Section B. The original [charter](CHARTER.md), [decisions](STATUS-AND-DECISIONS.md) and B0–B7 history keep their original numbering.

- The [B7 checkpoint](buckets/B7-CHECKPOINT.md) on `b7-sleep` at `9655da9` is the reference build. Its merge and optional private preview need separate approval. Preserve the planned hands-on Windows/Linux test. Confirm the starting revision before production edits. Protect the four existing workflows throughout the upgrade — hiring, delegation, real app actions and scheduled work.
- Keep the Windows and Linux desktop app, local data, optional remote connections, no required M Bots cloud subscription, and human approval for sensitive actions. Flag a proposed change to any of these principles with evidence before adopting it.
- Keep the original B8 signing, verified updates and rollback work visible at release review. Coordinate with B9 phone access on device identity. The desktop upgrade does not authorize a phone build, relay service, merge, release or version bump.
- **Connected Apps is a redesign of the existing integrations.** The Apps reference guides layout. A larger catalogue, agent store and skills marketplace are outside this request. The CRM is designed around the agreed workflows because the reference CRM was empty.

## What an owner sees

| Destination | Primary action |
|---|---|
| Team | Pick a pinned bot and go straight to chat. Keep threads, channels, hiring, Architect, browser and the org chart within reach. |
| Briefing | See overnight results, exceptions and approvals. Open their original conversation. |
| Calendar | Move between Day, Week, Month and upcoming work. Open the existing automation editor or the linked customer. |
| Library | Find a file, preview it, see who created it and decide which bots may use it. |
| CRM | See the pipeline, the last contact and the next action. Assign a bot. |
| Connected Apps | Recognize an app by its icon. Connect, fix or disconnect it and review bot access. |
| Usage | Check cost, tokens and limits by time, bot, model, account and computer. |
| Settings | Manage AI providers, paired computers, appearance and privacy. Show advanced setup only when needed. |

**Nothing OS design.** Redesign the full interface, including navigation, both themes and interactions. Use light and dark monochrome surfaces, circular app icons, rounded panels, compact dot-matrix headings and occasional red emphasis. Use clear sans-serif text for conversations, forms and tables. Keep real file previews in their original colours. Pair every important state with words or a symbol. Make the navigation compact and labelled, with an expandable list for the current section.

**Reference details.** Carry the account list, status details, setup controls, computer picker, usage filters and breakdowns from the supplied T3 Code examples into the new style. Use OpenBot's file views, scheduled work and app grouping as layout references. Use Grokbot and OpenBot as inspiration for readable expressions on M Bots' own characters.

**Bot identity and behaviour.** The approved [pixel faces](buckets/v2-b01/captures/faces-dark-1100.png) use colour by default with a [Mono option](buckets/v2-b01/captures/faces-mono-dark-1100.png). Keep each bot recognisable across views and themes by its silhouette, eyes and mouth. Pair the face with a plain status label. Show resting, sleeping, thinking, working, waiting for approval, brief success and error expressions only when supported by actual state. A stopped run never celebrates. Waiting for approval stays visible even if another task finishes. Support reduced motion and static faces. No simulated personalities or continual animation across an idle team.

## Delivery order and checkpoints

Each row is a separate, reviewable bucket. The sequence is proposed. The dependency column identifies what must be ready for the demonstration.

### 1 · Make everyday work feel fast

| Bucket | Deliverable | Uses | Owner checkpoint |
|---|---|---|---|
| **B.01** | [Design preview and baseline](buckets/V2-B01-PLAN.md) | B7 references | [Approved](buckets/V2-B01-CHECKPOINT.md) after reviewing Team, Briefing, Connected Apps and the revised avatars. |
| **B.02** | [Shared controls, navigation and app-wide theme](buckets/V2-B02-PLAN.md) | B.01 | [Approved](buckets/V2-B02-CHECKPOINT.md) after review of the desktop layout, drafts, approval handoff and performance. |
| **B.03** | [Pixel avatars tied to live activity, with Colour and Mono modes](buckets/V2-B03-PLAN.md) | B.02 | [Approved](buckets/V2-B03-CHECKPOINT.md) after review of [live expressions](buckets/v2-b03/index.html), approval handoffs, motion settings and performance with 50 bots. |
| **B.04** | [Connected Apps redesign and distinct local icons](buckets/V2-B04-PLAN.md) | B.02–03 | [Approved](buckets/V2-B04-CHECKPOINT.md) after review of [eight views](buckets/v2-b04/index.html), icons, revocation safety and 50-bot performance. |

### 2 · Know what runs and what it costs

| Bucket | Deliverable | Uses | Owner checkpoint |
|---|---|---|---|
| **B.05** | [Providers by computer and account](buckets/V2-B05-PLAN.md) | B.02 | [Approved](buckets/V2-B05-CHECKPOINT.md) after review of [ten views](buckets/v2-b05/index.html), isolated accounts, binary 8 → 9 upgrade and 50-bot performance. |
| **B.06** | [Local usage records and optional provider history](buckets/V2-B06-PLAN.md) | B.05 | [Approved](buckets/V2-B06-CHECKPOINT.md) after review of [six views](buckets/v2-b06/index.html), double-import reconciliation, non-destructive removal, binary 9 → 10 upgrade, 3-platform CI and 50-bot performance. |
| **B.07** | [Usage dashboard, budgets and alerts](buckets/V2-B07-PLAN.md) | B.06 | [Approved](buckets/V2-B07-CHECKPOINT.md) after review of [eight views](buckets/v2-b07/index.html), 19 independent review rounds, binary 10 → 11 & 8 → 11 upgrade/rollback and 50-bot performance. |
| **B.08** | [Automatic model selection and safe fallback](buckets/V2-B08-PLAN.md) | B.05–07.5, B7 | [Approved](buckets/V2-B08-CHECKPOINT.md) after review of [eleven views](buckets/v2-b08/index.html), native Windows 3-binary `12 → 13 → 12` & `8 → 13 → 8` upgrade/rollback, and 50-bot performance (independent Astra review deferred during ChatGPT pause). |

### 3 · Find and reuse the team's work

| Bucket | Deliverable | Uses | Owner checkpoint |
|---|---|---|---|
| **B.09** | [Library for uploads and bot outputs](buckets/V2-B09-PLAN.md) | B.02 | [Approved](buckets/V2-B09-CHECKPOINT.md) after review of [eight views](buckets/v2-b09/index.html), native Windows 3-binary `13 → 14 → 13` & `8 → 14 → 8` upgrade/rollback, and 50-bot performance (empty & 120-item Library; independent Astra review deferred during ChatGPT pause). |
| **B.10** | [Versions and shared company knowledge](buckets/V2-B10-PLAN.md) | B.09 | [Approved](buckets/V2-B10-CHECKPOINT.md) after review of [ten views](buckets/v2-b10/index.html), native Windows 3-binary `14 → 15 → 14` & `8 → 15 → 8` upgrade/rollback, execution isolation, and 50-bot performance (empty & 120-item versioned/shared Library; independent Astra review deferred during ChatGPT pause). |

### 4 · Follow a customer from lead to outcome

| Bucket | Deliverable | Uses | Owner checkpoint |
|---|---|---|---|
| **B.11** | [Day, Week and Month calendar with upcoming runs](buckets/V2-B11-PLAN.md) | B.02, B7 | [Approved](buckets/V2-B11-CHECKPOINT.md) after review of [five views](buckets/v2-b11/index.html), native Windows 3-binary `15 → 16 → 15` & `8 → 16 → 8` upgrade/rollback, month-end/DST/missed-run/clock-change handling, and 50-bot performance (empty & 60-schedule/200-run Calendar; independent Astra review deferred during ChatGPT pause). |
| **B.12** | [Contacts, companies and communication history](buckets/V2-B12-PLAN.md) | B.04, B.09 | [Approved](buckets/V2-B12-CHECKPOINT.md) after review of [five views](buckets/v2-b12/index.html), native Windows 3-binary `16 → 17 → 16` & `8 → 17 → 8` upgrade/rollback, live B.04/B.10 permission checks, duplicate prevention & merge, and 50-bot performance (empty & 950-row CRM; independent Astra review deferred during ChatGPT pause). |
| **B.13** | [Leads, deals, stages and bot ownership](buckets/V2-B13-PLAN.md) | B.12 | [Approved](buckets/V2-B13-CHECKPOINT.md) after review of [five views](buckets/v2-b13/index.html), native Windows 3-binary `17 → 18 → 17` & `8 → 18 → 8` upgrade/rollback, keyboard & drag Kanban synchronized with List view, live B.04/B.10 ACLs, and 50-bot performance (empty & 150-deal pipeline; independent Astra review deferred during ChatGPT pause). |
| **B.14** | [Automated customer follow-ups](buckets/V2-B14-PLAN.md) | B.10–13, B7 | [Approved](buckets/V2-B14-CHECKPOINT.md) after review of [five views](buckets/v2-b14/index.html), native Windows 3-binary `18 → 19 → 18` & `8 → 19 → 8` upgrade/rollback, single Calendar occurrence, reject/revise/invalidate/approve, 1 Local Test Inbox delivery, auto-stop on opt-out & deal closure, and 50-bot performance (empty & 120-follow-up CRM; independent Astra review deferred during ChatGPT pause). |
| **B.15** | [AI research, lead scoring, forecasts and sales reports](buckets/V2-B15-PLAN.md) | B.12–14 | [Approved](buckets/V2-B15-CHECKPOINT.md) after review of [five views](buckets/v2-b15/index.html), native Windows 3-binary `19 → 20 → 19` & `8 → 20 → 8` upgrade/rollback, source inspection, input correction, separate score override vs stage probability, exact multi-currency traceability, and 50-bot performance (empty & populated CRM; independent Astra review deferred during ChatGPT pause). |

### 5 · Work across computers and validate the release

| Bucket | Deliverable | Uses | Owner checkpoint |
|---|---|---|---|
| **B.16** | [Pair computers on the local network](buckets/V2-B16-PLAN.md) | B.05–06 | [Approved](buckets/V2-B16-CHECKPOINT.md) after review of [six views](buckets/v2-b16/index.html), RFC-verified X25519/ChaCha20-HMAC-SHA256 LAN pairing, live Windows encrypted TCP sync/disconnect/reconnect/revocation/unpaired rejection, native Windows 3-binary `20 → 21 → 20` & `8 → 21 → 8` upgrade/rollback, and 50-bot performance (LAN off & LAN on; physical two-machine Windows↔Linux pass & Astra review deferred). |
| **B.17** | [Assign a bot to a computer and run remotely](buckets/V2-B17-PLAN.md) | B.08, B.10, B.16 | [Approved](buckets/V2-B17-CHECKPOINT.md) after review of [six views](buckets/v2-b17/index.html), live encrypted loopback TCP remote dispatch/progress/stop/disconnect-during-approval reconciliation (`approved_executed`, `declined_blocked`, `pending`, `uncertain` → `Needs review`), B.10 isolation enforcement, per-computer Usage reconciliation + shared quota collapse, native Windows 3-binary `21 → 22 → 21` & `8 → 22 → 8` upgrade/rollback, and 50-bot performance (physical two-machine Windows↔Linux pass & Astra review deferred). |
| **B.18** | [Optional Tailscale and Cloudflare connections](buckets/V2-B18-PLAN.md) | B.16–17 | [Approved](buckets/V2-B18-CHECKPOINT.md) after review of [six views](buckets/v2-b18/index.html), schema 23 (`remote_route_configs` + `pairing_invites.route_kind`, 46 tables / 80 indexes), independent multi-route encrypted loopback TCP pairing/reconnect/revocation/cross-route replay rejection, mock-CLI missing/expired Tailscale & Cloudflare Access login recovery while LAN stays independent, native Windows 3-binary `22 → 23 → 22` & `8 → 23 → 8` upgrade/rollback, and 50-bot performance (physical two-machine external Tailscale/Cloudflare pass & Astra review deferred). |
| **B.19** | [Automatic workload distribution](buckets/V2-B19-PLAN.md) | B.17–18 | [Approved](buckets/V2-B19-CHECKPOINT.md) after review of [five views](buckets/v2-b19/index.html), schema 24 (`workload_queue_items` + `minions.computer_assignment_mode` `'pinned'` default + `auto_distribute_enabled = 0`, 47 tables / 83 indexes), balanced two-machine distribution, offline reassignment of read-only tasks, `needs_review` non-repetition of side-effecting tasks, pinned/permission/isolation/budget enforcement, native Windows 3-binary `23 → 24 → 23` & `8 → 24 → 8` upgrade/rollback, and 50-bot performance (physical two-machine Windows↔Linux pass & Astra review deferred). |
| **B.20** | [Full 2.0 acceptance and release review](buckets/V2-B20-PLAN.md) | B.01–19 | [Ready for owner review](buckets/V2-B20-CHECKPOINT.md) — [Release readiness register](buckets/V2-B20-RELEASE-READINESS.md), [six views](buckets/v2-b20/index.html), timed five-minute walkthrough (`2.68 s` automated + `--no-provider` fresh install), all 4 B7 workflows, 142 Rust tests (`+ 20×3` 3-TZ), 43/43 Vitest (194 tests), 15 Playwright suites (421 checks, 0 errors), direct Windows B7 `8 → 24 → 8` rollback & B.19 `24 → 24` continuity, NSIS `3.99 MB` (`< 100 MB`), and clean (`486 ms`) vs combined full 2.0 stress (`466 ms` / `407.92 MiB`) performance (Linux native/CI, physical two-machine pass, live vendor CLIs, B8 signing & Astra review tracked explicitly as pre-release gates). |

## Engineering decisions to verify in the relevant bucket

**Keep startup local.** Reuse Tauri, React, TypeScript, Zustand, Rust and SQLite. Keep new screens lazy-loaded. Defer provider checks, history reads, preview generation and device discovery until the window is interactive. Page large results and cancel background processing when it is no longer useful. Test each database change on a disposable copy of B7 schema 8 with a recoverable backup. Preserve bot identities, chats, workflows, app permissions and existing files.

**Keep three kinds of connection distinct.** Providers run AI models. Computers host work. Connected Apps give bots access to business tools. Keep Gmail, Google Calendar, Slack, Notion, HubSpot, Stripe, QuickBooks and Google Sheets, plus existing direct MCP connections. Use a unique monochrome mark for each built-in app and an identifiable local fallback for custom ones. Retain Off, Read only and Can act per bot, with approval cards for sensitive actions.

**Prove provider capabilities first.** For Codex, Claude Code, OpenCode and Antigravity, verify installation, official sign-in, account separation, models, usage fields and limits on both platforms. Show supported operations in the app and guide the user through vendor steps when required. Keep credentials on their host. Migrate existing primary and backup choices to named accounts. Auto considers task needs, availability, known limits, cost preferences and permissions. A fixed selection remains fixed unless an explicit backup applies. Never retry an uncertain external action, completed delegation or payment automatically.

**Make usage auditable.** Keep one local record per provider attempt, associated with its run, account, model, machine and bot where known. Count real retries and exclude duplicate imports. Record session counts, token counts for uncached input, cache reads, cache writes and output, and estimated cache savings where calculable. Keep measured tokens, estimated prices, reported charges and remaining quotas distinct. Show unavailable data as unknown, with coverage and last refresh. Keep outside sessions separate when they cannot be matched. Ask for access per provider, account and machine before importing outside usage. Exclude prompts, replies and credentials from the usage records. Include daily charts, model/day breakdowns and configurable budget warnings. Verify that one account used on two computers shows one subscription limit.

**Keep files and customer records under owner control.** Index chosen uploads and deliverables. Exclude internal instructions, credentials and browser profiles. Offer safe previews for supported images, documents, spreadsheets, code and media, with a clear fallback for other files. Check permissions when searching, previewing, answering and transferring. An unrestricted local CLI can read beyond an app-level filter. Verify execution isolation before promising private access. Block protected tasks on providers that cannot enforce the required scope.

**Keep one schedule and one customer history.** Use B7's scheduler for recurring work and add linked, one-time CRM reminders. Store a single occurrence identity across Calendar, Briefing and CRM. Record drafts, decisions and confirmed outcomes separately. Recheck consent, current recipient, message and attachment versions before sending. Edits invalidate prior approval. Keep suggested scores explainable and separate from manually set stage probabilities. Sum deal value times stage probability per currency and expected close period. Show actual wins separately.

**Proposed trust model for B.16.** Begin with computers controlled by one owner. A designated home computer holds the workspace and coordinates schedules. Peers access it through an authenticated app service. SQLite's [write-ahead log requires same-host database access](https://sqlite.org/wal.html#overview). Exchange authorized records and work requests through the service. If home goes offline, mark shared work unavailable, preserve local drafts and reconcile before resuming. Confirm whether employee-owned devices or offline shared editing are needed before committing to this model.

**Remote access is optional.** Use explicit, expiring pairing, verified device identity, encrypted sessions, scoped permissions, revocation and a visible activity log on every route. Keep remote access off until enabled. Use [Tailscale grants](https://tailscale.com/docs/features/access-control/grants) for network restrictions and pair [Cloudflare Tunnel](https://developers.cloudflare.com/cloudflare-one/networks/connectors/cloudflare-tunnel/) with [Cloudflare Access policies](https://developers.cloudflare.com/cloudflare-one/access-controls/applications/http-apps/self-hosted-public-app/). Explain external setup prerequisites before enabling a route. Expose only the M Bots service. Keep browser control, approval gateways, credentials and provider sessions on their host. Give each job a durable ID and a single active executor. On a lost response, check its outcome before reassignment. Show “Needs review” if the outcome cannot be determined.

## How each checkpoint works

1. **Plan.** The orchestrator presents scope, exclusions, dependencies, acceptance tests and any new decision. The owner approves that bucket before work begins.
2. **Build.** Gemini 4 Neon works on the approved bucket only and returns changes, tests, screenshots or walkthrough evidence, and known limitations.
3. **Review.** The orchestrator independently checks behaviour, visual polish, data safety, concurrency, accessibility and performance. Resolve findings and verify the revised build.
4. **Owner review.** Demonstrate the table's scenario and a failure case. Record what was verified live, simulated or untested. The owner accepts or requests changes before the next bucket. A roadmap approval alone never starts implementation.

For buckets that change the app, run frontend lint, type checks and tests, Rust Clippy and tests, platform CI, relevant native smoke tests and the isolated [performance harness](../scripts/perf/run.mjs). Verify light and dark layouts at 1100×720 and 760×520, keyboard operation, reduced motion, legible status and recovery after restart. Use synthetic accounts and data for actions. Keep real customer data out of screenshots and test fixtures.

**Performance commitments.** Target a median under two seconds to an interactive window over five cold starts with 50 bots. Keep each installer below 100 MB. Track settled memory and switching latency on an 8 GB machine, investigate regressions and record them at each checkpoint. Preserve the [existing performance budgets](../scripts/perf/budgets.json). The [recorded B7 Linux run](../perf-results/linux.json) measured a 1,573 ms median and 215.57 MB idle PSS. These are reference values. Measure 2.0 independently, including a populated Library and CRM, pending work and an unavailable computer.

**Next decision** — Review and accept the [B.20 owner checkpoint](buckets/V2-B20-CHECKPOINT.md) and [Release Readiness Register](buckets/V2-B20-RELEASE-READINESS.md). Merging to `main`, running Linux/CI & physical two-machine gates, resuming GPT-6.3 Astra audit, version bumping, code signing (B8), and releasing remain separate owner decisions.
