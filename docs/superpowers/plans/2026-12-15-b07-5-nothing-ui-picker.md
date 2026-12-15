# M Bots 2.0 · B.07.5 Nothing OS, Model Picker and Usage Implementation Plan

> **For Gemini 4 Neon** — Execute only after explicit owner approval of [V2-B07.5-PLAN.md](../../buckets/V2-B07.5-PLAN.md). Use the executing-plans skill task by task. GPT 6.3 Astra independently reviews the exact candidate and evidence. Keep B0–B7 and B.02–B.07 working.

**Goal** — Choose an account, model and effective CLI effort at hire or later, understand spending and limits in three tabs, and preview six real schedule starters in both themes.

**Architecture** — Extend the existing hire transaction and account setters with one nullable bot preference. Carry a resolved choice to the CLI, leaving accounting and fallback policy intact. Share one lazy picker, extend the lazy dashboard with grouped provider data and reuse the schedule editor.

**Tech stack** — React 18, TypeScript, Zustand, existing Lucide icons, local SVG/CSS, Tauri 2, Rust, bundled SQLite, Vitest, Testing Library and the offline Playwright fixture.

**Spec** — [Owner plan](../../buckets/V2-B07.5-PLAN.md) · [Section B](../../SECTION-B.md) · [B.07 checkpoint](../../buckets/V2-B07-CHECKPOINT.md) · [Measurements](../../buckets/v2-b07/performance.json)

## Global constraints

- Planning gate closed. After approval only, verify `b-v2-07-usage-dashboard` contains approved `5437b37759b5471f0329156ad1f4df68ec2f0a6c` plus the approved plan commit. Record both hashes, verify the intervening diff is approved documentation only and start `b-v2-07-5-nothing-ui-picker` there. Keep B.08–B.20 numbering. No merge, version change or release.
- Zero new npm dependencies or Rust crates. Keep manifests, locks, Tauri configuration/CSP, CI, `scripts/perf/*` and archived evidence unchanged. No font/CDN requests, fabricated account metadata, automatic model selection, new fallback policy, graph engine, spend enforcement, sync or history scans.
- Use disposable workspaces, synthetic accounts and mock executables. Never inspect the owner’s data, real CLI homes, credentials or other projects. Keep paths, secrets, prompts, replies, raw fingerprints and diagnostic output out of new DTOs, captures, logs and errors. Keep gateway permissions, session boundaries, stop and approval semantics.
- Preserve `reportReady()` and native `report_ready` gating. No new startup work except Migration 12. No picker import until opened, no Usage chunk on Team, no new probes on render, search, hover or tab switch. No polling. Preserve the 50-bot budgets in Task 10.
- For each task first add the named failing assertion, run its focused command and record the expected failure. Make the smallest passing change, rerun that command and the affected walkthrough, inspect `git diff --check` and checkpoint the tested change separately on the approved implementation branch. Never refresh old captures to mask a regression.

## Review focus

1. Two accounts have the same provider. Their model lists, version, session, effort and setup state must stay separate, even when selection changes during a refresh.
2. A model already contains `#variant` or advertises no variants. Preserve the explicit ID, never append twice and never invent a variant.
3. A nested picker in Hire or Profile must close before its parent. A failed save or account repair must leave the draft and focus recoverable.
4. A ledger page omits a provider, a session spans midnight or one charge is zero. Reconcile every matching attempt without adding daily distinct counts or mixing USD measures.
5. A dismissed warning races an import, removal, clock rollback or stale response. The durable marker and recovery path must survive, and Briefing must focus the right tab.

## Task 1 · Pin the baseline and visual acceptance cases

- [ ] Record `git status --short --branch`, `git rev-parse HEAD` and `git diff --name-status 5437b37..HEAD` before implementation. Check the archived hash in Task 10 before any build can overwrite a local release. Use the approved B.07 checkpoint for the baseline, including its CI limitations.
- [ ] Use all 11 owner images for visual comparison. The keys below are the first eight characters **after** the common attachment prefix `ef1eda3b-4c3c-4456-a3de-780fc96cb561-`. Keep originals outside the repository. Use synthetic names and measured values in evidence.

| Owner references | Acceptance detail |
|---|---|
| `356ddaf0` current chat, `9f6acc6d` target, `13b754bb` Hire | Remove the native account sheet. Align the popover with its trigger, separate the icon rail with a hairline, pin search and effort around the scrolling list, and open above the Hire action when space requires. |
| `eb744efb` current Usage, `475c3902` target, `39ab13a7` Limits | Recover the rail width, pair the hero and plot, align the summary strip and lower cards, and show each real quota window in dots. Keep the owner’s extra filters, groups and budgets. |
| `efe98be2` Bramble, `e9ddb86d` Mochi | Ceramic light and deep graphite dark, cropped concentric perforations at the edges, quiet centre, avatar well, prompt rows, compact toolbar and red Send. |
| `39146333` flows, `b455429c` Schedules, `aec375b6` Apps | Use the diagram grammar with M Bots schedules. Keep the sign-in launch control and Briefing. Keep Apps groups, search, setup and recognisable monochrome discs. |

- [ ] Start `docs/buckets/v2-b07-5/verify.mjs` on [desktop-fixture.mjs](../../buckets/desktop-fixture.mjs) with 50 bots, a fixed clock and offline request checks. First assert a button named “AI account for Bramble”, exactly three Usage tabs and six starter buttons. Run `npm run build && node docs/buckets/v2-b07-5/verify.mjs`. Confirm B.07 still exposes a native combobox, a rail and four starters. Add independent scenarios as each task lands. Run the entire file at Task 9.

