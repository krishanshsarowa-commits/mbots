# Bucket B.16 Plan — Pair Computers on the Local Network

- **Status:** Proposed — awaiting explicit product owner approval before branching `b-v2-16-lan-pairing` or editing application code.
- **Base Branch / Commit:** `b-v2-15-crm-reports` (`8bd3ec6`, B.15 approved 21 December 2026)
- **Archived Reference Binaries (Windows 11):**
  - B.15 (schema 20): `mbots-b15.exe` (`10,163,200` bytes, SHA-256 `4601fa4a82ebbd75bc6d81d0b5df3557effda7534ba681ada91999665fbd5e55`)
  - B7 (schema 8, commit `9655da97`): `mbots-b7.exe` (SHA-256 `bb2331670d67f6136fef8569b1bf5f247ee21f133663d89e980b76822de28bde`)
- **Governance Note:** Operating independently as Gemini 4 Neon while the owner's ChatGPT subscription is paused (independent GPT-6.3 Astra review remains explicitly marked deferred; no substitute reviewer used). **Zero new npm or Rust dependencies**; zero modifications to protected baseline files.

---

## 1. Goal, Owner Checkpoint & Trust Model

**Owner checkpoint (verbatim from `docs/SECTION-B.md`):**
> *"Pair Windows and Linux, open the same bot and conversation, disconnect, reconnect and revoke one device. An unpaired machine cannot open the workspace."*

**Trust model (confirming `docs/SECTION-B.md` recommendation before build):**
- **Single-owner Home-computer model:** Computers are controlled by one owner. One designated **Home computer** holds the authoritative SQLite workspace (`mbots.db`) and coordinates schedules. Paired **Peer computers** access the workspace exclusively through Home's authenticated, encrypted M Bots service — never sharing SQLite/WAL files over SMB/NFS.
- **Offline behavior:** If Home goes offline, Peer marks shared workspace unavailable, preserves unsent local chat drafts without data loss, avoids silent conflicting offline edits, and reconciles cleanly once Home is reachable again.
- **Strictly off by default:** Local network hosting and LAN discovery stay **OFF** until the owner explicitly enables them in **Settings → Computers**. Zero listening sockets or LAN broadcasts run on initial startup (`0` startup latency penalty).
- **Host isolation:** Expose ONLY the authenticated M Bots workspace service. Browser control, approval gateways, connected-app credentials, and provider CLI sessions remain strictly on their host machine.

---

## 2. Scope & Architecture

### A. Additive SQLite Schema Migration 20 → 21 (`src-tauri/src/db.rs`)
- Bump `LATEST_SCHEMA_VERSION = 21`, keeping Migrations 1–20 and existing workspace files 100% untouched (cleanly reversible to schema 20 and schema 8).
- Add four additive tables + 6 targeted indexes (`71` total verified schema indexes; `42` tables total):
  1. **`local_device_identity`** (singleton row per installation): `device_id` (UUID), `display_name`, `platform` (`windows | linux | macos`), `fingerprint` (displayable SHA-256 identity fingerprint), `role` (`standalone | home | peer`), `lan_enabled` (`0 | 1`, default `0`), `lan_port` (default `48160` or ephemeral in tests), `discovery_enabled` (`0 | 1`, default `0`), `created_at`, `updated_at`.
  2. **`pairing_invites`** (Home computer only): `id`, `invite_code_hash` (SHA-256 of single-use secret — raw secret never stored in SQLite!), `scope` (`workspace_read | workspace_read_write`), `label`, `created_at`, `expires_at` (10-minute default TTL), `consumed_at`, `consumed_by_device_id`, `revoked_at`, `failed_attempts` (locked after 5 failed attempts).
  3. **`paired_computers`**: `device_id` (PK), `relation` (`peer_client | home_host`), `display_name`, `platform`, `fingerprint`, `scope` (`workspace_read | workspace_read_write`), `route_kind` (`lan`, forward-compatible with `tailscale | cloudflare` in B.18), `last_endpoint` (LAN `ip:port` for reconnect), `auth_token_hash` (on Home: SHA-256 hash only; raw per-device 256-bit `auth_token` lives strictly inside OS `SecretStore` — Windows DPAPI / Unix `0o600`), `status` (`paired | revoked`), `paired_at`, `last_seen_at`, `revoked_at`, `revoked_reason`.
  4. **`network_activity_log`**: append-only visible security & session audit log (`id`, `event_kind`, `device_id`, `device_name`, `route_kind`, `remote_addr`, `outcome` (`allowed | denied | revoked | disconnected | reconnected`), `detail`, `created_at`) — capped and paginated, never storing secrets or chat payloads.
- Forward-compatible with B.05/B.06 `computer_id` and B.09/B.17–B.19 device identity (and B9 phone identity).

