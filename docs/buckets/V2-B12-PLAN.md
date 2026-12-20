# M Bots 2.0 · Bucket B.12 Plan — Contacts, Companies and Communication History

**Proposal for owner review · 21 December 2026**
- **Reference:** [SECTION-B.md](../SECTION-B.md) · [V2-B11-CHECKPOINT.md](V2-B11-CHECKPOINT.md)
- **Base branch / commit:** `b-v2-11-calendar` (`59ba3c8`, schema 16, archived Windows reference `mbots-b11.exe` SHA-256 `50af23c160bf46d3354cc82147361f9647512dd7ac90ac9bf98eddbdb3bacdde`)
- **Planned implementation branch (after approval):** `b-v2-12-crm-contacts`
- **Owner checkpoint (verbatim from `SECTION-B.md`):**
  > *"Create a company with two contacts. Link notes, permitted messages, files and conversations to the correct person. Check duplicate handling and history after restart."*
- **Engineering principles (verbatim from `SECTION-B.md`):**
  > *"Keep files and customer records under owner control. … Check permissions when searching, previewing, answering and transferring."*
  > *"Keep one schedule and one customer history."*
  > *"Keep startup local. … Keep new screens lazy-loaded. … Page large results."*

---

## 1. Owner Experience & What You Will See

1. **Dedicated CRM Workspace on the Primary Rail (Strictly Lazy-Loaded)**
   - Add **CRM** to the primary left rail (between **Schedules** and **Library**), adjusting compact rail vertical spacing so all 8 primary destinations (`Team`, `Briefing`, `Calendar`, `Schedules`, `CRM`, `Library`, `Apps`, `Usage`) plus `Settings` fit comfortably inside `760 × 520` and `880 × 576` with zero clipping.
   - `CrmView`, `crmApi`, `browserCrm`, and `crmStore` load strictly on demand via `React.lazy` — **zero CRM JS loads on initial 50-bot Team startup**.
   - Nothing OS ceramic light & graphite dark workspace with dot-matrix `CRM` heading, top switch between **Contacts** and **Companies**, unified search across names, emails, domains, roles, and notes, filter chips (company, activity type, consent/opt-out state), `+ New company`, and `+ New contact`.
2. **Company Records with Multiple Distinct Contacts**
   - Create and edit **Companies** (name, website/domain, industry, phone, location, summary) and add multiple **Contacts** under the same company (full name, job title, email, phone, preferred channel, consent status, summary).
   - Selecting a **Company** shows its contact directory (e.g., *Sarah Chen* and *Marcus Rivera* at *Northstar Robotics*) alongside a rolled-up company timeline that clearly attributes each item to the exact contact and lets you filter down to a single person.
   - Selecting a **Contact** shows strictly **that person's** communication history, keeping coworkers cleanly separated so Sarah's notes, messages, files, and conversations never bleed into Marcus's timeline.
3. **Unified Customer History Linking All Four Sources to the Correct Person**
   - **Notes / Calls / Meetings:** Inline note composer right on the Contact or Company view with type selector (`Note`, `Call`, `Meeting`) and timestamp, linked to the exact person and company.
   - **Permitted Messages (B.04 Connected Apps):** Link permitted inbound/outbound messages from connected messaging/CRM apps (e.g., Gmail, Slack, HubSpot) and confirmed B.04 `action_approvals` (such as an approved Gmail email sent to `sarah@northstar.io`). Live permission enforcement checks that the app is connected and enabled (and respects per-bot app access when bots query CRM); disconnected or unpermitted apps explain what to connect instead of leaking messages. Exact `(app_id, external_message_id, contact_id)` deduplication prevents duplicate message entries.
   - **Library Files (B.09 / B.10):** Link any Library file (recording its current version badge e.g. `v2` and title snapshot) to a specific Contact or Company. Clicking a linked file jumps straight into **Library** at that exact document. When bots read CRM history via built-in MCP read tools, any linked file the bot is not permitted to access under **B.10** ACLs is filtered/redacted so CRM can never bypass Library permissions.
   - **Conversations (Bot Threads & Channels):** Link any bot chat thread or `#channel` directly to the exact Contact or Company. Clicking a linked conversation jumps straight to that exact bot thread or `#channel` (preserving unsent drafts and restoring focus cleanly on `Escape`, or showing a calm notice if the thread/bot was archived while keeping the CRM record intact).