## Task 2 · Persist one primary choice atomically

**Files** — `src-tauri/src/{db,service,lib}.rs`, `src/lib/{api,browserProviders}.ts`, `src/stores/minionsStore.ts` and new `src/stores/minionsStore.test.ts`.

- [ ] Add `migration_11_to_12_preserves_primary_choices`, `hire_choice_rolls_back_with_workspace` and browser save/reload tests. Run `cargo test --locked --manifest-path src-tauri/Cargo.toml migration_11_to_12` and `npm test -- src/stores/minionsStore.test.ts`. Expect the missing column/choice first.
- [ ] Set `LATEST_SCHEMA_VERSION = 12`. After 11 use an immediate transaction, read `user_version` again under the lock, run the following only at 11, commit and update the local version. Keep foreign keys, WAL and future-version rejection. No table rewrite, budget changes, history backfill or per-run schema.

```sql
ALTER TABLE minions ADD COLUMN reasoning_effort TEXT
  CHECK (reasoning_effort IS NULL OR reasoning_effort IN
    ('none','low','medium','high','xhigh','max'));
PRAGMA user_version = 12;
```

- [ ] `NULL` means **Default**. `none` is a real Antigravity setting. Use a lower-case serde `ReasoningEffort` enum and `Option<ReasoningEffort>`. Append the column to all minion list/get/direct-report SELECT projections and their shared row mapper. Update constructors, fixture literals and round trips. Test fresh, populated, concurrent, repeated and interrupted migration, rejected invalid values and version 13. Remove the new column from fixtures built by lowering a current schema. In `migration_10_to_11_constraints_cascade_concurrent_and_future_version` update the three latest-version assertions to `LATEST_SCHEMA_VERSION` while retaining actual v11 object, FK, uniqueness and cascade assertions.
- [ ] Add `reasoningEffort: ReasoningEffort | null` to `Minion` and `type BotChoice = { accountId: string | null; modelId: string | null; reasoningEffort: ReasoningEffort | null }`. Normalize missing legacy browser fields to null. Extend both `CreateMinionInput` definitions with optional `choice`. Extend `setProviderAccount` → `setMinionProviderAccount` → `set_minion_provider_account` with a fourth optional `reasoningEffort` argument. Keep legacy provider setters usable, clearing stale effort on reassignment. Preserve effort on unrelated edits.
- [ ] Share the transaction-level choice validation between assignment and `HireTransaction`. Resolve the enabled local account by ID and derive provider from that row. Preserve system and isolated IDs. Use `validate_optional_model` (120 characters) and Task 3’s effort allowlist. Never trust a provider supplied separately. Keep legacy inherited model overrides readable. Explicit **App default (…)** clears account, provider, model and effort. To customise effort, pin an account explicitly. Clear model and effort on account change and reset effort when changing model. Clear effort in account deletion/reassignment paths. Preserve B.05 thread session clearing on account changes and same-account resume checks.
- [ ] In `service.rs` keep the existing default creation wrapper for Architect and seeding. Pass the selected choice through `with_hire` and the same transaction as minion and main thread creation. Avoid `system_account_id` substitution for named accounts. Roll back DB rows and only newly created folders on failure. Mirror this in `createMinionInDraft` and `browserSetMinionProviderAccount` with one durable write. Update Zustand only on success for the original bot. Reject missing/disabled accounts and stale saves without redirecting work.
- [ ] Test two same-provider accounts, browser reload, account removal, backup independence, failed insert after directory creation, failed storage write, duplicate submit, and no-provider hire on App default. Run `cargo test --locked --manifest-path src-tauri/Cargo.toml db::tests` and repeat for `service::tests`. Expect all old migrations and new cases green.

## Task 3 · Carry effort through real invocation paths

**Files** — `src-tauri/src/{cli,team,lib,scheduler,architect}.rs`, `src/lib/api.ts`, new `src/lib/modelChoices.ts` and `src/lib/modelChoices.test.ts`.

- [ ] Add table-driven `effort_invocation_matrix` and `opencode_variant_round_trip` tests. Capture argument **elements** in disposable mock CLIs for new and resumed turns. Run `cargo test --locked --manifest-path src-tauri/Cargo.toml cli::tests` and `npm test -- src/lib/modelChoices.test.ts`. Expect missing flags before wiring.
- [ ] Define `supportedEfforts(account: ProviderAccountStatus, modelId: string | null): ReasoningEffort[]`. Mirror the following upper bounds in Rust validation for saves and invocation. Always render **Default** separately. Default omits the override. Disable unsupported or unconfigured choices. Reject forged combinations with a helpful error before spawning. A stale saved choice that can no longer be honoured must be visible and repairable, never silently reported as applied.

| CLI | Allowed non-default levels | Extra argv entries |
|---|---|---|
| `codex exec` (including resume) | low, medium, high, xhigh | `["-c", "model_reasoning_effort=high"]` for High, before positional session/stdin arguments. Preserve other `-c` entries. |
| `claude` | low, medium, high, xhigh, max | `["--effort", "max"]` for Max |
| `opencode run` | Only verified variants for that exact account and model | One `["--model", "provider/model#high"]` pair for a verified High variant. Preserve `--standalone` and session flags. |
| `agy` | none, low, medium, high, xhigh, max | `["--effort", "none"]` for None |

