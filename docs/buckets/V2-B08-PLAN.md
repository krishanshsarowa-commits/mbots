# M Bots 2.0 · B.08 · Automatic model selection and safe fallback

**Approved for implementation · 20 December 2026** · [Section B](../SECTION-B.md) · [Approved B.07.5 checkpoint](V2-B07.5-CHECKPOINT.md)

**Owner decision** — Can you leave a bot on a fixed model or switch it to **Auto**, see in plain language why Auto picked an eligible account and model, confirm safe fallback when a primary is unavailable, and trust that a failure after an external action, delegation, or payment never repeats automatically?

## What you would see

- **Fixed or Auto in the same picker.** In Chat, Hire Step 3, and Bot Profile, choose **Auto** alongside **App default** and specific named accounts. Existing bots stay on their exact saved fixed/default selections after upgrade — nothing switches to Auto silently.
- **Clear Auto preferences in AI Providers.** Choose a workspace **Auto cost preference** (**Balanced** default, **Save cost**, or **Best quality**) and toggle per-account **Allow in Auto** so a billing-sensitive or personal account can stay manual-only while remaining usable when pinned.
- **See why Auto chose what ran.** Every Auto-routed turn (Chat, Delegation, Channels, Schedules, Briefing) stores and displays a concise plain-English **Selection note** on the reply/run and in Usage's Activity ledger — naming the chosen account/model, task tier, cost preference, and limit status. Missing quotas or unpriced models say **Unknown**, never invented headroom or cost.
- **Safe fallback before side effects.**
  - **Fixed selection:** stays strictly on its chosen account, model, and effort; falls back **only** to an explicitly configured Backup account/model (bot-level or workspace-level) if the primary fails cleanly before any side effect.
  - **Auto selection:** ranks eligible enabled, ready, Auto-permitted accounts on this computer by task needs, known non-exhausted limits (respecting B.07 shared-subscription fingerprints), cost preference + B.07 budget warning signals, and capability/effort constraints. If the chosen candidate fails cleanly before any side effect, Auto falls back safely (explicit backup first if configured, else next ranked eligible candidate, capped at 2 attempts total). Every attempt is recorded separately in `usage_records`.
- **Hard stop after external actions, payments, or delegations.** If a provider fails or disconnects **after** any Connected App write/send/pay call, Approval Card request/approval/dispatch, interactive Minion Browser action/workflow, delegated teammate run, channel handoff, or non-empty CLI tool side effect in `full`/`auto_edits` mode, M Bots **never retries or switches models automatically**. It records a durable **"Stopped — no automatic retry"** state with plain recovery guidance across Chat, Briefing, Schedules, and Usage.

## Decisions approved

1. **Pre-B.08 Windows verification fixes & B.07.5 follow-ups:** Fixed `#[cfg(test)]` on `MOCK_ENV` (`src-tauri/src/cli.rs:17`), async ledger load wait in `docs/buckets/v2-b07/verify.mjs`, Windows `UInt32` process-ID cast in `scripts/perf/run.mjs`, `MB` → `MiB` unit consistency in `docs/buckets/v2-b07-5/index.html`, and the same-account deletion reload assertion in `src/B075Picker.test.tsx`.
2. **Deterministic local Auto router (zero extra LLM call).** Classifies task needs locally from role, turn type, prompt/tool/workflow context, and capability constraints — adding near-zero latency and zero hidden token spend. Effort on Auto stays **Default** (explicit effort overrides remain pinned-account only).
3. **Conservative side-effect fence across all surfaces.** Unified `FallbackFence` shared across Chat, Delegation, Channels, Schedules, and Briefing. Any MCP non-read tool dispatch, approval request/decision, browser mutation, delegation, channel handoff, owner stop/decline, or non-empty CLI tool event / partial output permanently locks the turn against automatic retry/fallback.
4. **SQLite Migration 13 (additive, reversible).** Adds `minions.selection_mode` (`'fixed'` default for all existing bots; `'auto'` opt-in), `provider_accounts.auto_eligible` (`1` default), workspace Auto cost preference setting, and nullable routing/fallback audit fields on `usage_records`, `chat_messages`, and `automation_runs`.
5. **Independent execution note (owner-authorized 20 December 2026).** Zero new Rust crates, zero new npm packages, zero remote fonts/CDNs, and zero silent changes to fixed selections. Because the owner's ChatGPT/Codex subscription is paused, independent GPT-6.3 Astra review is temporarily deferred until the owner renews and notifies the session; Gemini 4 Neon performs full adversarial self-audit and stops at the B.08 Owner Checkpoint.

