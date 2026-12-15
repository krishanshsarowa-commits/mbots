# M Bots 2.0 · B.07 Usage Dashboard, Budgets & Alerts Implementation Plan

> **For Gemini 4 Neon** — Execute only after owner approval of [V2-B07-PLAN.md](../../buckets/V2-B07-PLAN.md). GPT 6.3 Astra reviews the evidence independently. Keep all B0–B7 and B.02–B.06 workflows green.

**Goal** — Explain a change in usage down to the attempts behind it. Show one shared subscription across two test computers. Prove a budget warning appears once per period, even after dismissal, concurrent writes, repeated imports and restart.

**Architecture** — Query the B.06 ledger in SQLite. Use the existing Rust `chrono` clock for local day boundaries. Add Migration 11 for budget definitions and durable warning markers. Extend the lazy Usage workspace and its browser adapter. Give Briefing one small link to the same warnings.

**Spec** — [Owner plan](../../buckets/V2-B07-PLAN.md) · [Section B](../../SECTION-B.md) · [B.06 checkpoint](../../buckets/V2-B06-CHECKPOINT.md) · [Reference measurements](../../buckets/v2-b06/performance.json)

## Global constraints

- Start `b-v2-07-usage-dashboard` from the approved `b-v2-06-usage-records` tip including approval and plan docs. Record the base SHA. B.06 production code is `35be5ae`, test follow-up and three-platform CI `40d38f7`. Preserve the reference executable. No merge, release, version change, automatic routing, spend enforcement or remote sync.
- Zero new Rust crates and zero new npm dependencies. Keep manifests and lockfiles unchanged. Use bundled SQLite, existing `chrono`, React, Zustand, SVG, CSS and the shared Nothing OS controls.
- Use disposable homes, synthetic accounts and mock providers exclusively. Never read real CLI stores, credentials or the owner’s workspace. No prompts, replies, tool arguments, file paths, raw vendor identities, fingerprints or secrets in new response objects, errors, events, logs or captures. Keep B.06 consent, read-only import, symlink rejection and removal boundaries.
- Zero usage, budget or alert queries before `reportReady()`. Schema migration is the only startup change. Keep all dashboard code off the initial JS path. No polling, provider probes or import on view open. Never block a turn, retry, approval, schedule or fallback on budget evaluation.

## Review focus · B.06 facts to account for

1. `build_usage_overview` passes computer to history and quotas only. Totals take source and account, and `list_usage_records` returns at most 500 rows (store requests 150). Compute over the entire filtered range. Preserve all-time history-management counts separately.
2. `get_usage_bucket_totals` coalesces missing tokens to zero and counts bare session strings. `UsageView` omits partial coverage from the headline. One imported session can contain several entries. Respect provider-specific reasoning tokens and keep distinct sessions independent of row counts.
3. Quota replacement is per computer/account. The UI indexes by account alone. Fingerprints are optional. Codex history can stamp old limits with import time. Use actual observation times where known and show uncertainty.
4. `browserUsage.ts` trims live records at 500 and `api.ts::readBrowserDb` reconstructs browser state without `usageState` on reload. Test an actual reload, beyond the first page and beyond 500 rows. `MorningBriefingView` already has approval and unread-run state. Keep warnings independent of both.

## Task 1 · Reconciliation tests first

- [ ] Share a numeric fixture and literal expected results between Rust tests and Vitest. Freeze the UTC clock at 15 December 2026, 11:59:59.999 so the exclusive end is 12:00. Use one distinct known session per row below. Amounts are USD. A dash means absent. Give the first two rows the same provider, work account, model, Sales bot, local computer and M Bots source. Put the third on a second computer with a different account ID for the same subscription. The fourth is imported with no bot. Vary provider and model on the remaining rows.

| Started (UTC) | Tokens | Estimated | Reported | Included from |
|---|---:|---:|---:|---|
| 15 Dec 10:00 | 100 | 1 | 0.80 | 24h |
| 14 Dec 12:00 | 200 | 2 | — | 24h |
| 9 Dec 00:00 | 300 | 3 | 0 | 7d |
| 16 Nov 00:00 | 400 | — | 4 | 30d |
| 17 Sep 00:00 | 500 | 5 | — | 90d |
| 16 Sep 23:59:59.999 | 600 | 6 | 6 | excluded |

