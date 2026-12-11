# Bucket B1: Minions & roles (plan)

**Goal of this bucket:** a business owner can **hire, edit, pin and let go of real minions**, each with a business role, a pixel character and its own workspace folder. The B0 placeholder data is removed; everything you see is real and saved.

**Why it serves the core decision:** "hiring" a team that looks and feels like staff is the first thing a client or investor sees. B1 makes that moment real (chat arrives in B2).

## Who does what
| Role | Who | Job |
|---|---|---|
| Orchestrator | Claude (this thread) | Plan, builder brief, review every change, re-run all checks, report the checkpoint |
| Builder | **Gemini 4 Neon** (delegated task) | Writes the code on branch `b1-minions` in `/home/kris/mbots` |
| Owner | You | Approve this plan; review the checkpoint; still open from B0: run the Windows installer |

## What gets built
1. **Role library** (built in, editable):
   CEO, CFO, Sales Executive, Marketing Lead, HR Manager, Customer Support, Operations Manager, Data Analyst.
   Each role has a name, colour badge, one-line purpose, and a starter instruction template (responsibilities, tone, what to escalate to you).
   - You can **edit** a built-in role's template or **add a custom role** (name + purpose + instructions).
   - The Architect writing roles for you comes in B3.
2. **Hire a minion** (the **+** button and the empty-state button), a 3-step flow that takes under a minute:
   1. **Pick a role** (cards from the library, or "Custom").
   2. **Pick a look and name:** one of the 12 characters, a palette, a suggested name you can change.
   3. **Review:** instructions pre-filled from the role, editable. Then **Hire**.
3. **Minion profile** (right panel when a minion is selected, until chat replaces it in B2): big avatar, name, role badge, purpose, instructions editor, "Open workspace folder", Pin/Unpin, Edit, Let go.
4. **Sidebar uses real data:** Pinned row (up to 3, reorder later) and the minion list, with search filtering by name or role. Group channels are hidden until B4.
5. **Workspace folder per minion:** `~/MBots/<name-slug>/` with:
   - `AGENTS.md`: role + your instructions (this is what the CLI reads in B2);
   - `MEMORY.md`: empty starter with headings;
   - written atomically; editing instructions in the app rewrites `AGENTS.md`.
6. **Storage:** SQLite migration 2 adds `roles` and `minions` tables. Rust commands for list / create / update / pin / delete. Frontend talks to them through one typed client.
7. **Tests:** Rust unit tests for the commands and folder writing; frontend tests for the hire flow and search.
8. **`docs/buckets/B1-RESULTS.md`:** numbers, screenshots (empty → hire → profile, light and dark), open items.

**Not in B1:** chatting, models/CLIs, permission levels (all B2); Architect (B3); teams and channels (B4).

## Acceptance criteria
| Check | Pass condition |
|---|---|
| Hire flow | A new user hires a minion in **< 60 s**, with no technical words on screen |
| Persistence | Minions, roles, pins and theme survive an app restart |
| Workspace | Folder, `AGENTS.md` and `MEMORY.md` exist and match the app after hire and after edit |
| Let go | Asks to confirm; folder moves to `~/MBots/.let-go/` (recoverable), not deleted |
| Instant UI | With **50 minions**, switching between them and search show no visible lag |
| Performance budgets | Installer < 100 MB, cold start ≤ 2 s, idle RAM (PSS) ≤ 250 MB, all still PASS |
| Quality | Lint, typecheck, frontend and Rust tests, clippy, CI on Linux and Windows all green |

## Decisions to confirm
| # | Decision | Recommendation |
|---|---|---|
| B1-1 | Starter roles | The 8 roles above. Add or remove any now. |
| B1-2 | Source of truth | **Files hold the words** (`AGENTS.md`, `MEMORY.md`), so the CLI and you can read them; **SQLite holds the rest** (name, look, role, pin). |
| B1-3 | Letting a minion go | **Recoverable:** folder moved to `~/MBots/.let-go/`, never hard-deleted by the app. |
| B1-4 | Renaming | Renaming a minion **does not rename its folder** (avoids breaking files and later automations). The folder name is set at hire. |
| B1-5 | Pinned limit | **3 pinned minions** (matches the reference layout). |