### B. Zero-Dependency RFC-Verified Cryptography & Encrypted LAN Service (`src-tauri/src/lan_crypto.rs`, `src-tauri/src/lan_service.rs`, `src-tauri/src/lib.rs`)
1. **Auditable Pure-Rust Cryptography (`src-tauri/src/lan_crypto.rs` — zero new crates):**
   - Uses existing OS CSPRNG (`secrets::fill_os_random` — Windows `BCryptGenRandom` / Unix `/dev/urandom`), `secrets::constant_time_eq`, and `usage::sha256_bytes`.
   - Implements and unit-tests against official RFC test vectors:
     - **RFC 2104 / RFC 4231 HMAC-SHA256** and **RFC 5869 HKDF-SHA256**.
     - **RFC 7748 X25519** constant-time Montgomery ladder ephemeral Diffie-Hellman key exchange.
     - **RFC 8439 ChaCha20** + **HMAC-SHA256 Encrypt-then-MAC** framed session transport with separate HKDF-derived `c2s` / `s2c` encryption and MAC keys, monotonic 64-bit sequence numbers (rejecting replay, reordering, truncation, and tampering), and strict `4 MiB` frame cap.
2. **Expiring Single-Use Pairing & Mutual Device Authentication (`src-tauri/src/lan_service.rs`):**
   - **Home pairing invite:** Generates a 10-minute single-use invite token (`mbots-lan://1/<lan-ip>:<port>/<invite-id>/<base64url-secret>/<home-fingerprint-prefix>`) plus a short human-readable confirmation fingerprint so the owner confirms the exact Home device.
   - **Pairing handshake:** Peer dials Home over TCP, completes ephemeral **X25519** key agreement, proves knowledge of the pairing secret via transcript HMAC (never sending the secret in plaintext!), sends its `device_id` / `display_name` / `platform` / `fingerprint`. Home atomically verifies expiry, single-use status, and brute-force counter (`<= 5`), consumes the invite, mints a unique per-device 256-bit `auth_token`, stores only its hash in `paired_computers`, and returns the `auth_token` + Home identity strictly inside the encrypted session.
   - **Session handshake & strict unpaired rejection:** Every subsequent connection runs a fresh ephemeral X25519 handshake + mutual challenge-response proving Peer's `auth_token` against Home's `paired_computers` (`status = 'paired' AND revoked_at IS NULL`) and verifying Home's pinned `fingerprint`. Unpaired, expired, malformed, or revoked clients are immediately rejected (`PAIRING_REQUIRED` / `DEVICE_REVOKED`), logged in `network_activity_log`, and never served any workspace metadata or bot data.
   - **Live Revocation:** Revoking a device on Home sets `status = 'revoked'`, `revoked_at = now`, broadcasts/closes any active session handle for that `device_id` immediately, rejects all further RPC calls, and logs the revocation event.
   - **Optional On-Demand LAN Discovery:** Lightweight UDP LAN discovery probe/responder (strictly OFF until user enables Local Network Hosting on Home or clicks **Scan LAN** on Peer) returning ONLY non-sensitive `{ displayName, platform, fingerprintPrefix, port }` — never exposing bots, emails, or tokens.
3. **Shared Workspace Access Over Encrypted RPC (B.16 Scope):**
   - Authenticated encrypted RPC endpoints on Home:
     - `ping` / `session.info` (heartbeat & instant revocation detection)
     - `workspace.snapshot` (roles, minions, pinned order, threads, channels)
     - `threads.messages` (paginated conversation messages for any bot thread, preserving B.10 citation metadata)
     - `threads.send_note` (idempotent `client_message_id` message sync across Home and Peer — opening and reading/continuing the exact same bot and conversation across computers; note: remote CLI execution on a named computer belongs to **B.17**)
     - `channels.messages` (shared channel view)
   - **Peer Disconnect, Offline Draft Preservation & Reconnect:**
     - When Home disconnects or becomes unreachable, Peer marks the active shared connection **Offline — Home computer unreachable**, disables remote workspace mutations cleanly while **keeping unsent local chat drafts intact**, and offers one-click **Reconnect**.
     - On reconnect, Peer opens a fresh encrypted session, reconciles latest bots/threads/messages from Home without duplicating messages, or surfaces an explicit **Access revoked** state if Home revoked the device while offline.

### C. Strictly Lazy Nothing OS UI (`src/components/ComputersView.tsx`, `src/lib/computersApi.ts`, `src/lib/browserComputers.ts`, `src/stores/computersStore.ts`, `src/components/ProfileMenuItems.tsx`, `src/components/Sidebar.tsx`, `src/App.tsx`)
- Keep **three connection types distinct** (`AI Providers` · `Paired Computers` · `Connected Apps`):
  - Add **Computers** entry inside Settings (`ProfileMenuItems.tsx`, right below `AI Providers` — keeping the 8-item primary left rail untouched and uncluttered!) plus a crisp **Workspace source chip** (`Home: <Name> · Online/Offline` or `Local`) visible only when paired/active so the owner always knows which computer holds the workspace.
  - Keep `ComputersView`, `computersApi`, `browserComputers`, and `computersStore` **strictly lazy-loaded** so **zero Computers JS loads on initial 50-bot Team startup**.
