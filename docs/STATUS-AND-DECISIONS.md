# M Bots — Decisions Log & Remaining Tasks

**Updated:** 2026-12-13 (B6 merged to `main`; planning B7: Runs while you sleep)
**Repo (private):** https://github.com/krishanshsarowa-commits/mbots
**Latest preview download:** https://github.com/krishanshsarowa-commits/mbots/releases/tag/v0.1.0-b1

---

## 1. Team & workflow (updated 2026-12-13)
| Role | Who | Job |
|---|---|---|
| **Builder** | **Gemini 4 Neon** (main thread) | Plans each bucket, builds features, writes tests, runs release builds & performance checks, fixes findings |
| **Reviewer & UI/UX Improver** | **GPT 6.3 Astra** (delegated via `codex`) | Reviews each bucket's code, security, and polish; recommends and/or implements UI/UX improvements before checkpoint |
| **Owner** | User | Approves each bucket plan & checkpoint; will run a full end-to-end test after B7 completes |

---

## 2. Completed buckets

| Bucket | Status | Verified highlights |
|---|---|---|
| **B0: Foundation** | Done & merged to `main` | Tauri 2 + React 18 + Tailwind + SQLite app shell, light/dark themes, 12 pixel minions, perf harness, Linux + Windows CI |
| **B1: Minions & roles** | Done & merged to `main` | Editable 8-role library + custom roles, 3-step Hire flow, plain-English instructions editor with app-managed `AGENTS.md` header, local-time recoverable `.let-go` archive, preview release `v0.1.0-b1` live (`1.84 MB` Windows `.exe`, `2.81 MB` `.deb`, `81.25 MB` `.AppImage`, `SHA256SUMS.txt`) |
| **B2: Talk to a minion** | Done & merged to `main` | Unified 4-CLI streaming engine (OpenCode, Claude Code, Codex, Antigravity), Chat-first UI + Threads drawer + plain-English Memory & Activity Log tabs, `com.mbots.desktop` ID with WAL-safe migration, GPT 6.3 Astra review & polish (`1.98 MB` Windows installer, `1.39–1.57 s` cold start, `233.5 MB` settled idle RAM PSS) |
| **B3: Architect** | Done & merged to `main` | Signature Moment #1 (*Hire your AI team*): 3-step Team Architect modal with 4-CLI read-only proposal engine + offline starter blueprints, bespoke custom role creation, atomic batch hiring with rollback & shared memory seeding, GPT 6.3 Astra review & polish (`1.93 MB` Windows installer, `2.92 MB` `.deb`, `1.20 s` cold start, `207.4 MB` settled idle RAM PSS) |
| **B4: Team at work** | Done & merged to `main` | Signature Moment #2 (*Team at work*): SQLite Migration 4, acyclic Org Chart modal & `Reports to` pickers, 4-CLI parallel manager delegation & synthesis engine with collapsible `Team at work` cards, group Channels with stacked pixel avatars, `@mention` autocomplete & automatic minion-to-minion handoffs with loop guard, live Codex delegation + handoff smoke test, GPT 6.3 Astra review & polish (`2.03 MB` Windows installer, `3.03 MB` `.deb`, `77.82 MB` `.AppImage`, `1.39 s` cold start, `209.4 MB` settled idle RAM PSS) |
| **B5: Real actions** | Done & merged to `main` | Signature Moment #3 (*Real actions*): SQLite Migration 5, Windows DPAPI / Unix `0600` owner-private secret store, Composio (8 starter business apps) + Direct MCP (HTTP & stdio) connectors, conservative risk classifier, in-process loopback approval MCP gateway wired across all 4 CLIs, per-minion `Off`/`Read only`/`Can act` switches, inline Approval Cards & sidebar `Needs approval` badges, live Codex approval-card smoke test, GPT 6.3 Astra security & UI/UX polish (`2.66 MB` Windows installer, `4.11 MB` `.deb`, `78.74 MB` `.AppImage`, `89.79 kB` gzip entry JS, `1.51 s` cold start, `213.0 MB` settled idle RAM PSS) |
| **B6: Minion browser** | Done & merged to `main` | Pure-Rust loopback RFC 6455 WebSocket + CDP engine (zero new Rust/npm deps), isolated per-minion `--user-data-dir` Chrome/Edge/Brave/Chromium profiles with `command-group` zero-orphan cleanup, `@e1/@e2` accessibility snapshots & Approval Cards via MCP Gateway across all 4 CLIs, "Show Me" live workflow recorder with automatic password skipping & Migrations 6–7, live Chromium CDP smoke test (`1.46 s`), GPT 6.3 Astra security & UI/UX polish, Linux/Windows/macOS CI green (`2.80 MB` Windows installer, `4.28 MB` `.deb`, `78.87 MB` `.AppImage`, `90.82 kB` gzip entry JS, `1.61 s` cold start, `214.3 MB` settled idle RAM PSS) |

