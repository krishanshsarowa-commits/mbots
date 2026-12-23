# Bucket `MU.04` — Owner Checkpoint: Local-First Telegram & WhatsApp Connectors

- **Status:** Approved by owner (2026-12-24)
- **Branch:** `mu-04-telegram-whatsapp` (branched from `mu-03-voice-realtime` at `7fb6016`, schema v27 → v28)
- **Plan:** [MU04-TELEGRAM-WHATSAPP-PLAN.md](file:///C:/AI%20database/Mbot/docs/buckets/MU04-TELEGRAM-WHATSAPP-PLAN.md)
- **Master Roadmap:** [M-MUSE-PLAN.md](file:///C:/AI%20database/Mbot/docs/M-MUSE-PLAN.md)
- **Visual Gallery:** [docs/buckets/mu-04/index.html](file:///C:/AI%20database/Mbot/docs/buckets/mu-04/index.html)
- **Performance Record:** [docs/buckets/mu-04/performance.json](file:///C:/AI%20database/Mbot/docs/buckets/mu-04/performance.json)

---

## 1. What Shipped in `MU.04`

1. **Additive SQLite Schema Migration `27 → 28` ([db.rs](file:///C:/AI%20database/Mbot/src-tauri/src/db.rs)):**
   - Wrapped in `BEGIN IMMEDIATE` (`LATEST_SCHEMA_VERSION = 28`), adding 4 tables (`muse_messengers` seeded with `telegram` and `whatsapp` strictly `enabled = 0`, `muse_messenger_sessions`, `muse_messenger_approvals`, `muse_messenger_log`) and 5 verified schema indexes (**63 tables, 102 verified schema indexes** total).
   - Cleanly reversible to schema 27 (`mbots-mu03.exe`) and schema 8 (`mbots-b7.exe`) via `drop_v28_tables`.
2. **Pure-Rust Local-First Telegram & WhatsApp Engine ([muse_messengers.rs](file:///C:/AI%20database/Mbot/src-tauri/src/muse_messengers.rs), [lib.rs](file:///C:/AI%20database/Mbot/src-tauri/src/lib.rs)):**
   - **Strictly OFF by default (`enabled = 0`):** Zero sockets, zero polling threads, and zero network activity at startup unless explicitly enabled by the owner (also stays strictly idle during `MBOTS_PERF_EXIT=1` perf probes).
   - **Zero new dependencies:** Reuses existing `ureq` v3 (`rustls`, `json`) for optional outbound Telegram Bot API HTTPS long-polling (`getUpdates` / `sendMessage`, zero port forwarding), existing OS `SecretStore` (DPAPI / `0600`) for encrypted bot/access tokens (masked hints only, never in SQLite), and existing `lan_crypto::hmac_sha256` for hashing 6-digit pairing codes and 4-digit approval codes.
   - **Loopback-Only WhatsApp Local QR Bridge Guard:** Validates optional local QR bridge URLs strictly to `127.0.0.1` / `localhost` / `::1`, blocking all remote bridge hosts.
   - **Strict Single-Owner Allowlist & Tiered Approval Security:** Unpaired senders are immediately denied and logged (`denied_unpaired`); 6-digit single-use pairing binds 1 owner per connector; routine approvals (such as hiring a specialist bot or creating a schedule) issue a single-use expiring 4-digit code (`APPROVE <code>` / `DECLINE <code>`); **payments (`money`) and destructive actions enforce a hard server-side lock (`blocked_desktop_only` / `denied_high_risk`)** requiring M Bots Desktop or paired Mobile confirmation; **Revoke access** locks out the sender immediately.
   - Registers 8 Tauri commands (`get_muse_messengers_overview`, `update_muse_messenger_config`, `set_muse_messenger_secret`, `create_messenger_pairing_code`, `revoke_messenger_sender`, `dispatch_messenger_approval_challenge`, `simulate_messenger_inbound`, `list_muse_messenger_log`) with clean `MuseMessengerRuntime::shutdown()` on app exit.
3. **Strictly Lazy Messaging UI & Full Offline Browser Parity ([MuseMessengersModal.tsx](file:///C:/AI%20database/Mbot/src/components/MuseMessengersModal.tsx), [MuseWorkspace.tsx](file:///C:/AI%20database/Mbot/src/components/MuseWorkspace.tsx), [museApi.ts](file:///C:/AI%20database/Mbot/src/lib/museApi.ts), [browserMuse.ts](file:///C:/AI%20database/Mbot/src/lib/browserMuse.ts), [museStore.ts](file:///C:/AI%20database/Mbot/src/stores/museStore.ts)):**
   - Adds a top-bar **Messaging** button inside M Muse opening a 3-tab modal (`Telegram` | `WhatsApp` | `Security Log`) with plain-English copy, OS vault token masking, Official Cloud vs Local QR Bridge selector + explicit policy disclosure, Owner Allowlist & 6-digit Pairing card, collapsible offline security tester, and chronological Security Log.
   - **Zero bytes added to initial Full Team startup:** All `MU.04` code stays inside the lazy `MuseWorkspace` chunk (`36.87 kB` gzip; entry `index-I_BS_EZk.js` = `120.32 kB` gzip; verified **0 bytes** of M Muse / Messengers JS requested on 50-bot Full Team load).

---

## 2. Verification Summary

| Verification Gate | Result | Exact Evidence |
|---|---|---|
| Rust Clippy (`--locked --all-targets -- -D warnings`) | **PASS** | `0` errors, `0` warnings |
| Rust Unit & Integration Tests (`cargo test --locked -- --test-threads=4`) | **PASS** | **154 / 154 passed** (`7` live-CLI ignored, `0` failed), including `db::tests::migration_27_to_28_adds_messenger_tables_defaults_off_and_preserves_mu02` and `muse_messengers::tests::mu04_telegram_whatsapp_allowlist_pairing_tiered_approval_high_risk_lock_and_revoke` |
| 3-Timezone Rust Checks (`UTC`, `America/New_York`, `Asia/Kolkata`) | **PASS** | `usage_dashboard::tests` (14), `migration_27_to_28`, and `mu04_telegram_whatsapp` passed in all 3 zones |
| Frontend ESLint, TypeScript & Vite Build | **PASS** | `0` ESLint errors, `0` TS errors; `index-I_BS_EZk.js` = `120,316 B` gzip; `MuseWorkspace-2_ggxTJl.js` = `36,873 B` gzip |
| Full Vitest Suite (`--maxWorkers=2`) | **PASS** | **49 / 49 files, 206 / 206 tests passed** (including new [MU04Messengers.test.tsx](file:///C:/AI%20database/Mbot/src/MU04Messengers.test.tsx)) |
| Offline Chromium Walkthrough ([docs/buckets/mu-04/verify.mjs](file:///C:/AI%20database/Mbot/docs/buckets/mu-04/verify.mjs)) | **PASS** | `7` checks (`--capture`) + `1` check (`--no-provider --capture`), `0` console/page errors, `0` WCAG AA contrast issues, `0` overflow/jargon, verified **0 bytes** of M Muse / Messengers JS loaded on 50-bot Full Team startup; all 6 PNGs visually inspected and polished |
| Prior Bucket Playwright Regressions | **PASS** | All **19** suites passed (`mu-01`, `mu-02`, `mu-03`, `b9-m01`, `v2-b05`, `v2-b07`, `v2-b07-5`, `v2-b09`–`v2-b20`; `v2-b08` skipped due to frozen 2026-12-20 clock, covered by `B08AutoFallback.test.tsx`) |
| Packaged Windows Build (`npm run tauri build`) | **PASS** | `mbots.exe` = `11,646,464 B` (`11.11 MiB`, SHA-256 `68c083cfd2a7e63782f321205c9e3e6ed1ff1e6559869f8218aaed9f58c19c5b`); NSIS installer `M Bots_0.1.0_x64-setup.exe` = `4.19 MB` (`< 100 MB`, SHA-256 `8d0da9dc864b5efc511bcda543f698bfaf21dc31174046058562461fd4253b14`) |
| Real Packaged 3-Binary Upgrade & Rollback ([upgrade.py](file:///C:/AI%20database/Mbot/docs/buckets/mu-04/upgrade.py)) | **PASS** | `27 (mbots-mu03.exe) → 28 (MU.04) → persist messenger rows across reopen → restored 27` (all **59/59** populated v27 tables exact, **63** v28 tables & **102** indexes, Telegram & WhatsApp seeded `enabled = 0`, `16/16` workspace files exact); `8 (mbots-b7.exe) → 28 → reopen → restored 8` (`16/16` tables exact) |
| Official Scrubbed 50-Bot Windows Perf (`scripts/perf/run.mjs`) | **PASS** | Cold start median **`1,181 ms`** (`[1181, 1242, 1141, 1099, 1205]`, budget `<= 2,000 ms`); installer **`4.19 MB`** (`< 100 MB`); idle RAM **`426.40 MB`** (`mbots.exe` = `30.27 MB`); warm bot switching **`33.3 ms` median / `34.1 ms` p95** (`<= 100 ms`) |

---

## 3. Honest Disclosures & Next Bucket

- **Offline / Simulated External Messaging Verification:** All automated Rust, Vitest, and headless Chromium suites verified the complete allowlist, 6-digit pairing, routine 4-digit proposal approval, high-risk payment Desktop-only lock, WhatsApp loopback-only bridge guard, OS `SecretStore` isolation, and instant Revoke logic **offline without live external Telegram BotFather or WhatsApp Cloud API credentials**. Live external Telegram/WhatsApp delivery requires supplying real owner bot/access tokens at runtime.
- **Independent GPT-6.3 Astra Review:** Deferred while the ChatGPT subscription for `codex` is paused (no substitute model was used).
- **Platform Scope:** Native packaged build, 3-binary upgrade/rollback, and 50-bot perf were verified on Windows 11 x64 (`win32`); Linux packaging remains to be run on a Linux host.
- **Queued Next (awaiting explicit owner approval):**
  - `MU.05`: M Bots Mobile Companion API (`muse.*` RPC & streaming events over `mbots-mobile-v1` + exported `shared/mobile-protocol/muse-v1.json`).