- [ ] Assert attempts/sessions `2/3/4/5`, tokens `300/600/1,000/1,500`, estimates `3/6/6/11`, reported `0.80/0.80/4.80/4.80`, 90d price coverage `4/5` and charge coverage `3/5`. All six first-row filters together yield two rows. Verify the 24h split across two dates. Test a row exactly at the exclusive end separately.
- [ ] Add independent cases for partial and entirely unknown fields, real zero, repeated session across midnight, same session string on different hosts, missing IDs, archived bot, renamed account, primary failure → backup → retry, stopped turn, duplicated import and a late local overlap. Reconcile additive values across pages and groups. Recompute unique sessions for each scope.
- [ ] Exercise local midnight, leap day, year/month ends, half-hour offsets and 23/25-hour days with fixed boundary vectors plus isolated processes using `TZ=Asia/Kolkata` and `TZ=America/New_York` on Linux. Use local JS dates in the matching browser timezone. Never change the process clock or global timezone inside parallel tests.

## Task 2 · SQLite Migration 11 (`src-tauri/src/db.rs`)

- [ ] Set `LATEST_SCHEMA_VERSION = 11`. After Migration 10 follow its `TransactionBehavior::Immediate` pattern, re-read `user_version` inside the transaction, apply the following only below 11, update the local version and commit. Retain newer-version rejection, WAL and foreign keys. No ledger rewrite, budget defaults, backfill or consent changes.

```sql
CREATE TABLE IF NOT EXISTS usage_budgets (
    id TEXT PRIMARY KEY NOT NULL,
    scope_kind TEXT NOT NULL CHECK (scope_kind IN ('workspace','provider','account','bot')),
    scope_id TEXT NOT NULL,
    source_mode TEXT NOT NULL DEFAULT 'mbots' CHECK (source_mode IN ('mbots','all')),
    metric TEXT NOT NULL CHECK (metric IN ('tokens','estimated_usd','reported_usd')),
    period TEXT NOT NULL CHECK (period IN ('day','month')),
    limit_units INTEGER NOT NULL CHECK (typeof(limit_units)='integer' AND limit_units BETWEEN 1 AND 9007199254740991),
    warning_percent INTEGER NOT NULL DEFAULT 80 CHECK (typeof(warning_percent)='integer' AND warning_percent BETWEEN 1 AND 100),
    enabled INTEGER NOT NULL DEFAULT 1 CHECK (enabled IN (0,1)),
    created_at INTEGER NOT NULL,
    updated_at INTEGER NOT NULL,
    CHECK ((scope_kind='workspace' AND scope_id='') OR
           (scope_kind<>'workspace' AND length(trim(scope_id)) BETWEEN 1 AND 120))
);
CREATE INDEX IF NOT EXISTS idx_usage_budgets_enabled_scope
    ON usage_budgets(enabled, scope_kind, scope_id);
CREATE TABLE IF NOT EXISTS usage_budget_alerts (
    id TEXT PRIMARY KEY NOT NULL,
    budget_id TEXT NOT NULL REFERENCES usage_budgets(id) ON DELETE CASCADE,
    period_key TEXT NOT NULL,
    triggered_at INTEGER NOT NULL,
    acknowledged_at INTEGER,
    UNIQUE (budget_id, period_key)
);
CREATE INDEX IF NOT EXISTS idx_usage_budget_alerts_open
    ON usage_budget_alerts(period_key, triggered_at DESC) WHERE acknowledged_at IS NULL;
CREATE INDEX IF NOT EXISTS idx_usage_records_account_time
    ON usage_records(account_id, started_at DESC);
CREATE INDEX IF NOT EXISTS idx_usage_records_bot_time
    ON usage_records(minion_id, started_at DESC);
CREATE INDEX IF NOT EXISTS idx_usage_records_provider_time
    ON usage_records(provider_id, started_at DESC);
CREATE INDEX IF NOT EXISTS idx_usage_records_computer_time
    ON usage_records(computer_id, started_at DESC);
CREATE INDEX IF NOT EXISTS idx_usage_records_model_time
    ON usage_records(model_id, started_at DESC);
PRAGMA user_version = 11;
```

