# B5 Real actions: Checkpoint

Branch: `b5-actions` (not merged into `main`). Built by **Gemini 4 Neon**, security-audited and UI/UX-polished by **GPT 6.3 Astra**, and re-verified end to end against live Codex and Linux/Windows CI.

## Verified checks

| Check | Result |
|---|---|
| ESLint, TypeScript typecheck | Pass |
| Frontend tests (Vitest) | **43/43 pass** (11 test files, `11.33 s`) |
| `cargo clippy -D warnings`, `cargo test` | Clean on Linux & Windows, **63/63 pass** (`2.98 s`) |
| Live CLI MCP approval smoke test (Codex) | **Pass** (`21.73 s`, isolated temp dir — Codex running in Full access discovered `gmail_send_email` via M Bots' loopback MCP Gateway, paused live on a `Send Email` Approval Card, and ran upstream cleanly on approval) |
| GitHub Actions CI (`49103278418` on `0eeccae`, Linux + Windows) | **Green** |
| Windows installer from CI | **2.66 MB** (`< 100 MB` PASS) |
| Linux installers | `.deb` **4.11 MB**, `.AppImage` **78.74 MB** (`< 100 MB` PASS) |
| Entry JS bundle | **89.79 kB gzip** (`ConnectedAppsModal` `5.90 kB`, `ActionApprovalCard` `3.04 kB`, `browserApps` `2.83 kB` lazy-loaded; zero new npm deps; 1 lightweight Rust crate `ureq`) |
| Cold start (median of 5, 50 minions) | **1512 ms** (`<= 2000 ms` PASS; down `403 ms` after deferring app hydration) |
| Settled Idle RAM PSS (3 proc, 50 minions) | **212.99 MB** (`+3.63 MB` vs B4's `209.36 MB`) |
| Layout & host isolation | `1100×720` & `760×520` verified unclipped; zero jargon/filenames or unmasked secrets; real `~/MBots` & DB untouched; zero stray processes (`CLEAN_NO_MBOTS`) |

## GPT 6.3 Astra security audit & UI/UX polish highlights

- **6 security & reliability fixes applied and verified (`eb0cce9`):** single-use atomic approval state transitions eliminating duplicate/stale execution races, hardened risk classification against misleading server annotations & mixed-case ambiguity, blocked redirect credential leaks & unsafe URLs, bounded gateway connections/HTTP bodies/stdio output, fixed Windows DPAPI compilation & Unix `0600` symlink/hardlink defenses (plus 6 new Rust security tests), and verified clean Windows & Linux builds.
- **UI/UX & perf polish verified across all 5 screenshots (`docs/buckets/b5/`, `c87c84f`):** added per-conversation **`● Needs approval`** sidebar indicators, Direct MCP server editing, bold currency emphasis on `Moves money` cards, clearer plain-English safety copy, deferred app hydration after `reportReady()`, and shaved entry JS from `95.38 kB` → **`89.79 kB` gzip**.

## Charter §6 security check (raised as promised for Connected Apps)

- **What M Bots enforces inside its built-in MCP Gateway:** every minion only sees apps explicitly switched on for them, newly enabled apps default to **Read only** (write tools hidden & hard-blocked), credentials never leave M Bots' private secret store (DPAPI on Windows / `0600` on Linux), and sending external messages, moving money, or updating external apps **always pauses for a single-use Approval Card** — even when the minion is in **Full access** mode.
- **Honest remaining boundary:** in **Full access** mode (Charter D9), the underlying AI CLI still has independent local shell access outside M Bots' MCP Gateway, and any custom Direct MCP server you install must itself be trusted. For minions processing untrusted external emails or web content, switching that minion to **Ask** or **Auto-accept edits** in the chat header narrows shell/file autonomy while keeping Read-only Connected Apps and Approval Cards working cleanly.

## Goal check (Charter §2)

Signature Moment #3 (*Real actions*) lands with both **power and trust**: a business owner connects Gmail, Slack, Stripe, QuickBooks, HubSpot, or custom MCP servers in minutes, grants each role only the apps it needs (starting Read-only), and watches their Sales Exec or CFO prepare real emails and invoices that pause for a crisp, scannable Approval Card before anything leaves the company — all verified live on Codex inside a `2.66 MB` Windows / `4.11 MB` Linux `.deb` app that cold-starts in ~1.5 s.

## Open notes / carried forward

- **Live Windows execution & post-B7 hands-on test:** compiled, tested (including Windows DPAPI secret storage), and packaged cleanly on `windows-latest` CI (`49103278418`); full hands-on end-to-end owner testing remains scheduled after B7.

## Decision needed from you

- **Approve merging `b5-actions` into `main`**, then I'll present the plan (starting with the short AI-agent browser architecture spike per Charter §6 & DEC-10) for **B6: Minion browser** (separate browser per minion + Show Me workflow recorder).

## Resolution (owner approved 2026-12-13)

- `b5-actions` merged into `main` (`5738bcf`). Completed the B6 Chromium CDP spike and drafted [B6-PLAN.md](B6-PLAN.md).
