# Bucket M.06 Checkpoint — Usage Dashboard & Mobile CRM (`#1`)

- **Branch:** `b9-m06-usage-crm` (from approved `b9-m05-hire-bots-apps-spaces` at `c365d7a`)
- **Mobile Version:** `0.6.0` (Android `versionCode: 6`)
- **Status:** Built & verified — **awaiting owner approval before planning Bucket M.07**
- **Charter:** [B9-MOBILE-CHARTER.md](../B9-MOBILE-CHARTER.md) · **Plan:** [B9-M06-PLAN.md](B9-M06-PLAN.md)

---

## 1. What Was Built

### A. Desktop E2EE Gateway & Shared Wire Protocol (`0` new Rust crates, `0` schema bump, `0` desktop startup bytes)
1. **Shared Contract (`shared/mobile-protocol/index.ts`):**
   - Added `USAGE_CRM_MOBILE_RPC_METHODS`: `usage.dashboard.get`, `usage.alerts.acknowledge`, `crm.overview.get`, `crm.deal.get`, `crm.contact.get`, `crm.deal.save`, `crm.deal.move_stage`, `crm.note.add`, `crm.followup.revise`, `crm.followup.decide`, and `crm.followup.stop`.
   - Added typed Usage & CRM DTOs (`MobileUsageDashboardResult`, `MobileCollapsedQuotaLimit`, `MobileBudgetProgress`, `MobileBudgetAlert`, `MobileCrmOverviewResult`, `MobileCrmDealDetailResult`, `MobileCrmContactDetailResult`, `MobileCrmFollowupDetail`).
2. **Rust Desktop Gateway (`src-tauri/src/mobile_gateway.rs`):**
   - Wired directly onto desktop's existing `usage_dashboard.rs`, `crm.rs`, and `crm_followups.rs` (`resolve_usage_window`, `query_usage_dashboard`, `list_usage_budgets_now`, `list_usage_budget_alerts_now`, `acknowledge_usage_budget_alert`, `list_crm_*`, `get_crm_*_detail`, `save_crm_deal`, `move_crm_deal_stage`, `add_crm_note`, `save_crm_followup`, `decide_crm_followup`, `stop_crm_followup`).
   - Enforced strict **version-pinned follow-up approval** (`expectedDraftRevision` + `expectedDraftHash` -> `stale_draft` if the draft changed since loading) and `read_only` scope lock (`scope_denied` on all 7 write RPCs).
   - Seeded realistic multi-bot usage records, a verified collapsed shared subscription quota (`Claude Max Team` across 2 Claude accounts with identical `sha256:` vendor fingerprint), an active workspace budget warning alert, 2 open CRM deals (`Northstar Enterprise` `$45,000` & `Acme Logistics Pilot` `$18,000`), opted-in contacts, and a `pending_approval` follow-up draft in `run_mobile_gateway_test_harness()`.

### B. M Bots Mobile (`mobile/`, v0.6.0 / Android `versionCode: 6`)
1. **1-Tap Business Command Strip (`mobile/app/(tabs)/index.tsx`):**
   - Preserved the clean 4-tab bottom bar (`TEAM`/`M MUSE` · `INBOX` · `COMPUTERS` · `SETTINGS`) and added a Nothing OS 3-pill strip (**`CRM` · `Usage` · `Apps`**) in the `M BOTS` area showing live pipeline value, `7d` cost, linked app count, and red attention dots for pending follow-ups or budget warnings (leaving `• M MUSE ⇄` completely uncluttered).
2. **Usage Dashboard (`mobile/app/usage.tsx` & `mobile/src/lib/formatters.ts`):**
   - `24H / 7D / 30D / 90D` windows, truth-first KPI tiles (`MEASURED TOKENS`, `ESTIMATED COST`, `REPORTED COST`, `RUNS (M · U)`), Budget Warning alert cards with live **`Dismiss`**, Daily Activity spark-bars, Nothing OS 12-segment LED Subscription Quota meters with **`SHARED · N`** collapse badges and honest `UNKNOWN` labels, Budgets progress bars, and `Bot / Model / Account / Computer / Day` ranked breakdown.
