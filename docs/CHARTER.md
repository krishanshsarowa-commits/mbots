# M Bots: Project Charter (approved 2026-12-11)

## 1. Goal
**Build M Bots, a fast, lightweight desktop app for Windows and Linux where a small business "hires" a team of AI minions with business roles (CEO, CFO, Sales Exec…).** The minions chat with you, work together, take real actions in your apps, and run on a schedule. The app must be polished enough to **win clients, partners and investors**.

## 2. The core decision this project drives
> **Is a team of AI minions with business roles, in a fast standalone app, compelling enough that clients, partners and investors commit to M Bots as its own product, separate from Universal Ki?**

Every bucket is checked against this test: *does it make M Bots more convincing to a business owner seeing it for the first time?* If it doesn't, it waits.

## 3. Who it is for
- **Solo founders and small business owners (1–10 people)** who use minions to fill roles they can't hire for yet.
- **Existing Universal Ki users** who want only the Bots part, without Chat or Build.

## 4. What "great" means: hard targets
| Target | Budget |
|---|---|
| Download size | **< 100 MB** (Tauri aims for about 15–25 MB) |
| Cold start | **≈ 2 s** to an interactive window |
| Memory | Runs comfortably on an **8 GB** machine next to other apps |
| UI responsiveness | Switching minions or chats feels **instant** (no visible lag) |
| Simplicity | A **non-technical owner** sets up a minion team **in minutes** |

These are measured in every bucket, not only at the end.

## 5. Decisions so far (please confirm each one)
| # | Decision | Your answer |
|---|---|---|
| D1 | Name | **M Bots** |
| D2 | Product shape | **Separate app**, built for performance. Not a mode inside Universal Ki |
| D3 | Platforms | **Windows + Linux desktop**, building the real app directly (no throwaway demo) |
| D4 | Tech base | **New lean Tauri app**. Rewrites U Bots' proven ideas; does not ship the 350 MB T3 Code fork |
| D5 | Scope inside the app | **Minions only.** No Chat mode, no Build mode |
| D6 | What a minion is | All three, in stages: **role persona → autonomous worker in real apps → team member** |
| D7 | Roles | **Editable role library** (CEO, CFO, Sales, Marketing, HR, Support, Ops, Analyst…) **plus custom roles** written by the Architect |
| D8 | Teamwork | **Org chart** (a manager minion delegates and combines results) **plus Channels** with `@mention` handoffs |
| D9 | Autonomy | **Same as Universal Ki: Full access by default**, with a per-minion switch (Full / Auto-accept edits / Ask) |
| D10 | Models | **Signed-in CLI subscriptions first** (Codex, Claude Code…). **API keys come later** |
| D11 | First release includes | Memory and workspace files, automations, Connected Apps with approval cards, own browser per minion with Show Me, backup models and finish checks, phone access, safe auto-updates, **Architect** (without weekly checkups) |
| D12 | Signature moments | All four: **Hire your AI team**, **Team at work**, **Real actions**, **Runs while you sleep** |
| D13 | Look and feel | **Playful pixel-art minion characters** and a clean messaging layout (pinned minions, chat list, group chats with stacked avatars), as in your references |

**Left for later (not in the first release):** API-key providers, Ollama, the Architect's weekly checkups.

## 6. Risks to keep in view
- **Full access by default** (D9) means a minion can do anything you can. For a business product shown to clients, a prompt hidden in a web page or email could cause harm. Approval cards stay mandatory for anything that sends or pays. I'll raise this again at the Connected Apps checkpoint.
- **CLI-only models** (D10): a new user with no Codex or Claude Code subscription cannot start. The first-run screen must detect this and guide them clearly.
- **Per-minion browser in Tauri:** Tauri uses the system webview (WebView2 on Windows, WebKitGTK on Linux). Driving a page needs Chrome DevTools-style control, which WebKitGTK lacks. The likely route is to drive the user's installed Chrome or Edge, with one separate profile per minion. This gets a spike (a short test build) before we commit.
- **Phone access:** the current Android companion talks to the T3 Code server protocol. M Bots needs its own small pairing protocol, so it is planned as a late bucket.

## 7. Proposed buckets (one at a time, each ending in a checkpoint)
| Bucket | What you can review at the checkpoint | Signature moment |
|---|---|---|
| **B0 Foundation** | Empty M Bots window on Windows and Linux; measured size, start time and RAM; design system with pixel minion avatars | (sets the performance bar) |
| **B1 Minions & roles** | Create, edit, pin and delete minions; role library; avatars; messaging-style home (as in your reference); each minion's workspace folder with `AGENTS.md` and `MEMORY.md` | |
| **B2 Talk to a minion** | Real streaming chat through Codex or Claude Code CLI; threads; permission levels; memory and `RUN-LOG.md`; first-run CLI detection | |
| **B3 Architect** | Pick a business type → the Architect proposes a team → approve → team ready in about a minute | **Hire your AI team** |
| **B4 Team at work** | Org chart; manager minion delegates and merges results; Channels with `@mention` handoffs | **Team at work** |
| **B5 Real actions** | Connected Apps (Composio and direct MCP); approval cards; per-minion app switches | **Real actions** |
| **B6 Minion browser** | Separate browser per minion; Show Me workflow recorder (after a spike) | |
| **B7 Runs while you sleep** | Scheduled automations; backup models; finish checks; morning business briefing | **Runs while you sleep** |
| **B8 Ship it** | Windows installer and Linux AppImage/.deb; safe auto-updates with rollback | |
| **B9 Phone access** | Android companion pairing and remote control | |

Each bucket follows the same cycle: **plan → your approval → build → checkpoint review (with measured performance) → decision check against §2 → next bucket.**

## 8. Still open (settled at B0's plan)
- **Where the code lives:** suggested new repo at `/home/kris/mbots`.
- **UI framework inside Tauri:** suggested React + Vite + Tailwind, so the logic and patterns already proven in Universal Ki can be reused.