- [ ] IDs use existing `generate_id()` with `bud-` and `uba-` prefixes. Timestamps are Unix ms. Store whole tokens or integer millionths of USD. Scope IDs are stable provider IDs, `provider_accounts.id` or `minions.id`, never labels. No foreign key to mutable accounts, bots or attempts. Preserve removed targets as unavailable, allow deletion and never widen to workspace. Only deleting a budget cascades to its warning markers. Persist no imported amounts, session lists or display names in alerts.
- [ ] Test a populated schema 10, fresh and repeated opens, concurrent migration, interrupted DDL rollback, invalid scope/limits/foreign keys, unique period marker, cascade isolation and future schema rejection. Update both literal `10` latest-version assertions in `migration_9_to_10_usage_records_overlap_dedup_and_clean_delete` to `LATEST_SCHEMA_VERSION`. Strip the new child then parent tables when reconstructing older fixtures. Keep true 9 → 10 coverage with the archived binaries and exercise populated B7 schema 8 → 11 with backup recovery.

## Task 3 · One query contract (`src-tauri/src/db.rs`, `usage.rs`)

- [ ] Define serde camelCase DTOs mirrored in `src/lib/usageApi.ts`. `DashboardQuery` carries `range: '24h'|'7d'|'30d'|'90d'`, `filters: {providerIds, accountIds, modelIds, minionIds, computerIds, sources}`, optional `facetPage: {field, search, offset}` for one filter list, optional `day` (local YYYY-MM-DD drill-down), `groupBy: 'model'|'day'|'bot'|'account'`, `groupOffset`, optional `cursor: {startedAt,id}`, `pageSize` (default 50, max 100) and optional `asOfMs` reused from the initial response for pagination. Arrays default empty (all), OR within a field, AND across fields. A null item explicitly selects unknown account/model/bot. Accept only `mbots` and `imported` sources. Bound each array to 100 unique items, validate IDs, dates, offsets, range and enums. Reject invalid filters instead of dropping them.
- [ ] `usage.rs::resolve_usage_window(query, now_ms)` freezes the first exclusive end at `now_ms + 1` to include writes in this millisecond. Return that end as `asOfMs`. Reject anchors later than `now_ms + 1`. Use `[end − 86_400_000, end)` for 24h and local midnight N−1 dates before today through end for calendar ranges. Derive successive midnight instants using `chrono::Local` calendar dates, earliest valid instant for ambiguous midnight, advance through gaps and skip nonexistent dates. Clip each day to the range. Do not subtract fixed 24-hour units for calendar days or apply today’s offset to prior days. Use the same local boundaries for day drill-down and budgets. Return actual start/end, local labels, partial-day flags and refresh time.
- [ ] `Database::query_usage_dashboard(&ResolvedUsageQuery) -> Result<UsageDashboard, String>` runs on a worker in one read transaction. Use a dedicated read-only connection to the same app database for large reads, with a connection-taking helper for in-memory tests. Build `usage_predicate` once using allowlisted column names, bound `IN` placeholders, explicit `IS NULL` alternatives and `rusqlite::params_from_iter`. Use `started_at` for attribution. Apply every predicate to totals, source splits, trend, breakdowns and records before grouping or paging.
- [ ] Base SQL shape below. Expand the bound day tuples and field predicates in Rust. Apply the overlap exclusion before source/time filters can hide a matching local session. Use the identical effective-row rule for budget sums. Keep raw imported rows removable and show the excluded count separately when a later M Bots write matches a prior import.

```sql
WITH days(day_key, lo, hi) AS (VALUES (?, ?, ?) /* more bounded tuples */),
filtered AS (
  SELECT u.*, d.day_key
  FROM days d JOIN usage_records u ON u.started_at >= d.lo AND u.started_at < d.hi
  WHERE 1 = 1 /* AND bound filters */
    AND NOT (u.source = 'imported' AND NULLIF(u.external_session_id,'') IS NOT NULL
      AND EXISTS (SELECT 1 FROM usage_records m
                  WHERE m.source='mbots' AND m.computer_id=u.computer_id
                    AND m.provider_id=u.provider_id AND m.account_id=u.account_id
                    AND m.external_session_id=u.external_session_id))
)
SELECT day_key, COUNT(*) AS attempts, COUNT(reported_cost_usd) AS reported_count,
       SUM(CAST(ROUND(reported_cost_usd * 1000000) AS INTEGER)) AS reported_micros
FROM filtered GROUP BY day_key ORDER BY day_key;
```

