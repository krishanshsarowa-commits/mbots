# Bucket `MU.03` — Plan: Voice Input & Realtime Voice Conversation Mode

- **Status:** Approved via Master Plan ([M-MUSE-PLAN.md](file:///C:/AI%20database/Mbot/docs/M-MUSE-PLAN.md)) & `MU.02` owner sign-off; implementing on `mu-03-voice-realtime`
- **Base:** `mu-02-spaces-heartbeats` (`f0b6e4e`, schema v27 — zero schema bump required)

## 1. Scope & Safety Guarantees
1. **Zero Schema Bump (Schema v27 Preserved):**
   - Stores non-secret voice preferences in `settings` (`muse_voice_config_json`).
   - Stores optional cloud Realtime API keys (`openai_realtime`, `gemini_live`) strictly inside M Bots' encrypted OS **`SecretStore`** (DPAPI on Windows, `0600` on Linux) — never in SQLite, never logged, never echoed back in plain text (only masked hints like `sk-...89ab`).
2. **Hybrid Zero-Cost Voice Architecture (`src-tauri/src/muse_voice.rs` + `src/lib/museVoiceEngine.ts`):**
   - **Built-in Voice (Default, Free, Zero Setup):** Uses OS/Web SpeechRecognition + SpeechSynthesis for instant push-to-talk dictation in the M Muse composer AND hands-free Realtime Voice Conversation Mode.
   - **Local Offline Mode (Optional):** Lets owners point to local Whisper (speech-to-text) and Piper (text-to-speech) executables with safe file-existence probing (zero shell execution on probe).
   - **Cloud Realtime Mode (Optional):** Supports user-supplied OpenAI Realtime or Gemini Live provider keys stored in OS `SecretStore`.
3. **Live Voice Experience & Safety (`src/components/MuseVoiceModal.tsx`):**
   - Minimalist Nothing OS monochrome + signal-red **Live Voice Orb** (`idle` / `listening` / `thinking` / `speaking`) with reduced-motion support.
   - **Instant Barge-In Interruption:** Speaking or clicking Interrupt stops M Muse mid-sentence immediately.
   - **Full Transcript Persistence & Approval Fencing:** Every spoken user turn and reply saves permanently into M Muse chat; proposals (hire bot / create schedule) and external app approvals NEVER bypass owner on-screen confirmation.
4. **Strictly Lazy UI & Zero New Dependencies:**
   - All voice engine & modal code stays inside the lazy `MuseWorkspace` chunk (**0 bytes** loaded on initial 50-bot Full M Bots startup).
   - Zero new npm or Rust dependencies; zero protected baseline files touched.
5. **Verification:**
   - Rust Clippy (`--all-targets -- -D warnings`), Cargo tests (`muse_voice::tests` + full suite) & 3-TZ verification, `MU03VoiceMode.test.tsx` + full Vitest suite, `docs/buckets/mu-03/verify.mjs` (`--capture` & `--no-provider --capture`, visual inspection of all captures), all 18 prior Playwright regressions (`mu-01`, `mu-02`, `b9-m01`, `v2-b05..v2-b20`), packaged Windows release build, real 3-binary continuity & upgrade/rollback (`27 → 27` zero-drift across all 59 tables + `8 → 27 → restored 8`), and official scrubbed 50-bot Windows perf.