- [ ] Use the owner’s host help results above as the flag contract. B.07 `probe_opencode_with_env` reads up to 30 plain IDs from `models --standalone`. A base ID alone gives no evidence of variant support. During the existing account probe, extract validated `base#variant` entries and use explicit model-specific metadata only when supplied. For OpenCode, require an explicit base model for an effort override. Keep a bounded native capability snapshot keyed by account, CLI version and exact base. Validate choices against that snapshot before writing, outside any DB lock for probe work. Expose only validated variant names to the picker. On restart, reuse the saved validated pair unless fresh evidence invalidates it. A missing snapshot must never cause a new probe in the send path. Refresh on the existing explicit provider check, invalidate on account/version changes. Do not infer price or variants from names, public access or other accounts. If no evidence exists, explain **Default only** and preserve manual model input. Do not claim a working live variant from mocks alone.
- [ ] Test `vendor/m` + Default unchanged, no model + Default emits no model option, `vendor/m#fast` stays byte-identical with a locked effort explanation, and verified `vendor/m` + High emits one suffix. Reject conflicting overrides, duplicate/empty fragments, option-like values, controls and over-length composed IDs. Scope checks to OpenCode. Validate at save and again before spawn. Keep the stored base model separate from a generated suffix. Preserve B.06 provider-reported model precedence, pricing and dedup keys.
- [ ] Carry `reasoning_effort` on `ResolvedAccount` and `CliTurnRequest` to `build_cli_invocation`. Snapshot the selected primary at turn start. Pass it explicitly through `send_message`, manager first pass and synthesis, delegates using their own bot, channel replies and scheduled primary. Scheduled backup and its finish retry use Default even on the same provider. A primary retry keeps primary effort. Architect without a bot uses Default. Never append to the prompt, invoke a shell, change isolation/permissions, or retry work to negotiate a flag.
- [ ] Extend `mock_cli_manager_delegates_in_parallel_and_synthesizes`, `mock_cli_channel_handoff_runs_and_prevents_ping_pong_loop` and `mock_cli_backup_failover_and_finish_check_retry_end_to_end`. Assert actual argv, preserved stdin, resume isolation, cancellation, restricted unattended actions and retry safety. Confirm no replay after delegation, tool events, approval request, partial work or stop. Count one ledger row per actual attempt. Run `cargo test --locked --manifest-path src-tauri/Cargo.toml mock_cli` and rerun the matrix.

## Task 4 · Shared industrial surfaces and readable controls

**Files** — `src/index.css`, `src/styles/tokens.css`, `src/ui/{DotText,Button,Modal}.tsx`, `src/components/{Sidebar,ChatWorkspace,ChannelWorkspace,ConnectedAppsView,ConnectedAppsModal,AppConnectionForms,HireMinionModal,EditMinionModal,MinionProfile}.tsx`, new `src/ui/DotText.test.tsx`.

- [ ] Pin `$1.25`, `0%`, `1.74B`, a non-Latin bot name and an unsupported symbol in `npm test -- src/ui/DotText.test.tsx`. Current unsupported characters become blanks. Check visible glyphs and one full accessible label, including exact unabbreviated values.
- [ ] `index.css` already imports theme tokens and has `.mbots-dot-grid`. `tokens.css` has system sans and mono stacks. Extend `DotText`’s local 5×7 SVG with dollar, comma and percent glyphs. Fall back to the entire plain string for unsupported or long names. Use roughly 16–20 px display headings and 32–44 px hero figures. Keep status metadata and digits in tabular mono, prose, labels, forms and tables in sans. Keep original file colours, live Colour/Mono faces and static face preferences.
- [ ] Add a dedicated action variant to `Button` with `#D71921`, white label, clear hover, pressed, disabled and focus states. Keep neutral primary controls and destructive confirmations distinct. Apply to ↑ Send, + New automation, + Add custom and Create agent →. Retain accessible action names and shortcuts. Verify both themes with computed colours, normal text at least 4.5:1, large text and meaningful graphics/focus at least 3:1. Use a contrasting outline or track behind red on dark surfaces when needed. Use symbols and words alongside colour.
- [ ] Use warm ceramic panels with fine separators in Light and near-black graphite with raised charcoal panels in Dark. Invert selected tiles and pills. Clip static radial dot patterns to concentric edge arcs with a fine highlight and a short red index mark. Keep them behind empty gutters, pointer-transparent and hidden from assistive technology. No timers, canvas, blur animation or per-dot DOM in the texture. Crop to a sliver or hide when content needs the space. Test OS and app reduced motion, zoom and forced colours.
- [ ] Keep the labelled navigation rail, collapsible Team list, search, pins, channels, unread/draft indicators, role/status, threads, permissions, approval cards, suggestions and sticky composer reachable. Retain Connected Apps groups, eight built-ins, search, credential masking, custom MCP, per-bot access and approval flow. Update shared modal surfaces without changing topmost focus trapping. Run `npm test -- src/ui/DotText.test.tsx src/B02Desktop.test.tsx src/B03Avatars.test.tsx src/B04ConnectedApps.test.tsx` and compare both screenshots at both sizes.

## Task 5 · One custom account, model and effort picker

