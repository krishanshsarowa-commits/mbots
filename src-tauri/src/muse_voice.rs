//! Bucket MU.03: Voice Input & Realtime Voice Conversation Mode for M Muse.
//!
//! Security & storage invariants:
//! - Zero schema bump: non-secret voice preferences live in `settings` (`muse_voice_config_json`).
//! - Optional Cloud Realtime API keys (`openai_realtime`, `gemini_live`) live EXCLUSIVELY in
//!   M Bots' encrypted OS `SecretStore` (DPAPI on Windows / `0600` on Linux) — never written to
//!   SQLite, never echoed back in plain text (only masked hints are returned to the renderer).
//! - Local offline binary probing (`whisper`, `piper`) strictly checks regular file metadata on
//!   disk without spawning any shell or untrusted process.

use crate::db::Database;
use crate::secrets::SecretStore;
use serde::{Deserialize, Serialize};
use std::path::Path;

const VOICE_CONFIG_SETTING_KEY: &str = "muse_voice_config_json";
const OPENAI_VOICE_KEY_SECRET: &str = "muse_voice:openai_realtime_api_key";
const GEMINI_VOICE_KEY_SECRET: &str = "muse_voice:gemini_live_api_key";

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
struct StoredVoiceConfig {
    #[serde(default = "default_engine_mode")]
    engine_mode: String,
    #[serde(default = "default_cloud_provider")]
    cloud_provider: String,
    #[serde(default = "default_true")]
    auto_speak_replies: bool,
    #[serde(default = "default_true")]
    hands_free_loop: bool,
    #[serde(default = "default_true")]
    barge_in_enabled: bool,
    #[serde(default = "default_speech_rate")]
    speech_rate: f64,
    #[serde(default = "default_language")]
    language: String,
    #[serde(default)]
    voice_name: String,
    #[serde(default)]
    whisper_binary_path: String,
    #[serde(default)]
    piper_binary_path: String,
}

fn default_engine_mode() -> String {
    "browser_native".to_string()
}

fn default_cloud_provider() -> String {
    "openai_realtime".to_string()
}

fn default_true() -> bool {
    true
}

fn default_speech_rate() -> f64 {
    1.0
}

fn default_language() -> String {
    "en-US".to_string()
}

