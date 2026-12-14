# M Bots 2.0 · B.06 · Local usage records and optional provider history

**Proposed for owner approval · 15 December 2026** · [Section B](../SECTION-B.md) · [Approved B.05 Providers](V2-B05-CHECKPOINT.md) · [Builder checklist](../superpowers/plans/2026-12-15-usage-records-history.md)

**Owner decision** — Can you audit every provider attempt M Bots runs (chat, delegation, schedules, retries and fallbacks), optionally import outside CLI history for an account twice without double-counting overlaps, reconcile the totals, and remove imported data without losing a single M Bots record?

## What you would see

Every time a bot runs a turn — whether a direct chat, manager delegation, synthesis, channel reply, scheduled task, backup failover, finish-check retry, Morning Briefing digest or Architect proposal — M Bots writes one local usage record linked to the run, bot, account, provider, model, computer (**This computer**) and CLI session ID.

In **Settings → AI Providers** (per account) and a new **Usage → Sources & reconciliation** view on the navigation rail, you can:
- Inspect live **M Bots records** with separate columns for **Measured tokens** (uncached input, cache reads, cache writes, output, reasoning), **Estimated cost & cache savings**, **Reported charges**, **Unknown / partial coverage** and **Retries / fallbacks**.
- Opt in per `(computer, account)` to **Import outside history** (OFF by default). Running an import reads only token, model, timestamp, session ID and quota metadata — never prompts, replies or credentials — skips sessions already recorded by M Bots, and skips duplicates on repeat imports.
- See exact reconciliation counts (**M Bots attempts**, **Imported outside sessions**, **Skipped M Bots overlaps**, **Skipped duplicates**, **Last refreshed**, and any **Quota windows** reported by the provider).
- Turn history access off at any time and select **Remove imported history** to erase every imported row for that account while keeping 100% of M Bots’ own records intact.

## Verified provider usage & local history matrix (probed on this host)

Before designing B.06, all four installed CLIs and their local storage schemas were probed directly (metadata and numeric shapes only — zero prompts, replies or credentials inspected):

| Provider | Live stream usage fields | Token math verified | Opt-in outside local history | Quota / limit snapshot |
|---|---|---|---|---|
| **Codex** (`codex-cli 0.177.3`) | `turn.completed` `usage` (`input_tokens`, `cached_input_tokens`, `output_tokens`) + session `token_count` | **`input_tokens` includes cached tokens** (verified: `13,250 input + 41 output = 13,291 total`, with `9,472 cached_input_tokens`) → `uncached = input - cached - cache_write` | **Supported** — read-only scan of `<CODEX_HOME>/sessions/**/*.jsonl` (`session_meta`, `turn_context`, `event_msg:token_count`); deduplicated by `(account, session_id, event_seq)` and matched against M Bots `external_session_id` | **Supported** — `rate_limits` (`plan_type`, 5 h primary & 7 d secondary `used_percent` + `resets_at`) |
| **OpenCode** (`opencode v2.5.1`) | Live verified `step_finish` (`part.tokens`: `input`, `output`, `reasoning`, `cache.read`, `cache.write`; `part.cost`; summed across steps per turn by unique `part.id`) | **`input` excludes cache reads** (verified live: `243 input`, `3,584 cache.read`, `12 output`, `16 reasoning`) | **Supported** — read-only SQLite open (`SQLITE_OPEN_READ_ONLY`) of `<XDG_DATA_HOME>/opencode/opencode.db` (`session_v2` + `session_message` metadata JSON only; never reads text parts) | *Unknown* (not exposed by CLI; reported honestly as unavailable) |
| **Claude Code** (`2.1.332`) | `result` event (`usage.input_tokens`, `cache_read_input_tokens`, `cache_creation_input_tokens`, `output_tokens`, `total_cost_usd`, `modelUsage`) | **`input_tokens` excludes cache reads & writes** (Anthropic standard) | **Supported** — read-only scan of `<CLAUDE_CONFIG_DIR>/projects/**/*.jsonl` (deduplicated by `(sessionId, message.id/requestId)` so streaming chunks never double-count; tested via fixture — signed out with 0 host files on this PC) | *Unknown* (not exposed locally without billing API) |
| **Antigravity** (`agy 1.5.30`) | Captures `usage` fields if emitted on `result` events; otherwise marks `usage_coverage = 'unknown'` | Honest `unknown` when omitted | **Not available locally** — `agy` does not expose a documented local token/cost store, so M Bots shows an honest status instead of estimating outside turns | **Supported when signed in** — `agy usage --json` (returns exit 1 when signed out; tested live signed-out error path & fixture JSON) |

## Decisions for your approval

