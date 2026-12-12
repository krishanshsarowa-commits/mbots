# Bucket B3: Architect (plan)

**Goal of this bucket:** deliver **Signature Moment #1 — Hire your AI team**. A business owner describes their business in plain English, the **Architect** proposes a tailored team of minions (mixing built-in roles and brand-new custom roles written specifically for their business), the owner tweaks or approves the roster, and their entire team — complete with pixel avatars, instructions, and shared business context in each minion's memory — is ready to chat in about a minute.

**Why it serves the core decision (Charter §2):** this is the #1 "aha!" moment for clients, partners, and investors seeing M Bots for the first time. Instead of configuring bots one by one like a developer tool, you describe your company once and watch an AI leadership & operations crew assemble itself in seconds.

## Who does what
| Role | Who | Job |
|---|---|---|
| **Builder** | **Gemini 4 Neon** (this thread) | Implements B3 on branch `b3-architect`, writes Rust unit + mock-CLI + live-CLI tests & Vitest UI tests, runs release builds & 50-minion perf benchmark |
| **Reviewer & UI/UX Improver** | **GPT 6.3 Astra** (delegated via `codex`) | Reviews code/security/reliability on `b3-architect` and polishes the *Hire your AI team* UI/UX before checkpoint |
| **Owner** | You | Approves this plan and the B3 checkpoint (full hands-on test scheduled after B7) |

## What gets built

### 1. Entry points (discoverable in 1 click, zero clutter)
- **Empty State (first-time owner):** features **"Build my team with the Architect"** as the standout primary path alongside **"Hire a single minion"**.
- **Sidebar `+` button:** keeps quick hiring fast — opens a clean choice or mode toggle between **Single minion** and **Team Architect**.
- **Profile menu:** adds **"Team Architect"** so owners with an existing team can ask the Architect to expand or fill gaps anytime.

### 2. The 3-step "Hire your AI team" flow (`TeamArchitectModal`, lazy-loaded)
1. **Step 1 — Describe your business (DEC-7: user decides):**
   - Plain-English prompt box (*"What does your business do, how big is it, and what takes up most of your week?"*).
   - Optional one-click inspiration chips (e.g. *Software / SaaS*, *Agency / Consulting*, *E-commerce store*, *Local service business*, *Solo creator*, *Operations & back office*) — clicking a chip prefills a helpful starting sentence that you can freely edit, or ignore completely and write your own.
   - Team size selector: **Starter crew (3 minions)**, **Core team (5 minions — default)**, or **Full team (7 minions)**.
   - Optional AI provider selector (defaults to the active ready CLI; if no CLI is ready yet, clearly offers **Set up AI Providers** OR **Instant starter blueprint** so offline/pre-login exploration still works seamlessly!).
2. **Step 2 — Architect designs your team:**
   - Runs the user's ready CLI (`Codex`, `Claude Code`, `OpenCode`, or `Antigravity`) in read-only/plan mode using our hardened `cli.rs` runner — with a clean animated progress state and a **Cancel** button that kills the CLI process cleanly.
   - Aware of your existing team (sends only existing minion names + role names, never private chats) so expanding an existing team proposes complementary roles without duplicates.
   - Returns a structured, validated `ArchitectProposal`:
     - **Team summary:** 1–2 plain-English sentences explaining how this crew fits your business.
     - **Shared business brief:** clean plain-English business notes to seed into each hired minion's memory so they already understand your company on message #1.
     - **Proposed minions (3–7):** each with a unique pixel character & palette, editable name, role (either an existing role from your library OR a **new custom role** drafted by the Architect with name, badge color, one-line purpose, and starter instructions), a one-line *"Why this role helps you"* rationale, tailored minion instructions, and a recommended pin flag (up to 3 total).
   - **Resilient fallback:** if a CLI produces noisy surrounding text or malformed JSON, Rust extracts/repairs clean JSON safely; if the CLI fails, shows a clear Retry button or lets you switch to the instant starter blueprint.