impl Default for StoredVoiceConfig {
    fn default() -> Self {
        Self {
            engine_mode: default_engine_mode(),
            cloud_provider: default_cloud_provider(),
            auto_speak_replies: true,
            hands_free_loop: true,
            barge_in_enabled: true,
            speech_rate: 1.0,
            language: default_language(),
            voice_name: String::new(),
            whisper_binary_path: String::new(),
            piper_binary_path: String::new(),
        }
    }
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct MuseVoiceConfigView {
    pub engine_mode: String,
    pub cloud_provider: String,
    pub auto_speak_replies: bool,
    pub hands_free_loop: bool,
    pub barge_in_enabled: bool,
    pub speech_rate: f64,
    pub language: String,
    pub voice_name: String,
    pub whisper_binary_path: String,
    pub piper_binary_path: String,
    pub whisper_detected: bool,
    pub piper_detected: bool,
    pub has_openai_key: bool,
    pub openai_key_hint: Option<String>,
    pub has_gemini_key: bool,
    pub gemini_key_hint: Option<String>,
}

#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct UpdateMuseVoiceConfigInput {
    #[serde(default)]
    pub engine_mode: Option<String>,
    #[serde(default)]
    pub cloud_provider: Option<String>,
    #[serde(default)]
    pub auto_speak_replies: Option<bool>,
    #[serde(default)]
    pub hands_free_loop: Option<bool>,
    #[serde(default)]
    pub barge_in_enabled: Option<bool>,
    #[serde(default)]
    pub speech_rate: Option<f64>,
    #[serde(default)]
    pub language: Option<String>,
    #[serde(default)]
    pub voice_name: Option<String>,
    #[serde(default)]
    pub whisper_binary_path: Option<String>,
    #[serde(default)]
    pub piper_binary_path: Option<String>,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct MuseVoiceCapabilities {
    pub built_in_available: bool,
    pub whisper_detected: bool,
    pub piper_detected: bool,
    pub cloud_ready: bool,
    pub summary: String,
}

fn mask_secret_hint(raw: &str) -> String {
    let chars: Vec<char> = raw.trim().chars().collect();
    if chars.len() <= 6 {
        return "••••••".to_string();
    }
    let prefix: String = chars.iter().take(3).collect();
    let suffix: String = chars[chars.len() - 4..].iter().collect();
    format!("{prefix}…{suffix}")
}

fn probe_regular_file(path_str: &str) -> bool {
    let trimmed = path_str.trim();
    if trimmed.is_empty() || trimmed.len() > 512 || trimmed.contains('\0') {
        return false;
    }
    let p = Path::new(trimmed);
    p.is_file()
}

fn load_stored_config(db: &Database) -> Result<StoredVoiceConfig, String> {
    let raw = db.get_setting(VOICE_CONFIG_SETTING_KEY)?;
    match raw {
        Some(text) if !text.trim().is_empty() => Ok(serde_json::from_str(&text).unwrap_or_default()),
        _ => Ok(StoredVoiceConfig::default()),
    }
}

fn build_view(stored: StoredVoiceConfig, secrets: &SecretStore) -> Result<MuseVoiceConfigView, String> {
    let openai = secrets.get(OPENAI_VOICE_KEY_SECRET)?;
    let gemini = secrets.get(GEMINI_VOICE_KEY_SECRET)?;
    let whisper_detected = probe_regular_file(&stored.whisper_binary_path);
    let piper_detected = probe_regular_file(&stored.piper_binary_path);

    Ok(MuseVoiceConfigView {
        engine_mode: stored.engine_mode,
        cloud_provider: stored.cloud_provider,
        auto_speak_replies: stored.auto_speak_replies,
        hands_free_loop: stored.hands_free_loop,
        barge_in_enabled: stored.barge_in_enabled,
        speech_rate: stored.speech_rate,
        language: stored.language,
        voice_name: stored.voice_name,
        whisper_binary_path: stored.whisper_binary_path,
        piper_binary_path: stored.piper_binary_path,
        whisper_detected,
        piper_detected,
        has_openai_key: openai.is_some(),
        openai_key_hint: openai.as_deref().map(mask_secret_hint),
        has_gemini_key: gemini.is_some(),
        gemini_key_hint: gemini.as_deref().map(mask_secret_hint),
    })
}

pub fn get_muse_voice_config(
    db: &Database,
    secrets: &SecretStore,
) -> Result<MuseVoiceConfigView, String> {
    let stored = load_stored_config(db)?;
    build_view(stored, secrets)
}

pub fn update_muse_voice_config(
    db: &Database,
    secrets: &SecretStore,
    input: UpdateMuseVoiceConfigInput,
) -> Result<MuseVoiceConfigView, String> {
    let mut cfg = load_stored_config(db)?;

    if let Some(mode) = input.engine_mode {
        let clean = mode.trim().to_ascii_lowercase();
        match clean.as_str() {
            "browser_native" | "local_offline" | "cloud_realtime" => cfg.engine_mode = clean,
            _ => return Err("Choose Built-in Voice, Local Offline, or Cloud Realtime.".to_string()),
        }
    }
    if let Some(provider) = input.cloud_provider {
        let clean = provider.trim().to_ascii_lowercase();
        match clean.as_str() {
            "openai_realtime" | "gemini_live" => cfg.cloud_provider = clean,
            _ => return Err("Choose OpenAI Realtime or Gemini Live.".to_string()),
        }
    }
    if let Some(v) = input.auto_speak_replies {
        cfg.auto_speak_replies = v;
    }
    if let Some(v) = input.hands_free_loop {
        cfg.hands_free_loop = v;
    }
    if let Some(v) = input.barge_in_enabled {
        cfg.barge_in_enabled = v;
    }
    if let Some(rate) = input.speech_rate {
        if !rate.is_finite() {
            return Err("Speech speed must be a valid number.".to_string());
        }
        cfg.speech_rate = (rate.clamp(0.75, 1.5) * 100.0).round() / 100.0;
    }
    if let Some(lang) = input.language {
        let clean = lang.trim();
        if !clean.is_empty() && clean.len() <= 24 {
            cfg.language = clean.to_string();
        }
    }
    if let Some(voice) = input.voice_name {
        cfg.voice_name = voice.trim().chars().take(120).collect();
    }
    if let Some(whisper) = input.whisper_binary_path {
        let clean = whisper.trim();
        if clean.contains('\0') {
            return Err("Enter a valid file path for Whisper.".to_string());
        }
        cfg.whisper_binary_path = clean.chars().take(512).collect();
    }
    if let Some(piper) = input.piper_binary_path {
        let clean = piper.trim();
        if clean.contains('\0') {
            return Err("Enter a valid file path for Piper.".to_string());
        }
        cfg.piper_binary_path = clean.chars().take(512).collect();
    }

    let serialized = serde_json::to_string(&cfg)
        .map_err(|e| format!("Failed to serialize voice preferences: {e}"))?;
    db.set_setting(VOICE_CONFIG_SETTING_KEY, &serialized)?;
    build_view(cfg, secrets)
}

pub fn set_muse_voice_api_key(
    db: &Database,
    secrets: &SecretStore,
    provider: &str,
    api_key: Option<&str>,
) -> Result<MuseVoiceConfigView, String> {
    let secret_key = match provider.trim().to_ascii_lowercase().as_str() {
        "openai_realtime" => OPENAI_VOICE_KEY_SECRET,
        "gemini_live" => GEMINI_VOICE_KEY_SECRET,
        _ => return Err("Choose OpenAI Realtime or Gemini Live.".to_string()),
    };

    match api_key.map(str::trim).filter(|s| !s.is_empty()) {
        Some(value) => {
            if value.len() < 8 || value.len() > 512 {
                return Err("Enter a valid provider key.".to_string());
            }
            secrets.set(secret_key, value)?;
        }
        None => {
            secrets.delete(secret_key)?;
        }
    }

    get_muse_voice_config(db, secrets)
}

pub fn probe_muse_voice_capabilities(
    db: &Database,
    secrets: &SecretStore,
) -> Result<MuseVoiceCapabilities, String> {
    let cfg = get_muse_voice_config(db, secrets)?;
    let cloud_ready = match cfg.cloud_provider.as_str() {
        "gemini_live" => cfg.has_gemini_key,
        _ => cfg.has_openai_key,
    };
    let summary = match cfg.engine_mode.as_str() {
        "local_offline" => {
            if cfg.whisper_detected && cfg.piper_detected {
                "Local offline Whisper and Piper binaries are ready on this computer.".to_string()
            } else {
                "Built-in voice stays available while you configure local Whisper and Piper paths."
                    .to_string()
            }
        }
        "cloud_realtime" => {
            if cloud_ready {
                "Encrypted provider key is saved in your OS vault for realtime voice.".to_string()
            } else {
                "Save a provider key in your OS vault or use Built-in Voice at zero cost."
                    .to_string()
            }
        }
        _ => "Built-in OS voice is ready immediately with zero extra setup.".to_string(),
    };
    Ok(MuseVoiceCapabilities {
        built_in_available: true,
        whisper_detected: cfg.whisper_detected,
        piper_detected: cfg.piper_detected,
        cloud_ready,
        summary,
    })
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn mu03_voice_config_defaults_secret_store_isolation_and_local_binary_probe() {
        let dir = tempfile::tempdir().unwrap();
        let db = Database::open(&dir.path().join("mbots.db")).unwrap();
        let secrets = SecretStore::new(dir.path().to_path_buf());

        // 1. Default zero-cost built-in voice config
        let def = get_muse_voice_config(&db, &secrets).unwrap();
        assert_eq!(def.engine_mode, "browser_native");
        assert!(def.auto_speak_replies);
        assert!(def.hands_free_loop);
        assert!(def.barge_in_enabled);
        assert!(!def.has_openai_key);
        assert!(!def.has_gemini_key);

        // 2. Save optional cloud key strictly in SecretStore -> NEVER stored in SQLite!
        let fake_secret = "sk-test-realtime-9876543210";
        let with_key = set_muse_voice_api_key(&db, &secrets, "openai_realtime", Some(fake_secret))
            .unwrap();
        assert!(with_key.has_openai_key);
        assert_eq!(with_key.openai_key_hint.as_deref(), Some("sk-…3210"));
        assert_ne!(with_key.openai_key_hint.as_deref(), Some(fake_secret));

        // Confirm raw key never touches SQLite settings
        let raw_setting = db.get_setting(VOICE_CONFIG_SETTING_KEY).unwrap().unwrap_or_default();
        assert!(!raw_setting.contains(fake_secret));

        // 3. Local offline binary probe validates real files without spawning processes
        let fake_whisper = dir.path().join("whisper-cli.exe");
        std::fs::write(&fake_whisper, b"binary").unwrap();
        let updated = update_muse_voice_config(
            &db,
            &secrets,
            UpdateMuseVoiceConfigInput {
                engine_mode: Some("local_offline".to_string()),
                cloud_provider: Some("gemini_live".to_string()),
                auto_speak_replies: Some(true),
                hands_free_loop: Some(false),
                barge_in_enabled: Some(true),
                speech_rate: Some(1.15),
                language: Some("en-GB".to_string()),
                voice_name: Some("Default".to_string()),
                whisper_binary_path: Some(fake_whisper.to_string_lossy().to_string()),
                piper_binary_path: Some(
                    dir.path().join("missing-piper.exe").to_string_lossy().to_string(),
                ),
            },
        )
        .unwrap();
        assert_eq!(updated.engine_mode, "local_offline");
        assert_eq!(updated.speech_rate, 1.15);
        assert!(updated.whisper_detected);
        assert!(!updated.piper_detected);

        let caps = probe_muse_voice_capabilities(&db, &secrets).unwrap();
        assert!(caps.built_in_available);
        assert!(caps.whisper_detected);
        assert!(!caps.piper_detected);

        // 4. Clear key removes it cleanly from OS SecretStore
        let cleared = set_muse_voice_api_key(&db, &secrets, "openai_realtime", None).unwrap();
        assert!(!cleared.has_openai_key);
        assert_eq!(cleared.openai_key_hint, None);
    }
}