**Files** — New `src/components/{ModelPickerTrigger,ModelPickerPopover}.tsx` and `src/B075Picker.test.tsx`. Integrate `src/App.tsx`, `src/components/{ChatWorkspace,HireMinionModal,MinionProfile}.tsx`, `src/stores/providersStore.ts` and Task 2’s setters.

- [ ] Write `opens_from_chat_hire_and_profile`, `escape_closes_only_top_layer` and `late_save_does_not_change_new_bot`. Run `npm test -- src/B075Picker.test.tsx src/B05Providers.test.tsx`. Confirm the old native account control and missing Hire choice fail the new scenarios.
- [ ] Share `ModelPickerTrigger({ value, mode, disabled, onApply, onManage, onProfile })` with `value: BotChoice`, `mode: 'primary' | 'hire' | 'backup'`, `onApply(choice: BotChoice): Promise<void>`, `onManage(accountId: string | null): void` and optional `onProfile(): void`. Lazy-import `ModelPickerPopover` only while open with a loading status and retry. Anchor to the trigger, flip above or below, clamp to the viewport with 12 px gutters and internal list scrolling. Mount inside the active modal focus boundary without clipping, or use its topmost dialog stack. No hidden native model/account select.
- [ ] Left rail shows labelled account buttons with provider marks, distinguishable names, selected outline and bottom **+ Manage AI accounts…**. Include **App default (…)** showing the resolved name. Show the active provider in DotText, account name and a safe detected version such as `2.5.1 (OpenCode CLI)` only when present. Show version unknown, checking, needs setup, disabled or repair states truthfully. Never render paths or raw probe text. Use `accounts` by ID, never the provider-wide union of models.
- [ ] Filter locally on every **Search models** input by label and ID. Include account default model, saved/manual IDs, reset, no-results and clear-search actions. Preserve validated custom model entry even when discovery is empty or truncated. Use a labelled radio group, inverted selected pill, red circular tick and aligned badges only from verified metadata. Keep **Effort** pinned with custom Default/supported radio options, including an explanation when unavailable. Show the chosen account, model and effort in the trigger or adjacent summary without relying on hover.
- [ ] Stage edits until **Apply**. Outside click, Cancel or Escape discards them. In chat and Profile save all fields once. Disable double apply and guard sending/streaming and bot changes. Preserve prior selection and inline retry on failure. Keep **Model and scheduled backup…** linked to Profile. Reuse backup mode with **App backup (…)**, separate backup account/model and no primary effort. Preserve permission, manager, instructions and memory edits. Keep global AI Providers configuration intact.
- [ ] Add the trigger to Hire step 3 (Review), above **Create agent →**. Apply updates only the wizard draft. Preserve it across Back, validation and `openContextualProvidersModal` via `App.tsx`. Do not close and reopen Hire during account management because its open effect resets the form. Actual cancellation creates no bot. Missing providers still allow hiring on App default, then setup from chat.
- [ ] Test Enter/Space to open a named dialog, `aria-expanded` and `aria-controls`, initial search focus, logical Tab/Shift+Tab, arrow and Home/End movement in groups, Space selection and Enter on Apply. Prevent search Enter submitting Hire or sending chat. Handle IME composition. Escape dismisses the innermost layer first and restores focus to its trigger. No swallowed parent shortcuts, offscreen choices or stale account after rapid switching. Exercise duplicate provider names, unavailable saved model, repair, draft retention and no-provider setup. Rerun focused tests and `npm test -- src/App.test.tsx`.

## Task 6 · Reconcile provider trends before drawing them

**Files** — `src-tauri/src/usage_dashboard.rs`, `src/lib/{usageApi,browserUsage,browserUsage.test}.ts` and `src/stores/{usageStore,usageStore.test}.ts`.

- [ ] Extend `task1_shared_numeric_reconciliation_fixture_across_all_four_ranges` and its browser equivalent with provider/day assertions. Run `cargo test --locked --manifest-path src-tauri/Cargo.toml task1_shared_numeric` and `npm test -- src/lib/browserUsage.test.ts src/stores/usageStore.test.ts`. B.07 has aggregate `days` and `bySource` only. Freeze UTC at 15 December 2026 11:59:59.999.

| Range | Attempts / sessions | Processed tokens | Estimated USD | Reported USD |
|---|---:|---:|---:|---:|
| Past 24h | 2 / 2 | 300 | 3 | 0.80 |
| 7 days | 3 / 3 | 600 | 6 | 0.80 |
| 30 days | 4 / 4 | 1,000 | 6 | 4.80 |
| 90 days | 5 / 5 | 1,500 | 11 | 4.80 |

