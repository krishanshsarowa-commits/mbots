# B3 Architect (*Hire your AI team*): Checkpoint

Branch: `b3-architect` (not merged into `main`). Built by **Gemini 4 Neon**, reviewed and UI/UX-polished by **GPT 6.3 Astra**, and re-verified end to end.

## Verified checks

| Check | Result |
|---|---|
| ESLint, TypeScript typecheck | Pass |
| Frontend tests (Vitest) | **32/32 pass** (9 test files, `7.67 s`) |
| `cargo clippy -D warnings`, `cargo test` | Clean on Linux & Windows, **42/42 pass** |
| Live CLI Architect smoke test (Codex) | **Pass** (`45.70 s`, isolated temp dir) |
| GitHub Actions CI (`49074038395` on `69155be`, Linux + Windows) | **Green** |
| Windows installer from CI | **1.93 MB** (< 100 MB) |
| Linux installers | `.deb` **2.92 MB**, `.AppImage` **80.43 MB** (< 100 MB) |
| Entry JS bundle | **82.90 kB gzip** (`TeamArchitectModal` `7.37 kB` & blueprint `2.19 kB` lazy-loaded; zero new deps) |
| Cold start (median of 5, 50 minions) | **1195 ms** (<= 2000 ms PASS; down from 1.39–1.57 s in B2) |
| Settled Idle RAM PSS (3 proc, 50 minions) | **207.38 MB** (down from 233.54 MB in B2) |
| Layout & host isolation | `1100×720` & `760×520` verified unclipped; zero jargon/filenames; real `~/MBots` & DB untouched; zero stray processes |

## GPT 6.3 Astra review & polish highlights

- **10 reliability & security fixes applied and verified:** transactional batch hiring with rollback cleanup, private random temporary scratch directories, bounded/validated proposal JSON parsing, concurrent DB timestamp & pin-slot locking, case-insensitive custom role deduplication & unknown-role rejection, proposal cancellation/reopen race guards, modal state protection during provider refreshes & double-submit locking, offline browser parity, owner-text filename sanitization, and small-window/nested-dialog accessibility.
- **UI/UX polish verified across all 5 screenshots (`docs/buckets/b3/`):** warm 3-minion empty-state hero, active inspiration chips with privacy note, compact scannable 5-person roster with clickable portrait edit cues, clear pin-slot status messages, and post-hire success toast positioned above the chat composer.

## Goal check (Charter §2)

Signature Moment #1 (*Hire your AI team*) now lands cleanly: a small-business owner opens M Bots, describes their business once in plain English, reviews a tailored roster with bespoke custom roles (like *Product Strategist* or *Client Success Lead*), personalizes looks/names/instructions, and clicks **Hire 5 minions** to step straight into a ready-to-chat leadership team seeded with their business context — all in a sub-2 MB Windows / ~2.9 MB Linux `.deb` app that cold-starts in ~1.2 s with zero new dependencies.

## Open notes / carried forward

- **Local Ubuntu 24.04 `.AppImage` bundling (`linuxdeploy`)**: Ubuntu 24.04's newer ELF binaries stall local `linuxdeploy`, while GitHub Actions `ubuntu-22.04` builds and checks both `.deb` and `.AppImage` cleanly (`49074038395`). Local release builds use `--bundles deb` for fast perf benchmarking.
- **Live Windows execution & post-B7 hands-on test**: compiled, tested, and packaged cleanly on `windows-latest` CI; live Windows and full end-to-end owner testing remains scheduled after B7.

## Decision needed from you

- **Approve merging `b3-architect` into `main`**, then I'll present the plan for **B4: Team at work** (signature moment #2: minions collaborating & delegating work across your team).

## Resolution (owner approved 2026-12-13)

- `b3-architect` merged into `main` (`53fd878`). Proceeding to plan **B4: Team at work** (signature moment #2: *Team at work*).
