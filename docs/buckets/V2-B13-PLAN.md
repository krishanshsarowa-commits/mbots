# M Bots 2.0 · Bucket B.13 Plan — Leads, Deals, Stages and Bot Ownership

**Proposal for owner review · 21 December 2026**
- **Reference:** [SECTION-B.md](../SECTION-B.md) · [V2-B12-CHECKPOINT.md](V2-B12-CHECKPOINT.md)
- **Base branch / commit:** `b-v2-12-crm-contacts` (`f2f5feb`, schema 17, archived Windows reference `mbots-b12.exe` SHA-256 `3403a2b92d4354c14f473d953e1513448136a8afe152971d933646c20d6a53a8`)
- **Planned implementation branch (after approval):** `b-v2-13-crm-deals`
- **Owner checkpoint (verbatim from `SECTION-B.md`):**
  > *"Assign Sales, move a deal across a Kanban board or via keyboard, change its value and close date, and recover the same state in list view."*
- **Engineering principles (verbatim from `SECTION-B.md`):**
  > *"Keep one schedule and one customer history. … Keep suggested scores explainable and separate from manually set stage probabilities. Sum deal value times stage probability per currency and expected close period. Show actual wins separately."*
  > *"Keep startup local. … Keep new screens lazy-loaded. … Page large results."*
  > *"Keep files and customer records under owner control. … Check permissions when searching, previewing, answering and transferring."*

---

## 1. Owner Experience & What You Will See

1. **Unified Pipeline inside the Strictly-Lazy CRM Workspace**
   - Extend the existing lazy-loaded **CRM** workspace (`CrmView`) with a top tab switcher: **`Deals` · `Contacts` · `Companies`**, keeping **zero CRM JS loaded on initial 50-bot Team startup**.
   - Inside **Deals**, provide a persisted **`Board | List`** view switch (`settings.crm_deals_view_mode`, defaulting to `board`), unified search (title, company, contact, next step, summary), combinable filters (**Assigned Bot** including *All*, *Unassigned*, or any bot such as *Sales*, **Stage**, **Status** `All / Open / Won / Lost`, **Currency**, and **Company**), **`+ New deal`**, and **`Manage stages`**.
   - Both **Kanban Board** and **List view** render directly from the same Zustand + SQLite pipeline state (`crm_stages` & `crm_deals`), so moving a deal, assigning a bot, or editing value/close date immediately reflects across Board, List, Contact/Company profiles, and full app restarts.
