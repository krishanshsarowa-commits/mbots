# M Bots 2.0 · B.06 Local Usage Records & Optional Provider History Implementation Plan

> **For implementation agents** — Execute after owner approval of [V2-B06-PLAN.md](../../buckets/V2-B06-PLAN.md). Zero new Rust crates, zero new npm dependencies. Keep all existing B0–B7 and B.02–B.05 workflows green.

**Goal** — Record every M Bots provider attempt locally with honest separation of measured tokens, estimated cost/savings, provider-reported charges, and unknown fields, and add opt-in, privacy-safe, idempotent external CLI history import with overlap reconciliation and non-destructive removal.

**Architecture** — Introduce SQLite Migration 10 (`usage_records`, `provider_history_access`, `provider_quota_snapshots`), add a dedicated `src-tauri/src/usage.rs` module for pricing, attempt persistence, read-only external history import (Codex JSONL, OpenCode read-only SQLite, Claude JSONL) and quota refresh (`agy usage --json` + Codex `rate_limits`), instrument all `stream_cli_turn` execution sites (`team.rs`, `scheduler.rs`, `architect.rs`), and add a lazy-loaded `UsageView` plus per-account history controls in `ProvidersView`.

**Spec** — [Owner plan](../../buckets/V2-B06-PLAN.md) · [Section B](../../SECTION-B.md) · [B.05 baseline](../../buckets/V2-B05-CHECKPOINT.md)

## Global constraints

- Start branch `b-v2-06-usage-records` from the approved B.05 revision (`2fbe991` + B.05 checkpoint & B.06 plan docs). Never merge to `main`, never bump version, never publish a release.
- Zero new Rust crates in `src-tauri/Cargo.toml` and zero new npm dependencies in `package.json`.
- **Zero-content privacy rule:** Never store user prompts, assistant replies, tool arguments, workspace file paths, emails, or credentials inside `usage_records`, `provider_history_access`, `provider_quota_snapshots`, error messages, or UI screenshots.
- **Consent & non-destructive removal:** External history import is **OFF by default** for every `(computer_id, account_id)`. Reading outside CLI stores must be strictly read-only, refuse symlinks, and never write WAL/SHM into OpenCode’s live `opencode.db`. Removing imported history deletes strictly `WHERE source = 'imported'` rows and never touches `source = 'mbots'`.
- **Startup & bundle hygiene:** Defer usage store hydration until after `reportReady()`, keep `UsageView`, `usageStore` and `browserUsage` lazy-loaded, maintain 50-bot cold-start median `<= 2,000 ms`, and installers `< 100 MB`.

## Review focus

1. **Exact provider token math:**
   - Codex: `input_tokens` includes `cached_input_tokens` (and `cache_write_input_tokens`) → `uncached_input = input_tokens.saturating_sub(cached + cache_write)`.
   - OpenCode: `tokens.input` excludes `cache.read` and `cache.write`; sum multiple `step_finish` parts per turn deduplicated by `part.id`.
   - Claude Code: `input_tokens` excludes `cache_read_input_tokens` and `cache_creation_input_tokens`; prefer authoritative `result.usage` + `result.total_cost_usd` over partial stream events, and deduplicate JSONL entries by `(sessionId, message.id/requestId)`.
   - Antigravity: record stream usage when present, else `usage_coverage = 'unknown'`; never fabricate numbers.
2. **Retry, failover & overlap honesty:** A scheduled run that fails on Primary, retries on Backup Failover, and runs a Finish-check Retry creates 3 distinct `source = 'mbots'` attempt rows linked to the same `automation_run_id`. Importing outside history that includes those same CLI `external_session_id`s skips them as `skipped_mbots_overlap`; importing the exact same history a second time yields `added = 0, skipped_duplicates = N`.
3. **Migration 9 → 10 integrity:** Test upgrading a populated disposable B.05 schema-9 DB (all 17 tables) using the actual packaged B.05 and B.06 executables, verifying zero row loss and clean rollback to B.05 backup.
4. **Symlink & concurrency safety:** External importers reject symlinked directories/files, cap per-file reads and scan bounds, handle malformed JSONL lines gracefully without failing the whole import, and never deadlock if OpenCode holds a write lock (`busy_timeout` + `SQLITE_OPEN_READ_ONLY` + immutable fallback copy if needed).
5. **UI responsiveness & accessibility:** Light & dark themes at `1100 × 720` and `760 × 520`, reduced motion, keyboard focus management, draft preservation when navigating to/from Usage, and honest Unknown/coverage labels.

## Task 1 · SQLite Migration 10 & usage schema (`src-tauri/src/db.rs`)

