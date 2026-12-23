# Bucket `MU.04` — Plan: Local-First Telegram & WhatsApp Connectors

- **Status:** Approved via Master Plan ([M-MUSE-PLAN.md](file:///C:/AI%20database/Mbot/docs/M-MUSE-PLAN.md)) & `MU.03` owner sign-off; implementing on `mu-04-telegram-whatsapp`
- **Base:** `mu-03-voice-realtime` (`7fb6016`, schema v27 → v28)

## 1. Scope & Security Invariants
1. **Additive SQLite Schema Migration `27 → 28` (`src-tauri/src/db.rs`):**
   - Adds 4 tables (`muse_messengers`, `muse_messenger_sessions`, `muse_messenger_approvals`, `muse_messenger_log`) and 5 indexes → **63 tables, 102 verified schema indexes**.
   - Preserves all 27 prior migrations; BOTH Telegram and WhatsApp connectors default strictly **OFF (`enabled = 0`)** — zero sockets, zero polling threads, zero network calls at startup.
2. **OS SecretStore Isolation & Zero Port Forwarding (`src-tauri/src/muse_messengers.rs`):**
   - Telegram Bot API uses outbound HTTPS long-polling (`getUpdates` via existing `ureq` v3 + `rustls` — zero open ports, zero new crates).
   - WhatsApp supports official **Cloud API** (Phone Number ID + encrypted token) and an optional **Local QR Bridge** (strictly localhost/loopback URL validated + explicit disclosure banner).
   - All bot/access tokens live EXCLUSIVELY inside OS `SecretStore` (DPAPI / `0600`) — never written to SQLite, never echoed in plain text (masked hints only).
3. **Strict Owner Allowlist & Single-Use 6-Digit Pairing:**
   - Unpaired/non-allowlisted senders are immediately **denied** (`denied_unpaired`) and logged without ever reaching M Muse or any bot.
   - Single-use 6-digit pairing codes (10-min TTL, stored as SHA-256 hash only) bind one owner sender ID per connector; **Revoke** immediately locks out the sender and cancels pending messenger approvals.
4. **Tiered Human-in-the-Loop Approval Security:**
   - **Routine approvals** (e.g., Hire Bot / Schedule proposals or routine updates) can be approved/declined from Telegram (inline callback) or WhatsApp (single-use expiring 4-digit code like `APPROVE 4821` / `DECLINE 4821`).
   - **High-risk actions (payments & destructive actions)** send a notification to Telegram/WhatsApp while enforcing a **hard server-side lock** rejecting any approval coming from Telegram or WhatsApp (`denied_high_risk`) and requiring confirmation inside **M Bots Desktop or paired M Bots Mobile app**.
5. **Strictly Lazy UI & Verification:**
   - All MU.04 UI (`MuseMessengersModal.tsx`) stays inside the lazy `MuseWorkspace` chunk (**0 bytes** on initial 50-bot Full M Bots startup; zero new npm/Rust dependencies).
   - Verified with Rust Clippy, Cargo tests + 3-TZ checks, `MU04Messengers.test.tsx` + full Vitest suite, `docs/buckets/mu-04/verify.mjs` (`--capture` & `--no-provider --capture`, visual inspection of all captures), all 19 prior Playwright regressions (`mu-01..03`, `b9-m01`, `v2-b05..v2-b20`), packaged Windows release build, real 3-binary upgrade/rollback (`27 → 28 → restored 27` across all 59 populated tables & `8 → 28 → restored 8`), and official scrubbed 50-bot Windows perf.
