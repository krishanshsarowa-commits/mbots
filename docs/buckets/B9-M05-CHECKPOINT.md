# Bucket M.05 Checkpoint — Hire / Create Bots, Bot Management, M Muse Pinned Spaces & Connected Apps (`#4`)

- **Branch:** `b9-m05-hire-bots-apps-spaces` (from `101f20a`)
- **Mobile Version:** `0.5.0` (Android `versionCode: 5`)
- **Status:** Built & verified — **awaiting owner approval before planning Bucket M.06**
- **Charter:** [B9-MOBILE-CHARTER.md](../B9-MOBILE-CHARTER.md) · **Plan:** [B9-M05-PLAN.md](B9-M05-PLAN.md)

---

## 1. What Was Built

### A. Desktop E2EE Gateway & Shared Wire Protocol (`0` new Rust crates, `0` schema bump, `0` desktop startup bytes)
1. **Shared Contract (`shared/mobile-protocol/index.ts`):**
   - Added `MANAGE_MOBILE_RPC_METHODS` (`roles.list`, `roles.create`, `minions.create`, `minions.profile.get`, `minions.update`, `minions.instructions.set`, `minions.memory.set`, `apps.list`, `apps.permission.set`, `muse.spaces.toggle_pin`, `muse.spaces.delete`) alongside existing `muse.spaces.list`, `muse.spaces.create`, and `muse.spaces.toggle_checklist`.
   - Added typed models: `MobileRoleSummary`, `MobileSafeProviderAccount`, `MobilePairedComputerOption`, `MobileAppAccessMode`, `MobileConnectedAppSummary`, `MobileMinionAppPermission`, `MobileMinionDetail`, `MobileMinionProfileResult`, and `MobileMuseSpace*`.
2. **Rust Desktop Gateway (`src-tauri/src/mobile_gateway.rs`):**
   - Wired all 11 new M.05 RPC handlers directly onto desktop's existing `service::create_minion_impl`, `update_minion_impl`, `get/set_minion_instructions_impl`, `get/set_minion_memory_impl`, `get_minion_run_log_impl`, `db.create_role`, `db.set_minion_permission`, `db.set_minion_primary_choice`, `db.set_minion_assigned_computer`, `db.set_minion_pinned`, `db.set_minion_app_permission`, and `muse_spaces::*`.
   - **Strict Secrets Boundary (`D-M5`):** `safe_connected_app_json` explicitly omits `config_json`, OAuth tokens, Composio keys, and MCP env/headers so credentials never cross the mobile wire.
   - **Scope Lock:** `read_only` sessions can read roles, bot profiles, Connected App health, and Spaces, while all write RPCs return `scope_denied`.
   - Seeded `Gmail`, `Stripe`, and `Slack` Connected Apps (including secret canaries in `config_json` for leak assertions) and initial bot permissions in `run_mobile_gateway_test_harness()`.

### B. M Bots Mobile (`mobile/`, v0.5.0 / Android `versionCode: 5`)
1. **Hire / Create Bot (`mobile/app/hire-bot.tsx` & `mobile/src/components/PixelLookPicker.tsx`):**
   - Opened from **`+ Hire`** in the `YOUR TEAM` header inside the `M BOTS` area.
   - Name input, built-in & custom Role picker with inline **`+ Custom Role`** creator, interactive **12-character × 9-palette Pixel Look Picker**, permission level (`Ask first` / `Auto edits` / `Can act`), AI model (`Auto` or signed-in desktop provider accounts), computer assignment (`Host PC` / paired peers / `Auto`), and initial `AGENTS.md` instructions.
   - Strictly live-verified (`D-M4`): never queued offline and blocked in `read_only` mode.
2. **Bot Profile & Management (`mobile/app/bot/[minionId].tsx`):**
   - Accessible via the sliders manage button on every `MinionRow` and from the 1-on-1 bot chat header.
   - 5 segmented tabs: **Overview** (rename, pin toggle, pixel look, role, permission level, model/Auto, computer assignment), **Apps (`#4`)** (live per-bot `Off` / `Read only` / `Can act` switches), **Instructions** (`AGENTS.md` editor), **Memory** (`MEMORY.md` editor), and **Run Log** (`RUN-LOG.md` monospace viewer).
3. **Connected Apps Overview (`mobile/app/apps.tsx`):**
   - Accessible via **`Apps (N)`** on Team Home; displays desktop-only credentials notice (`D-M5`), summary KPIs (`TOTAL APPS`, `CONNECTED`, `BOT GRANTS`), live app health & tool counts, error banners for apps needing desktop re-auth (`Slack`), and a fast per-bot `Off` / `Read` / `Can act` matrix.