2. **Kanban Board with Mouse Drag-and-Drop AND Full Keyboard Movement**
   - Columns render in `sort_order` from `crm_stages`: default seeded pipeline stages **`Lead`** (`10%`), **`Qualified`** (`25%`), **`Proposal`** (`50%`), **`Negotiation`** (`75%`), **`Won`** (`100%`, closed/won), and **`Lost`** (`0%`, closed/lost).
   - Each column header shows stage name, deal count, and **per-currency gross stage totals** (keeping currencies strictly separate, e.g., `$24,000` · `€8,500`, never adding mismatched currencies; keeping actual **Won** totals visibly separate from open pipeline totals, while leaving weighted forecasts and AI scoring for B.15).
   - Each deal card displays: title, linked company & primary contact, formatted value + currency, expected close date (flagging overdue open close dates with both text and symbol), **assigned bot owner badge** (showing the bot's B.03 pixel face, name, and role — e.g., *Bramble · Sales* — or preserved archived snapshot if let go, or *Unassigned*), and quick stage-move controls.
   - **Zero-dependency drag-and-drop + full keyboard control:**
     - Native HTML5 drag-and-drop across columns (and within-column reordering) with a crisp Nothing OS drop-target outline.
     - Complete keyboard operation on every focused deal card: `Alt+ArrowLeft` / `Alt+ArrowRight` (or `[` / `]`) moves the deal to the previous/next stage immediately with a live `aria-live="polite"` status announcement; explicit keyboard-focusable **Move left** / **Move right** controls and a **Stage** selector inside the Deal Inspector allow mouse-free stage changes without memorizing shortcuts; `Enter` / `Space` opens the Deal Inspector.
   - The Kanban board scrolls horizontally inside its own panel while keeping **zero document-level horizontal overflow** at `1100 × 720`, `760 × 520`, and `880 × 576` (125% zoom).
3. **Synchronized List View & Deal Inspector**
   - **List view** presents the exact same filtered deals with sortable columns (Deal & Company/Contact, Stage with inline stage selector, Value & Currency, Expected Close Date, Assigned Bot, Manual Probability `%`, Last Activity, Next Step) and paginated `Load more`.
   - Clicking any deal opens the **Deal Inspector** (split pane on wide screens, focus-managed overlay drawer with `Escape` restoration on compact screens):
     - Edit **Title**, **Stage**, **Assigned Bot** (assign *Sales* or any active bot, unassign, or jump directly to **Open chat with <Bot>** preserving unsent drafts), **Deal Value** (integer minor units to prevent floating-point drift) & **Currency** (`USD`, `EUR`, `GBP`, `CAD`, `AUD`, `INR`, `JPY`), **Expected Close Date** (`YYYY-MM-DD`), **Manual Stage Probability** (inherits stage default or accepts an explicit manual `0–100%` override, kept strictly separate from future B.15 AI scores), **Close Reason** (when Won or Lost), **Next Step**, and linked **Company** / **Primary Contact** (clickable jumps to their profiles).
     - **Unified Deal Timeline:** Reuses `crm_activities` via additive `deal_id`. Every stage transition logs a concise `stage_change` entry (`Moved from Lead to Proposal`), and owners can attach **Notes / Calls / Meetings**, **Permitted B.04 Messages**, **B.09/B.10 Library Files**, and **Team Conversations** right from the deal (rolling up onto the linked contact & company timeline cleanly).
   - **Contact & Company Profile Integration:** B.12 Contact and Company detail panes display a **Linked Deals** summary (stage, value, close date, assigned bot) with `+ New deal` pre-filled for that contact/company and one-click jump into the deal.
   - **Stage Management (`Manage stages`):** Add custom open stages, rename stages, reorder stages, or adjust default stage probabilities while enforcing invariants (at least one `open`, one `won`, and one `lost` stage always remain; deleting a stage with deals requires selecting a replacement stage atomically).

---

## 2. Architecture, Permissions & Schema Migration 17 → 18

1. **SQLite Migration 17 → 18 (Additive, Reversible, Zero Startup Joins)**
   - Bump `LATEST_SCHEMA_VERSION = 18` in `src-tauri/src/db.rs`.
   - Add **`crm_stages`**:
     - `id`, `name`, `normalized_name`, `sort_order`, `default_probability` (`0..=100`), `outcome` (`'open' | 'won' | 'lost'`), `is_default`, `created_at`, `updated_at`.
     - Idempotently seeds the 6 default stages (`Lead` 10%, `Qualified` 25%, `Proposal` 50%, `Negotiation` 75%, `Won` 100%, `Lost` 0%) during Migration 18.
   - Add **`crm_deals`**:
     - `id`, `title`, `normalized_title`, `company_id` (`REFERENCES crm_companies(id) ON DELETE SET NULL`), `primary_contact_id` (`REFERENCES crm_contacts(id) ON DELETE SET NULL`), `stage_id` (`NOT NULL REFERENCES crm_stages(id)`), `stage_position`, `amount_minor` (`INTEGER NOT NULL DEFAULT 0`), `currency` (`TEXT NOT NULL DEFAULT 'USD'`), `manual_probability` (`INTEGER`, nullable `0..=100`, strictly distinct from B.15 AI scores), `expected_close_date` (`TEXT`, `YYYY-MM-DD`), `closed_at` (`INTEGER`, set automatically on entering `won`/`lost`, cleared on reopening to `open`), `close_reason`, `owner_minion_id` (`REFERENCES minions(id) ON DELETE SET NULL`), `owner_minion_name_snapshot`, `owner_minion_role_snapshot`, `next_step`, `summary`, `archived`, `created_at`, `updated_at`.
   - Extend **`crm_activities`** additively (zero table rebuild):
     - `ALTER TABLE crm_activities ADD COLUMN deal_id TEXT REFERENCES crm_deals(id) ON DELETE SET NULL;`
   - Add 7 targeted indexes (`52` total verified schema indexes: `45` prior + `7` new):
     - `idx_crm_stages_order`, `idx_crm_deals_stage_pos`, `idx_crm_deals_owner`, `idx_crm_deals_company`, `idx_crm_deals_contact`, `idx_crm_deals_close_date`, `idx_crm_activities_deal_time`.
   - **Data Integrity Hooks:**
     - `merge_crm_companies` and `merge_crm_contacts` atomically reparent `crm_deals.company_id` / `crm_deals.primary_contact_id` onto the surviving record so merging never orphans deals.
     - `delete_minion_and_archive_library` snapshots `owner_minion_name_snapshot` and `owner_minion_role_snapshot` on owned deals before deleting the minion row (`ON DELETE SET NULL`), preserving historical bot ownership cleanly when a bot is let go.
   - Preserves 100% of Migrations 1–17 and all existing bot/workspace files untouched.
2. **Backend Module (`src-tauri/src/crm.rs`), Tauri IPC (`src-tauri/src/lib.rs`) & Read-Only MCP Tools (`src-tauri/src/mcp_gateway.rs`)**
   - Stage & Deal IPC commands: `list_crm_stages`, `save_crm_stage`, `reorder_crm_stages`, `delete_crm_stage`, `list_crm_deals`, `get_crm_deal_detail`, `save_crm_deal`, `move_crm_deal_stage`, `archive_crm_deal`.
   - Extend `add_crm_note`, `link_crm_file`, `link_crm_conversation`, `link_crm_permitted_message`, and `list_crm_activities` with optional `deal_id`.
   - Add read-only built-in MCP CRM tools **`crm_list_deals`** and **`crm_get_deal`** enforcing the exact same live B.04 per-bot Connected App access and live B.10 `can_minion_access_item` Library ACL filtering on deal activities so bots reading deals can never bypass Library or Connected App permissions.
3. **Browser Preview Parity (`src/lib/browserCrm.ts`, `src/lib/crmApi.ts`, `src/stores/crmStore.ts`)**
   - Full `localStorage`-backed parity for stages, deals, drag/keyboard stage moves, bot ownership, list/board persistence, and deal-linked activities so Vitest and offline Chromium Playwright verify full restart persistence identically to Tauri.

---

## 3. Scope, Exclusions & Governance Constraints

- **In B.13:**
  - Deals pipeline inside lazy `CrmView` (Kanban Board + synchronized List view + persisted `crm_deals_view_mode`, search/filters, Deal Inspector, stage manager, and Linked Deals on Contact & Company views).
  - SQLite Migration 17 → 18 (`crm_stages`, `crm_deals`, `crm_activities.deal_id`, 7 indexes, merge reparenting, archived-bot owner snapshots, and reversible rollback).
  - Mouse drag-and-drop AND full keyboard Kanban movement (`Alt+ArrowLeft/Right`, `[` / `]`, accessible Move Left/Right controls, and inline Stage selector), changing value/currency/close date/manual probability, assigning active bots (e.g., *Sales*), and recovering identical state in List view and after restart.
  - Permission-safe read-only MCP deal tools (`crm_list_deals`, `crm_get_deal`) honoring live B.04 and B.10 ACLs.
  - Zero CRM JS loaded at Team startup; zero new npm or Rust dependencies.
- **Explicitly Outside B.13 (Deferred):**
  - Automated customer follow-ups, draft approval invalidation on edit, test inbox delivery, and one-time Calendar reminders (**B.14**).
  - AI lead research, explainable lead scoring, weighted pipeline forecasts, and sales reports (**B.15**).
  - Multi-computer sync and remote execution (**B.16–B.19**).
  - Merge to `main`, version bump, or release publication.

---

## 4. Verification Plan (Before Stopping at the B.13 Owner Checkpoint)

1. **Native Rust Tests (`cargo clippy --all-targets -D warnings`, `cargo test --locked`, 3-TZ):**
   - Migration `17 → 18` + rollback test preserving all 30 v17 tables and verifying all 52 indexes + seeded default stages.
   - End-to-end deal lifecycle: create company/contact/deal, assign Sales bot, move across stages (verifying `stage_change` history & `closed_at` on Won/Lost and clearing on reopen), update value/currency/close date/manual probability, reparent deals on company/contact merge, preserve owner snapshot when Sales bot is let go, and enforce live B.04/B.10 permissions on `crm_list_deals` & `crm_get_deal`.
2. **Frontend Vitest (`src/B13Deals.test.tsx` + full 36-file suite `--maxWorkers=2`):**
   - Full Owner Checkpoint walkthrough: create a deal for Northstar Robotics, assign Sales bot, move the deal across Kanban stages via keyboard (`Alt+ArrowRight` / Move right), change its value and expected close date, switch to **List view** and reload to verify exact state recovery (stage, value, close date, Sales bot owner, and stage history).
3. **Offline Chromium Playwright (`docs/buckets/v2-b13/verify.mjs` + `--no-provider` + regressions `v2-b05..v2-b12`):**
   - Verify light & dark × `1100 × 720` & `760 × 520` + `880 × 576` (125% zoom), reduced motion, WCAG contrast, zero document horizontal overflow, keyboard Kanban stage movement, Board ↔ List exact state parity across reload, zero startup CRM JS proof, and interactive review gallery (`docs/buckets/v2-b13/index.html`).
4. **Real Packaged Windows Build, 3-Binary Upgrade/Rollback & 50-Bot Performance:**
   - Native Windows `npm run tauri build` (`mbots.exe` + NSIS installer `< 100 MB`).
   - Real 3-binary `docs/buckets/v2-b13/upgrade.py` (`17 → 18 → restored 17` against archived `mbots-b12.exe` and `8 → 18 → restored 8` against real B7 `mbots-b7.exe`).
   - Executable-isolated 50-bot Windows performance (`mbots-b12.exe` vs B.13 empty & populated 150-deal pipeline alongside 950-row CRM, paired 10-pair cold start, 8 s & 24 s working set RAM, warm bot switching, and scrubbed `scripts/perf/run.mjs`).
5. **Independent Review Governance:** Independent GPT-6.3 Astra review remains deferred per explicit owner authorization while the ChatGPT subscription is paused (no substitute reviewer model used; full adversarial self-audit documented in `V2-B13-CHECKPOINT.md`).