- [ ] Implement `usage_totals_with_conn`, `usage_days_with_conn`, `usage_breakdown_with_conn`, `usage_page_with_conn` and `usage_facets_with_conn`. Reuse one aggregate projection. Group by stable IDs (model includes provider), retain unknown groups, label from safe latest snapshots, sort day ascending or group by attempts descending then stable keys. Page groups 50 at a time. For records use `ORDER BY started_at DESC, id DESC` and `(started_at,id) < (?,?)` only on subsequent pages, fetching one extra row. Reset pages on refresh or mutation. Offer distinct range-wide filter values including historical IDs. Return 50 options per field and a has-more flag, with bound literal search and offset for the requested facet. Keep consent controls and import/removal counts independent of dashboard filters.
- [ ] Return `UsageDashboard {window, refreshedAt, totals, bySource, days, groups, groupCount, facets, records, nextCursor, limits, historyAccess, excludedOverlapCount}`. Read local `historyAccess` using the B.06 account query in this transaction. Match both computer and account for its all-time counts. Use a compact ledger projection excluding raw session, dedup and fingerprint fields. For each total return attempts, distinct sessions, retry/failover and measured/partial/unknown counts, plus `{value: number|null, knownCount}` for each token component, total tokens, estimated cost, estimated cache savings and reported charges. Keep monetary values in micros through aggregation. Use checked sums and reject overflow or unsafe JS integers cleanly.
- [ ] Count distinct structured tuples of source, computer, provider, account, identity kind and first nonempty external session/thread/channel/automation run/record ID, in that order. Use `json_array` or grouped columns to avoid delimiter collisions. Mark fallback counts as inferred. Count each saved attempt/entry once including errors and stops, show imported entries and distinct outside sessions separately. Retain the B.06 retry/failover predicates as overlapping annotations.
- [ ] Sum known uncached input + cache reads + cache writes + output, adding reasoning only for OpenCode as in `estimate_cost_and_savings`. Keep raw reasoning visible separately. A row with no contributing fields has null tokens. Count partial inputs as a known subtotal with incomplete coverage. Aggregate stored prices without repricing, rounding each USD field to micros once. Never mix estimates and charges or subtract savings. Unknown-only data stays null, real zero stays zero. Fill days with no entries as zero attempts and “No activity”. Days with entries but no selected measure are gaps.
- [ ] Guard imported dates. Codex and Claude currently fall back to `now_ms` for unparseable timestamps. Skip and count new undated usage entries with a safe import note, keeping stable Codex event sequence for subsequent rows. Never re-date existing records. Surface that legacy fallback times cannot be recovered.

## Task 4 · Subscription limits and budget evaluation (`usage.rs`, `db.rs`)

