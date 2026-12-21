# M Bots 2.0 · Bucket B.14 Plan — Automated Customer Follow-Ups

**Proposal for owner review · 21 December 2026**
- **Reference:** [SECTION-B.md](../SECTION-B.md) · [V2-B13-CHECKPOINT.md](V2-B13-CHECKPOINT.md) · [V2-B11-CHECKPOINT.md](V2-B11-CHECKPOINT.md) · [V2-B10-CHECKPOINT.md](V2-B10-CHECKPOINT.md)
- **Base branch / commit:** `b-v2-13-crm-deals` (`c2b6ac5`, schema 18, archived Windows reference `mbots-b13.exe` SHA-256 `9494b8a46f166c2d5bf70828154252a6c70ae73b363273752ac228266baab350`)
- **Planned implementation branch (after approval):** `b-v2-14-follow-ups`
- **Owner checkpoint (verbatim from `SECTION-B.md`):**
  > *"Schedule a draft, change the date once, reject it, revise and approve it. Check one calendar occurrence, one approved test delivery and one recorded outcome. Stop future work when a lead opts out or a deal closes."*
- **Engineering principles (verbatim from `SECTION-B.md`):**
  > *"Keep one schedule and one customer history. Use B7's scheduler for recurring work and add linked, one-time CRM reminders. Store a single occurrence identity across Calendar, Briefing and CRM. Record drafts, decisions and confirmed outcomes separately. Recheck consent, current recipient, message and attachment versions before sending. Edits invalidate prior approval."*
  > *"Keep startup local. … Keep new screens lazy-loaded. … Page large results."*

---

## 1. Owner Experience & What You Will See

1. **Schedule & Manage Follow-Ups Directly on Deals, Contacts, and Calendar**
   - Inside the lazy-loaded **CRM** workspace (both **Deal Inspector** and **Contact Profile**, plus a top-level **Follow-ups** filter/queue and **Test Inbox** viewer inside CRM), owners can schedule a one-time customer follow-up reminder & draft (e.g., *Thursday at 09:00*) linked to a **Deal**, **Company**, **Primary Contact**, assigned **Bot** (e.g., *Bramble · Sales Executive*), and optional **Library attachment(s)** pinned to their exact B.10 document version (e.g., *Northstar Price Sheet · v1*).
   - Choosing a destination defaults safely to the built-in **Local Test Inbox** (*cannot deliver real mail — safe for walkthroughs and dry runs*), or an actively connected B.04 messaging app (e.g., Gmail) when ready.
2. **One Canonical Occurrence Across CRM, Calendar, and Briefing (Rescheduling Never Duplicates)**
   - Every follow-up carries a single canonical `occurrence_key` (`followup:<id>`) shared across **CRM**, **Calendar** (`Day`, `Week`, `Month`, and `Upcoming`), and **Morning Briefing**.
   - Changing the scheduled date/time updates `due_at` on the **exact same `occurrence_key`** — so moving a follow-up from Wednesday to Thursday leaves **zero ghost slot** on Wednesday and shows **exactly one calendar occurrence** on Thursday.
   - Clicking a follow-up occurrence in **Calendar** or **Morning Briefing** opens it directly in **CRM** (preserving unsent drafts and restoring focus cleanly on `Escape`), and lets you reschedule or review the draft immediately.
