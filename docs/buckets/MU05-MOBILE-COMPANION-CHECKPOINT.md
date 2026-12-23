# Bucket `MU.05` — Owner Checkpoint: M Bots Mobile Companion API (`muse.*` over `mbots-mobile-v1`)

- **Status:** Approved by owner (2026-12-24)
- **Branch:** `mu-05-mobile-companion-api` (branched from approved `mu-04-telegram-whatsapp` at `be943ca`, schema v28 preserved — zero schema bump)
- **Plan:** [MU05-MOBILE-COMPANION-PLAN.md](file:///C:/AI%20database/Mbot/docs/buckets/MU05-MOBILE-COMPANION-PLAN.md)
- **Master Roadmap:** [M-MUSE-PLAN.md](file:///C:/AI%20database/Mbot/docs/M-MUSE-PLAN.md)
- **Exported Mobile Contract:** [shared/mobile-protocol/muse-v1.json](file:///C:/AI%20database/Mbot/shared/mobile-protocol/muse-v1.json) · [shared/mobile-protocol/index.ts](file:///C:/AI%20database/Mbot/shared/mobile-protocol/index.ts)
- **Visual Gallery:** [docs/buckets/mu-05/index.html](file:///C:/AI%20database/Mbot/docs/buckets/mu-05/index.html)
- **Performance Record:** [docs/buckets/mu-05/performance.json](file:///C:/AI%20database/Mbot/docs/buckets/mu-05/performance.json)

---

## 1. What Shipped in `MU.05`

1. **E2EE `muse.*` RPC Namespace & Live Push Broadcasts ([mobile_gateway.rs](file:///C:/AI%20database/Mbot/src-tauri/src/mobile_gateway.rs), [muse_messengers.rs](file:///C:/AI%20database/Mbot/src-tauri/src/muse_messengers.rs), [lib.rs](file:///C:/AI%20database/Mbot/src-tauri/src/lib.rs)):**
   - **Zero schema bump** (preserves schema v28 across all 63 tables & 102 verified indexes) and **zero new dependencies**. Phone Access stays strictly **OFF by default** (`enabled = 0`, zero sockets bound at startup).
   - Extends `mbots-mobile-v1` (X25519 + HKDF-SHA256 + ChaCha20-HMAC-SHA256 over WebSocket port `48164`) with **14 encrypted `muse.*` calls** (`museNamespaceVersion: "muse-v1"` advertised in `host.identity` and `MobileGatewayOverview`):
     - **7 Read-only calls (`read_only` & `full_control`):** `muse.overview`, `muse.threads.list`, `muse.messages.list`, `muse.tasks.list`, `muse.spaces.list`, `muse.heartbeats.list`, `muse.approvals.list`.
     - **7 Control calls (`full_control` strictly required — `read_only` phones receive `scope_denied` + audit log):** `muse.send`, `muse.tasks.stop`, `muse.proposals.resolve`, `muse.spaces.create`, `muse.spaces.toggle_checklist`, `muse.heartbeats.acknowledge`, `muse.approvals.resolve` (supports `muse_proposal`, `action_approval`, and `messenger_high_risk` payments/destructive actions locked out of Telegram/WhatsApp).
   - Adds **`MobileGatewayRuntime::broadcast_event`** pushing encrypted **`muse.delta`**, **`muse.task.updated`**, **`muse.heartbeat`**, and **`muse.approval.requested`** binary frames over live paired phone sockets, wired into mobile RPC responses, background Heartbeat alerts, and high-risk Telegram/WhatsApp approval locks.
   - Strictly enforces zero secret egress: AI provider tokens, Connected App OAuth secrets, browser cookies, Telegram/WhatsApp tokens, and Voice cloud keys never leave the desktop host.
2. **Versioned Companion Contract for Separate MBOT Mobile App ([muse-v1.json](file:///C:/AI%20database/Mbot/shared/mobile-protocol/muse-v1.json), [index.ts](file:///C:/AI%20database/Mbot/shared/mobile-protocol/index.ts)):**
   - Exports a complete JSON Schema (Draft 2020-12) + RPC/Event catalog (`shared/mobile-protocol/muse-v1.json`) and matching TypeScript interfaces (`shared/mobile-protocol/index.ts`) ready for direct consumption by the separate MBOT Mobile app repository.
3. **Strictly Lazy Desktop UI ([PhoneAccessView.tsx](file:///C:/AI%20database/Mbot/src/components/PhoneAccessView.tsx), [MuseWorkspace.tsx](file:///C:/AI%20database/Mbot/src/components/MuseWorkspace.tsx), [App.tsx](file:///C:/AI%20database/Mbot/src/App.tsx), [mobileGatewayApi.ts](file:///C:/AI%20database/Mbot/src/lib/mobileGatewayApi.ts), [browserMobileGateway.ts](file:///C:/AI%20database/Mbot/src/lib/browserMobileGateway.ts)):**
   - Adds the **M Muse Mobile Companion API (`muse-v1`)** card inside lazy `PhoneAccessView` (`Copy details`, expandable `Inspect calls` drawer showing all 14 calls & 4 live events, and `Full control` vs `Read only` scope guide) plus a 1-click **Mobile App · Phone Access** jump from M Muse's left sidebar.
   - **Zero bytes** of `MuseWorkspace`, `PhoneAccessView`, or `mobileGatewayApi` loaded on initial 50-bot Full M Bots startup.

---

## 2. Verification Summary

| Verification Gate | Result | Exact Evidence |
|---|---|---|
| Rust Clippy (`--locked --all-targets -- -D warnings`) | **PASS** | `0` errors, `0` warnings |
| Rust Unit & Live E2EE WebSocket Tests (`cargo test --locked -- --test-threads=4`) | **PASS** | **155 / 155 passed** (`7` live-CLI ignored, `0` failed), including live loopback E2EE WebSocket test `mobile_gateway::tests::mu05_muse_mobile_companion_e2ee_rpcs_streaming_events_scope_lock_high_risk_approval_and_zero_secret_leak` |
| 3-Timezone Rust Checks (`UTC`, `America/New_York`, `Asia/Kolkata`) | **PASS** | `usage_dashboard::tests` (14) and `mobile_gateway::tests` (5) passed in all 3 zones |
| Frontend ESLint, TypeScript & Vite Build | **PASS** | `0` ESLint errors, `0` TS errors; `index-BmeTwiK_.js` = `120,338 B` gzip; lazy `MuseWorkspace-CJcahfAR.js` = `36,952 B` gzip; lazy `PhoneAccessView-DIrNJda0.js` = `9,787 B` gzip |
| Full Vitest Suite (`--maxWorkers=2`) | **PASS** | **50 / 50 files, 208 / 208 tests passed** (including new [MU05MobileCompanion.test.tsx](file:///C:/AI%20database/Mbot/src/MU05MobileCompanion.test.tsx) validating `muse-v1.json` 1-to-1 parity) |
| Offline Chromium Walkthrough ([docs/buckets/mu-05/verify.mjs](file:///C:/AI%20database/Mbot/docs/buckets/mu-05/verify.mjs)) | **PASS** | `6` checks (`--capture`) + `1` check (`--no-provider --capture`), `0` console/page errors, `0` WCAG AA contrast issues, `0` overflow/jargon, verified **0 bytes** of M Muse / Phone Access JS loaded on 50-bot Full Team startup; all 6 PNGs visually inspected |
| Prior Bucket Playwright Regressions | **PASS** | All **20** suites passed (`mu-01`, `mu-02`, `mu-03`, `mu-04`, `b9-m01`, `v2-b05`, `v2-b07`, `v2-b07-5`, `v2-b09`–`v2-b20`; `v2-b08` skipped due to frozen 2026-12-20 clock, covered by `B08AutoFallback.test.tsx`) |
| Packaged Windows Build (`npm run tauri build`) | **PASS** | `mbots.exe` = `11,704,832 B` (`11.16 MiB`, SHA-256 `df10c13decfc718b42813222637278cb282bd44791c5ab3a7ae870412f76aaad`); NSIS installer `M Bots_0.1.0_x64-setup.exe` = **`4.20 MB`** (`< 100 MB`, SHA-256 `977e1c93caa41c145d11b814bb246d2e0ce2d2f27456b715b5d4fe29265d1f57`) |
| Real Packaged 3-Binary Continuity & Upgrade/Rollback ([upgrade.py](file:///C:/AI%20database/Mbot/docs/buckets/mu-05/upgrade.py)) | **PASS** | `28 (mbots-mu04.exe) → 28 (MU.05)` zero-drift continuity across ALL **63/63** populated tables & `16/16` workspace files exact (`mobile_gateway_config.enabled = 0`); `8 (mbots-b7.exe) → 28 → reopen → restored 8` (`16/16` tables exact) |
| Official Scrubbed 50-Bot Windows Perf (`scripts/perf/run.mjs`) | **PASS** | Cold start median **`1,101 ms`** (`[1101, 1095, 1139, 1128, 1056]`, budget `<= 2,000 ms`); installer **`4.20 MB`** (`< 100 MB`); warm bot switching **`33.3 ms` median / `34.4 ms` p95** (`<= 100 ms`); idle RAM **`761.11 MB`** reported across 17 processes (**`426.99 MB`** M Bots + 6 WebView2 processes, `mbots.exe` = `30.32 MB`; remaining `334.12 MB` came from 10 unrelated host `copilotapp*.exe` processes sharing Windows' WebView2 pool) |

---

## 3. Honest Disclosures & M Muse Track Completion

- **Live Mobile Protocol Verification vs Separate Mobile Repo:** The Rust E2EE WebSocket gateway was tested live end-to-end over loopback TCP/RFC-6455 WebSocket with real X25519 + ChaCha20-HMAC-SHA256 encryption across both `read_only` and `full_control` clients (`mobile_gateway::tests::mu05_*`). Client UI integration inside the separate MBOT Mobile app repository will consume the exported [shared/mobile-protocol/muse-v1.json](file:///C:/AI%20database/Mbot/shared/mobile-protocol/muse-v1.json) and [shared/mobile-protocol/index.ts](file:///C:/AI%20database/Mbot/shared/mobile-protocol/index.ts).
- **Independent GPT-6.3 Astra Review:** Deferred while the ChatGPT subscription for `codex` is paused (no substitute model was used).
- **Platform Scope:** Native packaged build, 3-binary continuity/rollback, and 50-bot perf were verified on Windows 11 x64 (`win32`); Linux packaging remains to be run on a Linux host.
- **M Muse Track Status (`MU.01`–`MU.05`):** With `MU.05` complete, all 5 buckets of the [M-MUSE-PLAN.md](file:///C:/AI%20database/Mbot/docs/M-MUSE-PLAN.md) roadmap are implemented and verified, awaiting your approval on `MU.05` (and any instructions on pushing, merging, or updating your locally installed M Bots app).
