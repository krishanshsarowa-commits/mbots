# M Bots 2.0 · B.05 · Providers by computer and account

**Proposed for owner approval · 14 December 2026** · [Section B](../SECTION-B.md) · [Approved B.04 Apps](V2-B04-CHECKPOINT.md) · [Builder checklist](../superpowers/plans/2026-12-14-providers-accounts.md)

**Owner decision** — Can you see which AI accounts are ready on this computer, add a second isolated account on a supported provider, assign it to a bot or schedule, and recover cleanly when an account or operation isn’t supported?

## What you would see

Open **Settings → AI Providers** (or jump there from a bot’s profile, chat banner or Architect). A computer bar shows **This computer** and how many accounts are ready — structured so paired remote computers slot into the same switcher in B.16–B.17. Each provider lists its named accounts (for example, *Codex (System)* and *Codex · Work*), clear status (**Ready**, **Needs sign-in**, **Not installed**, **Disabled** or **Needs attention**), and direct controls to **Set as default**, **Test**, **Sign in**, **Enable/Disable**, or **Configure** (name, default model, and collapsed **Advanced setup** for custom binary path, diagnostics, sign-out and removal). Add a second isolated account on Codex, Claude Code or OpenCode, switch a bot between those two accounts without leaking credentials or CLI session IDs, and return to the original conversation with any draft intact.

## Verified provider capability matrix (probed on this host)

Before designing B.05, all four installed CLIs were probed directly against disposable directories to separate verified native capabilities from unsupported ones:

| Provider | Detection & auth check | Official sign-in & sign-out | Multiple isolated accounts on one computer | Models & repair |
|---|---|---|---|---|
| **Codex** (`codex`) | Binary path + `--version` + `codex login status` | `codex login`, `codex logout` | **Supported** via `CODEX_HOME` in a managed folder outside `/tmp` (`<app_data_dir>/provider-accounts/codex/<id>/`) | Custom / configured model + `codex doctor` & Test |
| **Claude Code** (`claude`) | Binary path + `--version` + structured JSON `claude auth status` (`loggedIn`, `authMethod`, `loginExpiresAt`) | `claude auth login` (`--claudeai` / `--console` / `--sso`), `claude auth logout` | **Supported** via `CLAUDE_CONFIG_DIR` (`<app_data_dir>/provider-accounts/claude/<id>/`) | `sonnet`, `opus`, `haiku` + custom models + Test |
| **OpenCode** (`opencode`) | Binary path + `--version` + `opencode auth list --standalone` + `opencode models --standalone` | `opencode auth login`, `opencode auth logout` | **Supported on Linux/macOS** via isolated `XDG_DATA_HOME` / `XDG_CONFIG_HOME` / `XDG_STATE_HOME` **with `--standalone`** (prevents port 49374 service collisions). Windows isolation verified in CI/testing with single-account recovery if Windows ignores XDG paths. | Live `opencode models --standalone` + Test |
| **Antigravity** (`agy`) | Binary path + `--version` + `agy login --status` (exit 0/1) | `agy login` (`--no-browser` supported), `agy logout` | **Single system account only** — `agy` does not expose a documented profile-directory override, so M Bots refuses to create fake shared accounts and shows a guided switch/recovery flow (`agy logout` → `agy login` → Re-check) | Live `agy models` + Test (`agy usage --json` noted for B.06) |

## Decisions for your approval