- [ ] `usage.rs::collapse_quota_windows` reads cached snapshots across the selected providers, accounts and computers, even when they have no attempts. Limits describe the latest subscription state. Label this explicitly and ignore chart dates, source, model and bot for limits. Keep manual checks and consent controls local to their original account. Never combine usage attempts by fingerprint.
- [ ] Group by `(provider_id, valid vendor_account_fingerprint)` when a nonempty `sha256:` digest with 64 hex digits exists. Otherwise use a separate tagged `(provider_id, computer_id, account_id)` group and say “Shared account unverified”. Within each group deduplicate by canonical window label (trim, collapse spaces, lowercase, retain model qualifiers). Keep each distinct window. Select newest `captured_at` then greatest `id` as a deterministic tie-breaker. Never sum or average percentages. Return member account/computer labels, plan, window, status, checked time and reset. Never render the key.
- [ ] Compute remaining as `100 − used_percent` only for valid available readings in 0–100 with no elapsed reset. Show missing/error/expired values as Unknown with a reason and manual refresh. Keep no-snapshot accounts visible. For new Codex reads carry the newest dated rate-limit event through import and refresh to `persist_rate_limits`, avoid replacing newer data with older observations. Label legacy check times honestly. Test identical labels with different fingerprints, no fingerprint, different providers, different windows, mixed observation times, a newer error, elapsed reset and two computers reporting 35% then 40% used → one window, 60% remaining.
- [ ] Define `BudgetInput {scopeKind, scopeId, sourceMode, metric, period, limitUnits, warningPercent, enabled}`. Validate exact enum values and target existence on create. Parse positive decimal USD strings with up to six places into micros without float multiplication in the form. Rust accepts safe integer units only. On edit permit amount, percentage and enabled changes. Require a separate budget for different scope, source, basis or period. Confirm deletion. Derive names locally. Display period dates, used, remaining/overage, coverage, threshold, next reset and status, independent of view filters.
- [ ] `resolve_budget_period(period, now)` uses local midnight to next day or first of month to next month, clipped to now for sums. Use stable calendar keys `day:YYYY-MM-DD` or `month:YYYY-MM`. Recompute on timezone change, wake, focus and period rollover. Repeated local hours and a clock returning to a previously warned date reuse its key. Exclude prior periods from active warnings. Never replay old imports as new historical notifications.
- [ ] `evaluate_usage_budgets_with_conn(tx, now)` reads enabled definitions, groups matching current periods and scopes, and reuses the filtered numeric projection. Workspace includes every computer in the local ledger. Provider/account/bot match the saved ID. Exclude imported work unless `source_mode='all'`. Never attribute an unknown bot. Use known values only, flag incomplete coverage and withhold warnings with no known values. Label incomplete totals as known subtotals. For a budget of 50,000,000 micros, 80% triggers at exactly 40,000,000. Compare `used * 100 >= limit_units * warning_percent` in Rust `i128` and browser `BigInt`.
- [ ] In an immediate transaction, for each qualifying budget use `INSERT INTO usage_budget_alerts(id,budget_id,period_key,triggered_at) VALUES(?,?,?,?) ON CONFLICT(budget_id,period_key) DO NOTHING`. Only an inserted row can be a new warning. No replace/upsert that clears acknowledgement. Acknowledge with `UPDATE usage_budget_alerts SET acknowledged_at=? WHERE id=? AND acknowledged_at IS NULL`. Repeated dismissal succeeds harmlessly. Show only current, enabled, still qualifying, unacknowledged rows. If removal, a corrected overlap, edit or disable brings a budget below threshold or inactive, retire its open marker by acknowledging it. Retain the key through re-enable, reimport and edits. A new period can warn once again.
- [ ] After a successful `record_mbots_attempt` ledger commit, after each import batch with inserts (including partial success on an error path), after imported removal and on budget save/re-enable, request evaluation. Do not evaluate per imported row, duplicate or skipped overlap. Keep import I/O outside the lock. Reuse B.06 recording sites, including scheduler and Architect. Run a serialized blocking worker with a dirty flag so commits during evaluation get another pass. Check for enabled budgets first. On save, evaluate within the save transaction before returning progress. Never re-lock `Database.conn` from a connection helper.
- [ ] Before native `report_ready`, only mark pending work in memory if a scheduled attempt arrives. After readiness schedule one deferred catch-up, skipping perf-exit launches. Reconcile on Usage/Briefing open or resume to recover after crashes. An evaluation failure leaves committed usage intact and shows “Budget check unavailable” with retry. Emit a payload-free `usage-changed` invalidation after commits, including acknowledgement and quota refresh. Avoid refresh loops from read-only queries and no-op evaluations.

## Task 5 · Tauri commands and browser parity (`lib.rs`, `usageApi.ts`, `browserUsage.ts`)

- [ ] Add and register these `#[tauri::command]` handlers in `tauri::generate_handler!`. Use `State<'_, Arc<Database>>`, clone into `tauri::async_runtime::spawn_blocking` and map errors to safe `Result<T, String>`. Keep B.06 commands for history actions and compatibility. Share the effective-row and computer predicates with legacy overview reads so switching views cannot restore an excluded overlap. In `usage.rs` validate and resolve the request, call the matching `Database` helper in `db.rs` and project only UI fields. Mirror arguments in camelCase `invoke` objects. The page anchor applies only to the dashboard. Never accept arbitrary SQL, paths, budget clocks or computed progress from the client.

| Command and Rust input | Database helper | TS wrapper and result |
|---|---|---|
| `get_usage_dashboard(query: DashboardQuery)` | `query_usage_dashboard` | `getUsageDashboard(query) → UsageDashboard` |
| `list_usage_budgets()` | `list_usage_budgets` | `listUsageBudgets() → BudgetProgress[]` |
| `create_usage_budget(input: BudgetInput)` | `create_usage_budget` | `createUsageBudget(input) → BudgetProgress` |
| `update_usage_budget(id: String, patch: BudgetPatch)` | `update_usage_budget` | `updateUsageBudget(id, patch) → BudgetProgress` |
| `delete_usage_budget(id: String)` | `delete_usage_budget` | `deleteUsageBudget(id) → void` |
| `list_usage_budget_alerts()` | `list_usage_budget_alerts` | `listUsageBudgetAlerts() → BudgetAlert[]` |
| `acknowledge_usage_budget_alert(id: String)` | `acknowledge_usage_budget_alert` | `acknowledgeUsageBudgetAlert(id) → void` |