- [ ] Add camelCase `UsageDashboard.providerSeries: UsageProviderSeries[]`. Each entry has `providerId`, full-scope `totals: UsageAggregateTotals` and `days: UsageDayPoint[]` aligned to the same day keys. Add `usage_provider_series_with_conn(&Connection, &ResolvedUsageQuery) -> Result<Vec<UsageProviderSeries>, String>` inside `query_usage_dashboard_with_conn`. Use two bounded groupings, by provider and by provider/day, with `build_filtered_cte`, `aggregate_select_columns` and `read_aggregate_totals` on the existing read snapshot. No per-day/provider IPC or ledger slicing. Keep the four supported provider IDs, stable order and original overall totals.
- [ ] In `browserGetUsageDashboard` group the same effective rows with `aggregateRecords` before paging. Preserve `asOfMs`, local calendar/DST boundaries, partial dates, all six predicates, unknown IDs, distinct session tuples, integer USD micros, exclusion of overlaps before source filtering and safe-integer checks. Keep `trendProviderSeries` paired with `trendDays` from the same full-range response across day drill-down. Use the narrowed dashboard for the selected-day hero and ledger. Never combine stale generations. Reset both on changed scope. Test delayed successes, errors, facet search, pagination, mutation and reload.
- [ ] At 90d expect Codex 600 tokens/3 sessions, Claude 400/1, OpenCode 500/1. Estimates cover 4/5, charges 3/5, including a reported zero. Selecting the six first-row filters gives 2 attempts. Test a repeated session across midnight, tied timestamps, unknown-only amounts, a provider beyond page 1 and beyond 500 rows, two computers and late overlap. Sum additive values only. Verify a provider’s missing measurement breaks its line and measured zero stays visible.
- [ ] Re-run `scale_100k_rows_90d_query_plan_and_latency` with provider series included. Inspect `EXPLAIN QUERY PLAN` for time bounds and `idx_usage_records_mbots_overlap`. Record filtered/unfiltered timings, response size, render time and concurrent turn latency. Verify the query count stays constant as days/providers increase. No change to budget evaluation, write ordering or ledger schema.

## Task 7 · Rebuild Usage, Limits and the Briefing handoff

**Files** — `src/components/{UsageView,UsageDashboardPanel,UsageTrendChart,UsageBudgetsPanel,UsageWarningLink,MorningBriefingView}.tsx`, new `src/components/{UsageToolbar,UsageLimitsPanel}.tsx` and `src/ui/LedMeter.tsx`, `src/stores/usageStore.ts`, `src/App.tsx`, `src/B06Usage.test.tsx`, `src/B07Usage.test.tsx` and new `src/B075Usage.test.tsx`.

- [ ] Write `three_tabs_keep_filters_and_open_matching_ledger`, `unknown_quota_has_no_meter_value` and `briefing_opens_limits_before_focusing_budgets`. Run `npm test -- src/B075Usage.test.tsx src/B06Usage.test.tsx src/B07Usage.test.tsx`. Verify failures specifically identify the old rail, metric controls and hidden destinations.
- [ ] Remove the Usage-only Computers/Source/Accounts sidebar. Use dot **USAGE**, **All environments** for computers, **Providers**, **More filters** for account/model/bot/source, **Past 24h | 7 days | 30 days | 90 days**, exactly **Cost | Tokens | Limits**, Refresh, and reachable AI Providers and Close. Default Tokens/7d/Model. Wrap the toolbar into two or more orderly rows at compact widths. Keep active chips, clear individual/all, facet search and paging, date bounds, last refresh and partial-day labels. OR within fields, AND between them. Keep source and account controls in sync with dashboard predicates.
- [ ] Use `UsageTab = 'cost' | 'tokens' | 'limits'` separate from `UsageChartMetric`. Tablist with labelled panels, roving focus, arrows and Home/End. Retain daily Attempts as a chart detail toggle and in the equivalent table. Preserve filters and selected range on tab change. Limits shows only applicable quota filters, explains scope and hides the irrelevant date range. Budget periods are independent. Distinguish pending, empty, no matches, unknown, failed/retry and genuine zero.
- [ ] Cost and Tokens use a roughly 1:2 hero/chart row, five-cell summary and roughly 2:1 breakdown/split row. Stack at narrow content widths, wrap the strip and keep the page free of horizontal scroll. Hero shows the exact accessible value, sessions including inferred count, attempts, retries, backup count, excluded overlaps and per-provider values with coverage. Match legend and SVG with stable red solid, dashed, dotted and dash-dot strokes plus text. Label partial dates and isolated points. Keep an equivalent keyboard day table, focus/pointer values, arrows, Home/End, Enter to drill, Escape and a clear return path through 90 days.
- [ ] Cost shows **Estimated USD** and **Provider-reported USD** side by side with independent coverage, plus a clearly labelled basis control for provider lines, shares and spend split. Retain simultaneous daily comparison in the table and comparison view. Never sum, substitute or stack the two. Show source split for the selected basis. Percentages use matching known subtotals with partial labels. Skip undefined shares when the denominator is unknown or zero.
- [ ] Use **Processed tokens** = `totalTokens`, **Cached input** = `cacheReadTokens`, **Uncached input** = `uncachedInputTokens`, **Output** = `outputTokens`, **Cache savings** = `estimatedCacheSavingsMicros` labelled estimated USD. Preserve cache writes and separate OpenCode reasoning in **Tokens by type** using provider aggregates. Other reasoning stays informational. Display coverage and avoid invented remainders. Show **Model | Day | Bot | Account** with numeric shares, progress tracks, unknown/unavailable labels and group paging.
- [ ] Collapse **Activity ledger** and **Outside history** below both analytic tabs. Selecting a day or group expands and focuses matching records, retaining stable ID filters, cursor paging, failure detail and reset. Keep all-time per-account counts, explicit read-only consent, symlink rejection, skipped rows, dedup, local overlap precedence, revoke without delete and confirmed removal of only that account’s imported rows. Test import twice, late local write, revoke, cancel removal, confirm removal and restart. Preserve every M Bots attempt, another account and quota snapshots.
- [ ] Pair **Subscription Limits** with **Spend Budgets & Warnings**, stacking in that order on narrow screens. Use existing `CollapsedQuotaLimit` per verified subscription/window. Show provider, members/computers, plan, shared verification, remaining %, reset and capture times. Keep unverified entries separate, show error/Expired/Unknown and manual **Refresh quota** for supported local accounts only (Codex and Antigravity). Keep B.06’s per-account check available. No invented reset countdown or forced refresh.
- [ ] `LedMeter({ label, percent, valueText })` uses one static CSS dot grid and clipped fill with visible text. Expose a named meter for known values. Clamp drawing only, preserving over-budget text. Test 0%, 1%, 77%, 100%, over 100%, expired and null. Unknown/expired readings have status text without a numeric meter. Distinguish **remaining** quota from **used** budget and mark the warning threshold.
- [ ] Keep create/edit/disable/enable/delete with confirmation, daily/monthly local periods, workspace/provider/account/bot, M Bots only or explicitly all imported sources, tokens/estimated/reported, default 80% and valid 1–100%. Preserve unavailable targets and known coverage. Keep one non-blocking warning summary with Review on analytic tabs. `focusSection='budgets'` from Briefing selects Limits before lazy mount, then scrolls/focuses budgets once. Dismiss returns focus sensibly. Close restores the Briefing link or heading. Leave unread counts, approvals, digest, drafts and run routing unchanged.
- [ ] Reproduce $39.99 → $40 on a $50 monthly estimated budget, one marker, repeated dismiss, more work, edit, disable/re-enable, duplicate imports, removal/reimport, restart and next period. Assert one stored marker and zero open after dismissal, then one new warning next period. Test 79/80 of 100 daily tokens, already crossed on save, unknown charges and imported-only crossing. Run all `usage_dashboard::tests` and browser/store suites. Preserve `BudgetEvalGate`, immediate-lock clock sampling, stale-plan checks, rollback-safe savepoints, exact pending-removal IDs, generation-checked errors and authoritative retirement under clock rollback. Never weaken the B.07 two-connection tests.