3. **Human Review: Reject, Revise (Invalidates Approval), Approve, and Deliver Once**
   - Every draft displays: customer & company, live verified recipient email, assigned bot, **pinned Library attachment version(s)** (flagging if a newer version exists in Library!), current **Draft revision (`v1`, `v2`, …)**, status pill, and full message preview.
   - **Reject:** Owner can reject a draft with a plain-English reason (e.g., *"Add 50-seat discount breakdown from v2"*). Rejection records a durable decision in `crm_followup_decisions` and customer history without sending anything.
   - **Revise & Approval Invalidation:** Editing the recipient, subject, body, or attached Library file version bumps `draft_revision` (`v1 → v2`), recomputes the canonical `draft_hash`, and **automatically invalidates any prior approval** (recording an `'invalidated'` decision if previously approved) so an unreviewed edit can never be sent under stale approval.
   - **Approve & Deliver (Live Pre-Send Recheck):** Approving and delivering runs a strict live recheck immediately before delivery:
     1. Re-checks live `crm_contacts.consent_status` (blocks and auto-stops if `'opted_out'`).
     2. Re-checks live `crm_deals` stage outcome and archive state (blocks and auto-stops if the deal is `Won`, `Lost`, or archived).
     3. Re-checks current contact email against the draft's recipient (blocks with clear prompt if the contact's email changed since drafting until refreshed).
     4. Re-checks exact `draft_hash` against the reviewed revision (blocks if modified).
     5. Re-checks every attached B.10 Library file: confirms file exists, assigned bot still passes live B.10 ACL (`check_library_access_for_minion_with_conn`), and warns/blocks if the attached version is behind `library_items.current_version` until refreshed.
     6. Guarantees **exactly one confirmed delivery** per follow-up (`UNIQUE(followup_id) WHERE status = 'delivered'`).
   - **Local Test Inbox & Separate Customer History:** Approved test deliveries land in the built-in **Local Test Inbox** (viewable inside CRM with recipient, subject, body, attachment version badge, and timestamp — never touching external SMTP/email), while **Customer History** records both review decisions (`Rejected draft v1`, `Approved draft v2`) and **one confirmed delivery outcome** separately and persists everything cleanly across app restarts.
4. **Automatic Stop When a Lead Opts Out or a Deal Closes**
   - Marking a contact **`Opted out`** (directly or via contact merge) immediately stops all active/scheduled/pending follow-ups for that contact (`status = 'stopped'`, `stopped_reason = 'Contact opted out of outreach'`), removes them from upcoming actionable queues, records a `'stopped'` decision, and logs the stop in Customer History.
   - Moving a deal to **`Won`** or **`Lost`** (or archiving the deal) immediately stops all active follow-ups linked to that deal (`stopped_reason = 'Deal closed (Won)'` / `'Deal closed (Lost)'`) and logs the stop cleanly.
   - Attempting to create or send a follow-up for an opted-out contact or closed deal is blocked with a clear plain-English explanation.

---

## 2. Architecture, Scheduler Integration & Schema Migration 18 → 19

1. **SQLite Migration 18 → 19 (Additive, Reversible, Zero Startup Joins)**
   - Bump `LATEST_SCHEMA_VERSION = 19` in `src-tauri/src/db.rs`.
   - Add **`crm_followups`**:
     - `id`, `occurrence_key` (`TEXT NOT NULL UNIQUE`, format `followup:{id}`), `deal_id` (`REFERENCES crm_deals(id) ON DELETE SET NULL`), `company_id` (`REFERENCES crm_companies(id) ON DELETE SET NULL`), `contact_id` (`REFERENCES crm_contacts(id) ON DELETE SET NULL`), `minion_id` (`REFERENCES minions(id) ON DELETE SET NULL`), `minion_name_snapshot`, `minion_role_snapshot`, `due_at` (`INTEGER NOT NULL`), `status` (`'scheduled' | 'pending_approval' | 'rejected' | 'approved' | 'delivered' | 'stopped' | 'failed'`), `channel_kind` (`'test_inbox' | 'connected_app'`), `app_id` (`REFERENCES connected_apps(id) ON DELETE SET NULL`), `recipient_name`, `recipient_email`, `subject`, `body`, `attachments_json`, `draft_revision` (`INTEGER NOT NULL DEFAULT 1`), `draft_hash`, `approved_revision`, `approved_hash`, `approved_at`, `stopped_reason`, `stopped_at`, `delivered_at`, `last_error`, `created_at`, `updated_at`.
   - Add **`crm_followup_decisions`** (separate audit trail of every approval, rejection, approval-invalidation, and auto-stop):
     - `id`, `followup_id` (`REFERENCES crm_followups(id) ON DELETE CASCADE`), `draft_revision`, `draft_hash`, `decision` (`'approved' | 'rejected' | 'invalidated' | 'stopped'`), `note`, `decided_by`, `decided_at`.
   - Add **`crm_followup_deliveries`** (separate confirmed outcome & Local Test Inbox store):
     - `id`, `followup_id` (`REFERENCES crm_followups(id) ON DELETE CASCADE`), `draft_revision`, `draft_hash`, `channel_kind`, `app_id`, `app_name_snapshot`, `recipient_name`, `recipient_email`, `subject`, `body`, `attachments_json`, `consent_snapshot`, `status` (`'delivered' | 'failed'`), `delivery_ref`, `error_message`, `delivered_at`.
   - Add 7 targeted indexes (`59` total verified schema indexes: `52` prior + `7` new), including partial unique **`idx_crm_followup_one_delivery`** (`ON crm_followup_deliveries(followup_id) WHERE status = 'delivered'`) enforcing single-delivery safety at the database layer.
   - Extend `crm_activities.kind` values (no table rebuild needed!) with `'followup_decision'`, `'followup_delivery'`, and `'followup_stopped'`.
   - Preserves 100% of Migrations 1–18 and all existing workspace files untouched.
