# Bucket M.01 Owner Checkpoint — Desktop Mobile Bridge, Pairing & Phone Access UI

- **Status:** Approved by owner (2026-12-24)
- **Branch:** `b9-m01-mobile-gateway` (`1d9da75`; superseded as base for M.02+ by approved `mu-05-mobile-companion-api` `c6381fd`, schema v28)
- **Approved Plan:** [B9-M01-PLAN.md](B9-M01-PLAN.md)
- **Charter:** [B9-MOBILE-CHARTER.md](../B9-MOBILE-CHARTER.md)
- **New Desktop Dependencies:** **`0` new Rust crates · `0` new npm packages**
- **Schema Version:** **v25** (`51` tables, `108` explicit SQL indexes — 4 new mobile tables + 4 new indexes cleanly layered atop v24)

---

## 1. What Was Built

1. **Additive SQLite Schema Migration `24 → 25`** (`src-tauri/src/db.rs`):
   - `mobile_gateway_config` (singleton, `enabled = 0` strictly OFF by default, port `48164`, route selector, reserved `relay_url` for M.07)
   - `mobile_pairing_invites` (10-minute single-use route-bound invites, SHA-256 hashed codes, 5-attempt automatic lockout)
   - `paired_phones` (phone identity, Android/iOS platform, fingerprint, scope, last route, token hash, `paired | revoked`)
   - `mobile_activity_log` (visible audit log for every pair, connect, reconnect, disconnect, bad/expired/cross-route/tampered attempt, and revocation)
   - Clean reversible rollback helper `drop_v25_tables` tested end-to-end.
2. **Domain-Separated E2EE Crypto Reuse** (`src-tauri/src/lan_crypto.rs`):
   - Added `SessionCipher::derive_with_domain` (`mbots-mobile-v1`) and `encrypt_frame_body` (message-framed Encrypt-then-MAC `ChaCha20 + HMAC-SHA256` with monotonic 64-bit sequence numbers and directional nonces) while keeping B.16 LAN crypto 100% byte-identical.
3. **Shared Mobile Wire Protocol Contract (`mbots-mobile-v1`)** (`shared/mobile-protocol/index.ts`):
   - Compact `mbots-mobile://1?...` QR/deep-link URI builder & parser + `XXXX-XXXX` manual code formatter.
   - Typed handshake (`MobileClientHello`, `MobileServerHello`, `MobileHandshakeError`), encrypted RPC envelope (`pair.complete`, `ping`, `host.identity`, `workspace.summary`), and live event bus (`session.revoked`, `host.status_changed`).
4. **Pure-Rust RFC 6455 E2EE WebSocket Gateway** (`src-tauri/src/mobile_gateway.rs`, wired in `src-tauri/src/lib.rs`):
   - Zero sockets bound at startup when OFF (`enabled = 0`).
   - Unauthenticated `GET /health` exposes only safe protocol/host identity (zero workspace data, zero secrets).
   - Mutual HMAC-authenticated X25519 handshake over `GET /ws/mobile` — pairing codes and device tokens never travel in plaintext; 256-bit device token minted strictly inside E2EE (`pair.complete`) and stored in OS-encrypted `SecretStore`.
   - Active session registry pushes encrypted `session.revoked` and closes the live socket within milliseconds on **Revoke Access**, deletes the device token, and blocks all reconnects.
   - Zero desktop secrets (provider API keys, Connected App OAuth secrets, browser cookies) are ever serialized.
5. **Strictly Lazy Nothing OS Desktop UI** (`src/components/PhoneAccessView.tsx`, `src/lib/qrSvg.ts`, `src/lib/mobileGatewayApi.ts`, `src/lib/browserMobileGateway.ts`, `src/stores/mobileGatewayStore.ts`):
   - Pure-TypeScript zero-dependency ISO/IEC 18004 QR Code SVG encoder (Byte mode, EC Level M, Versions 1–14) rendered on a high-contrast white quiet zone for instant scanning in both Dark and Light themes.
   - Wired into **Settings → Phone Access** (`0` bytes loaded on initial 50-bot Team startup).

