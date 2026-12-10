# Bucket B0: Foundation (plan)

**Goal of this bucket:** an empty but polished M Bots window on Windows and Linux that **proves the performance targets** from the start, plus the base every later bucket builds on.

**Why it serves the core decision:** "fast and lightweight" is M Bots' main claim against the 350 MB Universal Ki. B0 turns that claim into measured numbers that every later bucket must keep.

## Who does what
| Role | Who | Job |
|---|---|---|
| Orchestrator | Claude (this thread) | Plans, writes the builder's brief, reviews every change, re-runs all checks independently, reports the checkpoint |
| Builder | **Gemini 4 Neon** (delegated task) | Writes the code on branch `b0-foundation` in `/home/kris/mbots` |
| Owner | You | Approve this plan; review the checkpoint; test the Windows installer |

## What gets built
1. **Project skeleton:** Tauri 2 (Rust core) + React 18 + Vite + TypeScript + Tailwind + Zustand. No heavy UI libraries.
2. **App shell, using your reference layout:**
   - left panel: profile, search and **+** buttons; **Pinned** minions row; **Chats** list;
   - right panel: a friendly empty state ("Hire your first minion");
   - **light theme by default, plus dark**; smooth transitions; sensible minimum window size.
   - Data in B0 is placeholder only. Real minions arrive in B1.
3. **Design system:**
   - colour, spacing, radius and typography tokens;
   - base components: Button, IconButton, Input, Avatar, ListItem, RoleBadge, Modal, Toast;
   - **12 original pixel-art minion characters**, drawn on a pixel grid as SVG in code, in several colours. They are *inspired by* the style of your references, not copied from them.
4. **Data foundation:**
   - local SQLite database with versioned migrations;
   - an app data folder (Linux `~/.local/share/mbots`, Windows `%APPDATA%\MBots`);
   - a minions root folder `~/MBots/` for later workspace files.
5. **Performance harness** (`scripts/perf`): measures installer size, cold start (launch → first interactive frame, reported by the app itself) and idle RAM across all app processes (including the webview). Results are saved as JSON, and the build **fails if a budget is broken**.
6. **CI on GitHub Actions** (private repo): builds the Linux AppImage and .deb, and the Windows NSIS installer, on every push to `main`. Runs typecheck, lint, Rust clippy and tests. Uploads the installers as artifacts.
7. **`docs/buckets/B0-RESULTS.md`:** measured numbers, screenshots in both themes, and anything left open.

**Not in B0:** creating real minions, chat, CLIs, the Architect.

## Acceptance criteria (checked by me, then by you)
| Check | Pass condition |
|---|---|
| Windows installer (NSIS) | **< 100 MB** (expected about 5–10 MB, since it uses Windows' built-in WebView2) |
| Linux `.deb` | **< 100 MB** (expected about 5–10 MB) |
| Linux AppImage | **< 100 MB** (expected about 70–90 MB, because it must bundle WebKitGTK. If it goes over, `.deb` becomes the main Linux download) |
| Cold start on this PC | **≤ 2 s** to an interactive window |
| Idle RAM | **≤ 250 MB** total across all app processes |
| Instant UI | Theme switch and a 50-item placeholder chat list scroll without dropped frames |
| Quality gates | Typecheck, lint, clippy and unit tests all pass; CI green on Linux and Windows |

## Needed from you before the build starts
- **One-time Linux system libraries.** Tauri needs the WebKitGTK development headers, which require `sudo`:
  ```bash
  sudo apt install libwebkit2gtk-4.1-dev build-essential curl wget file libxdo-dev libssl-dev libayatana-appindicator3-dev librsvg2-dev
  ```
  You can run it yourself, or I can ask for your sudo password through a secure prompt.
- **Rust** gets installed just for your user with `rustup` (no sudo). It is kept separate from Universal Ki's toolchain folder.

## Decisions to confirm for this bucket
| # | Decision | Recommendation |
|---|---|---|
| B0-1 | UI framework | **React + Vite + Tailwind.** Costs about 45 KB of the budget and lets us reuse patterns proven in Universal Ki |
| B0-2 | Minion art | **Our own 12 pixel characters**, not the dusk-bot characters (those belong to someone else) |
| B0-3 | Default theme | **Light**, as in your reference, with dark available |
| B0-4 | Windows testing | CI builds the installer; **you install and try it on your Windows PC** at the checkpoint |
| B0-5 | Main Linux download | AppImage if it stays under 100 MB, otherwise `.deb` |
