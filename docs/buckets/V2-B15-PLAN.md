# Bucket B.15 Plan — AI Research, Lead Scoring, Forecasts and Sales Reports

- **Status:** Proposed — awaiting explicit product owner approval before branching `b-v2-15-crm-reports` or editing application code.
- **Base Branch / Commit:** `b-v2-14-follow-ups` (`87d09de`, B.14 approved 21 December 2026)
- **Archived Reference Binaries (Windows 11):**
  - B.14 (schema 19): `mbots-b14.exe` (`9,964,032` bytes, SHA-256 `897ecfd7f53fd28e8f3021cc632b679bceb4d39f0ef3e20b3dea88ac629de53e`)
  - B7 (schema 8, commit `9655da97`): `mbots-b7.exe` (SHA-256 `bb2331670d67f6136fef8569b1bf5f247ee21f133663d89e980b76822de28bde`)
- **Governance Note:** Operating independently as Gemini 4 Neon while the owner's ChatGPT subscription is paused (independent GPT-6.3 Astra review remains explicitly marked deferred; no substitute reviewer used). Zero new npm or Rust dependencies; zero modifications to protected files.

---

## 1. Goal & Owner Checkpoint

**Owner checkpoint (verbatim from `docs/SECTION-B.md`):**
> *"Inspect sources, correct an input and override a suggested score. Trace stage totals, weighted pipeline and won revenue to the underlying deals."*

**Engineering principles (verbatim from `docs/SECTION-B.md`):**
> *"Keep suggested scores explainable and separate from manually set stage probabilities. Sum deal value times stage probability per currency and expected close period. Show actual wins separately."*

---

## 2. Scope & Architecture

### A. Additive SQLite Schema Migration 19 → 20 (`src-tauri/src/db.rs`)
- Bump `LATEST_SCHEMA_VERSION = 20`, keeping Migrations 1–19 and workspace files 100% untouched (cleanly reversible to schema 19 and schema 8).
- Add three tables + 6 targeted indexes (`65` total verified schema indexes):
  1. **`crm_research_notes`** — Source-backed research facts linked to a deal, company, or contact:
     - Columns: `id`, `deal_id`, `company_id`, `contact_id`, `category` (`company_profile | budget_signal | stakeholder | timeline | risk | competitor | custom`), `fact_title`, `fact_summary`, `confidence` (`high | medium | low`), `source_kind` (`crm_activity | library_file | conversation | connected_app | web_url | owner_input`), `source_label`, `source_ref`, `source_version_number`, `author_kind` (`bot | owner`), `author_name`, `minion_id`, `verified_by_owner`, `created_at`, `updated_at`.
  2. **`crm_lead_scores`** — Explainable suggested scores **strictly separate** from `crm_deals.manual_probability` and `crm_stages.default_probability`:
     - Columns: `deal_id` (PK FK `crm_deals`), `suggested_score` (`0..=100`), `score_band` (`high | medium | low`), `factors_json` (5 transparent point-by-point factors with evidence and source links), `owner_override_score` (`NULL | 0..=100`), `owner_override_reason`, `owner_override_at`, `computed_at`, `updated_at`.
  3. **`crm_score_audit_events`** — Append-only provenance log of research additions, input corrections, score recalculations, overrides, and override clears.
- Reparent `crm_research_notes` cleanly during contact/company merges (`crm.rs`) and snapshot/preserve authorship if an assigned bot is let go.

### B. Source-Backed Research, Explainable Lead Scoring & Forecast Engine (`src-tauri/src/crm_reports.rs`, `src-tauri/src/lib.rs`, `src-tauri/src/mcp_gateway.rs`)
1. **Inspectable Research Sources & Input Correction:**
   - Synthesize structured, source-cited research inputs locally from the deal's real CRM timeline, linked Company/Contact profile, permitted B.10 Library documents (enforcing live `can_minion_access_item` ACLs), and B.14 follow-up activity — working 100% offline even with zero AI providers — plus allow adding or editing cited facts (`save_crm_research_note`, `delete_crm_research_note`, `refresh_crm_deal_research`).
   - Every fact carries its exact clickable source (`Library · <Title> vN`, `CRM Call/Note`, `Chat thread`, `Owner input`, or validated `https://` URL).
   - **Correcting an input** updates the stored fact, marks it `Verified by owner`, logs a `research_corrected` audit event, and immediately recalculates `suggested_score` and its factor breakdown without silently erasing any existing owner override.
2. **Explainable Lead Scoring (Separate from Stage Probability):**
   - Deterministic 5-factor 0–100 score:
     1. **Buyer & Consent Readiness (0–20 pts)** — primary contact, valid email, opt-in status (`opted_out` forces 0 pts with warning).
     2. **Verified Research & Signals (0–25 pts)** — budget, stakeholder, timeline, and company signals weighted by confidence & owner verification, minus explicit `risk` deductions so correcting or resolving a risk visibly moves the score.
     3. **Communication & Evidence Depth (0–20 pts)** — notes/calls/meetings, permitted messages, linked Library files, linked conversations.
     4. **Follow-Up Momentum (0–15 pts)** — active/delivered B.14 follow-ups vs no scheduled follow-up.
     5. **Execution & Close Readiness (0–20 pts)** — value, valid upcoming close date (overdue penalty), active bot owner, defined next step.
   - **Owner Override (`set_crm_deal_score_override`):** Set or clear an explicit `0..=100` score override with rationale while always displaying both **Effective Lead Score** and **Suggested Score** distinctly from **Stage Probability**.
