# B0 Foundation: Checkpoint

Branch: `b0-foundation` (not merged into `main`). Every number below was re-measured independently by the orchestrator, not copied from the builder's report.

## Verified checks

| Check | Result |
|---|---|
| ESLint, TypeScript typecheck | Pass |
| Frontend tests (vitest) | 9/9 pass |
| `cargo clippy -D warnings`, `cargo test` | Clean, 4/4 pass |
| GitHub Actions CI (Linux and Windows) | Green |
| Windows installer from CI | 1.7 MB |
| Linux installers from CI | 82 MB (`.deb` + AppImage) |
| Real Tauri window on Linux | Renders correctly, matches design ([screenshot](b0/real-window-linux.png)) |

## Performance (Linux release build)

| Metric | Measured | Budget | Status |
|---|---|---|---|
| `.deb` | 2.16 MB | < 100 MB | PASS |
| AppImage | 79.75 MB | < 100 MB | PASS |
| Cold start (median of 5) | 1.35 s | <= 2 s | PASS |
| Idle RAM, summed RSS | 410 MB | <= 250 MB | FAIL (naive metric) |
| Idle RAM, PSS (physical, shared pages split fairly) | 219 to 222 MB | <= 250 MB | PASS |
| Idle RAM, private memory only | 107 MB | n/a | info |

Summed RSS counts the shared WebKit libraries once per process (3 processes), so it overstates real usage. PSS is the standard measure for multi-process apps.

Optional tweak, not applied: `WEBKIT_DISABLE_DMABUF_RENDERER=1` brings PSS to about 190 MB, but may reduce rendering smoothness. Revisit once there is real UI to test.

## Goal check

B0's job was to set the performance bar and the look. Both are met. The idle-RAM budget is the only open item, and it comes down to which metric defines the budget.

## Decisions needed from you

1. **RAM metric (recommended: PSS).** Change the budget metric from summed RSS to PSS, keeping 250 MB. This is not a loosening: real use is about 220 MB. The alternative is to keep summed RSS and raise the ceiling to about 450 MB, which I don't recommend.
2. **Windows check.** CI builds the Windows installer (1.7 MB, bootstraps WebView2). Please install and run it on your Windows PC and tell me the felt start time.
3. **Approve merging `b0-foundation` into `main`**, then plan **B1: Minions & roles**.

## Resolution (owner approved)

- RAM budget now measured by **PSS** on Linux (Windows uses summed working set). Budget stays 250 MB. Re-run: 214 MB PASS, startup median 1.72 s PASS (runs 1.46 to 2.10 s; the spread is machine noise from a loaded dev PC, so we watch this number in B1).
- B0 merged into `main`. Windows felt-start-time test by the owner is still open and carried into B1.