- [ ] `BudgetPatch` contains `limitUnits, warningPercent, enabled`. `BudgetProgress` extends the saved definition with `id, label, periodKey, startsAt, resetsAt, usedUnits, knownCount, recordCount, status`. `BudgetAlert` exposes `id, budgetId, periodKey, triggeredAt` and current progress. UI dismissal is acknowledgement. Test invalid payloads, unavailable targets, repeated acknowledgements and missing/deleted IDs.
- [ ] Use the existing `isTauriEnvironment()` split and dynamic `import('./browserUsage')`. Add matching `browserGetUsageDashboard`, `browserListUsageBudgets`, `browserCreateUsageBudget`, `browserUpdateUsageBudget`, `browserDeleteUsageBudget`, `browserListUsageBudgetAlerts` and `browserAcknowledgeUsageBudgetAlert` with `browserRuntime` first. Preserve optional typed `usageState` in `api.ts` on storage reload using type-only imports. Default older states to empty budgets and markers. Keep consent and quota state. Remove the silent live-write truncation. Report browser storage failure honestly.
- [ ] Use local date constructors, the same predicates, quotas, integer math, coverage and cursor ordering in browser simulation. Re-read latest state after awaited work before applying mutations. Run the same evaluation on simulated attempts, import, removal, save and resume. Persist marker and budget state together. Exercise multi-computer fixtures through test seeding only. No fixture buttons or fake subscriptions in production.

## Task 6 · Usage, chart and Briefing (`src/stores/usageStore.ts`, `src/components/`, `src/App.tsx`)

- [ ] Keep `UsageView` and `MorningBriefingView` lazy. Gate calls on the existing app ready promise. Add lazy `UsageDashboardPanel.tsx`, `UsageTrendChart.tsx` and `UsageBudgetsPanel.tsx`. Reuse Usage navigation, filter rail, Refresh, AI Providers link, import confirmation and ledger. Show the dashboard first, then matching records and history controls within reach. Preserve B.06 accessible control names and keyboard paths. Avoid loading a second all-time ledger for dashboard totals.
- [ ] Extend Zustand with `query, metric, dashboard, budgets, alerts`, `loadDashboard, setFilters, setRange, setGroupBy, loadMore, loadBudgets, saveBudget, deleteBudget, loadAlerts, acknowledgeAlert`. Default 7d, Tokens, Model, all sources and computers. Keep independent request generations for overview, dashboard, budgets and alerts. Discard stale successes and errors, cancel superseded work where possible, reset cursors on filter changes, invalidate after mutations and unsubscribe on unmount. Wire native and browser changes only while needed. Separate loading, no records, no matches, missing data and retry states. Never flash zero during loading.
- [ ] Include six labelled multi-selects with clear-all, visible active filters, Unknown options and removable chips. Make Computer useful for single-host and test multi-host data. Use compact filter disclosure at 760 px. Drill into a day or breakdown row using the same filters, expose a clear return path and bring matching records into view. Keep all-time source removal counts clearly labelled. Do not let a narrowed date range imply partial deletion.
- [ ] Draw responsive SVG inside a labelled figure with a useful title, description and equivalent HTML day table. Use monochrome surfaces, compact dot headings, readable sans-serif labels, tabular numbers, solid and hatched marks with a text legend. Cost uses separate estimated/reported marks on one USD scale. No stacked dollars or connecting unknowns. Show partial days, values, coverage and units on focus and pointer. Use one focusable day selector with arrows, Home/End and Enter, accessible table buttons, visible focus and Escape to close details. No motion required. Respect reduced motion and avoid horizontal page overflow at 90 days.
- [ ] Budget form states the scope, source, measurement basis, period, threshold and warn-only behaviour before saving. Validate inline, preserve edits on failure, manage dialog focus and restore the opener. Offer Create, Edit, Disable, Enable and Delete with confirmation for deletion. Use one compact `role="status"` summary in Usage with Review and per-warning Dismiss. Avoid duplicate announcements. In `MorningBriefingView.tsx` render a lazy `UsageWarningLink` after pending approvals, before digest, only for active warnings. Load the alert list alone. Pass `onOpenUsage` from `App.tsx` to focus the budget section. Return focus to the link or Briefing heading if dismissed. Keep Mark all read, approvals, run counts, generated digest and Team drafts unchanged.

## Task 7 · Automated checks and owner walkthrough