## Task 8 · Six mini-flow starters in Schedules

**Files** — `src-tauri/src/scheduler.rs`, `src/lib/browserAutomations.ts`, `src/components/{AutomationsView,AutomationEditorModal}.tsx`, new `src/components/StarterFlowCard.tsx` and `src/B075Schedules.test.tsx`.

- [ ] Add `six_starters_match_editor_defaults` in Rust and table-driven Vitest assertions for the same IDs and fields. Run `cargo test --locked --manifest-path src-tauri/Cargo.toml six_starters` and `npm test -- src/B075Schedules.test.tsx`. Both `STARTER_AUTOMATION_TEMPLATES` and `PREVIEW_TEMPLATES` currently have four entries. Keep their original fields. Entries five and six are proposed in the owner plan.

| Stable ID | Schedule and role | Diagram after clock |
|---|---|---|
| `morning-cash-check` | Weekdays 07:30 · cfo | Review invoices → Cash brief |
| `daily-sales-followup` | Weekdays 08:00 · sales | Review leads → Outreach drafts |
| `weekly-portal-check` | Monday 08:30 · ops | Check deliveries → Action list |
| `friday-exec-recap` | Friday 17:00 · ceo | Review week → Priorities |
| `support-inbox-triage` | Weekdays 09:00 · support | Triage requests → Reply drafts |
| `weekly-content-draft` | Monday 10:00 · marketing | Review ideas → Post draft |

- [ ] Add **Support inbox triage** with `scheduleKind=weekdays`, `scheduleDays=[]`, prompt “Group available support requests by priority and draft replies for review. Flag missing information. Do not send replies.” Require `priority` and `draft`, with check “Identify urgent items and separate drafts from actions.” Add **Weekly content draft** with `scheduleKind=weekly`, `scheduleDays=[1]`, prompt “Review available ideas and prepare one post draft for the intended audience. Flag missing sources. Do not publish.” Require `audience` and `draft`, with check “Name the audience and provide one draft for review.” Match native and browser values exactly. Grant no access.
- [ ] Restyle **SCHEDULES**, Morning Briefing, launch-at-sign-in, catch-up guidance, empty state and red **+ New automation**. Derive All/Active/Paused KPI counts and filter pills from the existing list. Keep starters discoverable with zero schedules. Use a responsive three/two/one-column grid. Each card is one button with a red trigger, neutral step and inverted output pills linked by static lines on a subtle grid. Use existing icons. Hide duplicate diagram markup from assistive tech and expose name, cadence and purpose in readable text.
- [ ] Open all six with click, Enter and Space. Check `selectedTemplate` → `AutomationEditorModal`, role hint fallback, name, prompt, cadence, local time, days, finish terms and guidance. Escape returns to the card, creates nothing and clears stale template state. New automation opens blank. Verify no-bot hire path, one deliberate save, edit, pause/resume, run now, stop, delete confirmation, restart, missed-run handling and Briefing delivery with mocks. No canvas, draggable nodes or new scheduler semantics. Rerun focused tests, `npm test -- src/App.test.tsx src/stores/automationsStore.test.ts` and `cargo test --locked --manifest-path src-tauri/Cargo.toml scheduler::tests`.

## Task 9 · Regression, keyboard and visual evidence

