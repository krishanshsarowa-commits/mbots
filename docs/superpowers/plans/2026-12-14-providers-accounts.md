# M Bots 2.0 · B.05 Providers by Computer & Account Implementation Plan

> **For implementation agents** — Execute after owner approval of [V2-B05-PLAN.md](../../buckets/V2-B05-PLAN.md). Zero new Rust crates, zero new npm dependencies. Keep all existing B0–B7 and B.02–B.04 workflows green.

**Goal** — Give founders clear, trustworthy control over AI providers and named accounts on **This computer** (`local`), supporting isolated multi-account switching where CLIs genuinely isolate credentials and honest guided recovery where they do not.

**Architecture** — Introduce SQLite Migration 9 (`provider_accounts` + nullable `provider_account_id` / `backup_provider_account_id` on `minions`), isolate per-account CLI invocations in `src-tauri/src/cli.rs` via verified environment overrides (`CODEX_HOME`, `CLAUDE_CONFIG_DIR`, OpenCode `XDG_*` + `--standalone`), and ship a lazy-loaded Nothing OS `ProvidersView` (reused by `ProvidersModal`) plus named-account pickers across Bot Profile, Chat, Architect, Team and Scheduler.

**Spec** — [Owner plan](../../buckets/V2-B05-PLAN.md) · [Section B](../../SECTION-B.md) · [B.04 baseline](../../buckets/V2-B04-CHECKPOINT.md)

## Global constraints

- Start branch `b-v2-05-providers` from the approved B.04 revision (`362ddba` + B.04 checkpoint/B.05 plan docs). Never merge to `main`, never bump version, never publish a release.
- Preserve all existing B7 schema 8 data (bots, roles, chats, delegations, channels, connected apps, workflows, automations, settings). Test Migration 8 → 9 on a disposable populated schema-8 copy.
- Keep credentials strictly on their host inside each CLI’s native directory or M Bots’ managed isolated profile dir (`<app_data_dir>/provider-accounts/<provider>/<id>/`, Unix `0700`, symlink-refused, never under `/tmp`). Never persist third-party tokens or raw stderr secrets into `mbots.db`, logs, or UI screenshots.
- Keep startup fast: defer live CLI probes until after `reportReady()`, keep `ProvidersView` and `browserProviders` lazy-loaded, maintain 50-bot cold-start median `<= 2,000 ms`, and installers `< 100 MB` across Linux & Windows CI.

## Review focus

1. **True account isolation:** Account A and Account B on Codex (`CODEX_HOME`), Claude Code (`CLAUDE_CONFIG_DIR`) or OpenCode (`XDG_*` + `--standalone`) must never share auth dirs, collide on OpenCode’s port 49374, or resume each other’s CLI session IDs.
2. **Honest unsupported-operation recovery:** Requesting an isolated second account on Antigravity (or an unsupported operation) must fail safely with a structured reason and guided recovery action rather than creating a fake shared account.
3. **Migration & fallback safety:** Upgrading from schema 8 must map `default_provider`, `backup_provider`, per-provider models, and every minion’s primary/backup provider to their built-in `sys-<provider>` accounts with zero regressions; disabling an account must block new runs on it and surface a clear recovery action.
4. **Safe custom binary override & path hygiene:** Advanced binary overrides must be absolute executable files (no shell metacharacter injection, no relative paths, symlink-checked); managed profile directories must refuse symlinks and outside-root traversal.
5. **UI responsiveness & draft safety:** Opening AI Providers from Settings, Chat banner, Profile, or Architect must return cleanly to the original conversation, draft, and keyboard focus; both themes verified at `1100 × 720` and `760 × 520` with 50 bots.

## Task 1 · SQLite Migration 9 & account model (`src-tauri/src/db.rs`)

- [ ] Write Rust migration tests first: upgrade a populated disposable schema-8 database (containing `default_provider`, `backup_provider`, `default_model:*`, `backup_model:*`, and minions with primary & backup providers/models) to schema 9; verify all 4 built-in `sys-*` accounts exist on `computer_id = 'local'`, existing settings/minions map cleanly, and no existing rows are lost.
- [ ] Add `provider_accounts` table (`id`, `computer_id`, `provider_id`, `name`, `profile_kind`, `profile_slug`, `binary_override`, `default_model`, `enabled`, `created_at`, `updated_at`) and nullable `provider_account_id` / `backup_provider_account_id` on `minions`.
- [ ] Add CRUD helpers (`list_provider_accounts`, `get_provider_account`, `create_provider_account`, `update_provider_account`, `set_provider_account_enabled`, `delete_provider_account`, `set_minion_provider_account`, `set_minion_backup_provider_account`), preventing deletion of built-in `system` accounts and clearing deleted account references safely from `minions` & `settings`.
- [ ] Run `cargo test --locked --manifest-path src-tauri/Cargo.toml db::tests`.

## Task 2 · Account-isolated CLI execution, probing, sign-in & repair (`src-tauri/src/cli.rs`)

