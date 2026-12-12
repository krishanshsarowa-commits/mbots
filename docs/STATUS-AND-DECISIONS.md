# M Bots — Decisions Needed & Remaining Tasks Report

**Updated:** 2026-12-12 (after merging B1 and publishing preview release `v0.1.0-b1`)
**Repo (private):** https://github.com/krishanshsarowa-commits/mbots
**Latest preview download:** https://github.com/krishanshsarowa-commits/mbots/releases/tag/v0.1.0-b1

---

## 1. Completed so far

| Bucket | Status | Verified highlights |
|---|---|---|
| **B0: Foundation** | Done & merged to `main` | Tauri 2 + React 18 + Tailwind + SQLite app shell, light/dark themes, 12 original pixel minions, perf harness (`PSS` RAM budget), Linux + Windows CI |
| **B1: Minions & roles** | Done & merged to `main` | Editable 8-role library + custom roles, 3-step Hire flow, plain-English instructions editor with app-managed `AGENTS.md` header, local-time recoverable `.let-go` archive, 50-minion perf pass (`1.14 s` cold start, `230.1 MB` idle RAM PSS), preview release `v0.1.0-b1` live with Windows `.exe` (`1.84 MB`), Linux `.deb` (`2.81 MB`), `.AppImage` (`81.25 MB`), and `SHA256SUMS.txt` |

---

## 2. Decisions to be taken

### A. Decisions needed now (before we plan and build B2: Talk to a minion)

| # | Decision | Options / Recommendation | Why it matters now |
|---|---|---|---|
| **DEC-1** | **Which CLI subscriptions to support in B2** | **Recommended:** Support both **Claude Code CLI** and **Codex CLI** behind one clean adapter interface in B2. Alternative: start with whichever one you use daily and add the other right after. Also confirm which CLIs are installed and signed in on your Linux and Windows PCs for live testing. | B2's core deliverable is real streaming chat via signed-in CLIs (Charter D10). |
| **DEC-2** | **Default permission level for minions (re-checking Charter D9)** | Charter D9 specifies **Full access** by default (with per-minion switch: Full / Auto-accept edits / Ask). Confirm you still want **Full access** as the default once minions can actually run commands and edit files in B2, or switch the default to **Auto-accept edits** / **Ask**. | B2 is the first bucket where a minion can execute real actions on the machine. |
| **DEC-3** | **Idle RAM headroom strategy (B1 finding F5)** | **Recommended:** Keep the `250 MB` PSS budget, paginate/lazy-load chat history so memory stays flat, and test `WEBKIT_DISABLE_DMABUF_RENDERER=1` on Linux (saved ~30 MB in B0) to see if scrolling/streaming stays smooth. Alternative: raise the Linux PSS budget. | Idle RAM is `230–239 MB` with 50 minions (`11–20 MB` headroom before chat UI and streaming arrive). |
| **DEC-4** | **Minion screen layout once chat arrives** | **Recommended:** Selecting a minion opens straight into its **main chat**; a **Threads** list/drawer lets you spin off separate topics, and a header button opens the **Minion profile & instructions** panel we built in B1. | Defines how B1's profile view evolves into B2's chat workspace without clutter. |
| **DEC-5** | **First-run behavior when no CLI is installed or signed in** | **Recommended:** Detect installed/signed-in CLIs on launch; if none are ready, show a friendly setup banner/checklist (install & sign-in steps + "Re-check" button) while still allowing the owner to explore and hire minions. | Addresses Charter §6 risk for non-technical users trying M Bots for the first time. |
| **DEC-6** | **App identifier (`com.mbots.app`)** | **Recommended:** Decide now whether to keep `com.mbots.app` (works fine on Windows/Linux, only prints a harmless Tauri `.app` macOS-convention warning) or rename it (e.g. `com.mbots.desktop`) before real users install B2+, because renaming it later changes the data folder path. | Cheap to change before real users have chats/data; painful to migrate later. |

### B. Decisions coming in later buckets (no rush now; decide at each bucket's plan)

