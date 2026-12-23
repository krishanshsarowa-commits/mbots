# Bucket `MU.03` — Owner Checkpoint: Voice Input & Realtime Voice Conversation Mode

- **Status:** Ready for owner review (awaiting explicit owner approval before starting `MU.04`)
- **Branch:** `mu-03-voice-realtime` (branched from `mu-02-spaces-heartbeats` at `f0b6e4e`, schema v27 preserved — zero schema bump)
- **Plan:** [MU03-VOICE-REALTIME-PLAN.md](file:///C:/AI%20database/Mbot/docs/buckets/MU03-VOICE-REALTIME-PLAN.md)
- **Master Roadmap:** [M-MUSE-PLAN.md](file:///C:/AI%20database/Mbot/docs/M-MUSE-PLAN.md)
- **Visual Gallery:** [docs/buckets/mu-03/index.html](file:///C:/AI%20database/Mbot/docs/buckets/mu-03/index.html)
- **Performance Record:** [docs/buckets/mu-03/performance.json](file:///C:/AI%20database/Mbot/docs/buckets/mu-03/performance.json)

---

## 1. What Shipped in `MU.03`

1. **Rust Voice Preferences & Encrypted OS Vault Backend ([muse_voice.rs](file:///C:/AI%20database/Mbot/src-tauri/src/muse_voice.rs), [lib.rs](file:///C:/AI%20database/Mbot/src-tauri/src/lib.rs)):**
   - **Zero schema bump** (preserves schema v27 across all 59 tables & 97 indexes). Non-secret voice settings live in `settings` (`muse_voice_config_json`), while optional Cloud Realtime keys (`openai_realtime`, `gemini_live`) live strictly inside M Bots' encrypted OS **`SecretStore`** (DPAPI on Windows, `0600` on Linux) — never written to SQLite and only returned as masked hints (`sk-…3322`).
   - Registers 4 Tauri commands (`get_muse_voice_config`, `update_muse_voice_config`, `set_muse_voice_api_key`, `probe_muse_voice_capabilities`) including safe regular-file probing for optional local Whisper & Piper paths without spawning shells.
2. **Hybrid Zero-Cost Voice Engine & Live Voice Conversation UI ([museVoiceEngine.ts](file:///C:/AI%20database/Mbot/src/lib/museVoiceEngine.ts), [MuseVoiceModal.tsx](file:///C:/AI%20database/Mbot/src/components/MuseVoiceModal.tsx), [MuseWorkspace.tsx](file:///C:/AI%20database/Mbot/src/components/MuseWorkspace.tsx), [museApi.ts](file:///C:/AI%20database/Mbot/src/lib/museApi.ts), [browserMuse.ts](file:///C:/AI%20database/Mbot/src/lib/browserMuse.ts), [museStore.ts](file:///C:/AI%20database/Mbot/src/stores/museStore.ts)):**
   - **Zero-setup Built-in Voice default** using native OS/Web SpeechRecognition + SpeechSynthesis for composer push-to-talk dictation (`Mic` button in M Muse composer) and hands-free Live Voice Conversation Mode (Nothing OS Live Voice orb, `Interrupt` barge-in, mute toggle, quiet-room text-to-speech fallback, and Settings tab for Built-in / Local Offline / Cloud Realtime).
   - **Full Transcript Persistence & Approval Fencing:** Every voice turn saves permanently into the active M Muse conversation; spoken proposals (hire bot / create schedule) and external approvals always require explicit on-screen owner confirmation.
   - **Strictly Lazy Loading:** All MU.03 code stays inside the lazy `MuseWorkspace` chunk (`27.86 kB` gzip; **0 bytes** loaded on initial 50-bot Full M Bots startup; entry `index-vO0SOrej.js` = `120.30 kB` gzip). Zero new npm or Rust dependencies; zero protected baseline files touched.

---

## 2. Verification Summary

| Verification Gate | Result | Exact Evidence |
|---|---|---|
| Rust Clippy (`--locked --all-targets -- -D warnings`) | **PASS** | `0` warnings |
| Rust Unit & Integration Tests (`cargo test --locked`) | **PASS** | **152 / 152 passed** (`7` live-CLI ignored, `0` failed), including `muse_voice::tests::mu03_voice_config_defaults_secret_store_isolation_and_local_binary_probe` |
| 3-Timezone Rust Checks (`UTC`, `America/New_York`, `Asia/Kolkata`) | **PASS** | `usage_dashboard::tests` (14) and `muse_voice::tests` passed in all 3 zones |
| Frontend ESLint, TypeScript & Vite Build | **PASS** | `0` ESLint errors, `0` TS errors; `index-vO0SOrej.js` = `120,298 B` gzip; `MuseWorkspace-BcYRN3D3.js` = `27,862 B` gzip |
| Full Vitest Suite (`--maxWorkers=2`) | **PASS** | **48 / 48 files, 205 / 205 tests passed** (including new [MU03VoiceMode.test.tsx](file:///C:/AI%20database/Mbot/src/MU03VoiceMode.test.tsx)) |
| Offline Chromium Walkthrough (`docs/buckets/mu-03/verify.mjs`) | **PASS** | `6` checks (`--capture`) + `1` check (`--no-provider --capture`), `0` console/page errors, `0` WCAG contrast issues, `0` overflow/jargon, verified **0 bytes** of M Muse / Voice JS loaded on 50-bot Full Team startup; all 6 PNGs visually inspected |
| Prior Bucket Playwright Regressions | **PASS** | All **18** suites passed (`mu-01`, `mu-02`, `b9-m01`, `v2-b05`, `v2-b07`, `v2-b07-5`, `v2-b09`–`v2-b20`; `v2-b08` skipped due to frozen 2026-12-20 clock, covered by `B08AutoFallback.test.tsx`) |
| Packaged Windows Build (`npm run tauri build`) | **PASS** | `mbots.exe` = `11,537,408 B` (`11.00 MiB`, SHA-256 `a7a4bf985904fb7d18793a8ab8fd4f27d7d0ca4c5eeccbc524701a92dac0d4d5`); NSIS installer `M Bots_0.1.0_x64-setup.exe` = `4.15 MB` (`< 100 MB`, SHA-256 `ec0d29e722ffd042cf2f611784d3ecd56bd71eaea66b08935d319cdf4dbe539b`) |
| Real Packaged 3-Binary Continuity & Upgrade/Rollback ([upgrade.py](file:///C:/AI%20database/Mbot/docs/buckets/mu-03/upgrade.py)) | **PASS** | `27 (mbots-mu02.exe) → 27 (MU.03)` zero-drift continuity across ALL **59/59** populated tables & `16/16` workspace files exact; `8 (mbots-b7.exe) → 27 → reopen → restored 8` (`16/16` tables exact) |
| Official Scrubbed 50-Bot Windows Perf (`scripts/perf/run.mjs`) | **PASS** | Cold start median **`1,198 ms`** (`[1308, 1224, 1198, 1169, 1097]`, budget `<= 2,000 ms`); installer **`4.15 MB`** (`< 100 MB`); idle RAM **`421.59 MB`** (`mbots.exe` = `30.30 MB`); warm bot switching **`33.2 ms` median / `34.9 ms` p95** (`<= 100 ms`) |

---

## 3. Honest Disclosures & Next Buckets

- **Offline / Headless Audio Verification:** Automated Vitest & headless Chromium suites exercise the full voice turn, transcript persistence, proposal gating, encrypted key masking, and Settings workflows cleanly using deterministic fallback/mock audio without requiring live microphone hardware or external cloud API spend.
- **Independent GPT-6.3 Astra Review:** Deferred while the ChatGPT subscription for `codex` is paused (no substitute model was used).
- **Platform Scope:** Native packaged build, continuity/upgrade/rollback, and 50-bot perf were verified on Windows 11 x64 (`win32`); Linux packaging remains to be run on a Linux host.
- **Queued Next (awaiting explicit owner approval):**
  - `MU.04`: Local-First Telegram & WhatsApp Connectors (OFF by default, Telegram Bot API long-polling + WhatsApp Cloud API / optional QR-link bridge, strict owner allowlist, tiered approval security).
  - `MU.05`: M Bots Mobile Companion API (`muse.*` over `mbots-mobile-v1` + exported `shared/mobile-protocol/muse-v1.json`).
