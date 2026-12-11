# M Bots

Hire a team of AI minions with business roles (CEO, CFO, Sales Exec…) that chat with you, work together, take real actions in your apps and run on a schedule.

Fast and lightweight desktop app for **Windows and Linux**, built with Tauri 2, React 18, TypeScript, Tailwind CSS, Zustand, and bundled SQLite.

- Project charter: [docs/CHARTER.md](docs/CHARTER.md)
- Bucket plans and checkpoint results: [docs/buckets/](docs/buckets/)

## Prerequisites

- **Node.js 24+** and **npm**
- **Rust stable** via `rustup` (`source ~/.cargo/env`)
- **Linux system libraries** (Ubuntu/Debian):
  ```bash
  sudo apt install libwebkit2gtk-4.1-dev build-essential curl wget file libxdo-dev libssl-dev libayatana-appindicator3-dev librsvg2-dev patchelf
  ```

## Development

```bash
npm install
source ~/.cargo/env
npm run tauri dev
```

Frontend-only preview (without the Tauri shell):

```bash
npm run dev
```

## Quality gates

```bash
npm run lint
npm run typecheck
npm test
cargo clippy --manifest-path src-tauri/Cargo.toml -- -D warnings
cargo test --manifest-path src-tauri/Cargo.toml
```

## Release build & performance check

```bash
source ~/.cargo/env
# On 8 GB RAM machines, limit parallel Rust codegen jobs if needed:
CARGO_BUILD_JOBS=2 npm run tauri build
```

Built installers are written to `src-tauri/target/release/bundle/` (`.deb` and `.AppImage` on Linux; NSIS `.exe` on Windows).

Run the performance harness against the local release build:

```bash
# Full check: bundle sizes, median cold start (5 runs), idle RAM (50 seeded minions in isolated temp dirs)
npm run perf

# Bundle size check only (used in CI)
npm run perf:size
```

Budgets are defined in [scripts/perf/budgets.json](scripts/perf/budgets.json).

> Private. Independent of the Universal Ki codebase.