1. **Keep measured, estimated, reported and unknown values strictly separate.** Every M Bots attempt records its own row (`source = 'mbots'`), including failed attempts, retries and backup failovers, with `NULL` (displayed as **Unknown**) whenever a CLI omits tokens or a model has no known rate. Built-in transparent rate estimates (`estimated_cost_usd`, `estimated_cache_savings_usd`) never overwrite or merge into provider-reported charges (`reported_cost_usd`).
2. **Make outside CLI history strictly opt-in, privacy-safe, idempotent and cleanly removable.** Outside history access defaults to **Off** per `(computer, account)`. Importers read only numeric/metadata fields (refusing symlinks and excluding prompts, replies, tool inputs and credentials), skip sessions whose `external_session_id` already exists in M Bots’ local records so overlapping runs are never double-counted, and use a unique `dedup_key` so repeating an import produces `0` duplicates. Disabling access stops future reads immediately; **Remove imported history** deletes only `source = 'imported'` rows and leaves M Bots’ own records untouched.
3. **Keep B.06 focused on auditable records, import & reconciliation — save charts and budgets for B.07.** SQLite **Migration 10** adds `usage_records`, `provider_history_access` and `provider_quota_snapshots` (with hashed `vendor_account_fingerprint` so B.16–B.17 can collapse one subscription across two computers), verified by a real packaged B.05 → B.06 binary upgrade test. B.06 ships a clean **Usage** ledger & reconciliation workspace (and per-account history toggle in **AI Providers**); daily charts, 24 h / 7 d / 30 d / 90 d interactive dashboards, model/day breakdowns and configurable budget warnings remain cleanly scoped to **B.07**.

## Scope and exclusions

- **In B.06:** Live stream token/cost/model/session extraction across all four CLI adapters, local attempt recording for Chat, Manager Delegation & Synthesis, Channels, Schedules, Backup Failover, Finish-check Retries, Morning Briefing Digest and Architect, SQLite Migration 10, opt-in per-account outside history importers (Codex JSONL, OpenCode read-only SQLite, Claude JSONL, honest Antigravity unavailable state + quota refresh), overlap & duplicate reconciliation, clean imported-data deletion, pricing estimator with cache-savings math, lazy-loaded **Usage → Records & History** UI + per-account toggle in **AI Providers**, and full browser-preview parity.
- **Outside B.06:** Daily charts, range pickers (24 h / 7 d / 30 d / 90 d), multi-filter analytics breakdowns and configurable budget alerts (**B.07**), automatic model routing (**B.08**), remote computer aggregation (**B.17**), and any merge, version bump or release.

## Build order

Branch `b-v2-06-usage-records` starts from the approved B.05 commit (`2fbe991` + B.05 checkpoint / B.06 plan docs). Zero new Rust crates and zero new npm dependencies.

1. **SQLite Migration 10 & usage ledger (`src-tauri/src/db.rs`, `src-tauri/src/usage.rs`):** Add `usage_records`, `provider_history_access`, and `provider_quota_snapshots`; implement transparent versioned model pricing & cache-savings math; enforce strict non-prompt schema and idempotent `UNIQUE(source, dedup_key)` upserts.
2. **Live attempt recording & opt-in history importers (`src-tauri/src/cli.rs`, `team.rs`, `scheduler.rs`, `architect.rs`, `usage.rs`, `lib.rs`):** Extract usage & reported cost from all 4 CLI streams (handling Codex inclusive-input math and OpenCode multi-step accumulation); record every attempt across Chat, Delegation, Channels, Schedules, Failover, Retries and Architect; add symlink-safe read-only Codex/OpenCode/Claude importers + `agy usage --json` quota parser + clean imported-only removal.
3. **Nothing OS Usage reconciliation view & AI Providers history controls (`src/components/UsageView.tsx`, `ProvidersView.tsx`, `src/stores/usageStore.ts`, `src/lib/browserUsage.ts`):** Lazy-load the Usage workspace (`Usage` destination on the left rail) showing M Bots records vs Imported outside sessions, coverage badges, last refresh, retry/fallback attribution, per-account consent toggles, **Import now**, **Remove imported history**, and quota snapshots.

## Owner checkpoint

- **End-to-end reconciliation walkthrough:** Run a direct chat, a manager delegation, a scheduled task and a backup failover (verifying every attempt, retry and fallback appears under M Bots records with distinct measured/estimated/reported/unknown values). Enable outside history access for an account, import overlapping history **twice** (verifying M Bots sessions are skipped as overlaps and the second import adds `0` duplicates), reconcile the totals, disable access, and remove imported data — proving every M Bots record survives intact and zero prompts, replies or credentials appear in usage records.
- **Upgrade & privacy checks:** Upgrade a disposable populated B.05 schema-9 database to schema 10 using the real packaged B.05 and B.06 executables (preserving all 17 tables + backup restore), and verify read-only symlink refusal on external CLI history folders.
- **Evidence:** All frontend/Rust/Clippy checks, light & dark captures at `1100 × 720` and `760 × 520` (with keyboard & reduced-motion checks), B.02–B.05 regressions, Linux + Windows + macOS CI (`< 100 MB` installers), and isolated 50-bot cold-start (`<= 2 s` median) + settled memory comparison against [B.05 performance](v2-b05/performance.json). Pause for owner approval before B.07.