- [ ] Before adapting selectors, inventory every affected old assertion. In `src/{App,B05Providers,B06Usage,B07Usage}.test.tsx` and `docs/buckets/v2-b0{2,5,6,7}/verify.mjs` change only paths affected by intentional UI. Map each old assertion to an equivalent visible action and postcondition in the checkpoint. Preserve B.05’s global backup select. Replace Profile/chat `selectOption` with open → named account/model → Apply → assert persisted IDs. Replace B.06’s rail toggles with toolbar source choices and disclosed history. Open Limits before quota/budget checks and expand the ledger before records. Keep every assertion on timing, totals, safe removal, focus, drafts and errors. No skips, hidden compatibility controls, relaxed timeouts or changed fixture expectations to force a pass.
- [ ] Run from the repository root in a disposable test environment. Require zero unexpected failures, lint or Clippy warnings. Record ignored live tests as unverified. Keep earlier scenarios intact including B.02 approvals/drafts, B.03 both palettes and failed sends, B.04 app access, B.05 account isolation, B.06 history and all B.07 reconciliation/concurrency cases.

```sh
set -eu
npm run lint && npm run typecheck && npm test && npm run build
cargo clippy --locked --manifest-path src-tauri/Cargo.toml --all-targets -- -D warnings
cargo test --locked --manifest-path src-tauri/Cargo.toml
for zone in UTC America/New_York Asia/Kolkata; do
  TZ="$zone" cargo test --locked --manifest-path src-tauri/Cargo.toml usage_dashboard::tests -- --nocapture
done
node docs/buckets/v2-b03/appearance.mjs
node docs/buckets/v2-b03/faces.mjs
for palette in '' '--mono'; do
  node docs/buckets/v2-b03/verify.mjs $palette
  node docs/buckets/v2-b03/verify.mjs $palette --failed-send
  node docs/buckets/v2-b03/verify.mjs $palette --no-provider
done
node docs/buckets/v2-b04/icons.mjs
node docs/buckets/v2-b04/verify.mjs
for bucket in v2-b02 v2-b05 v2-b06 v2-b07 v2-b07-5; do
  node "docs/buckets/$bucket/verify.mjs"
  node "docs/buckets/$bucket/verify.mjs" --no-provider
done
node docs/buckets/v2-b07-5/verify.mjs --capture
node docs/buckets/v2-b07-5/verify.mjs --no-provider --capture
git diff --check 5437b37
git diff --exit-code 5437b37 -- package.json package-lock.json src-tauri/Cargo.toml src-tauri/Cargo.lock src-tauri/tauri.conf.json .github/workflows scripts/perf
```

- [ ] Extend the new walkthrough with assertions before captures. Include Bramble and Mochi chat, search, explicit variant, account failure/repair, Hire, Profile backup, both analytical tabs, filtered ledger, history removal, shared Limits, warning/editor, Briefing return, Schedules with all six starters and prefilled editor, Apps and first run. Use both themes at `1100 × 720` and `760 × 520`. Inspect long names, zoom, overflow, narrow popover positioning, pointer targets, busy/error states and focus visibility. Check keyboard-only and a screen-reader smoke pass including chart equivalents, announcements, tab order and modal return.
- [ ] Fail on page errors, missing graphics, external font or CDN attempts, leaked privacy sentinels, clipped actions, lost drafts or motion when disabled. Check initial asset requests and build output for a separate picker chunk, lazy Usage panels/chart/browser adapter and no pre-ready calls. Record main and lazy gzip sizes. Produce `docs/buckets/v2-b07-5/index.html` and `captures/`. Check captions, image loads, keyboard and no horizontal overflow at 320, 520, 760 and 1100 px. Preserve all prior galleries.

## Task 10 · Real upgrade, rollback, performance and owner checkpoint

- [ ] Create `docs/buckets/v2-b07-5/upgrade.py <b7> <b07> <candidate>` based on [B.07 upgrade.py](../../buckets/v2-b07/upgrade.py). Require distinct actual Linux binaries, verify B.07 SHA-256 below, record all hashes and builds. Original **B7** is `b7-sleep` at `9655da97ac4f880c70383c4fe9407d006c146565`, schema 8. **B.07** is schema 11, binary built at `3736899` and approved at `5437b37`. A synthetic v8 database alone cannot prove old-binary recovery.
- [ ] Use a verified archived B7 executable or build that exact revision from a disposable source export. Keep this separate from the candidate checkout and build output. Example Linux commands below assume an isolated build environment and installed toolchains. Set `B7` to the verified binary when already available.

```sh
set -eu
B07=/home/kris/.t3/userdata/providers/antigravity/ac0a3dfd6dddb20962cecff6ee5fe65e19d3923be20e52c5ab52ff877f7e4c32/antigravity-acp/brain/a3c01c38-1cdc-4957-a43b-e6e9ec984504/scratch/mbots-b07
printf '%s  %s\n' 70fafa5fa9c61d5954f43c8bf6ac58406a3d5f2c43e25b654685d9b5a9201fb1 "$B07" | sha256sum -c -
if [ -z "${B7:-}" ]; then
  B7_ROOT=$(mktemp -d)
  git archive 9655da97ac4f880c70383c4fe9407d006c146565 | tar -x -C "$B7_ROOT"
  (cd "$B7_ROOT" && npm ci --offline && npm run tauri build -- --no-bundle)
  B7="$B7_ROOT/src-tauri/target/release/mbots"
fi
APPIMAGE_EXTRACT_AND_RUN=1 npm run tauri build
CANDIDATE="$PWD/src-tauri/target/release/mbots"
sha256sum "$B7" "$B07" "$CANDIDATE"
python3 docs/buckets/v2-b07-5/upgrade.py "$B7" "$B07" "$CANDIDATE"
```