- **Computers Workspace (`ComputersView.tsx` — Nothing OS monochrome Swiss-grid):**
  - **This Computer card:** Editable computer name, platform badge (`Windows` / `Linux`), verified device fingerprint, and clean **Local Network Sharing (OFF by default)** toggle with LAN address & port (advanced port settings collapsed by default).
  - **Pair a Computer (Home side):** **Generate 10-minute invite** button (with scope selector `Read & chat` / `Full workspace`, live countdown timer, one-click Copy invite, and Cancel invite).
  - **Connect to a Home Computer (Peer side):** Paste invite code (or click **Scan local network** to discover nearby Home computers), review Home's verified fingerprint before confirming, then **Open Home workspace**, **Disconnect**, or **Reconnect**.
  - **Paired Devices list:** Shows each paired computer's name, OS (`Windows` / `Linux`), fingerprint, route (`LAN`), scope, last seen, live status (`Connected` / `Offline` / `Revoked`), and explicit **Revoke access** confirmation action.
  - **Visible Network Activity Log:** Filterable plain-English log of pairing invites, successful connections, unpaired rejections, disconnects, reconnects, and revocations.
- **Shared Bot & Conversation Experience:**
  - Opening a bot & thread while connected to Home opens Home's exact bot and conversation cleanly; disconnecting shows a calm **Home computer offline** banner while preserving any unsent message draft in the composer; reconnecting restores live sync seamlessly; revoking locks out the revoked computer immediately with a clear plain-English notice.

---

## 3. Explicit Exclusions (Deferred)
- Assigning a bot to run AI CLI turns remotely on a named computer, remote progress streaming, and cross-computer usage reconciliation (**B.17**).
- Tailscale grants and Cloudflare Tunnel/Access remote routes (**B.18**).
- Automatic workload distribution across multiple machines (**B.19**).
- Multi-user employee-owned RBAC or conflict-merging offline shared edits (unless requested below).
- Any new npm or Rust dependencies, merge to `main`, version bump, or public release.

---

## 4. Verification Plan
1. **Native Rust (`cargo clippy --locked --all-targets -- -D warnings`, `cargo test --locked`, 3-TZ check):**
   - Official RFC test vectors for HMAC-SHA256 (RFC 4231), HKDF-SHA256 (RFC 5869), X25519 (RFC 7748), and ChaCha20 (RFC 8439), plus tamper/replay/truncation rejection tests.
   - Migration `20 → 21` preserving all 38 prior tables and verifying all 71 indexes (`42` tables total).
   - **Live multi-instance encrypted TCP integration test (`lan_service::tests`):** Spins up real Home + Peer + Unpaired TCP actors on localhost verifying: (a) unpaired machine denied and logged; (b) expired/bad pairing code denied and locked out after 5 tries; (c) valid single-use pairing succeeds and cannot be reused; (d) Peer opens Home's exact bot & conversation over encrypted session; (e) Home disconnects → Peer detects disconnect and preserves local draft; (f) Home restarts → Peer reconnects and reconciles cleanly; (g) Home revokes Peer → immediate denial on active & future sessions.
2. **Frontend & Offline Chromium Playwright:**
   - `npm run lint` (`0`), `npm run typecheck` (`0`), `npm run build` (`0` warnings), full **39-file Vitest** suite including `src/B16Computers.test.tsx`.
   - `docs/buckets/v2-b16/verify.mjs` (`--capture` & `--no-provider --capture`, 5 scenes × dark/light × `1100×720`/`760×520` + `880×576` zoom + reduced motion + WCAG contrast + zero overflow + zero jargon + zero startup Computers JS), plus zero regressions across `v2-b05` through `v2-b15`.
3. **Real Windows 11 Packaged Verification:**
   - `npm run tauri build` (`M Bots_0.1.0_x64-setup.exe < 100 MB`), archive `mbots-b16.exe`.
   - Real 3-binary upgrade & rollback (`docs/buckets/v2-b16/upgrade.py`): `20 → 21 → 20` (`mbots-b15.exe` → B.16 → `mbots-b15.exe`) and `8 → 21 → 8` (`mbots-b7.exe` → B.16 → `mbots-b7.exe`).
   - Executable-isolated Windows 50-bot performance (`scripts/perf/run.mjs --skip-build` + `b16-win-perf.mjs` comparing `mbots-b15.exe` vs B.16 default-off vs B.16 paired-devices populated + warm switching).
   - **Honest cross-OS note:** Real encrypted TCP Home ↔ Peer pairing will be verified natively on Windows 11 (two isolated instances + unpaired rejection), while physical Windows ↔ Linux LAN testing across two separate machines will be noted explicitly as requiring a Linux peer (or WSL2/Linux CI verification) and revisited in B.20 cross-OS acceptance.