2. **Backend Modules (`src-tauri/src/crm.rs`, `src-tauri/src/scheduler.rs`, `src-tauri/src/lib.rs`, `src-tauri/src/mcp_gateway.rs`)**
   - Follow-up IPC commands: `list_crm_followups`, `get_crm_followup_detail`, `save_crm_followup`, `reschedule_crm_followup`, `decide_crm_followup` (reject / approve / approve-and-deliver with full pre-send recheck), `stop_crm_followup`, `list_crm_test_inbox`.
   - **Auto-Stop Hooks inside existing transactions:**
     - `save_crm_contact` & `merge_crm_contacts`: auto-stop active follow-ups whenever `consent_status == 'opted_out'`; reparent follow-ups cleanly during merges.
     - `save_crm_deal`, `move_crm_deal_stage`, `archive_crm_deal`, `merge_crm_companies`: auto-stop active follow-ups whenever a deal closes (`won`/`lost`) or archives; reparent on company merges.
     - `delete_minion_and_archive_library`: preserve `minion_name_snapshot` & `minion_role_snapshot` on follow-ups before deleting a bot.
   - **Unified Calendar & Scheduler Tick (`src-tauri/src/scheduler.rs`):**
     - Extend `CalendarOccurrence` with optional `followup_id`, `deal_id`, `contact_id`, `company_id` and `kind = "followup"`.
     - `build_calendar_range` includes one-time `crm_followups` in the requested window and upcoming rail using their canonical `occurrence_key` (never duplicating on reschedule).
     - Scheduler tick checks due `'scheduled'` follow-ups (`due_at <= now_ms`): runs opt-out/closed-deal auto-stop checks first, then moves due follow-ups to `'pending_approval'` (NEVER auto-sending without explicit human approval!).
   - **Read-Only MCP Tool (`crm_list_followups`):** Allows bots to inspect scheduled/pending follow-up reminders & opt-out status cleanly while enforcing live B.10 Library ACLs on attachments.
3. **Browser Preview Parity & Strict Laziness (`src/lib/browserCrm.ts`, `src/lib/calendarProjection.ts`, `src/components/CrmFollowupsPanel.tsx`, `src/components/CalendarView.tsx`, `src/components/MorningBriefingView.tsx`)**
   - Full `localStorage`-backed parity for follow-ups, decisions, Local Test Inbox deliveries, rescheduling, approval invalidation, auto-stops, and Calendar/Briefing projection.
   - Keep all new Follow-Up UI strictly inside lazy `CrmView` and `CalendarView` chunks (**0 bytes added to initial 50-bot Team startup JS**).

---

## 3. Scope, Exclusions & Governance Constraints