- [ ] For every launch use an allowlisted environment, disposable HOME, XDG config/cache/data/state, `MBOTS_DATA_DIR`, `MBOTS_MINIONS_ROOT`, `CODEX_HOME`, `CLAUDE_CONFIG_DIR`, `OPENCODE_CONFIG_DIR` and `ANTIGRAVITY_HOME`. Exclude real credentials and executables from provider discovery. Use a private mode-0700 fixture root outside /tmp for Codex isolated-account tests. Keep symlink and /tmp rejection tests. Use mock PATH entries, new `MBOTS_PERF_OUT`, `MBOTS_PERF_EXIT=1` and timeout. Set `MBOTS_DEV_SEED_MINIONS=50` only on first baseline launch per isolated workspace. Keep schedules disabled. Close processes before backups, use SQLite backup including committed WAL, snapshot representative workspace file hashes and compare rows projected onto original columns. At each stage require `integrity_check=ok` and empty `foreign_key_check`.
- [ ] **11 → 12 → restored 11.** Populate all 22 B.07 tables, including isolated accounts, backups, threads, local/imported attempts, access on/off, quota windows, disabled and active budgets, open and acknowledged markers. Use non-crossing fixed fixtures to avoid incidental writes. Launch candidate, check version 12, every original row, index and file, every legacy effort null. Save one validated effort, reopen and prove persistence plus unchanged warnings. Restore the untouched backup to a clean location with no stale WAL/SHM. Reopen using archived `mbots-b07` and verify exact schema 11, rows and hashes.
- [ ] **8 → 12 → restored 8.** Launch real B7, populate all 16 schema-8 tables and back up independently. Run candidate directly. Compare original columns and file hashes, allow only documented Migration 9 account/settings backfills, verify thread account IDs, schema 10/11 objects and null effort. Reopen candidate. Restore cleanly and relaunch **B7**. Compare all original rows, schema 8 and hashes. Never point an older executable at schema 12 or simulate rollback by lowering `user_version`. Missing executable or failed launch leaves this gate unverified.
- [ ] Smoke-test the packaged desktop with isolated mock accounts, hire → switch → send → restart, explicit effort argv, a disabled account, provider repair, shared quota, one dismissal, schedule editor and an approval interruption. Verify cleanup of test processes and temporary data.
- [ ] On the same roughly 8 GB Linux machine run both binaries with equivalent isolated fixtures. Launch the regular harness inside the same scrubbed environment as the upgrade test because it inherits the caller’s environment. Keep the regular tracked harness and its old report intact by copying its scripts, budgets, executable and bundle to a disposable harness root. Run the following comparisons independently even if the regular budget check fails. Retain raw outputs.

```sh
node docs/buckets/v2-b07/sample.mjs "$B07"
node docs/buckets/v2-b07/sample.mjs "$CANDIDATE"
node docs/buckets/v2-b07/settled.mjs "$B07"
node docs/buckets/v2-b07/settled.mjs "$CANDIDATE"
node docs/buckets/v2-b07/compare-startup.mjs "$B07" "$CANDIDATE"
node docs/buckets/v2-b02/verify.mjs --timing-only
PERF_ROOT=$(mktemp -d)
mkdir -p "$PERF_ROOT/scripts" "$PERF_ROOT/src-tauri/target/release"
cp -R scripts/perf "$PERF_ROOT/scripts/"
cp -R "$CANDIDATE" src-tauri/target/release/bundle "$PERF_ROOT/src-tauri/target/release/"
(
  cd "$PERF_ROOT"
  status=0
  node scripts/perf/run.mjs --size-only || status=1
  node scripts/perf/run.mjs || status=1
  exit "$status"
)
```

- [ ] Save `docs/buckets/v2-b07-5/performance.json` with machine, hashes, all five seeded cold runs and median **<= 2,000 ms**, ten alternating pairs, 8 s and 24 s process-tree PSS/private dirty, **<= 400 MiB** settled at 24 s, six warmups then 20 chat switches with median and p95 **<= 150 ms**, and every installer **< 100 MB** under the existing harness. Compare B.07’s 1,755 ms standalone median, 256.69 MiB settled PSS, 33.4/40.1 ms warm median/p95 and 108,133 B main gzip. Report regressions and absolute misses independently. No waived thresholds.
- [ ] Check [CI](../../../.github/workflows/ci.yml) on the exact candidate SHA. Record Linux/Windows frontend, Rust, packaging, Debian/AppImage/NSIS sizes and macOS compile-only checks. Record blocked jobs as unverified, including any recurrence of B.07 billing limits. Do not substitute an earlier green run.
- [ ] Write `docs/buckets/V2-B07.5-CHECKPOINT.md` with gallery, CLI argument evidence, reconciliation, warning counts, rollback comparisons, privacy and accessibility checks, old-to-new assertion mapping, performance and platform results. Distinguish real binaries, mock providers, browser simulation and untested live behavior. Submit for independent review, resolve findings and repeat affected checks on the final SHA. Demonstrate the owner walkthrough and a failure case. Stop for owner acceptance before B.08.