---

## 3. Decisions locked in (owner confirmed 2026-12-13)

| # | Bucket | Decision | Locked answer |
|---|---|---|---|
| **DEC-1** | B2 | CLI providers supported day one | **All four:** OpenCode CLI, Claude Code CLI, Codex CLI, and Antigravity CLI (`agy`) |
| **DEC-2** | B2 | Default permission level (Charter D9) | **Full access** by default (with per-minion switch to Auto-accept edits / Ask) |
| **DEC-3** | B2+ | RAM optimization & budget | **Minimize RAM continuously, no hard-fail RAM cap** (measure & track RSS/PSS/Private in every perf run; optimize chat pagination/memory without failing builds on an arbitrary ceiling) |
| **DEC-4** | B2 | Chat + profile layout | Selecting a minion opens straight into its **Main chat**, with a **Threads** drawer and a header button for **Minion profile / instructions / memory / run log** |
| **DEC-5** | B2 | First-run when no CLI is ready | Non-blocking detection on launch; guided setup banner & checklist + **Re-check** button while still allowing hiring & exploration |
| **DEC-6** | B2 | App identifier | Switch to **`com.mbots.desktop`** (better long-term: zero `.app` macOS-convention warnings, clean cross-platform data dirs) with automatic one-time DB migration from `com.mbots.app` |
| **DEC-7** | B3 | Architect business types | **User decides** (user describes or selects their own business type, with optional starter suggestions) |
| **DEC-8** | B4 | Delegation / handoff guardrails | **Keep limits minimal and focus on performance** (lightweight loop/cycle protection only; no heavy artificial ceilings) |
| **DEC-9** | B5 | Connected Apps & safety | Starter business apps (Composio + direct MCP), read-only default + mandatory approval cards for external messages and moving money |
| **DEC-10** | B6 | Minion browser | **Best browser architecture for AI agents** (evaluate in B6 spike; CDP + isolated per-minion profiles while keeping download size lean) |
| **DEC-11** | B7 | Scheduled automations | Approved (background/tray + OS schedule integration per B7 plan) |
| **DEC-12** | B8 | Ship it | Approved (code signing + SHA-verified auto-updates with rollback) |
| **DEC-13** | B9 | Phone access transport | **All:** LAN Wi-Fi, Tailscale, Cloudflare Tunnel, and relay |

### Open strategic gate
- **DEC-14 (Charter §2 Gate):** Owner end-to-end test after **B7** completes, followed by Go / No-Go product validation with clients/partners/investors and post-v1 prioritization.

---

## 4. Remaining tasks

### Build buckets (plan → approve → build → GPT 6.3 Astra review & UI/UX polish → checkpoint)
- [x] **B2 — Talk to a minion** *(merged to `main`)*
- [x] **B3 — Architect** *(Signature moment: Hire your AI team — merged to `main`)*
- [x] **B4 — Team at work** *(Signature moment: Team at work — merged to `main`)*
- [x] **B5 — Real actions** *(Signature moment: Real actions — merged to `main`)*
- [x] **B6 — Minion browser** *(merged to `main`)*
- [ ] **B7 — Runs while you sleep** *(Signature moment: Runs while you sleep — plan ready in [B7-PLAN.md](buckets/B7-PLAN.md))*
- [ ] **Owner full end-to-end test checkpoint (post-B7)** — including Windows installer, live multi-CLI chat, Architect, Teams, Connected Apps, Browser, and Schedules
- [ ] **B8 — Ship it** *(production installers, code signing, safe auto-updates with rollback)*
- [ ] **B9 — Phone access** *(LAN, Tailscale, Cloudflare Tunnel, relay + Android companion)*

### Post-v1 backlog (per `docs/CHARTER.md`)
- [ ] Direct API-key providers (OpenAI, Anthropic, Gemini, OpenRouter, custom endpoints)
- [ ] Local models (Ollama)
- [ ] Architect weekly checkups
