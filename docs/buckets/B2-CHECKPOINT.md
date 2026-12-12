# B2 Talk to a minion: Checkpoint

Branch: `b2-chat` (not merged into `main`). Built by **Gemini 4 Neon**, reviewed and UI/UX-polished by **GPT 6.3 Astra**, and re-verified end to end.

## Verified checks

| Check | Result |
|---|---|
| ESLint, TypeScript typecheck | Pass |
| Frontend tests (Vitest) | 24/24 pass (7 test files) |
| `cargo clippy -D warnings`, `cargo test` | Clean, 32/32 pass |
| Live CLI end-to-end test (Codex session + resume, OpenCode) | Pass (isolated temp dir) |
| GitHub Actions CI (`49023546397` on Linux + Windows) | Green |
| Windows installer from CI | **1.98 MB** (< 100 MB) |
| Linux installers (local release build) | `.deb` **2.85 MB**, `.AppImage` **80.37 MB** (< 100 MB) |
| Cold start (median of 5, 50 minions) | **1.39 s – 1.57 s** (<= 2 s PASS) |
| Settled Idle RAM PSS (3 proc, 50 minions) | **233.54 MB** (lower than B1's 238.9 MB; zero lingering CLI processes) |
| Host data isolation | Real `~/MBots`, `com.mbots.app`, and `com.mbots.desktop` untouched; zero leftover processes |
| Tauri identifier (`com.mbots.desktop`) | Zero `.app` convention warnings |

## GPT 6.3 Astra review & polish highlights

- **13 reliability & security fixes applied and verified:** CLI process-group cleanup & pipe-deadlock protection, UTF-8-safe streaming slices, avoiding private context exposure via argv, symlink/hardlink/special-file workspace guards, WAL-safe legacy DB migration, stream/ack race handling, thread-deletion preview recalculation, bounded 2 MiB reply / 128 KiB activity-log view windows, and Markdown external-image / unsafe-link sanitization.
- **UI/UX improvements verified across all 6 screenshots (`docs/buckets/b2/`):** all four AI Provider cards fit inside the default window with zero scroll; plain-English Memory editor with helpful examples (no `# Memory` headings or filenames); clearer thread topic states and inline rename/delete controls; jump-to-latest button, per-thread drafts, IME-safe sending, and improved dark-theme contrast.

## Goal check (Charter §2)

M Bots now crosses from a static roster into a real working AI employee workspace: a business owner can hire a role-based minion, start talking right away through their choice of OpenCode, Claude Code, Codex, or Antigravity, split work into threads, switch autonomy in one click, and edit plain-English instructions and memory — all in a ~2 MB Windows / ~2.8 MB Linux `.deb` app that starts in ~1.5 s.

## Open notes / carried forward

- **Live auth smoke tests for Claude Code & Antigravity:** both adapters are unit-tested against realistic NDJSON streams and mock executables; neither CLI was signed in on this Linux PC during B2, so live authenticated turns on Claude Code and Antigravity can be verified during the post-B7 full test (or anytime you sign into them).
- **Windows runtime check:** compiled, tested, and packaged cleanly on `windows-latest` CI; live Windows testing is scheduled for your full post-B7 test pass.

## Decision needed from you

- **Approve merging `b2-chat` into `main`**, then I'll present the plan for **B3: Architect** (signature moment #1: *Hire your AI team*).

## Resolution (owner approved 2026-12-13)

- `b2-chat` merged into `main`. Proceeding to plan **B3: Architect** (signature moment #1: *Hire your AI team*).
