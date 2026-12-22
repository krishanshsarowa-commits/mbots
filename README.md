<div align="center">
  <img src="src-tauri/icons/128x128.png" alt="M Bots icon" width="84" height="84" />
  <h1>M Bots</h1>
  <p>
    <strong>Your local-first desktop AI team for running a small business.</strong><br />
    Hire business-role bots that chat, delegate, take approved actions in real apps, manage leads, track costs, and work across your own computers.
  </p>
  <p>
    <a href="#screenshots">Screenshots</a> ·
    <a href="#features">Features</a> ·
    <a href="#local-first-by-design">Security &amp; Safety</a> ·
    <a href="#performance">Performance</a> ·
    <a href="#download">Download</a> ·
    <a href="#development">Development</a> ·
    <a href="#documentation--roadmap">Roadmap</a>
  </p>
</div>

---

<div align="center">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="docs/buckets/v2-b20/captures/b20-02-walkthrough-library-chat-dark-1100x720.png" />
    <source media="(prefers-color-scheme: light)" srcset="docs/buckets/v2-b20/captures/b20-02-walkthrough-library-chat-light-1100x720.png" />
    <img alt="M Bots Team Chat with live pixel avatars and Library knowledge citations" src="docs/buckets/v2-b20/captures/b20-02-walkthrough-library-chat-dark-1100x720.png" width="100%" />
  </picture>
  <sub><em>Graphite dark and ceramic light themes — adaptive to your GitHub theme.</em></sub>
</div>

<br />

Built for **Windows and Linux** with **Tauri 2**, **Rust**, **React 18**, **TypeScript**, **Tailwind CSS**, **Zustand**, and bundled **SQLite**. Runs directly on top of your existing AI CLI accounts (**Codex**, **Claude Code**, **OpenCode**, and **Antigravity**) with no required M Bots cloud subscription.

---

## Features

| Workspace | What You Can Do |
|---|---|
| **Team** | Hire bots for built-in business roles (CEO, CFO, Sales Executive, Operations, and more) or generate a custom team with **Team Architect**. Chat in threaded conversations, collaborate in group **Channels** with `@mentions`, and delegate work down an **Org Chart**. |
| **Morning Briefing** | Review overnight scheduled results, exceptions, and pending **Approval Cards** in one view, jump back into original threads, or generate an executive digest. |
| **Calendar & Schedules** | Schedule recurring work in plain English (no cron syntax) alongside linked one-time CRM follow-up reminders across **Day**, **Week**, and **Month** views with DST and month-end handling. |
| **CRM** | Manage companies, contacts, unified communication history, drag-and-keyboard **Kanban** and **List** deal pipelines, review-gated automated customer follow-ups (with a built-in **Local Test Inbox**), explainable lead scoring, and multi-currency forecasts. |
| **Library** | Store uploads and bot deliverables with safe local previews, full **version history & restore**, role/bot access controls, and execution isolation for private company knowledge. |
| **Connected Apps & Browser** | Connect business tools (**Gmail**, **Google Calendar**, **Slack**, **Notion**, **HubSpot**, **Stripe**, **QuickBooks**, **Google Sheets**) or direct MCP servers with per-bot `Off` / `Read only` / `Can act` permissions, plus isolated per-bot CDP browser control and **"Show Me"** workflow recording. |
| **Usage & Auto Routing** | Inspect auditable per-attempt usage with **measured tokens**, **estimated prices**, **provider-reported charges**, and **shared subscription limits** kept strictly distinct. Use fixed model pins or deterministic **Auto** selection with budget warnings and safe fallback. |
| **Paired Computers** | Optionally pair your own Windows and Linux machines over encrypted **LAN** (`X25519` + `ChaCha20-HMAC-SHA256`), **Tailscale Grants**, or **Cloudflare Tunnel + Access**. Run bots remotely or enable opt-in **Automatic workload distribution** across eligible machines. |

---

## Screenshots

<details open>
<summary><strong>CRM Pipeline &amp; Deal Inspector</strong> — Empty-to-closed deal management, explainable lead scoring, and multi-currency forecasts</summary>
<br />
<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/buckets/v2-b20/captures/b20-01-walkthrough-crm-lead-dark-1100x720.png" />
  <source media="(prefers-color-scheme: light)" srcset="docs/buckets/v2-b20/captures/b20-01-walkthrough-crm-lead-light-1100x720.png" />
  <img alt="M Bots CRM Deals board and Deal Inspector" src="docs/buckets/v2-b20/captures/b20-01-walkthrough-crm-lead-dark-1100x720.png" width="100%" />