| # | Bucket | Decision | Notes |
|---|---|---|---|
| **DEC-7** | **B3 Architect** | Which starter business types the Architect offers (e.g., SaaS, Agency, E-commerce, Local service, Solo founder, Custom) and which CLI drives the Architect. | Powers signature moment #1: **Hire your AI team**. |
| **DEC-8** | **B4 Team at work** | Max delegation depth / hop limit and spend/loop guardrails when a manager minion delegates or minions `@mention` each other in Channels. | Prevents infinite handoff loops and runaway CLI usage. |
| **DEC-9** | **B5 Real actions** | Starter Connected Apps list (e.g., Gmail, Calendar, Slack, CRM, Notion, Stripe), Composio onboarding UX for non-technical owners, and confirming mandatory approval cards for sending messages / moving money regardless of local Full access. | Powers signature moment #3: **Real actions**; addresses Charter §6 prompt-injection risk. |
| **DEC-10** | **B6 Minion browser** | Spike outcome: drive user's installed Chrome/Edge via CDP (one profile per minion) vs any alternative that still stays under the `< 100 MB` download budget. | Tauri's WebKitGTK on Linux lacks CDP, so a spike is required before committing. |
| **DEC-11** | **B7 Runs while you sleep** | Whether scheduled automations run only while M Bots stays running in the system tray, or also register OS background schedules (Task Scheduler / systemd timers). | Powers signature moment #4: **Runs while you sleep**. |
| **DEC-12** | **B8 Ship it** | **Windows code signing** (Authenticode / Azure Trusted Signing) to remove the SmartScreen warning for clients/investors, plus **auto-update hosting** (public GitHub Releases vs private/CDN update server). | Critical for client/investor polish before public/external distribution. |
| **DEC-13** | **B9 Phone access** | Remote pairing transport (LAN Wi-Fi, Tailscale, Cloudflare Tunnel, or relay) and whether to ship a dedicated M Bots Android app or add an M Bots mode to the Universal Ki companion. | Universal Ki's companion speaks the T3 Code protocol; M Bots needs its own lean protocol. |
| **DEC-14** | **Charter §2 Gate** | Go / No-Go product decision after demonstrating the signature moments to clients, partners, and investors, plus whether/when to pull post-v1 items (API keys, Ollama, Architect weekly checkups) into scope. | Core decision this project is built to drive. |

---

## 3. Remaining tasks

### A. Immediate owner spot-checks (carried from B0 & B1)
- [ ] **Download & test Windows preview installer (`v0.1.0-b1`):** Download `M.Bots_0.1.0_x64-setup.exe` (`1.84 MB`) from [Release v0.1.0-b1](https://github.com/krishanshsarowa-commits/mbots/releases/tag/v0.1.0-b1), click through SmartScreen (**More info → Run anyway**), install on your Windows PC, and report felt startup speed and any UI/install issues.
- [ ] **Spot-check "Open workspace folder" (B1 finding F6):** Hire a minion in the installed Windows (or Linux) app and click **Open workspace folder** to confirm File Explorer / Linux file manager opens `~/MBots/<name>/` cleanly.
- [ ] **Optional (Linux dev machine):** Switch Linux Mint Software Sources away from the stale `mirror.cse.iitk.ac.in` mirror when convenient (noted during B0 setup).

### B. Remaining build buckets (one at a time: plan → approve → build → verify → checkpoint)
- [ ] **B2: Talk to a minion**
  - Streaming chat via Codex and/or Claude Code CLI, conversation threads, per-minion permission levels (Full / Auto-accept edits / Ask), live `MEMORY.md` + `RUN-LOG.md` updates, first-run CLI detection & setup helper, and Linux idle-RAM headroom work (F5).
- [ ] **B3: Architect** *(Signature moment: Hire your AI team)*
  - Guided business-type intake → Architect proposes a tailored minion roster & custom roles → owner approves → entire team hired and ready in ~1 minute.
- [ ] **B4: Team at work** *(Signature moment: Team at work)*
  - Visual org chart, manager minion delegating sub-tasks and merging results, multi-minion Channels with stacked mini avatars and `@mention` handoffs.
- [ ] **B5: Real actions** *(Signature moment: Real actions)*
  - Connected Apps (Composio + direct MCP), read-only default, mandatory approval cards before sending external messages or moving money, per-minion app toggles.
- [ ] **B6: Minion browser**
  - Feasibility spike (installed Chrome/Edge + CDP + isolated per-minion profiles), then dedicated browser per minion and **Show Me** workflow recorder.
- [ ] **B7: Runs while you sleep** *(Signature moment: Runs while you sleep)*
  - Scheduled automations, backup model fallback on error, finish checks, and a morning business briefing.
- [ ] **B8: Ship it**
  - Production Windows NSIS and Linux `.deb`/AppImage installers, optional code signing, SHA-verified safe auto-updates with automatic rollback.
- [ ] **B9: Phone access**
  - Lightweight M Bots pairing protocol and Android companion remote control.

### C. Post-v1 backlog (explicitly deferred per `docs/CHARTER.md`)
- [ ] Direct API-key providers (OpenAI, Anthropic, Gemini, OpenRouter, custom endpoints)
- [ ] Local models (Ollama)
- [ ] Architect weekly checkups on minions
