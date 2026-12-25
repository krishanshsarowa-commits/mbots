# Bucket M.06 Plan — Usage Dashboard & Mobile CRM (`#1`)

- **Status:** Approved by owner (2026-12-25)
- **Branch:** `b9-m06-usage-crm` (from approved `b9-m05-hire-bots-apps-spaces` at `c365d7a`, schema v28 — zero schema bump)
- **Mobile Version:** `0.6.0` (Android `versionCode: 6`)
- **Charter:** [B9-MOBILE-CHARTER.md](../B9-MOBILE-CHARTER.md)

---

## 1. Confirmed Decisions
1. **Navigation:** Keep the crisp 4-tab bottom bar (`TEAM`/`M MUSE` · `INBOX` · `COMPUTERS` · `SETTINGS`) and add a 1-tap Nothing OS command strip (**`CRM` · `Usage` · `Apps`**) inside the `M BOTS` area (leaving `M MUSE` completely uncluttered).
2. **Budgets on Mobile:** Display budget progress bars and live budget warning alerts with 1-tap **Dismiss / Acknowledge** on mobile (new budget rule creation stays on desktop).
3. **CRM Follow-Up Safety (`D-M4` / `D-M5`):** Customer follow-up approvals are strictly live-verified and version-pinned (`expectedDraftRevision` + `expectedDraftHash`), displaying recipient, consent status, full draft text, and attachment version before Approve / Reject / Revise / Stop.

## 2. Deliverables
- **Shared Contract (`shared/mobile-protocol/index.ts`):** `USAGE_CRM_MOBILE_RPC_METHODS` (`usage.dashboard.get`, `usage.alerts.acknowledge`, `crm.overview.get`, `crm.deal.get`, `crm.contact.get`, `crm.deal.save`, `crm.deal.move_stage`, `crm.note.add`, `crm.followup.revise`, `crm.followup.decide`, `crm.followup.stop`) and full TypeScript DTOs.
- **Desktop Rust E2EE Gateway (`src-tauri/src/mobile_gateway.rs`):** Reuses `usage_dashboard.rs`, `crm.rs`, and `crm_followups.rs` directly; `read_only` scope lock enforced on all writes; zero secrets ever sent; realistic Usage/Quota/Budget/CRM/Follow-up seeding in `run_mobile_gateway_test_harness()` + Rust unit test `b9_m06_usage_dashboard_quotas_budgets_crm_and_followup_approvals`.
- **Mobile (`mobile/`):**
  - Offline SQLite WAL cache (`cached_usage_dashboard`, `cached_crm_overview`) + live-only write guards in `mobileStore.ts`.
  - `mobile/app/usage.tsx` — `24h / 7d / 30d / 90d` Usage Dashboard, honest token/cost/coverage KPIs, Budget Alerts + Dismiss, LED-bar Subscription Quotas with `SHARED` collapse, daily trend bars, and `Bot / Model / Account / Computer / Day` breakdown.
  - `mobile/app/crm/index.tsx`, `mobile/app/crm/deal/[dealId].tsx`, `mobile/app/crm/contact/[contactId].tsx` — Pipeline deals + `+ New Deal`, Follow-ups queue with Inspect / Revise / Reject / Stop / version-pinned Approve Once, Contacts + Consent + Activity Timeline + `+ Add Note`, Deal stage moves & owner bot reassignment, plus Inbox quick-jump when CRM follow-ups need attention.
- **Verification Gates:** Rust clippy (`0` warnings), full `cargo test --locked`, desktop lint/tsc/build (`0` startup bytes added), desktop Vitest (`50/50`), Playwright `B9-M01` + `MU-05`, mobile `tsc` + Vitest (incl. live Rust↔TS M.06 interop & stale-revision rejection & zero secret leak), incremental `x86_64` & `arm64-v8a` (`< 45 MB`) APKs, and live Android 15 verification via T3 Code Device tools (`device_open` / `agent-device`).