## Scope and exclusions

- **In B.08:** Fixed vs Auto selection in the custom picker (Chat, Hire, Profile), Auto cost preference & per-account Auto eligibility in AI Providers, deterministic Auto router using availability + shared-subscription known limits + published pricing/verified free models + B.07 budget warning signals + permissions, unified `FallbackFence` across Chat/Delegation/Channels/Schedules/Briefing, durable selection reasons & fallback-blocked explanations in UI + Usage ledger + Run Log, Migration 13 + upgrade/rollback checks.
- **Outside B.08:** Library/file execution isolation (**B.09–B.10**), multi-computer routing/remote failover (**B.16–B.19**), hard spend blocking/throttling (budgets remain warn-only), live pricing API feeds, new CLI providers, merge to `main`, version bump, or release.

## Build order

Start `b-v2-08-auto-model-fallback` from the Windows-verified `b-v2-07-5-nothing-ui-picker` tip (preserving the archived B.07.5 executable and measurements).

1. **Prove routing & safety invariants in Rust:** Migration 13 (`12 → 13` and `8 → 13` + rollback), deterministic Auto ranker tests (availability, shared-subscription exhaustion, unknown limits, cost preferences, excluded accounts, fixed-stays-fixed), and `FallbackFence` tests proving safe fallback on clean unavailable primary and zero automatic retry/duplicate action after external action, approval, payment, browser write, or delegation.
2. **Wire unified execution & audit trail:** Connect Chat, Delegation, Channels, Schedules, and Briefing through the shared router + `FallbackFence`, recording every attempt, selection reason, and fallback-blocked state into `usage_records`, messages, runs, and Run Log.
3. **Update UI & browser preview + verify:** Add **Auto** to `ModelPickerPopover`, Auto controls to `ProvidersView`, plain-English selection/fallback-blocked provenance in Chat/Briefing/Schedules/Usage, full Vitest/Rust/Playwright checks (light & dark, `1100 × 720` & `760 × 520`), real packaged upgrade/rollback (`12 → 13` & `8 → 13`), and 50-bot perf checks.

## Owner checkpoint

**Choose a fixed model or Auto. See why Auto selected an eligible model. Simulate an unavailable primary and a failure after an external action. Confirm no duplicate action.**

- **Walkthrough & failure cases:** Verify Fixed stays fixed (falling back only to an explicit backup) and Auto explains its choice across task tiers, cost preferences, and exhausted shared subscriptions. Simulate (1) clean primary failure before any side effect → safe fallback with both attempts recorded separately in Usage; (2) provider failure **after** an external action (send/payment/browser write/delegation) → **zero duplicate action**, zero automatic retry, and a durable owner review notice across restart.
- **Upgrade & recovery:** Demonstrate real packaged **12 → 13** and **8 → 13** upgrades on populated disposable data, then restore each backup and reopen it cleanly with its original executable.
- **Evidence:** Both themes at `1100 × 720` and `760 × 520`, keyboard, contrast, reduced motion, offline operation, B.02–B.07.5 regressions, native Windows build + checks + 50-bot perf budgets (`<= 2,000 ms` cold start, `< 100 MB` installer, lazy chunks preserved). Pause for owner acceptance before B.09.