4. **Smart Duplicate Detection, Prevention & Non-Destructive Merge**
   - Live duplicate detection before saving a Company (normalized domain e.g. `https://www.northstar.io/` → `northstar.io`, or normalized company name) or Contact (normalized email `SARAH@northstar.io` → `sarah@northstar.io`, normalized phone digits, or same full name in the same company).
   - Exact email duplicates prevent silent duplicate contacts and present clear choices: **Open existing**, **Merge into existing**, or cancel; soft matches (same name/different email or similar company name) surface an inline warning with **Open existing**, **Merge**, or **Create anyway**.
   - **Non-destructive merge** atomically moves all notes, permitted messages, linked files, linked conversations (and contacts when merging companies) onto the surviving record inside a single SQLite transaction, deduplicating overlapping links and filling blank fields without losing any history.

---

## 2. Architecture, Permissions & Schema Migration 16 → 17

1. **SQLite Migration 16 → 17 (Additive, Reversible, Zero Startup Joins)**
   - Adds three clean tables ready for B.13–B.15:
     - `crm_companies`: `id`, `name`, `normalized_name`, `domain`, `normalized_domain`, `industry`, `website`, `phone`, `location`, `summary`, `owner_minion_id` (`ON DELETE SET NULL`), `archived`, `created_at`, `updated_at`.
     - `crm_contacts`: `id`, `company_id` (`REFERENCES crm_companies(id) ON DELETE SET NULL`), `full_name`, `normalized_name`, `job_title`, `email`, `normalized_email`, `phone`, `normalized_phone`, `preferred_channel`, `consent_status` (`'unknown' | 'opted_in' | 'opted_out'`), `notes_summary`, `owner_minion_id` (`ON DELETE SET NULL`), `archived`, `created_at`, `updated_at`.
     - `crm_activities`: `id`, `company_id`, `contact_id`, `kind` (`'note' | 'call' | 'meeting' | 'message' | 'file' | 'conversation'`), `direction`, `title`, `body`, `author_kind`, `author_name`, `minion_id`, `app_id`, `app_slug`, `app_name_snapshot`, `external_message_id`, `external_thread_ref`, `sender_ref`, `recipient_ref`, `library_item_id`, `library_version_number`, `library_title_snapshot`, `thread_id`, `channel_id`, `message_id`, `conversation_title_snapshot`, `permission_checked_at`, `occurred_at`, `created_at`, `updated_at`.
   - Adds targeted indexes for fast paginated lookup, duplicate checks, timeline sorting, and external-message deduplication (`idx_crm_companies_norm_domain`, `idx_crm_companies_norm_name`, `idx_crm_companies_updated`, `idx_crm_contacts_company`, `idx_crm_contacts_norm_email`, `idx_crm_contacts_norm_phone`, `idx_crm_contacts_norm_name`, `idx_crm_contacts_updated`, `idx_crm_activities_contact_time`, `idx_crm_activities_company_time`, unique partial `idx_crm_activities_external_dedup`, `idx_crm_activities_library_item`, `idx_crm_activities_thread`).
   - Preserves 100% of Migrations 1–16 and all existing bot/workspace files untouched.
2. **Backend Module (`src-tauri/src/crm.rs`) & Tauri IPC Commands (`src-tauri/src/lib.rs`)**
   - Paginated CRUD & duplicate checks: `list_crm_companies`, `get_crm_company_detail`, `save_crm_company`, `archive_crm_company`, `merge_crm_companies`, `list_crm_contacts`, `get_crm_contact_detail`, `save_crm_contact`, `archive_crm_contact`, `merge_crm_contacts`, `check_crm_duplicates`.
   - Activity & linking commands: `list_crm_activities`, `add_crm_note`, `link_crm_file`, `link_crm_conversation`, `list_linkable_permitted_messages` (pulls from connected B.04 messaging apps + confirmed B.04 `action_approvals` matching contact email/app status), `link_crm_permitted_message`, `delete_crm_activity`.
   - **Live Permission Enforcement for Bots (`mcp_gateway.rs`):** Read-only built-in MCP CRM tools (`crm_search_contacts`, `crm_get_contact_history`) check B.04 per-bot app access before surfacing app-sourced messages and check B.10 `can_minion_access_item` before surfacing linked Library files (never exposing restricted files or disabled-app messages).