---

## 2. Verification Results (Windows 11 Native)

| Gate | Command / Script | Result |
|---|---|---|
| **Rust Clippy** | `cargo clippy --locked --all-targets -- -D warnings` | **PASS** (`0` warnings) |
| **Rust Tests** | `cargo test --locked` | **PASS** (`147` passed, `0` failed, `7` live-CLI/CDP ignored) — includes live loopback E2EE pairing, `pair.complete`, encrypted RPCs, zero-secret-leak canary check, token reconnect, cross-route block, 5-attempt lockout, tampered ciphertext rejection, instant live revocation kick, and schema `24 → 25` migration |
| **ESLint & TypeScript** | `npm run lint` & `npm run typecheck` | **PASS** (`0` errors, including `shared/mobile-protocol/index.ts`) |
| **Production Vite Build** | `npm run build` | **PASS** (`0` warnings; `index-*.js` `116.8 KiB` gzip; `PhoneAccessView` `8.79 KiB` gzip & `mobileGatewayApi` `2.65 KiB` gzip strictly lazy) |
| **Vitest Suite** | `npx vitest run --maxWorkers=4` | **PASS** (`45/45` files, `200/200` tests — including `qrSvg.test.ts` & `B9M01PhoneAccess.test.tsx`) |
| **Playwright M.01 Visual & A11y** | `node docs/buckets/b9-m01/verify.mjs --capture` | **PASS** (`15/15` checks, `0` console/page errors across dark & light × `1100×720`, `760×520`, `880×576`, `0` startup Phone Access JS) |
| **Playwright B.20 Regression** | `node docs/buckets/v2-b20/verify.mjs` | **PASS** (`25/25` checks, `0` errors, 5-minute walkthrough `2.60 s`) |
| **Windows Packaged Installer** | `npm run tauri build` | **PASS** — `mbots.exe` `10.71 MiB` (SHA-256 `52fde915…`), `M Bots_0.1.0_x64-setup.exe` **`4.05 MB`** (`< 100 MB` budget, SHA-256 `cd832eff…`) |
| **Real Upgrade & Rollback** | `python docs/buckets/b9-m01/upgrade.py mbots-b20-rc.exe mbots.exe` | **PASS** — `24 (B.20 RC) → 25 (B9 M.01) → 24 (B.20 RC)`: all `47` prior tables & `16` workspace files exact, `51` v25 tables / `108` indexes, Phone Access default OFF, real B.20 rollback relaunch clean |
| **50-Bot Performance** | `node scripts/perf/run.mjs --no-build` | **PASS** — **`528 ms`** median cold start (`560, 526, 547, 504, 528 ms`, budget `<= 2,000 ms`), `mbots.exe` RSS `30.09 MB` (`419.34 MB` 7-proc WebView2 working set) |

---

## 3. Explicit Decision-Drift Check (against `docs/B9-MOBILE-CHARTER.md`)

- **D-M2 (Unified E2EE WebSocket + HTTP Bridge):** Verified — pure-Rust RFC 6455 `/ws/mobile` + `/health` reuses `lan_crypto.rs` X25519 + ChaCha20-HMAC-SHA256 with `mbots-mobile-v1` domain separation; routes ready for LAN, Tailscale, Cloudflare, and reserved M.07 E2EE Relay.
- **D-M5 (Desktop-Only Secrets & Instant Revocation):** Verified — live canary test proves zero provider/Connected App secrets appear in any wire response; live revocation pushes encrypted `session.revoked`, drops the active socket immediately, deletes the stored token, and blocks reconnect.
- **D-M7 (Nothing OS Design, Zero Bloat & Budgets):** Verified — `0` new crates/packages, `0` startup Phone Access JS bytes, `4.05 MB` installer, `528 ms` 50-bot cold start, clean dark/light monochrome + QR UI.
- **Honest Scope Disclosures:** No Expo mobile app exists yet (**Bucket M.02**); no standalone E2EE Relay exists yet (**Bucket M.07**); physical phone camera scanning of the QR code will be verified live in **Bucket M.02** once the first installable Android `.apk` is built.
