# B1 Builder Brief: Minions & roles

You are the **Builder** for M Bots. The Orchestrator (another agent) reviews everything you do and re-runs every check, so report honestly: say what you did NOT finish or could not verify.

## Context
M Bots is a fast, lightweight Tauri desktop app (Windows + Linux) in which small businesses "hire" a team of AI minions with business roles. B0 (Foundation) is merged into `main`: Tauri 2 + React 18 + TS strict + Vite + Tailwind + Zustand, SQLite via `rusqlite`, design system in `src/ui/`, 12 pixel minions in `src/minions/`, perf harness in `scripts/perf/`, CI in `.github/workflows/ci.yml`.

Read these **before you start**:
- `/home/kris/mbots/docs/CHARTER.md` (approved goal and decisions)
- `/home/kris/mbots/docs/buckets/B1-PLAN.md` (this bucket's approved plan, including decisions B1-1 to B1-5)
- `/home/kris/mbots/docs/buckets/B0-RESULTS.md` and `B0-CHECKPOINT.md` (what exists; the RAM budget is now PSS on Linux)

This brief adds technical detail to the plan. If they conflict, the plan wins. Stop and report rather than change an approved decision.

## Hard rules
- Work **only** inside `/home/kris/mbots`. Never read, copy or modify anything under `/home/kris/universalki*` or `/home/kris/universalki-local-improvements`.
- Branch **`b1-minions`** from the current `main`. Small, logical commits. Push the branch to `origin` when done. **Do not merge or push to `main`.**
- **Never run `sudo`.** If something system-level is missing, stop and report.
- Toolchain: `source ~/.cargo/env` first. Node v24 + npm on PATH. Use **npm**. 8 GB RAM / 4 cores: use `CARGO_BUILD_JOBS=2` for release builds.
- No new UI libraries. New Rust crates only if clearly needed (name them in your report). No secrets.
- **Tests and the perf harness must never touch the real `~/MBots` or the real app data dir** (see overrides below).

## What to build

### 1. Storage (Rust, `src-tauri/src/db.rs` + new modules)
- **Migration 2** (`PRAGMA user_version = 2`, keep migration 1 unchanged):
  - `roles(id TEXT PRIMARY KEY, name TEXT NOT NULL, purpose TEXT NOT NULL, instructions TEXT NOT NULL, tone TEXT NOT NULL, builtin INTEGER NOT NULL, sort INTEGER NOT NULL, created_at INTEGER NOT NULL, updated_at INTEGER NOT NULL)`
  - `minions(id TEXT PRIMARY KEY, name TEXT NOT NULL, role_id TEXT NOT NULL REFERENCES roles(id), character_id TEXT NOT NULL, palette_id TEXT NOT NULL, folder TEXT NOT NULL UNIQUE, pinned_at INTEGER, created_at INTEGER NOT NULL, updated_at INTEGER NOT NULL)`
  - Seed the **8 built-in roles** with stable ids: `ceo`, `cfo`, `sales`, `marketing`, `hr`, `support`, `ops`, `analyst` (names: CEO, CFO, Sales Executive, Marketing Lead, HR Manager, Customer Support, Operations Manager, Data Analyst). Each gets a one-line purpose and a **good, practical starter instruction template** in plain business English: responsibilities, tone, what to always escalate to the owner (spending money, contacting customers, legal/HR decisions), and a reminder to keep `MEMORY.md` up to date. Keep the default templates in one Rust source file so "Reset to default" can restore them.
  - Use the existing `RoleBadge` tones (`neutral`, `accent`, `emerald`, `amber`, `rose`); you may add a few more tones if needed to tell 8 roles apart.
- Ids: random, URL-safe (e.g. 16 hex chars). Timestamps: Unix ms.

### 2. Workspace folders (Rust)
- Root: `~/MBots/` (already created in B0). Override with env **`MBOTS_MINIONS_ROOT`**; app data dir override with env **`MBOTS_DATA_DIR`**. Use both in tests and the perf harness.
- On hire, create `<root>/<folder>/` where `folder` is a slug of the name (lowercase ASCII, `a-z0-9-`, max 40 chars, de-duplicated with `-2`, `-3`…). It is set once and **never changes on rename** (B1-4).
- Files:
  - `AGENTS.md`: the minion's instructions. **This file is the source of truth for instructions** (B1-2). At hire it is generated from the role template, starting with a short header (`# <Name>`, role name, purpose) then the instructions.
  - `MEMORY.md`: starter with headings (e.g. `## About the business`, `## Ongoing work`, `## Things to remember`).
  - `minion.json`: name, role id + role name, character, palette, created_at. This makes a let-go folder self-describing and restorable later.
- Writes are **atomic** (write temp file in the same dir, then rename).
- **Path safety:** every filesystem operation is done in Rust from the minion's id; the frontend never sends paths. Reject any resolved path outside the root.
- Reading instructions reads `AGENTS.md` from disk (so edits made outside the app show up). Saving instructions rewrites `AGENTS.md`. If the file is missing, recreate it from the role template and say so in the UI via a toast.
- **Let go** (B1-3): delete the DB row and move the folder to `<root>/.let-go/<folder>-<YYYYMMDD-HHMMSS>/`. Never hard-delete.

### 3. Tauri commands (typed, all errors as readable strings)
`list_roles`, `create_role`, `update_role`, `reset_role` (built-ins only), `delete_role` (custom only, refused if any minion uses it), `list_minions`, `create_minion`, `update_minion` (name, role, character, palette), `get_minion_instructions`, `set_minion_instructions`, `set_minion_pinned`, `let_go_minion`, `open_minion_folder`.
- `set_minion_pinned`: max **3 pinned** (B1-5). A 4th returns a clear error that the UI shows as a friendly toast ("You can pin up to 3 minions. Unpin one first.").
- Changing a minion's role does **not** rewrite its `AGENTS.md` (instructions belong to the minion once hired). Editing a role template only affects future hires. State both in the UI with a one-line hint.
- `open_minion_folder`: open the folder in the system file manager. Use `tauri-plugin-opener` (or equivalent) **called from Rust** with the path resolved from the id; do not grant the frontend a general open-path permission. Keep `capabilities/default.json` minimal.

### 4. Frontend
- One typed client `src/lib/api.ts` wrapping every command. Keep the B0 pattern of a **browser fallback** (in-memory/localStorage implementation with the same seeded roles) so `vite preview`, screenshots and Vitest work without Tauri.
- Zustand stores for roles and minions. Selecting a minion must feel instant: no spinners for local data, no full-list re-render on selection (memoise rows).
- **Remove** `src/dev/placeholder.ts` and its test. Group channel rows are gone until B4.
- **Sidebar:** Pinned row (0–3 real pinned minions; hide the row when empty), minion list sorted by most recently created, search filters by name or role name (existing search button), keyboard navigation kept. Section title becomes "Team" (not "Chats", since chat arrives in B2). Row preview line shows the role's purpose for now.
- **Empty state** (no minions): keep the B0 design; the button opens the Hire flow.
- **Hire flow** (modal, opened by **+** or the empty-state button), 3 steps with a step indicator, Back/Next, Esc to close, Enter to continue:
  1. **Pick a role:** grid of role cards (badge, name, purpose) plus a "Custom role" card that lets the user write name + purpose + instructions inline (saved as a new custom role).
  2. **Pick a look and name:** the 12 characters × palettes picker with a large live preview; the name field is pre-filled with the character's name and stays editable (required, 1–40 chars).
  3. **Review:** avatar, name, role, and the instructions pre-filled from the role (editable textarea). Button **"Hire <Name>"**.
  - After hiring: close the modal, select the new minion, toast "<Name> joined your team".
  - **No technical words** on screen in this flow (no "AGENTS.md", "slug", "JSON", "CLI").
- **Minion profile** (right panel when a minion is selected): large avatar, name, role badge, purpose; **Instructions** editor (textarea, Save button enabled only when changed, Ctrl/Cmd+S saves); buttons **Pin/Unpin**, **Edit** (name, role, look; reuse the hire flow's pickers), **Open workspace folder**, **Let go** (confirm dialog explaining the folder is kept in "Let go" and can be recovered).
- **Roles management:** reachable from the profile menu ("Roles"). A modal listing roles: edit name/purpose/instructions, "Reset to default" for edited built-ins, delete for unused custom roles, "New role".
- Accessibility as in B0: focus rings, aria labels, focus trapped in modals, `prefers-reduced-motion` respected. Both themes must look right.

### 5. Performance
- Keep all B0 budgets passing (`scripts/perf/budgets.json` unchanged).
- Make `npm run perf` run the app against **temporary** `MBOTS_DATA_DIR` and `MBOTS_MINIONS_ROOT` directories **seeded with 50 minions** (seed via a small Rust-side dev path gated on an env var such as `MBOTS_DEV_SEED_MINIONS=50` that only works when `MBOTS_DATA_DIR` is also set, or by writing the SQLite rows from the script; your choice, explain it). Clean the temp dirs afterwards.
- Add a frontend test that renders the sidebar with 50 minions and checks search filtering.

### 6. Tests and quality gates
- Rust: migration 1→2 upgrade and fresh-install paths; role CRUD + reset + delete-refused-when-used; minion create (folder + 3 files written, slug de-dup), rename keeps folder, instructions round-trip through `AGENTS.md`, pin limit, let-go moves the folder and removes the row, path-escape rejection. All using temp dirs.
- Frontend (Vitest): hire flow happy path, required-name validation, pin-limit toast, search.
- `npm run lint`, `npm run typecheck`, `npm test`, `cargo clippy -- -D warnings`, `cargo test` all pass. CI green on Linux and Windows after you push.

### 7. Docs
- `docs/buckets/B1-RESULTS.md`: what was built; real `npm run perf` output from a local release build (with 50 seeded minions); every verification command and its result; deviations; open issues.
- Screenshots in `docs/buckets/b1/` via `npm run screenshots` (update the script): empty state, hire step 1, step 2, step 3, profile with a few minions in the sidebar, roles modal. Light theme for all, plus profile in dark.
- Update `README.md` if commands changed.

## Done means
- Branch `b1-minions` pushed, CI green on both platforms.
- Local `npm run tauri build` succeeded and `npm run perf` passed, with output pasted into B1-RESULTS.md.
- Your final message lists: commits, every command you ran and its result, the perf table, deviations from this brief, and open issues.