3. **Browser Preview Parity (`src/lib/browserCrm.ts`, `src/lib/crmApi.ts`, `src/stores/crmStore.ts`)**
   - Full localStorage-backed browser preview parity so offline Vitest and Chromium Playwright walkthroughs test every CRM workflow identically across reloads without touching host data.

---

## 3. Scope, Exclusions & Governance Constraints

- **In B.12:**
  - CRM primary rail workspace (Contacts & Companies directories, profiles, unified timeline, search & filters, keyboard navigation, light & dark at `1100 × 720`, `760 × 520`, and `880 × 576`).
  - SQLite Migration 16 → 17 (`crm_companies`, `crm_contacts`, `crm_activities` + indexes + rollback).
  - Creating/editing companies & multiple contacts, linking notes, permitted B.04 messages, B.09/B.10 Library files, and Team conversations to the exact person, duplicate detection & non-destructive merge, and verified history persistence across restarts.
  - Strict B.04 Connected App permission checks and B.10 Library ACL enforcement when bots inspect CRM history.
  - Zero CRM JS loaded at Team startup; zero new npm or Rust dependencies.
- **Explicitly Outside B.12 (Deferred):**
  - Leads, Deals, Kanban pipeline board, stage probabilities, deal values, and bot sales ownership (**B.13**).
  - Automated customer follow-ups, draft approval invalidation, and one-time Calendar reminders (**B.14**).
  - AI research, lead scoring, forecasts, and sales reports (**B.15**).
  - Multi-computer CRM synchronization (**B.16–B.19**).
  - Merge to `main`, version bump, or release publication.

---

## 4. Verification Plan (Before Stopping at the B.12 Owner Checkpoint)

1. **Native Rust Tests (`cargo clippy --all-targets -D warnings`, `cargo test --locked`, 3-TZ):**
   - Migration `16 → 17` + rollback test.
   - Company + two contacts isolation (Sarah's vs Marcus's notes, permitted messages, Library files, conversations stay attached to the exact person while Company rolls up attributed entries).
   - Duplicate detection (normalized email/phone/domain/name), exact-email duplicate guard, external message dedup, and non-destructive merge preserving all history atomically.
   - Permission enforcement: disabled/revoked Connected App messages blocked; B.10 restricted Library files filtered out when unpermitted bots read CRM history via MCP.
2. **Frontend Vitest (`src/B12Crm.test.tsx` + full 35-file suite `--maxWorkers=2`):**
   - Full Owner Checkpoint walkthrough: create a company with two contacts, link a note, a permitted message, a Library file, and a bot conversation to each person cleanly, verify cross-jumps to Library and Chat preserve drafts and return cleanly, test duplicate detection & merge, and verify complete history survives reload.
3. **Offline Chromium Playwright (`docs/buckets/v2-b12/verify.mjs` + `--no-provider` + regressions `v2-b05..v2-b11`):**
   - Verify light & dark × `1100 × 720` & `760 × 520` + `880 × 576` (125% zoom), reduced motion, WCAG contrast, zero horizontal overflow, 8-item primary rail vertical fit at `760 × 520` & `880 × 576`, zero startup CRM JS proof, and interactive review gallery (`docs/buckets/v2-b12/index.html`).
4. **Real Packaged Windows Build, 3-Binary Upgrade/Rollback & 50-Bot Performance:**
   - Native Windows `npm run tauri build` (`mbots.exe` + NSIS installer `< 100 MB`).
   - Real 3-binary `docs/buckets/v2-b12/upgrade.py` (`16 → 17 → restored 16` against archived `mbots-b11.exe` and `8 → 17 → restored 8` against real B7 `mbots-b7.exe`).
   - Executable-isolated 50-bot Windows performance (`mbots-b11.exe` vs B.12 empty & populated CRM with 100 companies / 250 contacts / 600 activities, paired 10-pair cold start, 8 s & 24 s working set RAM, warm bot switching, and scrubbed `scripts/perf/run.mjs`).
5. **Independent Review Governance:** Independent GPT-6.3 Astra review remains deferred per explicit owner authorization while the ChatGPT subscription is paused (no substitute reviewer model used; full adversarial self-audit documented in `V2-B12-CHECKPOINT.md`).