</picture>
</details>

<details>
<summary><strong>Review-Gated Follow-Ups &amp; Local Test Inbox</strong> — Separate draft revisions, owner decisions, and confirmed deliveries</summary>
<br />
<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/buckets/v2-b20/captures/b20-03-walkthrough-review-delivery-dark-1100x720.png" />
  <source media="(prefers-color-scheme: light)" srcset="docs/buckets/v2-b20/captures/b20-03-walkthrough-review-delivery-light-1100x720.png" />
  <img alt="M Bots CRM Follow-ups review inspector and Local Test Inbox" src="docs/buckets/v2-b20/captures/b20-03-walkthrough-review-delivery-dark-1100x720.png" width="100%" />
</picture>
</details>

<details>
<summary><strong>Unified Calendar &amp; Restart Recovery</strong> — One canonical occurrence shared across Calendar, Briefing, and CRM</summary>
<br />
<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/buckets/v2-b20/captures/b20-04-walkthrough-calendar-recovery-dark-1100x720.png" />
  <source media="(prefers-color-scheme: light)" srcset="docs/buckets/v2-b20/captures/b20-04-walkthrough-calendar-recovery-light-1100x720.png" />
  <img alt="M Bots Calendar month view synced with CRM follow-ups" src="docs/buckets/v2-b20/captures/b20-04-walkthrough-calendar-recovery-dark-1100x720.png" width="100%" />
</picture>
</details>

<details>
<summary><strong>Auditable Usage &amp; Cost Attribution</strong> — Breakdown by model, day, bot, account, and computer</summary>
<br />
<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/buckets/v2-b20/captures/b20-05-walkthrough-usage-dark-1100x720.png" />
  <source media="(prefers-color-scheme: light)" srcset="docs/buckets/v2-b20/captures/b20-05-walkthrough-usage-light-1100x720.png" />
  <img alt="M Bots Usage dashboard showing separate Estimated USD and Reported USD" src="docs/buckets/v2-b20/captures/b20-05-walkthrough-usage-dark-1100x720.png" width="100%" />
</picture>
</details>

<details>
<summary><strong>Multi-Computer Workload Distribution &amp; Offline Safety</strong> — Reassigns safe work, pauses pinned bots, never repeats uncertain actions</summary>
<br />
<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/buckets/v2-b19/captures/b19-03-offline-safety-dark-1100x720.png" />
  <source media="(prefers-color-scheme: light)" srcset="docs/buckets/v2-b19/captures/b19-03-offline-safety-light-1100x720.png" />
  <img alt="M Bots Paired Computers workload distribution offline safety log" src="docs/buckets/v2-b19/captures/b19-03-offline-safety-dark-1100x720.png" width="100%" />
</picture>
</details>

---

## Local-First by Design

- **Your data stays on your machine:** Conversations, CRM records, schedules, usage ledgers, and Library indexes live in local SQLite (`WAL` mode). Secrets are stored in owner-private host storage (Windows DPAPI / Unix `0600`).
- **Human approval for sensitive actions:** External emails, payments, CRM outreach, and sensitive browser clicks pause on explicit **Approval Cards**. Editing a draft automatically invalidates prior approval.
- **No duplicate external actions:** A unified side-effect fence ensures that provider crashes or network disconnects after an external action, approval, or delegation enter **Needs review** instead of retrying or reassigning automatically.
- **Execution isolation for private knowledge:** Protected Library files enforce provider-level workspace isolation (`Claude Code` and `OpenCode` permitted; unisolated CLIs blocked rather than leaking private files).
- **Opt-in networking:** Local network sharing, remote bot execution, Tailscale, Cloudflare Tunnel, and automatic workload distribution are all **OFF by default** with expiring single-use pairing invites, verified device fingerprints, instant revocation, and a visible Network Activity Log.

---

## Supported AI Providers

M Bots orchestrates your locally installed provider CLIs directly — credentials never leave their host computer.

| Provider | CLI Command | Multi-Account Profiles | Protected Library Isolation |
|---|---|---|---|
| **Claude Code** | `claude` | Isolated per-account config directories | Supported |
| **OpenCode** | `opencode` | Isolated per-account config directories | Supported |
| **Codex** | `codex` | Isolated per-account `CODEX_HOME` profiles | Blocked on restricted files |
| **Antigravity** | `agy` | System & isolated profiles | Blocked on restricted files |