- **In B.14:**
  - SQLite Migration 18 → 19 (`crm_followups`, `crm_followup_decisions`, `crm_followup_deliveries`, 7 indexes including unique single-delivery constraint, merge reparenting, opt-out & deal-closed auto-stop hooks, reversible rollback).
  - One-time CRM follow-up reminders & drafts linked to Deals, Contacts, Bots, and versioned B.10 Library attachments.
  - Rescheduling on a single `occurrence_key` across CRM, Calendar (`Day`/`Week`/`Month`/`Upcoming`), and Morning Briefing.
  - Draft review workflow: Reject with note, Revise (bumping revision & invalidating prior approval), Live pre-send recheck (consent, deal status, current recipient email, draft hash, B.10 attachment ACL & version freshness), Approve & deliver once to the built-in **Local Test Inbox** (or connected B.04 app), with separate decision and delivery records in Customer History persisting across restarts.
  - Automatic cancellation of future follow-ups when a lead opts out or a deal closes (`Won`/`Lost`).
  - Zero new npm or Rust dependencies; zero startup CRM/Calendar JS regression.
- **Explicitly Outside B.14 (Deferred):**
  - AI research, explainable lead scoring, weighted forecasts, and sales reports (**B.15**).
  - Multi-computer pairing, remote execution, and workload distribution (**B.16–B.19**).
  - Autonomous sending of customer emails/messages without explicit human approval.
  - Merge to `main`, version bump, or release publication.

---

## 4. Verification Plan (Before Stopping at the B.14 Owner Checkpoint)

1. **Native Rust Tests (`cargo clippy --all-targets -D warnings`, `cargo test --locked`, 3-TZ):**
   - Migration `18 → 19` + rollback preserving all 32 v18 tables and verifying all 59 schema indexes.
   - Full B.14 lifecycle: schedule draft linked to deal/contact/Sales bot/Library price sheet v1 → reschedule date once (verify 1 Calendar occurrence on new date, 0 on old) → reject draft v1 (decision logged) → revise to v2 → approve & verify edit-after-approval invalidation → re-approve v2 & deliver once to Local Test Inbox (verify duplicate delivery rejected by unique constraint, both decisions + 1 delivery in history, and stale Library v1→v2 version check blocks until refreshed).
   - Auto-stop verification: marking contact `opted_out` stops active follow-ups immediately; closing a deal (`Won` or `Lost`) stops active follow-ups immediately; full DB reopen preserves all drafts, decisions, deliveries, and stopped state.
2. **Frontend Vitest (`src/B14Followups.test.tsx` + full 37-file suite `--maxWorkers=2`):**
   - Full Owner Checkpoint walkthrough end-to-end across CRM, Calendar, Local Test Inbox, and simulated full restart (unmount + store reset), plus opt-out and deal-closed auto-stop checks.
3. **Offline Chromium Playwright (`docs/buckets/v2-b14/verify.mjs` + `--no-provider` + regressions `v2-b05..v2-b13`):**
   - Verify light & dark × `1100 × 720` & `760 × 520` + `880 × 576` (125% zoom & reduced motion), WCAG contrast, zero horizontal overflow, single Calendar occurrence after reschedule, reject/revise/approve/one-delivery flow, Local Test Inbox view, opt-out/deal-closed auto-stop, reload persistence, zero startup CRM/Calendar JS proof, and interactive review gallery (`docs/buckets/v2-b14/index.html`).
4. **Real Packaged Windows Build, 3-Binary Upgrade/Rollback & 50-Bot Performance:**
   - Native Windows `npm run tauri build` (`mbots.exe` + NSIS installer `< 100 MB`).
   - Real 3-binary `docs/buckets/v2-b14/upgrade.py` (`18 → 19 → restored 18` against archived `mbots-b13.exe` and `8 → 19 → restored 8` against real B7 `mbots-b7.exe`).
   - Executable-isolated 50-bot Windows performance (`mbots-b13.exe` vs B.14 empty & populated CRM/deals/follow-ups, paired 10-pair cold start, 8 s & 24 s working set RAM, warm bot switching, and scrubbed `scripts/perf/run.mjs`).
5. **Independent Review Governance:** Independent GPT-6.3 Astra review remains deferred per explicit owner authorization while the ChatGPT subscription is paused (no substitute reviewer model used; full adversarial self-audit documented in `V2-B14-CHECKPOINT.md`).