- [ ] Write mock-CLI unit tests first proving:
  - Isolated Codex (`CODEX_HOME`), Claude (`CLAUDE_CONFIG_DIR`) and OpenCode (`XDG_DATA_HOME`/`XDG_CONFIG_HOME`/`XDG_STATE_HOME` + `--standalone`) accounts receive distinct isolated env vars and never touch host `~/.codex` / `~/.claude` / `~/.config/opencode`.
  - Antigravity rejects isolated account creation with an explicit unsupported-operation explanation.
  - Managed profile directories enforce `0700` Unix permissions, refuse symlinks/escapes, and reject `/tmp` for Codex.
  - Switching a thread/minion from Account A to Account B ignores Account A’s `cli_session_id` (storing/matching session binding per account).
  - `test_provider_account` / repair diagnostics sanitize output and return structured status + recovery steps.
- [ ] Implement `ProviderCapability`, `ProviderAccountStatus`, `resolve_account_env`, `detect_provider_accounts`, `test_provider_account`, `start_account_sign_in` (cancellable official CLI login helper with manual-command fallback), `sign_out_account`, and thread account env + `binary_override` through `CliTurnRequest`.
- [ ] Update `src-tauri/src/lib.rs`, `src-tauri/src/team.rs`, `src-tauri/src/architect.rs`, and `src-tauri/src/scheduler.rs` so Chat, Delegation, Channels, Architect, and Scheduled Backup Failover resolve named accounts (including respecting `enabled = false` cleanly with an actionable error).
- [ ] Run `cargo clippy --locked --manifest-path src-tauri/Cargo.toml --all-targets -- -D warnings` and `cargo test --locked --manifest-path src-tauri/Cargo.toml`.

## Task 3 · Frontend API, store & browser preview (`src/lib/api.ts`, `src/lib/browserProviders.ts`, `src/stores/providersStore.ts`)

- [ ] Add typed `ProviderAccount`, `ProviderAccountStatus`, `ProviderCapabilities`, `AccountTestResult`, `AccountSignInResult` interfaces and lazy `browserProviders.ts` fallback supporting full multi-account lifecycle, simulated sign-in/failure/repair, isolated Account A vs Account B switching, and Antigravity unsupported-operation recovery.
- [ ] Update `providersStore.ts` to hydrate & manage `accounts`, `defaultAccountId`, `backupAccountId`, `selectedComputerId` (`'local'`), per-account loading/test/save serialization (ignoring stale refreshes after removal/disable), while remaining backwards-compatible with existing `providers` consumers.
- [ ] Add `src/stores/providersStore.test.ts` covering account CRUD, stale refresh protection, disable/enable, switching defaults, and backup resolution.

## Task 4 · Nothing OS AI Providers workspace & per-bot account pickers

- [ ] Build lazy-loaded `src/components/ProvidersView.tsx` in the B.02–B.04 Nothing OS monochrome aesthetic:
  - Computer selector bar (**This computer** + ready account count).
  - Filterable account list (**All**, **Ready**, **Needs setup**) + **+ Add account** flow with honest capability indicator and Antigravity unsupported-operation recovery panel.
  - Account cards with clear status pills (symbol + words), **Set as default**, **Test**, **Sign in**, **Enable/Disable**, **Configure** (rename, default model, collapsed **Advanced setup**: custom binary override, isolated profile path, Repair/Diagnostics, Sign out, Remove with affected-bots warning).
  - Global **Automatic backup account** selector (excluding disabled accounts and warning when matching default).
- [ ] Reuse `ProvidersView` cleanly inside `ProvidersModal.tsx` (preserving contextual open/close, draft retention, and keyboard focus return from Chat, Profile, EmptyState, Architect, and Settings).
- [ ] Update `MinionProfile.tsx` and `ChatWorkspace.tsx` so primary & backup pickers display named enabled accounts (e.g., `Codex · Work`) with clear disabled/needs-sign-in warnings and direct jump to repair.
- [ ] Add `src/B05Providers.test.tsx` covering full lifecycle (detect, add isolated account, rename, configure model, enable/disable, test & repair simulated failure, switch bot between two accounts, Antigravity unsupported recovery, draft & focus preservation, zero secrets/filenames).

## Task 5 · Verification, walkthrough & checkpoint

- [ ] Run `npm run lint && npm run typecheck && npm test && npm run build`, `cargo clippy --locked --manifest-path src-tauri/Cargo.toml --all-targets -- -D warnings`, and `cargo test --locked --manifest-path src-tauri/Cargo.toml`.
- [ ] Create `docs/buckets/v2-b05/verify.mjs` and interactive gallery `docs/buckets/v2-b05/index.html` verifying light & dark layouts at `1100 × 720` and `760 × 520`, keyboard navigation, reduced motion, 50 bots, and fresh-install zero-provider recovery. Re-run B.02, B.03, and B.04 walkthrough regressions.
- [ ] Run local Linux packaging + isolated 50-bot performance benchmark (`<= 2,000 ms` cold start, 24 s settled memory, warm switching, `< 100 MB` installers) and confirm Linux, Windows, and macOS CI green on `b-v2-05-providers`.
- [ ] Write `docs/buckets/V2-B05-CHECKPOINT.md` with honest verification limits and pause for owner approval before B.06.