---

## Performance

M Bots keeps startup fast by lazy-loading heavy feature surfaces (`CRM`, `Library`, `Calendar`, `Usage`, and `Paired Computers` load **0 bytes** on initial Team startup).

| Metric | Measured (2.0 RC · Windows 11) | B7 Reference (Linux) | Budget |
|---|---:|---:|---:|
| **Windows NSIS installer** (`x64`) | **3.99 MB** | — | `< 100 MB` |
| **Linux `.deb` / `.AppImage`** | *Pending Linux CI pass* | **4.39 MB** / **78.98 MB** | `< 100 MB` |
| **50-bot cold start** (scrubbed median of 5) | **501 ms** | **1,573 ms** | `<= 2,000 ms` |
| **50-bot full 2.0 stress cold start** *(120 Library, 950 CRM, 60 schedules, 6 peers, 300 workload items)* | **466 ms** | — | `<= 2,000 ms` |
| **Warm bot switching** (50 bots, 20 switches) | **33.2 ms** median (`34.2 ms` p95) | — | Fast interactive |
| **Entry JS bundle** (`dist/assets/index-*.js`) | **116.5 KiB** gzip | **92.5 KiB** gzip (B7) | Strictly lazy |

See [docs/buckets/v2-b20/performance.json](docs/buckets/v2-b20/performance.json) and [scripts/perf/budgets.json](scripts/perf/budgets.json) for full methodology and process breakdowns.

---

## Download

Preview installers for Windows and Linux are published on the [GitHub Releases](https://github.com/krishanshsarowa-commits/mbots/releases) page.

### Windows
1. Download the `*-setup.exe` installer from the latest release and run it.
2. **SmartScreen notice:** Preview installers are not code-signed yet, so Windows SmartScreen may show **"Windows protected your PC"**. Select **More info → Run anyway** to continue.
3. Microsoft WebView2 is installed automatically if not already present.

### Linux
- **Debian / Ubuntu (`.deb`):**
  ```bash
  sudo apt install ./M.Bots_*.deb
  ```
- **Portable AppImage (`.AppImage`):**
  ```bash
  chmod +x M.Bots_*.AppImage
  ./M.Bots_*.AppImage
  ```

### Verify Checksums
Each release includes `SHA256SUMS.txt` covering all attached installers:

```bash
# Linux
sha256sum -c SHA256SUMS.txt
```

```powershell
# Windows PowerShell
Get-FileHash ".\M Bots_0.1.0_x64-setup.exe" -Algorithm SHA256
```

---

## Development

### Prerequisites
- **Node.js 24+** and **npm**
- **Rust stable** via [`rustup`](https://rustup.rs/)
- **Linux system libraries** (Ubuntu / Debian):
  ```bash
  sudo apt install libwebkit2gtk-4.1-dev build-essential curl wget file \
    libxdo-dev libssl-dev libayatana-appindicator3-dev librsvg2-dev patchelf
  ```

### Run Locally

```bash
npm ci
npm run tauri dev
```

Frontend-only browser preview (no Tauri shell or local CLIs required):

```bash
npm run dev
```

### Quality Gates

```bash
# Frontend
npm run lint
npm run typecheck
npm test

# Rust backend
cargo clippy --locked --manifest-path src-tauri/Cargo.toml --all-targets -- -D warnings
cargo test --locked --manifest-path src-tauri/Cargo.toml
```

### Release Build & Performance Benchmark

```bash
# On 8 GB RAM machines, limit parallel Rust codegen jobs if needed:
CARGO_BUILD_JOBS=2 npm run tauri build
```

Built packages are written to `src-tauri/target/release/bundle/` (NSIS `.exe` on Windows; `.deb` and `.AppImage` on Linux).

```bash
# Full benchmark: bundle sizes, median cold start (5 runs), idle RAM (50 seeded bots)
npm run perf

# Bundle size check only
npm run perf:size
```

---

## Documentation & Roadmap

- **Project Charter:** [docs/CHARTER.md](docs/CHARTER.md)
- **M Bots 2.0 Roadmap (B.01–B.20):** [docs/SECTION-B.md](docs/SECTION-B.md)
- **2.0 Release Readiness & Open Gates:** [docs/buckets/V2-B20-RELEASE-READINESS.md](docs/buckets/V2-B20-RELEASE-READINESS.md)
- **Bucket Plans, Checkpoints & Interactive Galleries:** [docs/buckets/](docs/buckets/)