- [ ] Write Migration 9 → 10 unit tests first covering upgrade from populated schema 9, `UNIQUE(source, dedup_key)` duplicate rejection, overlap lookup by `(computer_id, account_id, external_session_id)`, and deleting `source = 'imported'` while preserving `source = 'mbots'`.
- [ ] Add `usage_records` table:
  - `id`, `source` (`'mbots' | 'imported'`), `dedup_key` (nullable for `'mbots'`, unique with `source` for `'imported'`), `computer_id` (default `'local'`), `provider_id`, `account_id`, `account_name_snapshot`, `model_id`, `attempt_kind` (`'chat' | 'delegation' | 'delegation_synthesis' | 'channel' | 'schedule' | 'schedule_failover' | 'schedule_retry' | 'briefing_digest' | 'architect' | 'outside_cli'`), `attempt_number`, `status` (`'completed' | 'stopped' | 'error'`), `minion_id`, `minion_name_snapshot`, `thread_id`, `channel_id`, `automation_run_id`, `external_session_id`, `uncached_input_tokens`, `cache_read_tokens`, `cache_write_tokens`, `output_tokens`, `reasoning_tokens`, `usage_coverage` (`'measured' | 'partial' | 'unknown'`), `estimated_cost_usd`, `estimated_cache_savings_usd`, `reported_cost_usd`, `pricing_version`, `started_at`, `completed_at`, `duration_ms`, `created_at`.
  - Indexes on `(started_at DESC)`, `(source, account_id, started_at DESC)`, `(computer_id, account_id, external_session_id)`, and `UNIQUE(source, dedup_key) WHERE dedup_key IS NOT NULL`.
- [ ] Add `provider_history_access` table (`computer_id`, `account_id`, `provider_id`, `enabled`, `consent_granted_at`, `last_import_at`, `last_import_status`, `last_import_note`, `last_added_count`, `last_skipped_duplicate_count`, `last_skipped_overlap_count`, `updated_at`, primary key `(computer_id, account_id)`).
- [ ] Add `provider_quota_snapshots` table (`id`, `computer_id`, `account_id`, `provider_id`, `vendor_account_fingerprint`, `plan_label`, `window_label`, `used_percent`, `resets_at`, `status` (`'available' | 'unknown' | 'error'`), `note`, `captured_at`).
- [ ] Run `cargo test --locked --manifest-path src-tauri/Cargo.toml db::tests`.

## Task 2 · Stream usage extraction, pricing & attempt recording (`src-tauri/src/cli.rs`, `usage.rs`, `team.rs`, `scheduler.rs`, `architect.rs`)

- [ ] Add `CliTurnUsage` struct (`model_id`, `uncached_input_tokens`, `cache_read_tokens`, `cache_write_tokens`, `output_tokens`, `reasoning_tokens`, `reported_cost_usd`, `usage_coverage`, `rate_limits`) to `StreamParserState` and `CliTurnOutcome`.
- [ ] Write unit tests first for all 4 stream parsers (`parse_codex_event` `turn.completed`, `parse_opencode_event` multi-step `step_finish`, `parse_claude_like_event` `result` + `modelUsage`, `parse_antigravity_event` usage & unknown fallback).
- [ ] Create `src-tauri/src/usage.rs` with:
  - Versioned transparent pricing table + `estimate_cost_and_savings(model_id, uncached_in, cache_read, cache_write, out, reasoning)` returning `(Option<f64>, Option<f64>, Option<&'static str>)` (strictly `None` for unknown models!).
  - `record_attempt(...)` helper that never panics or aborts a user turn if usage insertion fails (logs safely, strips any sensitive text).
- [ ] Instrument all 3 `stream_cli_turn` call sites (`team.rs`, `scheduler.rs`, `architect.rs`) so Chat, Manager Delegation & Synthesis, Channels, Schedules, Backup Failover, Finish-check Retries, Briefing Digest and Architect each record an attempt row (including failed/stopped attempts and exact retry/failover `attempt_kind` + `attempt_number`).
- [ ] Write end-to-end mock-CLI Rust tests proving chat + delegation + schedule + failover each create accurate `source = 'mbots'` usage rows with zero prompt/reply leakage.

## Task 3 · Opt-in external CLI history importers & quota refresh (`src-tauri/src/usage.rs`, `src-tauri/src/lib.rs`)

- [ ] Write unit tests first with synthetic Codex JSONL, OpenCode SQLite (`session_v2` + `session_message`), Claude JSONL (including duplicate streaming `message.id` chunks), Antigravity `agy usage --json` fixture, symlink escape rejection, overlapping `external_session_id` skipping, double-import zero-duplicate idempotency, and `remove_imported_history` leaving all M Bots rows intact.
- [ ] Implement read-only importers in `src-tauri/src/usage.rs`:
  - Resolve each account’s exact storage root via `AccountExecEnv` (`CODEX_HOME`, `CLAUDE_CONFIG_DIR`, OpenCode `XDG_DATA_HOME`, or system home defaults for `profile_kind = 'system'`).
  - Refuse symlinks/escapes; enforce per-file and total scan limits; strip/ignore all message text fields; compute deterministic `dedup_key` and SHA-256 `vendor_account_fingerprint` where present.
  - Skip any session whose `external_session_id` already exists in `usage_records` for `(computer_id, account_id, source = 'mbots')` and report exact `skipped_overlap` + `skipped_duplicate` + `added` counts.
  - Implement `refresh_account_quota` (Codex latest `token_count.rate_limits` when consented or captured on live turns; Antigravity `agy usage --json` when signed in).