3. **Mobile CRM (`#1`) (`mobile/app/crm/index.tsx`, `mobile/app/crm/deal/[dealId].tsx`, `mobile/app/crm/contact/[contactId].tsx`, + Inbox jump card in `mobile/app/(tabs)/inbox.tsx`):**
   - **Pipeline:** KPI strip (`OPEN PIPELINE`, `OPEN DEALS`, `FOLLOW-UPS`), stage filter chips, deal cards with pixel owner avatars, and **`+ Deal`** creator modal.
   - **Follow-ups:** Full version-pinned verification cards (`PENDING APPROVAL`, `v{draftRevision}`, recipient name/email, `OPTED IN / OPTED OUT / UNKNOWN` consent badge, stale attachment/email drift warnings, full draft preview) with inline **`Revise`** (bumps revision & hash), **`Approve & Send (vN)`**, **`Reject`**, and **`Stop`**.
   - **Deal & Contact Detail:** 1-tap stage moves (`Qualified → Proposal → Negotiation → Closed Won / Lost`), owning bot reassignment, linked deals/contacts, full synchronized activity timeline, and inline **`+ Note`** composer (`NOTE / CALL / MEETING`).
4. **Offline Cache & Live-Only Writes (`mobile/src/storage/offlineDb.ts` & `mobile/src/store/mobileStore.ts`):**
   - Added WAL cache tables `cached_usage_dashboard` and `cached_crm_overview` for instant offline viewing; all CRM edits, follow-up decisions, and budget alert dismissals are strictly live-verified and never queued offline (`D-M4`).

---

## 2. Verification Matrix

| Check | Result |
|---|---|
| Rust `cargo clippy --locked --all-targets -- -D warnings` | **PASS** (`0` warnings) |
| Rust `mobile_gateway` tests (incl. `b9_m06_usage_dashboard_quotas_budgets_crm_and_followup_approvals`) | **11/11 PASS** |
| Full Rust unit suite (`cargo test --locked -- --test-threads=4`) | **160/160 PASS** (`0` failed) |
| Desktop ESLint + TypeScript (`npm run lint`, `npm run typecheck`) | **PASS** (`0` errors) |
| Desktop Production Bundle (`npm run build`) | **PASS** — `dist/assets/index-*.js` unchanged at **`422.85 kB`** (`0` startup bytes added) |
| Desktop Vitest (`npx vitest run --maxWorkers=2`) | **50/50 files (208 tests) PASS** |
| Playwright Regressions (`B9-M01` + `MU-05`) | **15/15 PASS** (`B9-M01`) + **6/6 PASS** (`MU-05`) |
| Mobile TypeScript (`cd mobile && npm run typecheck`) | **PASS** (`0` errors) |
| Mobile Vitest + Live Rust↔TS E2EE Interop (`cd mobile && npm test`) | **20/20 PASS** (incl. stale-revision rejection & zero leak across all desktop secret canaries) |
| Android 15 Live Walkthrough via T3 Code Device panel (`MBots_Pixel_API35` / `agent-device`) | **ALL PASS**, **`0` logcat crashes**, **`807–823 ms`** cold start (`< 1,500 ms` budget) |
| Physical Phone APK (`mobile/dist-apk/mbots-mobile-arm64-v8a.apk`) | **`36.85 MB`** (`< 45 MB` budget) · SHA-256 `80D7EB68AD33D44064A6C10363B87A451A6EB3509717C1FCD92D38B6AAE20069` |
| Emulator APK (`mobile/dist-apk/mbots-mobile-x86_64.apk`) | **`38.51 MB`** · SHA-256 `12633B463D089B7E4A97A7711CD0D892C53788C46345FAB7ED527C0138D6DA47` |

---

## 3. Decision-Drift Check (`D-M1`–`D-M7`)

- **D-M1 & Confirmed M.06 Navigation:** Clean 4-tab bottom bar preserved; 1-tap `CRM` · `Usage` · `Apps` command strip lives solely in `M BOTS`, with Dark & Ceramic Light verified on Android 15.
- **D-M3 (Separate Areas):** `• M MUSE ⇄` remains uncluttered and separate; CRM & Usage strengthen away-from-desk business control directly.
- **D-M4 (Offline Read Cache, Live-Only Writes):** Usage & CRM overview read cleanly from SQLite WAL offline; budget alert dismissal, deal creation/stage moves/bot reassignment/notes, and follow-up revise/reject/approve/stop are strictly live-verified and never queued offline.
- **D-M5 (Desktop-Only Secrets & Version-Pinned Follow-Ups):** Zero credentials cross the wire; follow-up approval pins both `draftRevision` and `draftHash` and surfaces recipient + consent status before sign-off.
- **D-M7 (Budgets & Desktop Invariants):** `0` new Rust crates, `0` schema bump (v28), `0` desktop startup JS bytes added, `arm64` APK `36.85 MB` (`< 45 MB`), cold start `807 ms` (`< 1,500 ms`).

---

## 4. Next Step (Pending Owner Approval)
Upon explicit approval of Bucket M.06, we will present the plan for **Bucket M.07 — Zero-Knowledge E2EE Relay (`relay/`) & 4-Route Waterfall** and wait for approval before writing any code.