3. **Multi-Currency Forecasts & Traceable Sales Reports (`get_crm_sales_report`):**
   - **Strict Per-Currency Separation:** Never sums different currencies together; computes separate totals per currency (`USD`, `EUR`, `GBP`, etc.) in integer minor units.
   - **Exact Weighted Pipeline Math:** Uses strictly `amount_minor × effective_stage_probability / 100` (where `effective_stage_probability = COALESCE(manual_probability, stage.default_probability)` — never lead score!) rounded deterministically in Rust and TypeScript alike.
   - **Breakdowns & Actual Wins Separation:**
     - **Stage Totals** (open stages only: deal count, gross total, weighted total, underlying `deal_ids`).
     - **Expected Close Period Forecast** (Monthly `YYYY-MM` or Quarterly `YYYY-Q#`, plus explicit `Unscheduled` bucket for deals without a close date).
     - **Actual Won Revenue** (strictly separate section for `outcome = 'won'` deals by currency and close period, plus `Lost` summary and honest `win_rate_percent` when `won + lost > 0`).
     - **Team Performance by Bot** (per-bot open gross/weighted pipeline and actual won revenue, preserving archived bots).
   - **100% Deal-Level Traceability:** Every Stage row, Close Period row, Won Revenue row, and Bot row carries its exact underlying `deal_ids` and deal breakdown rows (`amount × stage_prob = weighted`) so clicking any total traces straight to the contributing deals and opens the Deal Inspector in one click.
   - **Save Report to Library & Permission-Safe MCP:** One-click export of a formatted Markdown sales report to Library (B.09/B.10); add read-only MCP tools `crm_get_deal_research_and_score` and `crm_get_sales_report` enforcing live B.10 Library ACL redaction.

### C. Strictly Lazy Nothing OS UI (`src/components/CrmReportsSection.tsx`, `src/components/CrmDealsSection.tsx`, `src/components/CrmView.tsx`, `src/stores/crmStore.ts`, `src/lib/crmApi.ts`, `src/lib/browserCrm.ts`)
- Add **Reports** tab inside the strictly lazy `CrmView` chunk (`Deals · Follow-ups · Reports · Contacts · Companies`, keeping initial tab `Contacts` for 100% B.12 compatibility and **0 bytes added to initial 50-bot Team startup**).
- Inside **Deal Inspector**, add an explainable **Research & Lead Score** card showing:
  - Separate **Lead Score** (`Suggested` vs `Owner override`) clearly distinct from **Stage Probability** (`Default` vs `Manual`).
  - Expandable 5-factor score breakdown with evidence text, inline **Override score** / **Clear override** controls, and **Audit log**.
  - **Research & Sources** list with **Refresh from CRM & Library**, **Add input**, inline **Correct input** editor, and one-click **Inspect source** deep links (Library item, CRM activity, Chat thread).
- Inside **Reports** tab, render per-currency KPI summary cards (**Open Pipeline**, **Weighted Forecast**, **Actual Won Revenue** separated, **Win Rate**), **Monthly / Quarterly** toggle, bot & currency filters, clickable **Stage Totals**, **Expected Close Period Forecast**, **Actual Won Revenue**, and **Bot Breakdown** tables with pure CSS monochrome bars (zero chart libraries), an inline **Trace Underlying Deals** drill-down showing exact per-deal arithmetic (`$36,500 × 65% = $23,725`), and **Save report to Library**.

---

## 3. Explicit Exclusions (Deferred)
- Multi-computer LAN pairing, remote bot runs, Tailscale/Cloudflare connections, and workload distribution (**B.16–B.19**).
- Unprompted external web scraping or auto-sending outreach.
- Any new npm or Rust dependencies, merge to `main`, version bump, or public release.

---

## 4. Verification Plan
1. **Native Rust (`cargo clippy --locked --all-targets -- -D warnings`, `cargo test --locked`, 3-TZ check):**
   - Migration `19 → 20` preserving all 35 prior tables and adding 3 tables + 6 indexes (`65` total).
   - Research CRUD, source citation, input correction recalculating `suggested_score`, score override/clear keeping `manual_probability` untouched, exact multi-currency stage/period/won traceability invariants, and B.10 Library ACL redaction in MCP.
2. **Frontend & Offline Chromium Playwright:**
   - `npm run lint` (`0`), `npm run typecheck` (`0`), `npm run build` (`0` warnings), full **38-file Vitest** suite including `src/B15Reports.test.tsx`.
   - `docs/buckets/v2-b15/verify.mjs` (`--capture` & `--no-provider --capture`, 5 scenes × dark/light × `1100×720`/`760×520` + `880×576` zoom + reduced motion + WCAG contrast + zero overflow + zero jargon + zero startup CRM JS), plus zero regressions across `v2-b05` through `v2-b14`.
3. **Real Windows 11 Packaged Verification:**
   - `npm run tauri build` (`M Bots_0.1.0_x64-setup.exe < 100 MB`), archive `mbots-b15.exe`.
   - Real 3-binary upgrade & rollback (`docs/buckets/v2-b15/upgrade.py`): `19 → 20 → 19` (`mbots-b14.exe` → B.15 → `mbots-b14.exe`) and `8 → 20 → 8` (`mbots-b7.exe` → B.15 → `mbots-b7.exe`).
   - Executable-isolated Windows 50-bot performance benchmarks (`scripts/perf/run.mjs --skip-build` + `b15-win-perf.mjs` comparing `mbots-b14.exe` vs B.15 empty vs B.15 populated with research notes, lead scores, multi-currency deals, and follow-ups + warm switching).