1. **Be honest about isolated multi-account support.** Enable isolated multi-account creation only where the CLI genuinely separates credentials (Codex via `CODEX_HOME`, Claude Code via `CLAUDE_CONFIG_DIR`, OpenCode via isolated XDG directories + `--standalone` on Linux/macOS). For Antigravity (or any unsupported platform/operation), show a clear recovery path instead of silently sharing one login across two labels.
2. **Guided official install and sign-in, credentials stay on their host.** M Bots never stores third-party CLI tokens in `mbots.db` or silently runs external curl-pipe install scripts. It shows official install guidance for missing CLIs, runs official CLI sign-in / sign-out / test / repair flows with each account’s isolated environment (with a copyable command + **Re-check** fallback when interactive terminal sign-in is required), and protects managed account directories (`0700` Unix permissions, symlink refusal).
3. **Database Migration 9 preserves every existing choice.** Add `provider_accounts` (keyed by `computer_id`, defaulting to `'local'`) plus nullable `provider_account_id` and `backup_provider_account_id` on `minions`. Automatically seed the four built-in system accounts and migrate existing default provider, backup provider, models and bot choices onto them — verified on a disposable copy of B7 schema 8 with a recoverable backup. Switching a bot’s account resets CLI resume session binding so Account B never attempts to resume Account A’s session.

## Scope and exclusions

- **In B.05:** Provider capability reporting, SQLite Migration 9, named accounts on **This computer** (`local`), isolated account creation/rename/configure/enable/disable/test/repair/sign-in/sign-out/remove, Nothing OS **AI Providers** workspace + contextual modal reuse (restoring draft & focus on close), per-bot and app-wide Primary & Backup account selection across Chat, Delegation, Channels, Architect and Schedules, and complete browser-preview parity.
- **Outside B.05:** Local usage records and provider history import (**B.06**), Usage dashboard and budgets (**B.07**), Automatic model selection (**B.08**), API-key / Ollama direct providers (post-v1 backlog), pairing remote computers (**B.16–B.19**), and any merge, version bump or release.

## Build order

Branch `b-v2-05-providers` starts from the approved B.04 commit. Zero new Rust crates and zero new npm dependencies.

1. **Database Migration 9 & account storage (`src-tauri/src/db.rs`, `src-tauri/src/cli.rs`):** Add `provider_accounts` and minion account columns, migrate schema 8 → 9 losslessly with backup-restore verification, enforce locked managed profile paths (outside `/tmp`, `0700` Unix, symlink-refused), and bind every CLI probe/turn to its resolved account’s environment and optional `binary_override`.
2. **Provider lifecycle commands (`src-tauri/src/cli.rs`, `src-tauri/src/lib.rs`, `src-tauri/src/scheduler.rs`, `src-tauri/src/team.rs`):** Add account CRUD, enable/disable, live `test_provider_account` / repair diagnostics, official sign-in / sign-out runners (with unsupported-operation error codes and recovery guidance), and route Chat, Delegation, Channels, Architect and Scheduled backup failover by account ID (clearing stale CLI resume session IDs when accounts change).
3. **Nothing OS AI Providers UI & per-bot account pickers (`src/components/ProvidersView.tsx`, `ProvidersModal.tsx`, `MinionProfile.tsx`, `ChatWorkspace.tsx`, `src/stores/providersStore.ts`, `src/lib/browserProviders.ts`):** Lazy-load the Nothing OS Providers workspace with computer selector (`This computer`), grouped account cards, status pills, Add Account & unsupported-operation recovery panel, collapsed Advanced setup, and named account pickers in Bot Profile & Chat header.

## Owner checkpoint

- **Multi-account & lifecycle walkthrough:** Detect all four providers on this computer, create a second isolated account on a supported provider (Codex/Claude/OpenCode), name it, configure its default model, toggle enable/disable, test & repair a simulated broken/expired account, switch a bot between Account A and Account B (confirming isolated env & separate sessions), and trigger the unsupported-operation recovery flow on Antigravity.
- **Upgrade & fresh-install checks:** Test Migration 8 → 9 on a disposable copy of a populated B7 database (verifying zero lost bots, chats, workflows, permissions, schedules or backup choices) and test a fresh install with zero ready providers.
- **Evidence:** All frontend/Rust/Clippy checks, light & dark captures at `1100 × 720` and `760 × 520` (with keyboard & reduced-motion checks), Linux + Windows + macOS CI (`< 100 MB` installers), and isolated 50-bot cold-start (`<= 2 s` median) + settled memory comparison against [B.04 performance](v2-b04/performance.json). Pause for owner approval before B.06.