4. **M Muse Pinned Spaces (`mobile/app/(tabs)/index.tsx` M Muse area + `mobile/app/spaces/[spaceId].tsx`):**
   - Lives cleanly inside the separate **`• M MUSE ⇄`** area (zero clutter added to M Bots).
   - Displays **PINNED SPACES** cards with pin status & badge count, inline **`+ New Space`** prompt builder, and a Space detail screen rendering live metric tiles, list items, interactive **Checklist** checkboxes (`toggleMuseChecklist`), and Pin/Unpin + Delete actions.
5. **Offline SQLite Cache (`mobile/src/storage/offlineDb.ts` & `mobile/src/store/mobileStore.ts`):**
   - Added WAL tables `cached_roles`, `cached_apps`, and `cached_muse_spaces` for instant offline viewing; all M.05 write mutations remain strictly live-verified (`D-M4`).

---

## 2. Verification Matrix

| Check | Result |
|---|---|
| Rust `cargo clippy --locked --all-targets -- -D warnings` | **PASS** (`0` warnings) |
| Rust `mobile_gateway` tests (incl. `b9_m05_hire_bot_profile_apps_permissions_spaces_and_zero_secret_leak`) | **10/10 PASS** |
| Full Rust unit suite (`cargo test --locked -- --test-threads=4`) | **159/159 PASS** (`0` failed) |
| Desktop ESLint + TypeScript (`npm run lint`, `npm run typecheck`) | **PASS** (`0` errors) |
| Desktop Production Bundle (`npm run build`) | **PASS** — `dist/assets/index-*.js` unchanged at **`422.85 kB`** (`0` startup bytes added) |
| Desktop Vitest (`npx vitest run --maxWorkers=2`) | **50/50 files (208 tests) PASS** |
| Playwright Regressions (`B9-M01` + `MU-05`) | **15/15 PASS** (`B9-M01`) + **6/6 PASS** (`MU-05`) |
| Mobile TypeScript (`cd mobile && npm run typecheck`) | **PASS** (`0` errors) |
| Mobile Vitest + Live Rust↔TS E2EE Interop (`cd mobile && npm test`) | **19/19 PASS** (asserts zero leak across all 6 desktop secret canaries) |
| Android 15 Emulator Live Walkthrough (`MBots_Pixel_API35`, `x86_64`) | **10/10 PASS**, **`0` logcat crashes**, **`653 ms`** fresh / **`656 ms`** cached cold launch (`< 1,500 ms` budget) |
| Physical Phone APK (`mobile/dist-apk/mbots-mobile-arm64-v8a.apk`) | **`36.76 MB`** (`< 45 MB` budget) · SHA-256 `8A57FC586FCA9676AF881E9B50B522FCBA7645D7E5DD394B17AE2138B9D2F3A6` |
| Emulator APK (`mobile/dist-apk/mbots-mobile-x86_64.apk`) | **`38.42 MB`** · SHA-256 `BA5856178950E31F82C9F64939F427AEF489807F3AC6120D1C1D0E6E773EBB37` |

---

## 3. Decision-Drift Check (`D-M1`–`D-M7`)

- **D-M1 (Expo RN + Nothing OS):** Dark & Ceramic Light verified on Android 15 across Hire Bot, Bot Profile, Connected Apps, and M Muse Spaces with Colour/Mono pixel avatars.
- **D-M2 (Unified E2EE Gateway):** All M.05 RPCs run inside the same X25519 + HKDF-SHA256 + ChaCha20-HMAC-SHA256 encrypted frame channel.
- **D-M3 (Separate M Bots & M Muse Areas via Top-Left Switcher):** `+ Hire` & `Apps` stay cleanly in the `M BOTS` area; `PINNED SPACES` & `+ New Space` stay cleanly in the separate `M MUSE` area.
- **D-M4 (Offline Read Cache, Live-Only Writes):** Roles, apps, and Spaces cache in SQLite WAL for instant viewing; hiring, bot edits, permission changes, and Space mutations strictly require a live connection and are never queued offline.
- **D-M5 (Desktop-Only Secrets Boundary):** Verified in both Rust unit tests and live TS↔Rust E2EE tests that zero OAuth/Composio/Stripe/Slack `config_json` secrets ever leave desktop.
- **D-M7 (Budgets & Desktop Invariants):** `0` new Rust crates, `0` schema bump (v28), `0` desktop startup JS bytes added, `arm64` APK `36.76 MB` (`< 45 MB`), cold start `653 ms` (`< 1,500 ms`).

---

## 4. Next Step (Pending Owner Approval)
Upon explicit approval of Bucket M.05, we will present the plan for **Bucket M.06 — Usage Dashboard & Mobile CRM (`#1`)** and wait for approval before writing any code.