- [ ] Add `db::tests` and `usage::tests` for Tasks 1–4. Extend `mock_cli_manager_delegates_in_parallel_and_synthesizes`, `mock_cli_backup_failover_and_finish_check_retry_end_to_end` and `importers_enforce_consent_dedup_overlap_privacy_and_clean_removal` to prove real write hooks work without opening Usage. Verify no pre-ready query, failed evaluation recovery, safe errors and zero content leakage with sentinel strings. Run two concurrent connections against a temporary file, then reopen it.
- [ ] For the budget fixture, start at $39.99 estimated for Sales this month, save $50 at 80%, add $0.01, assert one open marker. Add another attempt, dismiss twice, import twice, remove/reimport, edit and disable/re-enable, restart and verify exactly one stored marker and zero open warnings. Advance the clock to next month, cross again and expect one new warning. Test a separate opt-in budget crossed only by import, a 100-token/day budget at 79/80, an already exceeded budget, unknown-only charges, provider/account isolation and unrelated concurrent actions.
- [ ] Add `src/lib/browserUsage.test.ts` parity fixtures, extend `src/stores/usageStore.test.ts` with out-of-order responses, stale failures, source mutation and reset. Add `src/B07Usage.test.tsx` for the complete owner scenario, failed refresh/retry, keyboard chart/table parity, Briefing handoff, dismissal and draft/focus recovery. Keep `src/B06Usage.test.tsx` passing. Assert opening Team never imports charts or triggers budget API reads.
- [ ] Time filtered and unfiltered 90d queries on 100,000 synthetic rows with tied timestamps. Inspect `EXPLAIN QUERY PLAN` for time bounds and indexed overlap lookup. Record query and render times, first page size and turn latency during reads/imports. Check no N+1 queries, unbounded IPC result or mutex held across file I/O. Run from the repository root with isolated test homes and mock executables.

```sh
npm run lint && npm run typecheck && npm test && npm run build
cargo test --locked --manifest-path src-tauri/Cargo.toml db::tests
cargo test --locked --manifest-path src-tauri/Cargo.toml usage::tests
cargo clippy --locked --manifest-path src-tauri/Cargo.toml --all-targets -- -D warnings
cargo test --locked --manifest-path src-tauri/Cargo.toml
```

- [ ] Build `docs/buckets/v2-b07/verify.mjs` on `../desktop-fixture.mjs` with offline contexts, fixed clock, 50 bots and the numeric fixture. Assert values before captures. Run every range, combine and clear all six filters, drill down through all four breakdowns, check shared/unknown limits, trigger one warning, return from Briefing, dismiss, reload, reimport and remove. Check an empty install and a recoverable error. Fail on page errors, clipping, lost focus, motion under reduced motion, duplicated warnings or a visible privacy sentinel.
- [ ] Produce `docs/buckets/v2-b07/index.html` and `captures/` with overview, cost coverage, filtered breakdown, shared limits, budget editor, warning, Briefing and fresh install. Capture each in both themes at `1100 × 720` and `760 × 520`. Verify gallery selectors, captions, keyboard and image loads at widths 320, 480, 760, 900 and 1100. Keep previous captures unchanged.

```sh
node docs/buckets/v2-b07/verify.mjs --capture
node docs/buckets/v2-b07/verify.mjs --no-provider --capture
node docs/buckets/v2-b07/verify.mjs
node docs/buckets/v2-b07/verify.mjs --no-provider
node docs/buckets/v2-b02/verify.mjs
node docs/buckets/v2-b02/verify.mjs --no-provider
node docs/buckets/v2-b03/appearance.mjs
node docs/buckets/v2-b03/faces.mjs
for palette in '' '--mono'; do
  node docs/buckets/v2-b03/verify.mjs $palette
  node docs/buckets/v2-b03/verify.mjs $palette --failed-send
  node docs/buckets/v2-b03/verify.mjs $palette --no-provider
done
node docs/buckets/v2-b04/icons.mjs
node docs/buckets/v2-b04/verify.mjs
for bucket in v2-b05 v2-b06; do
  node "docs/buckets/$bucket/verify.mjs"
  node "docs/buckets/$bucket/verify.mjs" --no-provider
done
```

## Task 8 · Packaged upgrade, performance and checkpoint

