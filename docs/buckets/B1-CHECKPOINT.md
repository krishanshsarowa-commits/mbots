# B1 Minions & roles: Checkpoint

Branch: `b1-minions` (not merged into `main`). Every number below was re-measured independently by the orchestrator.

## Verified checks

| Check | Result |
|---|---|
| ESLint, TypeScript typecheck | Pass |
| Frontend tests (Vitest) | 12/12 pass |
| `cargo clippy -D warnings`, `cargo test` | Clean, 15/15 pass |
| GitHub Actions CI on `046bd61` (Linux and Windows) | Green |
| Real `~/MBots` and app data dir | Untouched by tests and perf runs (checked timestamps before and after) |
| Real Tauri window, 50 minions, temp data | Renders correctly ([screenshot](b1/real-window-linux.png)) |
| Workspace folder per minion | `AGENTS.md`, `MEMORY.md`, `minion.json` all written; 50 unique folder names |
| Code review | Strict path validation (no `..`, no symlink escape, Rust resolves every path from the minion id), atomic writes, seed mode only with both temp-dir overrides, let-go moves rather than deletes, minimal permissions |

## Performance (Linux release build, 50 minions loaded)

| Metric | Measured | Budget | Status |
|---|---|---|---|
| `.deb` | 2.64 MB | < 100 MB | PASS |
| AppImage | 80.18 MB | < 100 MB | PASS |
| Cold start (median of 5) | 1.63 s | <= 2 s | PASS |
| Idle RAM (PSS) | 234.8 MB | <= 250 MB | PASS, **only 15 MB headroom** |

## Findings

| # | Finding | Severity |
|---|---|---|
| F1 | The profile's instructions editor shows raw file formatting (`# Flint`, `**Role:**`, `---`). Looks technical to a business owner. Fix: the app manages the header; the editor shows only the instruction text. | Medium (UX) |
| F2 | Role library: the "Save template" button is clipped at the bottom at the default window size. | Low |
| F3 | Let-go folder timestamps use UTC rather than local time. | Low |
| F4 | Starter instructions mention "MEMORY.md" by name, visible in hire step 3. Reword to plain language while keeping the file name for the AI. | Low |
| F5 | RAM headroom is 15 MB before chat arrives in B2. | Risk for B2 |
| F6 | "Open workspace folder" not clicked in a live session (no input automation here). Owner spot-check. | Verify |

## Goal check
Hiring a role-based team now works end to end and looks like real staff, which is the first thing a client or investor sees. F1 is the only thing that weakens that first impression.

## Decisions needed
1. **Fix pass before merge (recommended):** Gemini 4 Neon fixes F1 to F4 on `b1-minions`, I re-check, then merge. Or merge now and carry them into B2.
2. **RAM headroom (F5):** handle it at the start of B2 (try the WebKit renderer setting that saved about 30 MB, and keep chat history out of memory) rather than raising the budget.
