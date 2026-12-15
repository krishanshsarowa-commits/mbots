# M Bots 2.0 · B.07 · Usage dashboard, budgets and alerts

**Proposed for owner approval · 15 December 2026** · [Section B](../SECTION-B.md) · [Approved B.06 Usage records](V2-B06-CHECKPOINT.md) · [Builder checklist](../superpowers/plans/2026-12-15-usage-dashboard-spend-limits.md)

**Owner decision** — Can you explain what yesterday’s work cost, trace an unexpected increase to the sessions behind it, see how much of a shared subscription remains and get one useful warning before your chosen budget runs out?

## What you would see

Open **Usage** to see the last **7 days**. Switch to **24h**, **7d**, **30d** or **90d**. The first shows the last 24 hours. The others include today and the preceding calendar days on this computer. The dates, last refresh and partly covered days are visible.

- **Find the increase.** Switch the daily chart between **Tokens**, **Cost** and **Attempts**. Pick a day, then look by **Model**, **Day**, **Bot** or **Account**. Open the matching records to see retries, backup attempts, failures and outside sessions. The numbers above the list cover every matching record, even when only the first page is open.
- **Narrow the question.** Combine **Provider**, **Account**, **Model**, **Bot**, **Computer** and **Source**. For example, look at Sales using one model on one computer, then clear Computer to see the same model’s use across both test computers. Choose **M Bots**, **Outside imported** or **All records**. Outside work without a known bot stays separate. You can still check what was imported, turn access off or remove imported history.
- **Read the numbers.** See measured uncached input, cache reads, cache writes and output. Estimated prices, estimated cache savings and provider-reported charges have separate labels. An attempt can have both a price estimate and a reported charge. They never get added together. “Charges reported for 3 of 8 attempts” explains incomplete totals. Missing data says **Unknown**. A reported $0 stays $0.
- **Check subscription limits.** See the plan, remaining allowance, reset time and last check for each available limit. A work subscription recognised on two computers appears once, with both computers listed. Its five-hour and weekly limits stay separate. A missing match, failed check or expired reading is labelled. Filtering to one bot never makes a shared allowance look like that bot’s personal limit.
- **Set a warning.** For example, choose a $50 monthly budget for Sales, based on estimated cost, and warn at 80%. At $40, **Usage** shows one warning with the amount, coverage and reset date. **Briefing** offers a single link to review it alongside any other budget warnings. Dismiss it once in Usage. More work, another import or reopening the app won’t repeat that warning this month. Work continues.

## Decisions for your approval

1. **Warn only.** Start with no budgets. Allow one warning percentage per budget, initially 80%, adjustable from 1% to 100%. No pauses, blocked runs, model changes or external notifications. Saving a budget already over its warning point shows the warning immediately.
2. **Choose what counts.** Set a daily or monthly budget for the whole workspace, one provider, one account or one bot. Choose measured tokens, estimated USD or reported USD. Count M Bots work by default, with an explicit option to include already imported records. This grants no new access. Each budget follows its own local calendar period regardless of the chart filters.
3. **Keep charts simple.** Use the existing Nothing OS light and dark design, monochrome SVG and CSS, clear labels, distinct patterns and a keyboard-accessible table with the same values. Zero new Rust crates or npm dependencies.
4. **Keep warnings local.** SQLite Migration 11 adds budgets, warning history and lookup indexes. Keep the B.06 records, consent choices and quota snapshots intact. Removing a budget clears its warnings only. Removing imported history updates progress without reissuing a dismissed warning.

## Scope and exclusions

- **In B.07** — A dashboard over saved B.06 records, combined filters, daily trends and breakdowns, matching records, shared subscription limits, budget controls and in-app warnings. The second computer is test data. Newly imported entries without a usable date are counted as skipped so they cannot increase today’s spend. Keep the existing account-by-account history controls and manual quota checks.
- **Outside B.07** — Automatic model selection and fallback policy (**B.08**), spending enforcement, new price feeds or provider integrations, automatic history scans, computer pairing or sync (**B.16–B.17**), new dependencies, merge, version bump or release.

## Build order

After plan approval, start `b-v2-07-usage-dashboard` from the approved `b-v2-06-usage-records` tip including the checkpoint and planning documents. Preserve the [B.06 measurements](v2-b06/performance.json) and packaged reference.

1. **Prove the totals.** Prepare known sessions and expected figures. Add Migration 11, local date boundaries, combined queries, coverage and one limit per recognised subscription window.
2. **Prove the warning.** Add budget editing, progress, one warning per period and dismissal. Check repeat imports, removal, concurrent work and restart.
3. **Build the views.** Extend Usage and the browser preview, add the compact Briefing link, then verify the packaged upgrade, recovery, accessibility and speed.

## Owner checkpoint

**Reconcile known sessions across 24 hours, 7, 30 and 90 days. Filter by provider, account, model, bot and computer using test data. Inspect cost, tokens and limits. Cross a test warning threshold once.**

- **Walkthrough and failure case.** Combine all six filters including source. Match the chart and breakdowns to the records. Verify two computers show one recognised subscription. Inspect a missing price and an expired limit. Cross $40 once, dismiss, repeat the import twice, restart and check the next period. Remove outside history and verify every M Bots attempt survives.
- **Upgrade and recovery.** Use the real packaged B.06 and B.07 executables on a populated disposable copy, verify schema **10 → 11**, compare every existing table and restore the backup under B.06. Check the earlier B7 schema-8 upgrade path too.
- **Evidence.** Review light and dark at `1100 × 720` and `760 × 520`, keyboard, reduced motion, draft and focus recovery, frontend and Rust checks, B.02–B.06 regressions and Linux, Windows and macOS CI (each installer `< 100 MB`). Compare five cold starts with 50 bots (median target `<= 2,000 ms`), settled memory and switching speed against B.06 on the same machine. Report misses and distinguish live, simulated and untested results.

Pause for owner acceptance before B.08. This proposal authorizes no implementation.