- [ ] Create `docs/buckets/v2-b07/upgrade.py` following [B.06 upgrade.py](../../buckets/v2-b06/upgrade.py). Accept two distinct executable paths. Verify the archived B.06 SHA-256 against `b06.sha256` in the reference measurements. Use temporary `HOME`, XDG roots, `MBOTS_DATA_DIR`, `MBOTS_MINIONS_ROOT` and disposable CLI environments with no inherited real profiles or tokens. Launch with `MBOTS_PERF_OUT`, `MBOTS_PERF_EXIT=1`, timeout and a fresh readiness file each time.
- [ ] Seed 50 bots via `MBOTS_DEV_SEED_MINIONS=50` only on the first B.06 launch. Assert schema 10. Populate the original 17 tables as in B.06, plus local attempts, retries, imported entries, mixed coverage, consent on/off and multiple quota windows in the three usage tables. Keep automations disabled. Commit, close and make a SQLite backup including WAL contents. Save sorted row values for all 20 tables and hashes of representative workspace files.
- [ ] Launch packaged B.07 against that disposable workspace. Assert version 11, all 20 tables unchanged, both new tables empty and indexes present. Insert a synthetic budget/marker, reopen B.07, check persistence. Verify `PRAGMA integrity_check` returns `ok` and `foreign_key_check` returns no rows before and after each step. Restore the untouched backup into a clean database destination with no stale WAL/SHM, relaunch B.06, compare schema 10, every row and file hashes. Never run B.06 directly on schema 11. Keep an independent populated schema-8 upgrade and restore test.
- [ ] Use the existing Linux harness on the same approximately 8 GB host for both binaries. Isolate the runtime environment as above. Run the regular candidate harness, preserve its JSON even on a budget miss and run the remaining comparisons independently. For the baseline five launches and eight-second memory reading add `v2-b07/sample.mjs <binary>` using the same `prepareSeededPerfEnv`, `measureStartup` and `measureIdleRam` harness functions as the [paired runner](../../buckets/v2-b06/compare-startup.mjs). Keep each schema in its own workspace. Protect the tracked B7 report by running the regular harness in a disposable copy of the harness, budgets and candidate release tree.

```sh
APPIMAGE_EXTRACT_AND_RUN=1 npm run tauri build
B06=/tmp/mbots-b06-ref/b06/src-tauri/target/release/mbots
B07="$PWD/src-tauri/target/release/mbots"
sha256sum "$B06" "$B07"
python3 docs/buckets/v2-b07/upgrade.py "$B06" "$B07"
node docs/buckets/v2-b07/sample.mjs "$B06"
node docs/buckets/v2-b06/settled.mjs "$B06"
node docs/buckets/v2-b06/settled.mjs "$B07"
node docs/buckets/v2-b06/compare-startup.mjs "$B06" "$B07"
node docs/buckets/v2-b02/verify.mjs --timing-only
```

- [ ] In the disposable harness root run `node scripts/perf/run.mjs --size-only` then `node scripts/perf/run.mjs`. Keep `perf-results/linux.json` for the full run. Compare warm switching with the B.06 record or repeat with `MBOTS_REVIEW_DIST` pointing to the matching archived B.06 frontend if available. Record all five cold times, median/range, ten alternating pairs, 8 s and 24 s process-tree PSS/private dirty, median/p95 warm switch (six warmups, 20 samples), main and lazy gzip bytes, installer sizes, host details, hashes and cleanup in `docs/buckets/v2-b07/performance.json`. Confirm no leaked processes or writes outside fixtures.
- [ ] Preserve `scripts/perf/budgets.json`. Target five-launch median `<= 2,000 ms` and each installer `< 100 MB`. B.06 measured 2,318 ms regular, 2,326 ms paired, 254.40 MB settled PSS, 33.2/36.3 ms switching and 107,742 bytes main gzip. Report any miss explicitly, investigate regressions and keep both raw runs. A stable comparison does not waive the absolute target.
- [ ] Verify [CI](../../../.github/workflows/ci.yml) on the exact candidate SHA when available. Record Linux and Windows frontend, Rust, packaging and size checks with actual Debian, AppImage and NSIS sizes. macOS `check-macos` compiles desktop and test targets only. Record run links and any unverified platform/runtime checks. Run a packaged native smoke walkthrough with isolated mock providers, including restart, warning and approval recovery.
- [ ] Write `docs/buckets/V2-B07-CHECKPOINT.md` with gallery, fixture reconciliation, warning counts, failures, upgrade/restore, privacy, regressions, CI and performance evidence. Separate simulated, live and untested results. Return for independent review and owner acceptance. Stop before B.08.