- [ ] Expose Tauri commands in `src-tauri/src/lib.rs`:
  - `get_usage_overview` (summary totals split by `mbots` vs `imported`, coverage breakdown, recent records paged, per-account history access state, latest quota snapshots)
  - `set_provider_history_access` (toggle opt-in per `(computer_id, account_id)`)
  - `import_provider_history` (run read-only idempotent import for an enabled account)
  - `remove_imported_provider_history` (delete strictly `source = 'imported'` rows for an account and reset its import summary)
  - `refresh_provider_quota` (refresh reported quota snapshot where supported)
- [ ] Run `cargo clippy --locked --manifest-path src-tauri/Cargo.toml --all-targets -- -D warnings` and `cargo test --locked --manifest-path src-tauri/Cargo.toml`.

## Task 4 · Frontend store, browser preview parity & Usage reconciliation UI (`src/lib/usageApi.ts`, `src/lib/browserUsage.ts`, `src/stores/usageStore.ts`, `src/components/UsageView.tsx`, `ProvidersView.tsx`, `Sidebar.tsx`, `App.tsx`)

- [ ] Add typed usage API wrappers (`src/lib/usageApi.ts`) and lazy `src/lib/browserUsage.ts` fallback that records live simulated chat, delegation, schedule and failover attempts, simulates overlapping outside CLI history across Codex/OpenCode/Claude + honest Antigravity unavailable state, enforces idempotent double-import & overlap skipping, and supports non-destructive imported-data removal.
- [ ] Add lazy-loaded `src/stores/usageStore.ts` + `src/stores/usageStore.test.ts` (testing stale refresh protection, double-import idempotency, toggle disable + remove imported data preserving M Bots records).
- [ ] Build lazy-loaded `src/components/UsageView.tsx` in the Nothing OS monochrome design:
  - Header (`USAGE` dot-matrix title, `This computer` context, **Refresh**, scope note that charts & budgets arrive in B.07).
  - Reconciliation summary cards: **M Bots attempts** (with retries/failovers count), **Outside imported**, **Measured tokens** (uncached / cache read / cache write / output), **Estimated cost & cache savings** vs **Reported charges** (strictly separated, `Unknown` when unavailable).
  - **Outside CLI history sources** section: per-account consent toggle (Off by default), capability label (Codex / OpenCode / Claude supported; Antigravity local history unavailable + quota refresh when signed in), **Import history**, reconciliation pill (`Added · Overlaps skipped · Duplicates skipped · Last refreshed`), and **Remove imported data** confirmation naming the imported count and confirming M Bots records stay untouched.
  - **Recent usage ledger** (filterable by **All / M Bots only / Imported only**) showing timestamp, source badge, attempt kind (Chat, Delegation, Schedule, Failover, Retry, Outside CLI), bot, account, model, measured tokens or `Unknown`, estimated/reported cost, and status.
- [ ] Add a compact **History import** status row inside `ProvidersView.tsx` linking smoothly into Usage sources, and add **Usage** to the left navigation rail (`Sidebar.tsx`) with draft & focus preservation on navigation.
- [ ] Add `src/B06Usage.test.tsx` testing the full B.06 checkpoint journey end to end (chat + delegation + schedule + failover → enable history → import twice → verify overlap & duplicate counts → reconcile totals → disable access → remove imported data → verify M Bots records intact & zero prompt/reply text).

## Task 5 · Verification, binary upgrade, walkthrough & checkpoint

- [ ] Run `npm run lint && npm run typecheck && npm test && npm run build`, `cargo clippy --locked --manifest-path src-tauri/Cargo.toml --all-targets -- -D warnings`, and `cargo test --locked --manifest-path src-tauri/Cargo.toml`.
- [ ] Create `docs/buckets/v2-b06/verify.mjs` and interactive gallery `docs/buckets/v2-b06/index.html` verifying light & dark layouts at `1100 × 720` and `760 × 520`, keyboard operation, reduced motion, 50 bots, and fresh install. Re-run B.02–B.05 regressions.
- [ ] Package local Linux `.deb` + `.AppImage`, run `docs/buckets/v2-b06/upgrade.py` upgrading a real populated B.05 schema-9 database to schema 10 with backup restore, run isolated 50-bot performance + alternating comparison against B.05, verify CI (Linux, Windows, macOS), and write `docs/buckets/V2-B06-CHECKPOINT.md` pausing for owner approval before B.07.