3. **Step 3 — Review, customize & hire all in one click:**
   - Clean roster preview showing every proposed minion card: checkbox to include/exclude, pixel avatar, editable name, role badge (`Built-in` or `New custom role`), one-line rationale, and expandable instructions preview/editor.
   - Editable **Business overview** card (*"Saved to each hired minion's memory"*, optional toggle on by default).
   - Primary CTA: **"Hire N minions"** — creates any new custom roles + hires every selected minion + writes `AGENTS.md`, `MEMORY.md` (with the business overview), `minion.json`, and Main chat thread + pins recommended leads up to the 3-pin limit cleanly.
   - Lands straight in the lead minion's Chat with a celebratory confirmation toast (*"Your 5-minion team is ready!"*).

### 3. Rust Architect Engine (`src-tauri/src/architect.rs` + commands in `lib.rs`)
- **Zero new Rust crates or npm packages** — reuses `cli.rs`, `db.rs`, `roles.rs`, `workspace.rs`, and `service.rs`.
- **Commands:**
  - `propose_architect_team(input)` — runs the selected ready CLI (or deterministic local blueprint when requested) on a background thread using `ChatRuntime` so it's cancellable and never blocks the UI, parses + validates + deduplicates characters/palettes/names, strips any technical filenames (`MEMORY.md`, `AGENTS.md`, etc.) from owner-facing text, and returns `ArchitectProposal`.
  - `cancel_architect_proposal()` — kills any running Architect CLI process tree cleanly.
  - `hire_architect_team(input)` — creates new custom roles, hires all selected minions atomically with rollback on failure, seeds each minion's `MEMORY.md` with the approved business brief, pins recommended leads up to remaining pin slots (max 3), and returns the created roles + minions!
- **Security & hygiene:** Architect CLI runs inside a clean temporary scratch directory (read-only/plan mode, never touching `~/MBots` until the user explicitly clicks **Hire N minions**!), enforces strict size/count bounds (max 10 minions per proposal), and never leaks existing chat history.

**Not in B3:** Architect weekly checkups (post-v1 per Charter D11), Org Chart & manager delegation / Channels (B4), Connected Apps (B5), Minion Browser (B6), Scheduled Automations (B7).

## Acceptance criteria
| Check | Pass condition |
|---|---|
| End-to-end 60-second flow | Owner describes any business → Architect proposes a tailored team (with custom roles + business memory) → approve → entire team hired and ready to chat in ~1 minute |
| All 4 CLIs + offline fallback | Works through our unified 4-CLI engine (live-verified on installed Codex & OpenCode; mock-tested for all 4) AND offers a graceful instant starter blueprint if no CLI is ready yet |
| Existing team awareness | Expanding a non-empty team proposes complementary roles and respects the 3-pin limit without errors |
| Clean owner language | Zero technical filenames (`AGENTS.md`, `MEMORY.md`, `RUN-LOG.md`, `minion.json`) or raw markdown headers visible anywhere in the Architect flow |
| Cancel & rollback safety | Cancelling mid-generation terminates the CLI cleanly; partial hire failures roll back cleanly without orphaned folders |
| GPT 6.3 Astra review & polish | Astra audits code/security and polishes the *Hire your AI team* UI/UX; all high/medium findings resolved and verified |
| Performance & quality | Installers < 100 MB, cold start ≤ 2 s (50 seeded minions), idle RAM kept minimal & tracked (`TeamArchitectModal` lazy-loaded); lint, typecheck, Vitest, Clippy, Rust tests, and Linux + Windows CI all green |

## Small details to confirm before starting
1. **Plan & scope:** Confirm the 3-step **Team Architect** flow above (free-text business input + inspiration chips, 3/5/7 team size options, custom roles + business-brief memory seeding, one-click batch hire).
2. **Instant starter blueprint fallback:** Confirm keeping the optional offline/no-CLI **"Instant starter blueprint"** option alongside the live AI Architect so someone trying M Bots before signing into a CLI can still experience *Hire your AI team* right away.
3. **Auto-pinning leads:** Confirm that when hiring an Architect team, M Bots automatically pins up to 3 recommended lead minions (respecting any already-pinned minions up to the max of 3).
