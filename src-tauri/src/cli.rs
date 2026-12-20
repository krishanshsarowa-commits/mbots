use crate::db::{ProviderAccount, ReasoningEffort, ToolEvent};
use command_group::{CommandGroup, GroupChild};
use serde::{Deserialize, Serialize};
use serde_json::Value;
use std::collections::{BTreeMap, HashMap, HashSet, VecDeque};
use std::env;
use std::io::{BufRead, BufReader, Read, Write};
use std::path::{Path, PathBuf};
use std::process::{ChildStderr, ChildStdin, ChildStdout, Command, ExitStatus, Stdio};
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{Arc, Condvar, Mutex, OnceLock};
use std::thread;
use std::time::{Duration, Instant};

pub(crate) const MAX_CONCURRENT_TEAM_RUNS: usize = 4;

#[cfg(test)]
pub(crate) static MOCK_ENV: Mutex<()> = Mutex::new(());

const PROBE_TIMEOUT: Duration = Duration::from_secs(6);
const MAX_STDERR_BYTES: usize = 32 * 1024;
const MAX_THINKING_BYTES: usize = 64 * 1024;
const MAX_LINE_BYTES: usize = 4 * 1024 * 1024;
const MAX_REPLY_BYTES: usize = 2 * 1024 * 1024;

#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum CliProviderId {
    Opencode,
    Claude,
    Codex,
    Antigravity,
}

impl CliProviderId {
    pub const ALL: [CliProviderId; 4] = [
        CliProviderId::Codex,
        CliProviderId::Claude,
        CliProviderId::Opencode,
        CliProviderId::Antigravity,
    ];

    pub fn from_str_id(raw: &str) -> Result<Self, String> {
        match raw.trim().to_lowercase().as_str() {
            "opencode" => Ok(Self::Opencode),
            "claude" => Ok(Self::Claude),
            "codex" => Ok(Self::Codex),
            "antigravity" | "agy" => Ok(Self::Antigravity),
            other => Err(format!("Unsupported AI provider '{other}'.")),
        }
    }

    pub fn as_str(self) -> &'static str {
        match self {
            Self::Opencode => "opencode",
            Self::Claude => "claude",
            Self::Codex => "codex",
            Self::Antigravity => "antigravity",
        }
    }

    pub fn display_name(self) -> &'static str {
        match self {
            Self::Opencode => "OpenCode",
            Self::Claude => "Claude Code",
            Self::Codex => "Codex",
            Self::Antigravity => "Antigravity",
        }
    }

    pub fn binary_name(self) -> &'static str {
        match self {
            Self::Opencode => "opencode",
            Self::Claude => "claude",
            Self::Codex => "codex",
            Self::Antigravity => "agy",
        }
    }

    pub fn env_override_key(self) -> &'static str {
        match self {
            Self::Opencode => "MBOTS_CLI_OPENCODE",
            Self::Claude => "MBOTS_CLI_CLAUDE",
            Self::Codex => "MBOTS_CLI_CODEX",
            Self::Antigravity => "MBOTS_CLI_ANTIGRAVITY",
        }
    }

    pub fn install_hint(self) -> &'static str {
        match self {
            Self::Opencode => "Install OpenCode CLI from opencode.ai, then run `opencode auth login` (or use built-in free models).",
            Self::Claude => "Install Claude Code CLI from claude.ai/code, then run `claude auth login`.",
            Self::Codex => "Install OpenAI Codex CLI (`npm i -g @openai/codex`), then run `codex login`.",
            Self::Antigravity => "Install Antigravity CLI (`agy`), then run `agy login`.",
        }
    }

    pub fn login_command(self) -> &'static str {
        match self {
            Self::Opencode => "opencode auth login --standalone",
            Self::Claude => "claude auth login",
            Self::Codex => "codex login",
            Self::Antigravity => "agy login",
        }
    }

    pub fn logout_command(self) -> &'static str {
        match self {
            Self::Opencode => "opencode auth logout --standalone",
            Self::Claude => "claude auth logout",
            Self::Codex => "codex logout",
            Self::Antigravity => "agy logout",
        }
    }

    pub fn supports_isolated_accounts(self) -> bool {
        match self {
            Self::Codex | Self::Claude => true,
            Self::Opencode => cfg!(unix),
            Self::Antigravity => false,
        }
    }

    pub fn isolation_mechanism(self) -> Option<&'static str> {
        match self {
            Self::Codex => Some("CODEX_HOME"),
            Self::Claude => Some("CLAUDE_CONFIG_DIR"),
            Self::Opencode if cfg!(unix) => {
                Some("XDG_DATA_HOME / XDG_CONFIG_HOME / XDG_STATE_HOME + --standalone")
            }
            Self::Opencode | Self::Antigravity => None,
        }
    }

    pub fn unsupported_isolation_reason(self) -> Option<&'static str> {
        match self {
            Self::Antigravity => Some(
                "Antigravity CLI stores a single active login on this computer and does not provide an isolated profile directory setting.",
            ),
            Self::Opencode if !cfg!(unix) => Some(
                "OpenCode isolated account folders rely on Linux and macOS XDG directory overrides.",
            ),
            _ => None,
        }
    }

    pub fn recovery_hint(self) -> &'static str {
        match self {
            Self::Codex => "Sign in with `codex login` (or `codex logout` then `codex login` to switch), then click Re-check.",
            Self::Claude => "Sign in with `claude auth login` (or `claude auth logout` then `claude auth login`), then click Re-check.",
            Self::Opencode => "Connect or switch credentials with `opencode auth logout` then `opencode auth login`, then click Re-check.",
            Self::Antigravity => "Switch accounts on this computer with `agy logout` followed by `agy login`, then click Re-check.",
        }
    }

    pub fn supports_knowledge_isolation(self) -> bool {
        matches!(self, Self::Claude | Self::Opencode)
    }

    pub fn knowledge_isolation_mechanism(self) -> Option<&'static str> {
        match self {
            Self::Claude => Some(
                "Isolated empty scratch directory + --tools \"\" + --strict-mcp-config + --disable-slash-commands + --setting-sources \"\"",
            ),
            Self::Opencode => Some(
                "Isolated empty scratch directory + --agent mbots-knowledge-isolated (OPENCODE_CONFIG_CONTENT deny * / allow mbots_apps*)",
            ),
            Self::Codex | Self::Antigravity => None,
        }
    }

    pub fn knowledge_isolation_unsupported_reason(self) -> Option<&'static str> {
        match self {
            Self::Codex => Some(
                "Codex CLI retains local file and shell tools without a verified MCP-only isolation flag, so M Bots blocks it on protected company knowledge.",
            ),
            Self::Antigravity => Some(
                "Antigravity CLI does not expose a verified MCP-only tool-removal flag to block sibling file reads, so M Bots blocks it on protected company knowledge.",
            ),
            Self::Claude | Self::Opencode => None,
        }
    }

    pub fn capabilities(self) -> ProviderCapabilities {
        ProviderCapabilities {
            provider_id: self.as_str().to_string(),
            name: self.display_name().to_string(),
            supports_isolated_accounts: self.supports_isolated_accounts(),
            isolation_mechanism: self.isolation_mechanism().map(str::to_string),
            unsupported_reason: self.unsupported_isolation_reason().map(str::to_string),
            supports_knowledge_isolation: self.supports_knowledge_isolation(),
            knowledge_isolation_mechanism: self
                .knowledge_isolation_mechanism()
                .map(str::to_string),
            knowledge_isolation_unsupported_reason: self
                .knowledge_isolation_unsupported_reason()
                .map(str::to_string),
            recovery_hint: self.recovery_hint().to_string(),
            install_hint: self.install_hint().to_string(),
            login_command: self.login_command().to_string(),
            logout_command: self.logout_command().to_string(),
        }
    }

    pub fn fallback_models(self) -> Vec<String> {
        match self {
            Self::Opencode => vec![],
            Self::Claude => vec![
                "sonnet".to_string(),
                "opus".to_string(),
                "haiku".to_string(),
            ],
            Self::Codex => vec![],
            Self::Antigravity => vec![],
        }
    }
}

#[derive(Debug, Clone)]
pub struct ProviderAccountsRoot(PathBuf);

impl ProviderAccountsRoot {
    pub fn new(app_data_dir: PathBuf) -> Self {
        Self(app_data_dir.join("provider-accounts"))
    }

    pub fn root_path(&self) -> &Path {
        &self.0
    }
}

#[derive(Debug, Clone, Default)]
pub struct AccountExecEnv {
    pub binary_override: Option<PathBuf>,
    pub env_vars: Vec<(String, String)>,
    pub profile_dir: Option<PathBuf>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ProviderCapabilities {
    pub provider_id: String,
    pub name: String,
    pub supports_isolated_accounts: bool,
    pub isolation_mechanism: Option<String>,
    pub unsupported_reason: Option<String>,
    #[serde(default)]
    pub supports_knowledge_isolation: bool,
    #[serde(default)]
    pub knowledge_isolation_mechanism: Option<String>,
    #[serde(default)]
    pub knowledge_isolation_unsupported_reason: Option<String>,
    pub recovery_hint: String,
    pub install_hint: String,
    pub login_command: String,
    pub logout_command: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ProviderAccountStatus {
    pub id: String,
    pub computer_id: String,
    pub provider_id: String,
    pub provider_name: String,
    pub name: String,
    pub profile_kind: String, // "system" | "isolated"
    pub profile_dir: Option<String>,
    pub binary_override: Option<String>,
    pub default_model: Option<String>,
    pub enabled: bool,
    pub auto_eligible: bool,
    pub binary_path: Option<String>,
    pub installed: bool,
    pub signed_in: bool,
    pub ready: bool,
    pub state: String, // "ready" | "needs_sign_in" | "not_installed" | "disabled" | "needs_attention"
    pub version: Option<String>,
    pub status_note: String,
    pub models: Vec<String>,
    #[serde(default)]
    pub model_variants: BTreeMap<String, Vec<ReasoningEffort>>,
    pub install_hint: String,
    pub login_command: String,
    pub manual_login_command: String,
    pub supports_isolated_accounts: bool,
    #[serde(default)]
    pub supports_knowledge_isolation: bool,
    pub affected_minion_count: usize,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct AccountTestResult {
    pub account_id: String,
    pub ok: bool,
    pub state: String,
    pub summary: String,
    pub diagnostics: Vec<String>,
    pub recovery_steps: Vec<String>,
    pub status: ProviderAccountStatus,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct AccountSignInResult {
    pub account_id: String,
    pub started: bool,
    pub completed: bool,
    pub requires_terminal: bool,
    pub unsupported: bool,
    pub message: String,
    pub manual_command: String,
    pub recovery_steps: Vec<String>,
    pub status: ProviderAccountStatus,
}

pub fn list_provider_capabilities() -> Vec<ProviderCapabilities> {
    CliProviderId::ALL
        .into_iter()
        .map(CliProviderId::capabilities)
        .collect()
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct CliProviderStatus {
    pub id: String,
    pub name: String,
    pub binary_path: Option<String>,
    pub installed: bool,
    pub signed_in: bool,
    pub ready: bool,
    pub version: Option<String>,
    pub status_note: String,
    pub models: Vec<String>,
    #[serde(default)]
    pub model_variants: BTreeMap<String, Vec<ReasoningEffort>>,
    pub install_hint: String,
    pub login_command: String,
}

#[derive(Debug, Clone)]
pub struct CliTurnRequest {
    pub provider: CliProviderId,
    pub account_id: Option<String>,
    pub model: Option<String>,
    pub reasoning_effort: Option<ReasoningEffort>,
    pub permission_level: String,
    pub workspace_dir: PathBuf,
    pub agents_md: String,
    pub memory_md: String,
    pub user_message: String,
    pub resume_session_id: Option<String>,
    pub mcp_gateway: Option<crate::mcp_gateway::McpGatewayEndpoint>,
    pub exec_env: Option<AccountExecEnv>,
    pub knowledge_isolated: bool,
}

const MAX_OPENCODE_CAPABILITY_ACCOUNTS: usize = 64;
const MAX_OPENCODE_CAPABILITY_MODELS: usize = 64;

#[derive(Debug, Clone, PartialEq, Eq)]
pub(crate) struct BinaryFingerprint {
    probe_path: String,
    canonical_path: String,
    len: u64,
    modified_ns: Option<u128>,
    #[cfg(unix)]
    dev_ino: (u64, u64),
}

impl BinaryFingerprint {
    fn from_path(path: &Path) -> Option<Self> {
        let canonical = std::fs::canonicalize(path).unwrap_or_else(|_| path.to_path_buf());
        let meta = std::fs::metadata(&canonical).ok()?;
        let modified_ns = meta
            .modified()
            .ok()
            .and_then(|t| t.duration_since(std::time::UNIX_EPOCH).ok())
            .map(|d| d.as_nanos());
        #[cfg(unix)]
        let dev_ino = {
            use std::os::unix::fs::MetadataExt;
            (meta.dev(), meta.ino())
        };
        Some(Self {
            probe_path: path.to_string_lossy().into_owned(),
            canonical_path: canonical.to_string_lossy().into_owned(),
            len: meta.len(),
            modified_ns,
            #[cfg(unix)]
            dev_ino,
        })
    }
}

fn normalize_bin_path(path: &Path) -> String {
    std::fs::canonicalize(path)
        .unwrap_or_else(|_| path.to_path_buf())
        .to_string_lossy()
        .into_owned()
}

fn normalize_opt_str(val: Option<&str>) -> Option<String> {
    val.map(str::trim)
        .filter(|s| !s.is_empty())
        .map(str::to_string)
}

#[derive(Debug, Clone)]
struct OpencodeCapabilitySnapshot {
    generation: u64,
    binary_override: Option<String>,
    binary_path: Option<String>,
    binary_fingerprint: Option<BinaryFingerprint>,
    version: Option<String>,
    variants_by_base: BTreeMap<String, Vec<ReasoningEffort>>,
    last_access: u64,
}

#[derive(Debug, Default)]
struct OpencodeCapabilityState {
    next_gen: u64,
    access_seq: u64,
    latest_gen_by_account: HashMap<String, u64>,
    invalidated_accounts: HashMap<String, u64>,
    snapshots: HashMap<String, OpencodeCapabilitySnapshot>,
}

impl OpencodeCapabilityState {
    fn alloc_gen(&mut self) -> u64 {
        self.next_gen = self.next_gen.saturating_add(1).max(1);
        self.next_gen
    }

    fn alloc_access(&mut self) -> u64 {
        self.access_seq = self.access_seq.saturating_add(1).max(1);
        self.access_seq
    }
}

static OPENCODE_CAPABILITY_CACHE: OnceLock<Mutex<OpencodeCapabilityState>> = OnceLock::new();

fn opencode_cache() -> &'static Mutex<OpencodeCapabilityState> {
    OPENCODE_CAPABILITY_CACHE.get_or_init(|| Mutex::new(OpencodeCapabilityState::default()))
}

pub fn begin_opencode_capability_probe(account_id: &str) -> u64 {
    let Ok(mut state) = opencode_cache().lock() else {
        return 0;
    };
    let gen = state.alloc_gen();
    state
        .latest_gen_by_account
        .insert(account_id.to_string(), gen);
    gen
}

pub(crate) fn record_opencode_capability_snapshot_with_context(
    account_id: &str,
    probe_gen: u64,
    binary_override: Option<&str>,
    binary_path: Option<&Path>,
    pre_probe_fingerprint: Option<&BinaryFingerprint>,
    version: Option<&str>,
    variants_by_base: &BTreeMap<String, Vec<ReasoningEffort>>,
) -> bool {
    let Ok(mut state) = opencode_cache().lock() else {
        return false;
    };
    if let Some(&latest) = state.latest_gen_by_account.get(account_id) {
        if probe_gen < latest {
            return false;
        }
    }
    let effective_gen = if probe_gen == 0 {
        state.alloc_gen()
    } else {
        probe_gen
    };

    let verified_fingerprint = if let Some(bp) = binary_path {
        let post_fp = BinaryFingerprint::from_path(bp);
        match (pre_probe_fingerprint, post_fp) {
            (Some(pre), Some(post)) if pre == &post => Some(post),
            _ => {
                // Binary was missing, replaced, or retargeted during discovery — invalidate fail-closed.
                state
                    .latest_gen_by_account
                    .insert(account_id.to_string(), effective_gen);
                state.snapshots.remove(account_id);
                state
                    .invalidated_accounts
                    .insert(account_id.to_string(), effective_gen);
                return false;
            }
        }
    } else {
        None
    };

    state
        .latest_gen_by_account
        .insert(account_id.to_string(), effective_gen);
    state.invalidated_accounts.remove(account_id);

    if !state.snapshots.contains_key(account_id)
        && state.snapshots.len() >= MAX_OPENCODE_CAPABILITY_ACCOUNTS
    {
        if let Some((evict_key, evict_gen)) = state
            .snapshots
            .iter()
            .min_by_key(|(_, snap)| snap.last_access)
            .map(|(k, snap)| (k.clone(), snap.generation))
        {
            state.snapshots.remove(&evict_key);
            // Evicting a previously probed account must never turn it into a cold-restart fallback.
            state.invalidated_accounts.insert(evict_key, evict_gen);
        }
    }

    let bounded: BTreeMap<String, Vec<ReasoningEffort>> = variants_by_base
        .iter()
        .take(MAX_OPENCODE_CAPABILITY_MODELS)
        .map(|(k, v)| (k.clone(), v.clone()))
        .collect();
    let access = state.alloc_access();
    state.snapshots.insert(
        account_id.to_string(),
        OpencodeCapabilitySnapshot {
            generation: effective_gen,
            binary_override: normalize_opt_str(binary_override),
            binary_path: binary_path.map(normalize_bin_path),
            binary_fingerprint: verified_fingerprint,
            version: normalize_opt_str(version),
            variants_by_base: bounded,
            last_access: access,
        },
    );
    true
}

#[cfg(test)]
pub fn record_opencode_capability_snapshot(
    account_id: &str,
    version: Option<&str>,
    variants_by_base: &BTreeMap<String, Vec<ReasoningEffort>>,
) {
    let gen = begin_opencode_capability_probe(account_id);
    let _ = record_opencode_capability_snapshot_with_context(
        account_id,
        gen,
        None,
        None,
        None,
        version,
        variants_by_base,
    );
}

pub fn invalidate_opencode_capability_snapshot(account_id: &str) {
    let Ok(mut state) = opencode_cache().lock() else {
        return;
    };
    let gen = state.alloc_gen();
    state
        .latest_gen_by_account
        .insert(account_id.to_string(), gen);
    state.snapshots.remove(account_id);
    state
        .invalidated_accounts
        .insert(account_id.to_string(), gen);
}

pub fn invalidate_opencode_capability_snapshot_at(account_id: &str, probe_gen: u64) {
    let Ok(mut state) = opencode_cache().lock() else {
        return;
    };
    if let Some(&latest) = state.latest_gen_by_account.get(account_id) {
        if probe_gen < latest {
            return;
        }
    }
    let effective_gen = if probe_gen == 0 {
        state.alloc_gen()
    } else {
        probe_gen
    };
    state
        .latest_gen_by_account
        .insert(account_id.to_string(), effective_gen);
    state.snapshots.remove(account_id);
    state
        .invalidated_accounts
        .insert(account_id.to_string(), effective_gen);
}

#[cfg(test)]
pub fn reset_opencode_capability_for_cold_restart_test(account_id: &str) {
    if let Ok(mut state) = opencode_cache().lock() {
        state.snapshots.remove(account_id);
        state.invalidated_accounts.remove(account_id);
        state.latest_gen_by_account.remove(account_id);
    }
}

pub fn validate_opencode_effort_for_save(
    account_id: &str,
    binary_override: Option<&str>,
    expected_version: Option<&str>,
    base_model: &str,
    effort: ReasoningEffort,
) -> Result<(), String> {
    let expected_override = normalize_opt_str(binary_override);
    let expected_ver = normalize_opt_str(expected_version);
    let Ok(mut state) = opencode_cache().lock() else {
        return Err("OpenCode capability cache is unavailable.".to_string());
    };
    let access = state.alloc_access();
    let Some(snap) = state.snapshots.get_mut(account_id) else {
        return Err(format!(
            "OpenCode effort '{}' is not verified for '{}' on this account. Re-check the account in AI Providers or keep Effort on Default.",
            effort.as_str(),
            base_model
        ));
    };
    snap.last_access = access;
    if snap.binary_override != expected_override {
        return Err(
            "OpenCode executable changed since the last account check. Re-check this account in AI Providers before setting effort."
                .to_string(),
        );
    }
    if let Some(ref want_ver) = expected_ver {
        if snap.version.as_deref() != Some(want_ver.as_str()) {
            return Err(
                "OpenCode CLI version changed since the last account check. Re-check this account in AI Providers before setting effort."
                    .to_string(),
            );
        }
    }
    if let Some(ref fp) = snap.binary_fingerprint {
        let current = BinaryFingerprint::from_path(Path::new(&fp.probe_path));
        if current.as_ref() != Some(fp) {
            return Err(
                "OpenCode binary changed on disk since the last account check. Re-check this account in AI Providers before setting effort."
                    .to_string(),
            );
        }
    }
    let verified = snap
        .variants_by_base
        .get(base_model)
        .is_some_and(|variants| variants.contains(&effort));
    if !verified {
        return Err(format!(
            "OpenCode effort '{}' is not verified for '{}' on this account. Re-check the account in AI Providers or keep Effort on Default.",
            effort.as_str(),
            base_model
        ));
    }
    Ok(())
}

pub fn validate_opencode_effort_for_spawn_with_context(
    account_id: Option<&str>,
    bin_path: Option<&Path>,
    expected_version: Option<&str>,
    base_model: &str,
    effort: ReasoningEffort,
) -> Result<(), String> {
    let Some(aid) = account_id.map(str::trim).filter(|s| !s.is_empty()) else {
        return Ok(());
    };
    let expected_ver = normalize_opt_str(expected_version);
    let Ok(mut state) = opencode_cache().lock() else {
        return Err("OpenCode capability cache is unavailable.".to_string());
    };
    if state.invalidated_accounts.contains_key(aid) {
        return Err(format!(
            "OpenCode capability evidence for '{}' on this account was invalidated or evicted. Re-check the account in AI Providers or choose Default effort.",
            base_model
        ));
    }
    let access = state.alloc_access();
    let Some(snap) = state.snapshots.get_mut(aid) else {
        // True cold restart (account has never been probed or invalidated in this process):
        // allow the previously persisted validated pair without blocking sends on a live probe.
        return Ok(());
    };
    snap.last_access = access;
    if let (Some(ref cached_bin), Some(actual_bin)) = (&snap.binary_path, bin_path) {
        if normalize_bin_path(actual_bin) != *cached_bin {
            return Err(
                "OpenCode executable path changed since the last account check. Re-check the account in AI Providers or choose Default effort."
                    .to_string(),
            );
        }
    }
    if let Some(ref fp) = snap.binary_fingerprint {
        let check_path = bin_path.unwrap_or_else(|| Path::new(&fp.probe_path));
        let Some(current) = BinaryFingerprint::from_path(check_path) else {
            return Err(
                "OpenCode binary is no longer accessible on disk. Re-check the account in AI Providers or choose Default effort."
                    .to_string(),
            );
        };
        let same_binary = current.canonical_path == fp.canonical_path
            && current.len == fp.len
            && current.modified_ns == fp.modified_ns;
        #[cfg(unix)]
        let same_binary = same_binary && current.dev_ino == fp.dev_ino;
        if !same_binary {
            return Err(
                "OpenCode binary changed on disk since the last account check. Re-check the account in AI Providers or choose Default effort."
                    .to_string(),
            );
        }
    }
    if let Some(ref want_ver) = expected_ver {
        if snap.version.as_deref() != Some(want_ver.as_str()) {
            return Err(
                "OpenCode CLI version changed since the last account check. Re-check the account in AI Providers or choose Default effort."
                    .to_string(),
            );
        }
    }
    let verified = snap
        .variants_by_base
        .get(base_model)
        .is_some_and(|variants| variants.contains(&effort));
    if !verified {
        return Err(format!(
            "OpenCode effort '{}' is no longer verified for '{}' on this account. Choose Default or re-check the account.",
            effort.as_str(),
            base_model
        ));
    }
    Ok(())
}

pub fn parse_opencode_models_output(
    out: &str,
) -> (Vec<String>, BTreeMap<String, Vec<ReasoningEffort>>) {
    let allowed = ReasoningEffort::allowed_for_provider("opencode");
    let mut models: Vec<String> = Vec::new();
    let mut seen_models: HashSet<String> = HashSet::new();
    let mut variants_by_base: BTreeMap<String, Vec<ReasoningEffort>> = BTreeMap::new();

    for raw in out.lines().take(240) {
        let line = raw.trim();
        if !line.contains('/')
            || line.starts_with('/')
            || line.contains("://")
            || crate::db::validate_optional_model(Some(line)).is_err()
            || crate::db::validate_opencode_model_syntax(line).is_err()
        {
            continue;
        }
        if let Some((base, variant_str)) = line.split_once('#') {
            if seen_models.len() < 30 && seen_models.insert(base.to_string()) {
                models.push(base.to_string());
            }
            if let Some(eff) = ReasoningEffort::parse_str(variant_str) {
                if allowed.contains(&eff)
                    && base.len() + 1 + eff.as_str().len() <= 120
                    && (variants_by_base.contains_key(base)
                        || variants_by_base.len() < MAX_OPENCODE_CAPABILITY_MODELS)
                {
                    let entry = variants_by_base.entry(base.to_string()).or_default();
                    if !entry.contains(&eff) {
                        entry.push(eff);
                        entry.sort_by_key(|e| {
                            allowed
                                .iter()
                                .position(|a| a == e)
                                .unwrap_or(usize::MAX)
                        });
                    }
                }
            }
        } else if seen_models.len() < 30 && seen_models.insert(line.to_string()) {
            models.push(line.to_string());
        }
    }
    (models, variants_by_base)
}

pub fn validate_cli_turn_request_for_bin(
    req: &CliTurnRequest,
    bin_path: Option<&Path>,
    expected_version: Option<&str>,
) -> Result<(), String> {
    if req.knowledge_isolated && !req.provider.supports_knowledge_isolation() {
        return Err(format!(
            "Protected knowledge blocked on {} — {} can read local files outside Library permissions. Switch this teammate to Claude Code or OpenCode (verified isolated mode).",
            req.provider.display_name(),
            req.provider.display_name(),
        ));
    }
    let clean_model = crate::db::validate_optional_model(req.model.as_deref())?;
    if req.provider == CliProviderId::Opencode {
        if let Some(ref m) = clean_model {
            crate::db::validate_opencode_model_syntax(m)?;
        }
    }
    if let Some(effort) = req.reasoning_effort {
        if !ReasoningEffort::allowed_for_provider(req.provider.as_str()).contains(&effort) {
            return Err(format!(
                "Effort '{}' is not supported by {}.",
                effort.as_str(),
                req.provider.display_name()
            ));
        }
        if req.provider == CliProviderId::Opencode {
            let Some(ref base) = clean_model else {
                return Err(
                    "Choose a specific OpenCode model before setting an effort override."
                        .to_string(),
                );
            };
            if base.contains('#') {
                return Err(
                    "This OpenCode model already specifies an explicit variant. Keep Effort on Default or pick the base model."
                        .to_string(),
                );
            }
            if base.len() + 1 + effort.as_str().len() > 120 {
                return Err(
                    "Composed OpenCode model and variant exceeds the 120-character limit."
                        .to_string(),
                );
            }
            validate_opencode_effort_for_spawn_with_context(
                req.account_id.as_deref(),
                bin_path,
                expected_version,
                base,
                effort,
            )?;
        }
    }
    Ok(())
}

#[cfg(test)]
pub fn validate_cli_turn_request(req: &CliTurnRequest) -> Result<(), String> {
    validate_cli_turn_request_for_bin(req, None, None)
}

#[derive(Debug, Clone)]
pub enum ParsedCliEvent {
    SessionId(String),
    TextDelta(String),
    TextSnapshot(String),
    ThinkingDelta(String),
    ToolUpdate(ToolEvent),
    Error(String),
}

#[derive(Debug, Clone, Default, PartialEq)]
pub struct CliRateLimitWindow {
    pub window_label: String,
    pub used_percent: Option<f64>,
    pub resets_at: Option<i64>,
}

#[derive(Debug, Clone, Default, PartialEq)]
pub struct CliRateLimits {
    pub vendor_account_fingerprint: Option<String>,
    pub plan_label: Option<String>,
    pub windows: Vec<CliRateLimitWindow>,
}

#[derive(Debug, Clone, Default, PartialEq)]
pub struct CliTurnUsage {
    pub model_id: Option<String>,
    pub uncached_input_tokens: Option<i64>,
    pub cache_read_tokens: Option<i64>,
    pub cache_write_tokens: Option<i64>,
    pub output_tokens: Option<i64>,
    pub reasoning_tokens: Option<i64>,
    pub reported_cost_usd: Option<f64>,
    pub rate_limits: Option<CliRateLimits>,
}

impl CliTurnUsage {
    pub fn coverage(&self) -> &'static str {
        if self.uncached_input_tokens.is_some() && self.output_tokens.is_some() {
            "measured"
        } else if self.uncached_input_tokens.is_some()
            || self.cache_read_tokens.is_some()
            || self.cache_write_tokens.is_some()
            || self.output_tokens.is_some()
            || self.reasoning_tokens.is_some()
            || self.reported_cost_usd.is_some()
        {
            "partial"
        } else {
            "unknown"
        }
    }
}

#[derive(Debug, Default)]
pub struct StreamParserState {
    pub session_id: Option<String>,
    pub saw_stream_text_delta: bool,
    pub saw_stream_thinking_delta: bool,
    text_ranges: HashMap<String, std::ops::Range<usize>>,
    thinking_items: HashMap<String, String>,
    thinking_bytes: usize,
    pub tool_names_by_id: HashMap<String, String>,
    pub accumulated_text: String,
    pub usage: CliTurnUsage,
    seen_usage_part_ids: HashSet<String>,
    seen_claude_usage_ids: HashSet<String>,
    saw_authoritative_usage: bool,
}

#[derive(Debug, Clone)]
pub struct CliTurnOutcome {
    pub content: String,
    pub thinking: Option<String>,
    pub tool_events: Vec<ToolEvent>,
    pub session_id: Option<String>,
    pub status: String, // "completed" | "stopped" | "error"
    pub error_text: Option<String>,
    pub usage: CliTurnUsage,
}

#[derive(Default)]
struct ActiveRun {
    cancelled: Arc<AtomicBool>,
    child: Mutex<Option<GroupChild>>,
}

impl ActiveRun {
    fn cancel(&self) {
        self.cancelled.store(true, Ordering::Release);
        if let Some(child) = self.child.lock().unwrap().as_mut() {
            let _ = child.kill();
        }
    }

    fn start(
        &self,
        cmd: &mut Command,
    ) -> Result<(Option<ChildStdin>, ChildStdout, ChildStderr), String> {
        // Hold the lock across spawn and registration so Stop and Exit cannot miss a child.
        let mut slot = self.child.lock().unwrap();
        if self.cancelled.load(Ordering::Acquire) {
            return Err("Stopped before starting.".into());
        }
        cmd.stdout(Stdio::piped()).stderr(Stdio::piped());
        let mut group = cmd.group();
        #[cfg(windows)]
        group.creation_flags(0x0800_0000).kill_on_drop(true); // CREATE_NO_WINDOW
        let mut child = group
            .spawn()
            .map_err(|e| format!("Cannot start AI provider: {e}"))?;
        let pipes = (
            child.inner().stdin.take(),
            child.inner().stdout.take().unwrap(),
            child.inner().stderr.take().unwrap(),
        );
        *slot = Some(child);
        Ok(pipes)
    }

    fn wait(&self, timeout: Option<Duration>) -> Result<ExitStatus, String> {
        let start = Instant::now();
        loop {
            {
                let mut slot = self.child.lock().unwrap();
                let child = slot.as_mut().expect("wait after start");
                let result = match child.inner().try_wait() {
                    Ok(Some(status)) => Some(Ok(status)),
                    Ok(None) if timeout.is_some_and(|limit| start.elapsed() >= limit) => {
                        Some(Err("Provider check timed out.".into()))
                    }
                    Ok(None) => None,
                    Err(e) => Some(Err(format!("Cannot read provider status: {e}"))),
                };
                if let Some(result) = result {
                    // A descendant can retain the pipes even after the CLI exits.
                    let _ = child.kill();
                    let _ = child.inner().wait();
                    *slot = None;
                    return result;
                }
            }
            thread::sleep(Duration::from_millis(30));
        }
    }
}

pub struct Reservation {
    runtime: Arc<ChatRuntime>,
    id: String,
    run: Arc<ActiveRun>,
}

impl Reservation {
    pub fn cancellation_flag(&self) -> Arc<AtomicBool> {
        Arc::clone(&self.run.cancelled)
    }

    pub fn run_key(&self) -> &str {
        &self.id
    }

    pub fn is_cancelled(&self) -> bool {
        self.run.cancelled.load(Ordering::Acquire)
    }

    pub fn reserve_child(&self, minion_id: &str, suffix: &str) -> Result<Reservation, String> {
        let child_id = format!("{}::{minion_id}/{suffix}", self.id);
        let mut active = self.runtime.active.lock().unwrap();
        if self.runtime.exiting.load(Ordering::Acquire) || self.is_cancelled() {
            return Err("Stopped before starting.".into());
        }
        if active.contains_key(&child_id) {
            return Err("That teammate task is already running.".into());
        }
        let run = Arc::new(ActiveRun::default());
        active.insert(child_id.clone(), run.clone());
        Ok(Reservation {
            runtime: self.runtime.clone(),
            id: child_id,
            run,
        })
    }

    pub fn acquire_team_slot(&self) -> Result<TeamSlotPermit, String> {
        self.runtime.acquire_team_slot(self)
    }
}

impl Drop for Reservation {
    fn drop(&mut self) {
        self.runtime.active.lock().unwrap().remove(&self.id);
    }
}

pub struct TeamSlotPermit {
    runtime: Arc<ChatRuntime>,
}

impl Drop for TeamSlotPermit {
    fn drop(&mut self) {
        let mut slots = self.runtime.team_slots.lock().unwrap();
        slots.in_use -= 1;
        self.runtime.team_slots_cv.notify_all();
    }
}

#[derive(Default)]
struct TeamSlots {
    in_use: usize,
    waiting: VecDeque<String>,
}

#[derive(Default)]
pub struct ChatRuntime {
    active: Mutex<HashMap<String, Arc<ActiveRun>>>,
    exiting: AtomicBool,
    team_slots: Mutex<TeamSlots>,
    team_slots_cv: Condvar,
}

impl ChatRuntime {
    pub fn new() -> Self {
        Self::default()
    }

    #[cfg(all(test, unix))]
    fn is_thread_active(&self, id: &str) -> bool {
        self.active.lock().unwrap().contains_key(id)
    }

    pub fn reserve(self: &Arc<Self>, id: &str) -> Result<Reservation, String> {
        let mut active = self.active.lock().unwrap();
        if self.exiting.load(Ordering::Acquire) {
            return Err("M Bots is closing.".into());
        }
        if active.contains_key(id) {
            return Err("This minion is already replying in this thread.".into());
        }
        let run = Arc::new(ActiveRun::default());
        active.insert(id.to_owned(), run.clone());
        Ok(Reservation {
            runtime: self.clone(),
            id: id.to_owned(),
            run,
        })
    }

    pub fn acquire_team_slot(
        self: &Arc<Self>,
        reservation: &Reservation,
    ) -> Result<TeamSlotPermit, String> {
        let mut slots = self.team_slots.lock().unwrap();
        slots.waiting.push_back(reservation.id.clone());
        loop {
            if self.exiting.load(Ordering::Acquire) || reservation.is_cancelled() {
                slots.waiting.retain(|id| id != &reservation.id);
                self.team_slots_cv.notify_all();
                return Err("Stopped before starting.".into());
            }
            if slots.in_use < MAX_CONCURRENT_TEAM_RUNS
                && slots.waiting.front() == Some(&reservation.id)
            {
                slots.waiting.pop_front();
                slots.in_use += 1;
                self.team_slots_cv.notify_all();
                return Ok(TeamSlotPermit {
                    runtime: self.clone(),
                });
            }
            slots = self.team_slots_cv.wait(slots).unwrap();
        }
    }

    fn cancel_matching(&self, matches: impl Fn(&str) -> bool) -> bool {
        // Mark the whole subtree under the registration lock. Once unlocked,
        // reserve_child cannot slip a new child past our snapshot.
        let runs: Vec<_> = {
            let active = self.active.lock().unwrap();
            active
                .iter()
                .filter(|(key, _)| matches(key))
                .map(|(_, run)| {
                    run.cancelled.store(true, Ordering::Release);
                    run.clone()
                })
                .collect()
        };
        // Synchronize with the check before wait() to avoid lost wakeups.
        {
            let _guard = self.team_slots.lock().unwrap();
            self.team_slots_cv.notify_all();
        }
        for run in &runs {
            run.cancel();
        }
        !runs.is_empty()
    }

    pub fn cancel_thread(&self, id: &str) -> bool {
        let prefix = format!("{id}::");
        self.cancel_matching(|key| key == id || key.starts_with(&prefix))
    }

    pub fn cancel_teammate(&self, minion_id: &str) {
        let segment = format!("::{minion_id}/");
        self.cancel_matching(|key| key.contains(&segment));
    }

    pub fn cancel_all(&self) {
        self.exiting.store(true, Ordering::Release);
        self.cancel_matching(|_| true);
    }
}

pub fn find_cli_binary(provider: CliProviderId) -> Option<PathBuf> {
    if let Ok(override_path) = env::var(provider.env_override_key()) {
        let trimmed = override_path.trim();
        if !trimmed.is_empty() {
            let p = PathBuf::from(trimmed);
            if p.is_absolute() && is_executable_file(&p) {
                return Some(p);
            }
        }
    }

    let bin = provider.binary_name();
    let mut search_dirs: Vec<PathBuf> = Vec::new();
    if let Some(path_os) = env::var_os("PATH") {
        search_dirs.extend(env::split_paths(&path_os));
    }
    search_dirs.extend(extra_search_dirs());

    for dir in search_dirs.into_iter().filter(|d| d.is_absolute()) {
        for candidate_name in candidate_binary_names(bin) {
            let candidate = dir.join(&candidate_name);
            if is_executable_file(&candidate) {
                return Some(candidate);
            }
        }
    }
    None
}

fn candidate_binary_names(base: &str) -> Vec<String> {
    #[cfg(windows)]
    {
        vec![
            format!("{base}.exe"),
            format!("{base}.cmd"),
            format!("{base}.bat"),
            base.to_string(),
        ]
    }
    #[cfg(not(windows))]
    {
        vec![base.to_string()]
    }
}

fn extra_search_dirs() -> Vec<PathBuf> {
    let mut dirs = Vec::new();
    #[cfg(not(windows))]
    {
        if let Ok(home) = env::var("HOME") {
            let h = PathBuf::from(home);
            dirs.push(h.join(".local/bin"));
            dirs.push(h.join(".opencode/bin"));
            dirs.push(h.join(".local/node/bin"));
            dirs.push(h.join(".cargo/bin"));
            dirs.push(h.join(".codex/packages/standalone/current/bin"));
            dirs.push(h.join("bin"));
        }
        dirs.push(PathBuf::from("/usr/local/bin"));
        dirs.push(PathBuf::from("/opt/homebrew/bin"));
    }
    #[cfg(windows)]
    {
        if let Ok(profile) = env::var("USERPROFILE") {
            let p = PathBuf::from(profile);
            dirs.push(p.join(".local").join("bin"));
            dirs.push(p.join(".opencode").join("bin"));
            dirs.push(p.join(".cargo").join("bin"));
        }
        if let Ok(appdata) = env::var("APPDATA") {
            dirs.push(PathBuf::from(appdata).join("npm"));
        }
        if let Ok(local) = env::var("LOCALAPPDATA") {
            let l = PathBuf::from(local);
            dirs.push(l.join("Programs").join("claude"));
            dirs.push(l.join("Programs").join("opencode"));
            dirs.push(l.join("Programs").join("antigravity"));
            dirs.push(l.join("Microsoft").join("WinGet").join("Links"));
        }
    }
    dirs
}

fn is_executable_file(path: &Path) -> bool {
    let Ok(meta) = std::fs::metadata(path) else {
        return false;
    };
    #[cfg(unix)]
    {
        use std::os::unix::fs::PermissionsExt;
        meta.is_file() && (meta.permissions().mode() & 0o111 != 0)
    }
    #[cfg(not(unix))]
    {
        meta.is_file()
    }
}

pub fn validate_live_binary_override(raw: Option<&str>) -> Result<Option<String>, String> {
    let Some(clean) = crate::db::validate_optional_binary_override(raw)? else {
        return Ok(None);
    };
    let path = Path::new(&clean);
    for part in path.ancestors() {
        let meta = std::fs::symlink_metadata(part)
            .map_err(|_| "Custom CLI path does not exist on this computer.".to_string())?;
        if meta.file_type().is_symlink() {
            return Err("Choose a direct executable path without symbolic links.".to_string());
        }
    }
    if !is_executable_file(path) {
        return Err("Custom CLI path must point to an executable file.".to_string());
    }
    Ok(Some(clean))
}

fn ensure_dir_secure(path: &Path) -> Result<(), String> {
    if let Ok(meta) = std::fs::symlink_metadata(path) {
        if meta.file_type().is_symlink() {
            return Err(
                "Refused to use a linked account folder. Choose a standard local profile."
                    .to_string(),
            );
        }
        if !meta.is_dir() {
            return Err("Account profile path is not a directory.".to_string());
        }
    } else {
        std::fs::create_dir_all(path)
            .map_err(|e| format!("Could not prepare account profile folder: {e}"))?;
        let meta = std::fs::symlink_metadata(path)
            .map_err(|e| format!("Could not verify account profile folder: {e}"))?;
        if meta.file_type().is_symlink() {
            return Err(
                "Refused to use a linked account folder. Choose a standard local profile."
                    .to_string(),
            );
        }
    }
    #[cfg(unix)]
    {
        use std::os::unix::fs::PermissionsExt;
        std::fs::set_permissions(path, std::fs::Permissions::from_mode(0o700))
            .map_err(|e| format!("Could not protect account profile folder: {e}"))?;
    }
    Ok(())
}

fn is_under_tmp(path: &Path) -> bool {
    let s = path.to_string_lossy();
    s == "/tmp" || s.starts_with("/tmp/") || s == "/private/tmp" || s.starts_with("/private/tmp/")
}

pub fn ensure_isolated_profile_dir(
    root: &ProviderAccountsRoot,
    provider: CliProviderId,
    slug: &str,
) -> Result<PathBuf, String> {
    if !provider.supports_isolated_accounts() {
        return Err(provider
            .unsupported_isolation_reason()
            .unwrap_or("This provider does not support isolated accounts on this computer.")
            .to_string());
    }
    let clean_slug = crate::db::validate_profile_slug(slug)?;
    let root_path = root.root_path();
    ensure_dir_secure(root_path)?;
    let provider_dir = root_path.join(provider.as_str());
    ensure_dir_secure(&provider_dir)?;
    let leaf = provider_dir.join(&clean_slug);
    ensure_dir_secure(&leaf)?;

    let root_canon = std::fs::canonicalize(root_path)
        .map_err(|e| format!("Could not verify account storage root: {e}"))?;
    let leaf_canon = std::fs::canonicalize(&leaf)
        .map_err(|e| format!("Could not verify account profile folder: {e}"))?;
    if !leaf_canon.starts_with(&root_canon) {
        return Err("Account profile folder escaped the managed storage root.".to_string());
    }
    if provider == CliProviderId::Codex && is_under_tmp(&leaf_canon) {
        return Err(
            "Codex isolated account folders cannot live under /tmp. Use M Bots' standard app data directory."
                .to_string(),
        );
    }

    if provider == CliProviderId::Opencode {
        for sub in ["data", "config", "state", "cache"] {
            let sub_path = leaf.join(sub);
            ensure_dir_secure(&sub_path)?;
            let sub_canon = std::fs::canonicalize(&sub_path)
                .map_err(|e| format!("Could not verify OpenCode account folder: {e}"))?;
            if !sub_canon.starts_with(&leaf_canon) {
                return Err("OpenCode account subfolder escaped profile root.".to_string());
            }
        }
    }

    Ok(leaf_canon)
}

pub fn remove_isolated_profile_dir(
    root: &ProviderAccountsRoot,
    provider: CliProviderId,
    slug: &str,
) -> Result<(), String> {
    let clean_slug = crate::db::validate_profile_slug(slug)?;
    let root_path = root.root_path();
    let provider_dir = root_path.join(provider.as_str());
    let leaf = provider_dir.join(&clean_slug);
    for path in [root_path, &provider_dir, &leaf] {
        match std::fs::symlink_metadata(path) {
            Err(err) if err.kind() == std::io::ErrorKind::NotFound => return Ok(()),
            Err(_) => {
                return Err(
                    "Could not inspect account files. Check folder permissions and retry.".into(),
                )
            }
            Ok(meta) if meta.file_type().is_symlink() || !meta.is_dir() => {
                return Err("Refused to delete a linked or invalid profile folder.".into());
            }
            Ok(_) => {}
        }
    }
    let root_canon = std::fs::canonicalize(root_path)
        .map_err(|e| format!("Could not verify account root: {e}"))?;
    let leaf_canon = std::fs::canonicalize(&leaf)
        .map_err(|e| format!("Could not verify account folder: {e}"))?;
    if !leaf_canon.starts_with(&root_canon) || leaf_canon == root_canon {
        return Err("Refused to remove a folder outside managed account storage.".to_string());
    }
    std::fs::remove_dir_all(&leaf_canon)
        .map_err(|e| format!("Could not remove isolated account files: {e}"))
}

pub fn resolve_account_exec_env(
    root: &ProviderAccountsRoot,
    account: &ProviderAccount,
) -> Result<AccountExecEnv, String> {
    let provider = CliProviderId::from_str_id(&account.provider_id)?;
    let binary_override = if let Some(ref raw) = account.binary_override {
        let valid = validate_live_binary_override(Some(raw))?;
        valid.map(PathBuf::from)
    } else {
        None
    };

    if account.computer_id != crate::db::LOCAL_COMPUTER_ID {
        return Err("Select an account on this computer.".into());
    }
    if account.profile_kind == "isolated" {
        let slug = account.profile_slug.as_deref().ok_or_else(|| {
            "Isolated account is missing its profile folder identifier.".to_string()
        })?;
        let leaf = ensure_isolated_profile_dir(root, provider, slug)?;
        let env_vars = match provider {
            CliProviderId::Codex => vec![(
                "CODEX_HOME".to_string(),
                leaf.to_string_lossy().into_owned(),
            )],
            CliProviderId::Claude => vec![(
                "CLAUDE_CONFIG_DIR".to_string(),
                leaf.to_string_lossy().into_owned(),
            )],
            CliProviderId::Opencode => vec![
                (
                    "XDG_DATA_HOME".to_string(),
                    leaf.join("data").to_string_lossy().into_owned(),
                ),
                (
                    "XDG_CONFIG_HOME".to_string(),
                    leaf.join("config").to_string_lossy().into_owned(),
                ),
                (
                    "XDG_CACHE_HOME".to_string(),
                    leaf.join("cache").to_string_lossy().into_owned(),
                ),
                (
                    "XDG_STATE_HOME".to_string(),
                    leaf.join("state").to_string_lossy().into_owned(),
                ),
            ],
            CliProviderId::Antigravity => {
                return Err(provider
                    .unsupported_isolation_reason()
                    .unwrap_or("Antigravity does not support isolated accounts.")
                    .to_string());
            }
        };
        Ok(AccountExecEnv {
            binary_override,
            env_vars,
            profile_dir: Some(leaf),
        })
    } else if account.profile_kind == "system"
        && account.id == crate::db::system_account_id(provider.as_str())
    {
        Ok(AccountExecEnv {
            binary_override,
            env_vars: Vec::new(),
            profile_dir: None,
        })
    } else {
        Err("Check the account profile in AI Providers.".to_string())
    }
}

// Keep the system CLI unchanged. For a managed login, use the same clean
// environment for status, authentication, diagnostics and every actual turn.
// Inherited API keys and provider-specific auth/config overrides must not win.
const HOST_VARS: &[&str] = &[
    "PATH",
    "HOME",
    "USER",
    "LOGNAME",
    "SHELL",
    "LANG",
    "LC_ALL",
    "LC_CTYPE",
    "TZ",
    "TMP",
    "TEMP",
    "TMPDIR",
    "DISPLAY",
    "WAYLAND_DISPLAY",
    "XAUTHORITY",
    "XDG_RUNTIME_DIR",
    "DBUS_SESSION_BUS_ADDRESS",
    "BROWSER",
    "TERM",
    "COLORTERM",
    "NO_COLOR",
    "SystemRoot",
    "SystemDrive",
    "USERPROFILE",
    "APPDATA",
    "LOCALAPPDATA",
    "ProgramFiles",
    "PATHEXT",
    "COMSPEC",
    "HOMEDRIVE",
    "HOMEPATH",
    "USERNAME",
    "HTTPS_PROXY",
    "HTTP_PROXY",
    "NO_PROXY",
    "https_proxy",
    "http_proxy",
    "no_proxy",
    "SSL_CERT_FILE",
    "SSL_CERT_DIR",
    "NODE_EXTRA_CA_CERTS",
];

fn apply_account_env(cmd: &mut Command, overrides: &[(String, String)]) {
    if overrides.is_empty() {
        return;
    }
    cmd.env_clear();
    for &key in HOST_VARS {
        if let Some(value) = env::var_os(key) {
            cmd.env(key, value);
        }
    }
    for (key, value) in overrides {
        cmd.env(key, value);
    }
}

#[cfg(not(windows))]
fn shell_literal(value: &str) -> String {
    format!("'{}'", value.replace('\'', "'\\''"))
}

#[cfg(windows)]
fn shell_literal(value: &str) -> String {
    format!("'{}'", value.replace('\'', "''"))
}

fn manual_auth_command(provider: CliProviderId, exec: &AccountExecEnv, logout: bool) -> String {
    let command = if logout {
        provider.logout_command()
    } else {
        provider.login_command()
    };
    let (program, args) = command.split_once(' ').expect("provider auth subcommand");
    let program = exec
        .binary_override
        .as_ref()
        .map(|p| shell_literal(&p.to_string_lossy()))
        .unwrap_or_else(|| program.to_string());
    #[cfg(not(windows))]
    {
        let mut parts = Vec::new();
        if !exec.env_vars.is_empty() {
            parts.push("env -i".to_string());
            // Expand only the host variables needed for a terminal login. The command
            // displayed by M Bots never contains the actual values of host variables.
            for key in [
                "HOME",
                "PATH",
                "USER",
                "LANG",
                "DISPLAY",
                "WAYLAND_DISPLAY",
                "XDG_RUNTIME_DIR",
                "DBUS_SESSION_BUS_ADDRESS",
            ] {
                parts.push(format!(r#"{key}="${key}""#));
            }
            for (k, v) in &exec.env_vars {
                parts.push(format!("{k}={}", shell_literal(v)));
            }
        }
        parts.push(format!("{program} {args}"));
        parts.join(" ")
    }
    #[cfg(windows)]
    {
        // Run in a child PowerShell so an isolated login cannot change the parent shell.
        if exec.env_vars.is_empty() {
            return if exec.binary_override.is_some() {
                format!("& {program} {args}")
            } else {
                command.into()
            };
        }
        let allowed = HOST_VARS
            .iter()
            .map(|s| shell_literal(s))
            .collect::<Vec<_>>()
            .join(",");
        let overrides = exec
            .env_vars
            .iter()
            .map(|(k, v)| format!("$env:{k}={}", shell_literal(v)))
            .collect::<Vec<_>>()
            .join("; ");
        format!("powershell.exe -NoProfile -Command {{ Get-ChildItem Env: | Where-Object {{ $_.Name -notin @({allowed}) }} | Remove-Item; {overrides}; & {program} {args} }}")
    }
}

fn cli_version(raw: &str) -> Option<String> {
    strip_ansi(raw).split_whitespace().find_map(|word| {
        let number = word.trim_start_matches('v').split(['-', '+']).next()?;
        let mut parts = number.split('.');
        let valid = |value: &str| {
            !value.is_empty() && value.len() <= 6 && value.bytes().all(|c| c.is_ascii_digit())
        };
        if valid(parts.next()?)
            && valid(parts.next()?)
            && valid(parts.next()?)
            && parts.next().is_none()
        {
            Some(number.to_owned())
        } else {
            None
        }
    })
}

pub fn detect_provider_accounts(
    accounts: &[ProviderAccount],
    affected_counts: &HashMap<String, usize>,
    root: &ProviderAccountsRoot,
    runtime: &Arc<ChatRuntime>,
) -> Vec<ProviderAccountStatus> {
    // Each probe launches an external CLI. Limit simultaneous processes on
    // computers with several named accounts, while preserving display order.
    accounts
        .chunks(MAX_CONCURRENT_TEAM_RUNS)
        .flat_map(|batch| probe_account_batch(batch, affected_counts, root, runtime))
        .collect()
}

fn probe_account_batch(
    accounts: &[ProviderAccount],
    affected_counts: &HashMap<String, usize>,
    root: &ProviderAccountsRoot,
    runtime: &Arc<ChatRuntime>,
) -> Vec<ProviderAccountStatus> {
    let handles: Vec<_> = accounts
        .iter()
        .cloned()
        .map(|account| {
            let count = affected_counts.get(&account.id).copied().unwrap_or(0);
            let root = root.clone();
            let runtime = runtime.clone();
            thread::spawn(move || detect_single_account(&account, count, &root, &runtime))
        })
        .collect();

    handles
        .into_iter()
        .zip(accounts.iter())
        .map(|(handle, fallback_acct)| match handle.join() {
            Ok(status) => status,
            Err(_) => {
                let prov = CliProviderId::from_str_id(&fallback_acct.provider_id)
                    .unwrap_or(CliProviderId::Codex);
                ProviderAccountStatus {
                    id: fallback_acct.id.clone(),
                    computer_id: fallback_acct.computer_id.clone(),
                    provider_id: fallback_acct.provider_id.clone(),
                    provider_name: prov.display_name().to_string(),
                    name: fallback_acct.name.clone(),
                    profile_kind: fallback_acct.profile_kind.clone(),
                    profile_dir: None,
                    binary_override: fallback_acct.binary_override.clone(),
                    default_model: fallback_acct.default_model.clone(),
                    enabled: fallback_acct.enabled,
                    auto_eligible: fallback_acct.auto_eligible,
                    binary_path: None,
                    installed: false,
                    signed_in: false,
                    ready: false,
                    state: if fallback_acct.enabled {
                        "needs_attention".to_string()
                    } else {
                        "disabled".to_string()
                    },
                    version: None,
                    status_note: "Unable to check status right now.".to_string(),
                    models: prov.fallback_models(),
                    model_variants: BTreeMap::new(),
                    install_hint: prov.install_hint().to_string(),
                    login_command: prov.login_command().to_string(),
                    manual_login_command: String::new(),
                    supports_isolated_accounts: prov.supports_isolated_accounts(),
                    supports_knowledge_isolation: prov.supports_knowledge_isolation(),
                    affected_minion_count: affected_counts
                        .get(&fallback_acct.id)
                        .copied()
                        .unwrap_or(0),
                }
            }
        })
        .collect()
}

pub fn detect_single_account(
    account: &ProviderAccount,
    affected_minion_count: usize,
    root: &ProviderAccountsRoot,
    runtime: &Arc<ChatRuntime>,
) -> ProviderAccountStatus {
    let provider = CliProviderId::from_str_id(&account.provider_id).unwrap_or(CliProviderId::Codex);
    let base_manual = if account.profile_kind == "isolated" {
        String::new()
    } else {
        provider.login_command().to_string()
    };

    let opencode_probe_gen = if provider == CliProviderId::Opencode {
        Some(begin_opencode_capability_probe(&account.id))
    } else {
        None
    };

    if !account.enabled {
        if let Some(gen) = opencode_probe_gen {
            invalidate_opencode_capability_snapshot_at(&account.id, gen);
        }
        let profile_dir = if account.profile_kind == "isolated" {
            account.profile_slug.as_deref().map(|slug| {
                root.root_path()
                    .join(provider.as_str())
                    .join(slug)
                    .to_string_lossy()
                    .into_owned()
            })
        } else {
            None
        };
        return ProviderAccountStatus {
            id: account.id.clone(),
            computer_id: account.computer_id.clone(),
            provider_id: provider.as_str().to_string(),
            provider_name: provider.display_name().to_string(),
            name: account.name.clone(),
            profile_kind: account.profile_kind.clone(),
            profile_dir,
            binary_override: account.binary_override.clone(),
            default_model: account.default_model.clone(),
            enabled: false,
            auto_eligible: account.auto_eligible,
            binary_path: None,
            installed: false,
            signed_in: false,
            ready: false,
            state: "disabled".to_string(),
            version: None,
            status_note: "Disabled — enable to use with bots or schedules.".to_string(),
            models: provider.fallback_models(),
            model_variants: BTreeMap::new(),
            install_hint: provider.install_hint().to_string(),
            login_command: base_manual.clone(),
            manual_login_command: base_manual,
            supports_isolated_accounts: provider.supports_isolated_accounts(),
            supports_knowledge_isolation: provider.supports_knowledge_isolation(),
            affected_minion_count,
        };
    }

    let exec_env = match resolve_account_exec_env(root, account) {
        Ok(env) => env,
        Err(reason) => {
            if let Some(gen) = opencode_probe_gen {
                invalidate_opencode_capability_snapshot_at(&account.id, gen);
            }
            return ProviderAccountStatus {
                id: account.id.clone(),
                computer_id: account.computer_id.clone(),
                provider_id: provider.as_str().to_string(),
                provider_name: provider.display_name().to_string(),
                name: account.name.clone(),
                profile_kind: account.profile_kind.clone(),
                profile_dir: None,
                binary_override: account.binary_override.clone(),
                default_model: account.default_model.clone(),
                enabled: true,
                auto_eligible: account.auto_eligible,
                binary_path: None,
                installed: false,
                signed_in: false,
                ready: false,
                state: "needs_attention".to_string(),
                version: None,
                status_note: reason,
                models: provider.fallback_models(),
                model_variants: BTreeMap::new(),
                install_hint: provider.install_hint().to_string(),
                login_command: base_manual.clone(),
                manual_login_command: base_manual,
                supports_isolated_accounts: provider.supports_isolated_accounts(),
                supports_knowledge_isolation: provider.supports_knowledge_isolation(),
                affected_minion_count,
            };
        }
    };

    let manual_login_command = manual_auth_command(provider, &exec_env, false);
    let profile_dir_str = exec_env
        .profile_dir
        .as_ref()
        .map(|p| p.to_string_lossy().into_owned());

    let bin_path = match exec_env.binary_override.clone() {
        Some(custom) => Some(custom),
        None => find_cli_binary(provider),
    };

    let Some(bin_path) = bin_path else {
        if let Some(gen) = opencode_probe_gen {
            invalidate_opencode_capability_snapshot_at(&account.id, gen);
        }
        return ProviderAccountStatus {
            id: account.id.clone(),
            computer_id: account.computer_id.clone(),
            provider_id: provider.as_str().to_string(),
            provider_name: provider.display_name().to_string(),
            name: account.name.clone(),
            profile_kind: account.profile_kind.clone(),
            profile_dir: profile_dir_str,
            binary_override: account.binary_override.clone(),
            default_model: account.default_model.clone(),
            enabled: true,
            auto_eligible: account.auto_eligible,
            binary_path: None,
            installed: false,
            signed_in: false,
            ready: false,
            state: "not_installed".to_string(),
            version: None,
            status_note: "Not installed on this computer.".to_string(),
            models: provider.fallback_models(),
            model_variants: BTreeMap::new(),
            install_hint: provider.install_hint().to_string(),
            login_command: manual_login_command.clone(),
            manual_login_command,
            supports_isolated_accounts: provider.supports_isolated_accounts(),
            supports_knowledge_isolation: provider.supports_knowledge_isolation(),
            affected_minion_count,
        };
    };

    let Ok(reservation) = runtime.reserve(&crate::db::generate_id()) else {
        if let Some(gen) = opencode_probe_gen {
            invalidate_opencode_capability_snapshot_at(&account.id, gen);
        }
        return ProviderAccountStatus {
            id: account.id.clone(),
            computer_id: account.computer_id.clone(),
            provider_id: provider.as_str().to_string(),
            provider_name: provider.display_name().to_string(),
            name: account.name.clone(),
            profile_kind: account.profile_kind.clone(),
            profile_dir: profile_dir_str,
            binary_override: account.binary_override.clone(),
            default_model: account.default_model.clone(),
            enabled: true,
            auto_eligible: account.auto_eligible,
            binary_path: Some(bin_path.to_string_lossy().into_owned()),
            installed: true,
            signed_in: false,
            ready: false,
            state: "needs_attention".to_string(),
            version: None,
            status_note: "Check stopped.".to_string(),
            models: provider.fallback_models(),
            model_variants: BTreeMap::new(),
            install_hint: provider.install_hint().to_string(),
            login_command: manual_login_command.clone(),
            manual_login_command,
            supports_isolated_accounts: provider.supports_isolated_accounts(),
            supports_knowledge_isolation: provider.supports_knowledge_isolation(),
            affected_minion_count,
        };
    };

    let run = &reservation.run;
    let pre_probe_fp = if provider == CliProviderId::Opencode {
        BinaryFingerprint::from_path(&bin_path)
    } else {
        None
    };
    let version = run_probe_with_env(
        run,
        &bin_path,
        &["--version"],
        &exec_env.env_vars,
        PROBE_TIMEOUT,
    )
    .ok()
    .and_then(|(ok, out, _)| if ok { cli_version(&out) } else { None });

    let (login, models, model_variants) = if provider == CliProviderId::Opencode {
        let (l, m, v) = probe_opencode_with_env_detailed(run, &bin_path, &exec_env.env_vars);
        let gen = opencode_probe_gen.unwrap_or_else(|| begin_opencode_capability_probe(&account.id));
        let published = record_opencode_capability_snapshot_with_context(
            &account.id,
            gen,
            account.binary_override.as_deref(),
            Some(&bin_path),
            pre_probe_fp.as_ref(),
            version.as_deref(),
            &v,
        );
        let safe_variants = if published { v } else { BTreeMap::new() };
        (l, m, safe_variants)
    } else {
        let (l, m) = probe_login(provider, run, &bin_path, &exec_env.env_vars);
        (l, m, BTreeMap::new())
    };
    let (signed_in, ready, state, status_note) = login.status(models.len());
    let state = state.to_string();

    ProviderAccountStatus {
        id: account.id.clone(),
        computer_id: account.computer_id.clone(),
        provider_id: provider.as_str().to_string(),
        provider_name: provider.display_name().to_string(),
        name: account.name.clone(),
        profile_kind: account.profile_kind.clone(),
        profile_dir: profile_dir_str,
        binary_override: account.binary_override.clone(),
        default_model: account.default_model.clone(),
        enabled: true,
        auto_eligible: account.auto_eligible,
        binary_path: Some(bin_path.to_string_lossy().into_owned()),
        installed: true,
        signed_in,
        ready,
        state,
        version,
        status_note,
        models,
        model_variants,
        install_hint: provider.install_hint().to_string(),
        login_command: manual_login_command.clone(),
        manual_login_command,
        supports_isolated_accounts: provider.supports_isolated_accounts(),
        supports_knowledge_isolation: provider.supports_knowledge_isolation(),
        affected_minion_count,
    }
}

pub fn test_provider_account(
    account: &ProviderAccount,
    affected_minion_count: usize,
    root: &ProviderAccountsRoot,
    runtime: &Arc<ChatRuntime>,
) -> AccountTestResult {
    let provider = CliProviderId::from_str_id(&account.provider_id).unwrap_or(CliProviderId::Codex);
    let status = detect_single_account(account, affected_minion_count, root, runtime);
    let mut diagnostics = Vec::new();
    let mut recovery_steps = Vec::new();

    if status.state == "disabled" {
        return AccountTestResult {
            account_id: account.id.clone(),
            ok: false,
            state: status.state.clone(),
            summary: format!("{} is currently disabled.", account.name),
            diagnostics: vec!["Account is turned off in M Bots.".to_string()],
            recovery_steps: vec![
                "Enable this account to run live checks and assign bots.".to_string()
            ],
            status,
        };
    }

    if status.state == "needs_attention" {
        if status.installed {
            recovery_steps.push("Select Re-check to retry the account status check.".into());
        } else {
            recovery_steps.push("Open Configure → Advanced setup to check the program path.".into());
        }
        return AccountTestResult {
            account_id: account.id.clone(),
            ok: false,
            state: status.state.clone(),
            summary: status.status_note.clone(),
            diagnostics: vec![status.status_note.clone()],
            recovery_steps,
            status,
        };
    }

    if !status.installed {
        recovery_steps.push(provider.install_hint().to_string());
        recovery_steps.push("After installing, click Re-check or Test.".to_string());
        return AccountTestResult {
            account_id: account.id.clone(),
            ok: false,
            state: status.state.clone(),
            summary: format!(
                "{} CLI is not installed on this computer.",
                provider.display_name()
            ),
            diagnostics: vec![format!(
                "Could not locate `{}` on PATH or default install folders.",
                provider.binary_name()
            )],
            recovery_steps,
            status,
        };
    }

    if let Some(ref v) = status.version {
        diagnostics.push(format!("CLI version: {v}"));
    }
    if let Some(ref pdir) = status.profile_dir {
        diagnostics.push(format!("Isolated profile: {pdir}"));
    }

    // Expose bounded, structured outcomes only. The raw login and doctor
    // streams may contain device codes, tokens, account names or headers.
    diagnostics.push(if status.signed_in {
        "Sign-in verified.".to_string()
    } else {
        "Sign-in not verified.".to_string()
    });
    if !status.models.is_empty() {
        diagnostics.push(format!("Available models: {}", status.models.len()));
    }
    if provider == CliProviderId::Codex {
        if let (Ok(exec), Some(bin), Ok(reservation)) = (
            resolve_account_exec_env(root, account),
            status.binary_path.as_deref(),
            runtime.reserve(&crate::db::generate_id()),
        ) {
            let result = run_probe_with_env(
                &reservation.run,
                Path::new(bin),
                &["doctor"],
                &exec.env_vars,
                PROBE_TIMEOUT,
            );
            diagnostics.push(
                match result {
                    Ok((true, _, _)) => "Doctor completed successfully.",
                    Ok((false, _, _)) => "Doctor reported a problem. Check your CLI installation.",
                    Err(_) => "Doctor could not complete. Try again in your terminal.",
                }
                .to_string(),
            );
        }
    }

    let ok = status.ready;
    let summary = if ok {
        format!("{} is connected and ready.", account.name)
    } else {
        status.status_note.clone()
    };

    if !ok {
        recovery_steps.push(format!(
            "Click Sign in or run this command in your terminal: {}",
            status.manual_login_command
        ));
        recovery_steps.push("After signing in, click Test again to confirm.".to_string());
        if !provider.supports_isolated_accounts() {
            recovery_steps.push(provider.recovery_hint().to_string());
        }
    }

    AccountTestResult {
        account_id: account.id.clone(),
        ok,
        state: status.state.clone(),
        summary,
        diagnostics,
        recovery_steps,
        status,
    }
}

pub fn sign_in_run_key(account_id: &str) -> String {
    format!("__mbots_signin__::{account_id}")
}

pub fn start_account_sign_in(
    account: &ProviderAccount,
    affected_minion_count: usize,
    root: &ProviderAccountsRoot,
    runtime: &Arc<ChatRuntime>,
) -> AccountSignInResult {
    let provider = CliProviderId::from_str_id(&account.provider_id).unwrap_or(CliProviderId::Codex);
    // Register before the initial status check. Cancelling during detection
    // must also prevent the browser sign-in process from being launched.
    let reserved = runtime.reserve(&sign_in_run_key(&account.id));
    let current = detect_single_account(account, affected_minion_count, root, runtime);

    if !account.enabled {
        return AccountSignInResult {
            account_id: account.id.clone(),
            started: false,
            completed: false,
            requires_terminal: false,
            unsupported: false,
            message: format!("Enable {} before signing in.", account.name),
            manual_command: current.manual_login_command.clone(),
            recovery_steps: vec!["Enable the account, then click Sign in.".to_string()],
            status: current,
        };
    }

    if current.state == "needs_attention" {
        return AccountSignInResult {
            account_id: account.id.clone(),
            started: false,
            completed: false,
            requires_terminal: false,
            unsupported: false,
            message: current.status_note.clone(),
            manual_command: current.manual_login_command.clone(),
            recovery_steps: vec![
                "Fix or clear the custom binary path in Advanced setup, then try Sign in again."
                    .to_string(),
            ],
            status: current,
        };
    }

    if !current.installed {
        return AccountSignInResult {
            account_id: account.id.clone(),
            started: false,
            completed: false,
            requires_terminal: true,
            unsupported: false,
            message: format!(
                "{} is not installed yet on this computer.",
                provider.display_name()
            ),
            manual_command: current.manual_login_command.clone(),
            recovery_steps: vec![
                provider.install_hint().to_string(),
                "After installing, click Re-check.".to_string(),
            ],
            status: current,
        };
    }

    let exec_env = match resolve_account_exec_env(root, account) {
        Ok(env) => env,
        Err(msg) => {
            return AccountSignInResult {
                account_id: account.id.clone(),
                started: false,
                completed: false,
                requires_terminal: false,
                unsupported: true,
                message: msg,
                manual_command: current.manual_login_command.clone(),
                recovery_steps: vec![provider.recovery_hint().to_string()],
                status: current,
            };
        }
    };

    let manual_command = manual_auth_command(provider, &exec_env, false);
    let Some(bin_str) = current.binary_path.as_deref() else {
        return AccountSignInResult {
            account_id: account.id.clone(),
            started: false,
            completed: false,
            requires_terminal: true,
            unsupported: false,
            message: format!("Could not locate {} binary.", provider.display_name()),
            manual_command,
            recovery_steps: vec![provider.install_hint().to_string()],
            status: current,
        };
    };

    // OpenCode `auth login` requires an interactive TTY menu to pick provider & credentials.
    if provider == CliProviderId::Opencode {
        return AccountSignInResult {
            account_id: account.id.clone(),
            started: false,
            completed: false,
            requires_terminal: true,
            unsupported: false,
            message: "OpenCode sign-in asks you to choose a provider in your terminal. Run the command below, then click Re-check.".to_string(),
            manual_command,
            recovery_steps: vec![
                "Copy and run the command in your terminal to complete OpenCode sign-in."
                    .to_string(),
                "Return here and click Test or Re-check to confirm.".to_string(),
            ],
            status: current,
        };
    }

    let login_args: &[&str] = match provider {
        CliProviderId::Codex => &["login"],
        CliProviderId::Claude => &["auth", "login"],
        CliProviderId::Opencode => &["auth", "login", "--standalone"],
        CliProviderId::Antigravity => &["login"],
    };

    let Ok(reservation) = reserved else {
        return AccountSignInResult {
            account_id: account.id.clone(),
            started: false,
            completed: false,
            requires_terminal: false,
            unsupported: false,
            message: "Sign-in is already in progress for this account.".to_string(),
            manual_command,
            recovery_steps: vec![
                "Finish signing in in your browser or cancel to retry.".to_string()
            ],
            status: current,
        };
    };

    let run = &reservation.run;
    let _ = run_probe_with_env(
        run,
        Path::new(bin_str),
        login_args,
        &exec_env.env_vars,
        Duration::from_secs(20),
    );
    if run.cancelled.load(Ordering::Acquire) {
        return AccountSignInResult {
            account_id: account.id.clone(),
            started: true,
            completed: false,
            requires_terminal: false,
            unsupported: false,
            message: "Sign-in was cancelled.".to_string(),
            manual_command,
            recovery_steps: vec!["Click Sign in again whenever you are ready.".to_string()],
            status: current,
        };
    }
    let refreshed = detect_single_account(account, affected_minion_count, root, runtime);

    // Never trust exit code 0 blindly: confirm with live status re-probe!
    if refreshed.signed_in {
        return AccountSignInResult {
            account_id: account.id.clone(),
            started: true,
            completed: true,
            requires_terminal: false,
            unsupported: false,
            message: format!("{} is signed in and ready.", account.name),
            manual_command,
            recovery_steps: vec![],
            status: refreshed,
        };
    }

    let message = format!(
        "Finish signing in to {} in your terminal, then click Re-check.",
        account.name
    );

    AccountSignInResult {
        account_id: account.id.clone(),
        started: true,
        completed: false,
        requires_terminal: true,
        unsupported: false,
        message,
        manual_command,
        recovery_steps: vec![
            "Copy and run the sign-in command in your terminal.".to_string(),
            "Return to M Bots and click Test or Re-check to confirm.".to_string(),
        ],
        status: refreshed,
    }
}

pub fn sign_out_account(
    account: &ProviderAccount,
    affected_minion_count: usize,
    root: &ProviderAccountsRoot,
    runtime: &Arc<ChatRuntime>,
) -> Result<ProviderAccountStatus, String> {
    let provider = CliProviderId::from_str_id(&account.provider_id)?;
    let exec_env = resolve_account_exec_env(root, account)?;
    let bin = match exec_env.binary_override.clone() {
        Some(custom) => Some(custom),
        None => find_cli_binary(provider),
    };
    let bin_path = bin.ok_or("Install the provider CLI before signing out.")?;
    let logout_args: &[&str] = match provider {
        CliProviderId::Codex | CliProviderId::Antigravity => &["logout"],
        CliProviderId::Claude => &["auth", "logout"],
        CliProviderId::Opencode => &["auth", "logout", "--standalone"],
    };
    let reservation = runtime.reserve(&crate::db::generate_id())?;
    let result = run_probe_with_env(
        &reservation.run,
        &bin_path,
        logout_args,
        &exec_env.env_vars,
        Duration::from_secs(8),
    );
    drop(reservation);
    let status = detect_single_account(account, affected_minion_count, root, runtime);
    if !matches!(result, Ok((true, _, _))) || status.signed_in || status.state == "needs_attention"
    {
        return Err(format!(
            "Sign-out could not be verified. In your terminal run {} and then re-check the account.",
            manual_auth_command(provider, &exec_env, true)
        ));
    }
    Ok(status)
}

pub fn detect_providers(runtime: &Arc<ChatRuntime>) -> Vec<CliProviderStatus> {
    let handles: Vec<_> = CliProviderId::ALL
        .into_iter()
        .map(|provider| {
            let runtime = runtime.clone();
            thread::spawn(move || detect_single_provider(provider, &runtime))
        })
        .collect();

    handles
        .into_iter()
        .enumerate()
        .map(|(idx, handle)| match handle.join() {
            Ok(status) => status,
            Err(_) => {
                let p = CliProviderId::ALL[idx];
                CliProviderStatus {
                    id: p.as_str().to_string(),
                    name: p.display_name().to_string(),
                    binary_path: None,
                    installed: false,
                    signed_in: false,
                    ready: false,
                    version: None,
                    status_note: "Unable to check status right now.".to_string(),
                    models: p.fallback_models(),
                    model_variants: BTreeMap::new(),
                    install_hint: p.install_hint().to_string(),
                    login_command: p.login_command().to_string(),
                }
            }
        })
        .collect()
}

fn detect_single_provider(
    provider: CliProviderId,
    runtime: &Arc<ChatRuntime>,
) -> CliProviderStatus {
    let binary = find_cli_binary(provider);
    let Some(bin_path) = binary else {
        return CliProviderStatus {
            id: provider.as_str().to_string(),
            name: provider.display_name().to_string(),
            binary_path: None,
            installed: false,
            signed_in: false,
            ready: false,
            version: None,
            status_note: "Not installed".to_string(),
            models: provider.fallback_models(),
            model_variants: BTreeMap::new(),
            install_hint: provider.install_hint().to_string(),
            login_command: provider.login_command().to_string(),
        };
    };

    let Ok(reservation) = runtime.reserve(&crate::db::generate_id()) else {
        return CliProviderStatus {
            id: provider.as_str().into(),
            name: provider.display_name().into(),
            binary_path: None,
            installed: false,
            signed_in: false,
            ready: false,
            version: None,
            status_note: "Check stopped.".into(),
            models: vec![],
            model_variants: BTreeMap::new(),
            install_hint: provider.install_hint().into(),
            login_command: provider.login_command().into(),
        };
    };
    let run = &reservation.run;
    let version = run_probe(run, &bin_path, &["--version"], PROBE_TIMEOUT)
        .ok()
        .and_then(|(ok, out, _)| {
            if ok {
                out.lines()
                    .map(str::trim)
                    .find(|l| !l.is_empty())
                    .map(str::to_string)
            } else {
                None
            }
        });

    let (login, models, model_variants) = if provider == CliProviderId::Opencode {
        probe_opencode_with_env_detailed(run, &bin_path, &[])
    } else {
        let (l, m) = probe_login(provider, run, &bin_path, &[]);
        (l, m, BTreeMap::new())
    };
    let (signed_in, ready, _, status_note) = login.status(models.len());

    CliProviderStatus {
        id: provider.as_str().to_string(),
        name: provider.display_name().to_string(),
        binary_path: Some(bin_path.to_string_lossy().to_string()),
        installed: true,
        signed_in,
        ready,
        version,
        status_note,
        models,
        model_variants,
        install_hint: provider.install_hint().to_string(),
        login_command: provider.login_command().to_string(),
    }
}

// A failed probe says nothing about whether credentials are present.
// In particular, it cannot be used as confirmation of sign-out.
#[derive(Debug, PartialEq, Eq)]
enum LoginCheck {
    SignedIn,
    SignedOut,
    PublicModels,
    Unknown,
}

impl LoginCheck {
    fn status(self, count: usize) -> (bool, bool, &'static str, String) {
        match self {
            Self::SignedIn => (true, true, "ready", "Signed in and ready".into()),
            Self::SignedOut => (
                false,
                false,
                "needs_sign_in",
                "Sign in to use this account".into(),
            ),
            Self::PublicModels => (
                false,
                true,
                "ready",
                format!("{count} models available without signing in"),
            ),
            Self::Unknown => (
                false,
                false,
                "needs_attention",
                "Could not verify sign-in. Select Test to retry.".into(),
            ),
        }
    }
}

fn probe_login(
    provider: CliProviderId,
    run: &ActiveRun,
    bin: &Path,
    env_vars: &[(String, String)],
) -> (LoginCheck, Vec<String>) {
    let login = match provider {
        CliProviderId::Codex => {
            match run_probe_with_env(run, bin, &["login", "status"], env_vars, PROBE_TIMEOUT) {
                Ok((ok, out, err)) => {
                    let lower = format!("{out}\n{err}").to_lowercase();
                    if lower.contains("not logged in") || lower.contains("not signed in") {
                        LoginCheck::SignedOut
                    } else if ok && lower.contains("logged in") {
                        LoginCheck::SignedIn
                    } else {
                        LoginCheck::Unknown
                    }
                }
                Err(_) => LoginCheck::Unknown,
            }
        }
        CliProviderId::Claude => {
            match run_probe_with_env(run, bin, &["auth", "status"], env_vars, PROBE_TIMEOUT) {
                Ok((ok, out, _)) => match serde_json::from_str::<Value>(out.trim())
                    .ok()
                    .and_then(|json| json.get("loggedIn")?.as_bool())
                {
                    Some(true) if ok => LoginCheck::SignedIn,
                    Some(false) => LoginCheck::SignedOut,
                    _ => LoginCheck::Unknown,
                },
                Err(_) => LoginCheck::Unknown,
            }
        }
        CliProviderId::Opencode => return probe_opencode_with_env(run, bin, env_vars),
        CliProviderId::Antigravity => return probe_antigravity_with_env(run, bin, env_vars),
    };
    (login, provider.fallback_models())
}

fn probe_opencode_with_env(
    run: &ActiveRun,
    bin: &Path,
    env_vars: &[(String, String)],
) -> (LoginCheck, Vec<String>) {
    let (login, models, _) = probe_opencode_with_env_detailed(run, bin, env_vars);
    (login, models)
}

fn probe_opencode_with_env_detailed(
    run: &ActiveRun,
    bin: &Path,
    env_vars: &[(String, String)],
) -> (
    LoginCheck,
    Vec<String>,
    BTreeMap<String, Vec<ReasoningEffort>>,
) {
    let discovered = run_probe_with_env(
        run,
        bin,
        &["models", "--standalone"],
        env_vars,
        PROBE_TIMEOUT,
    )
    .ok()
    .filter(|(ok, _, _)| *ok)
    .map(|(_, out, _)| parse_opencode_models_output(&out));

    let found_models = discovered.is_some();
    let (models, model_variants) = discovered.unwrap_or_default();
    let login = match run_probe_with_env(
        run,
        bin,
        &["auth", "list", "--standalone"],
        env_vars,
        PROBE_TIMEOUT,
    ) {
        Ok((true, out, _)) if !out.trim().is_empty() => {
            let lower = out.to_lowercase();
            if lower.contains("no authenticated")
                || lower
                    .split_whitespace()
                    .collect::<Vec<_>>()
                    .windows(2)
                    .any(|w| w == ["0", "credentials"])
            {
                if !models.is_empty() {
                    LoginCheck::PublicModels
                } else if found_models {
                    LoginCheck::SignedOut
                } else {
                    LoginCheck::Unknown
                }
            } else if lower.contains("authenticated") || lower.contains("credential") {
                LoginCheck::SignedIn
            } else {
                LoginCheck::Unknown
            }
        }
        _ => LoginCheck::Unknown,
    };
    (login, models, model_variants)
}

fn probe_antigravity_with_env(
    run: &ActiveRun,
    bin: &Path,
    env_vars: &[(String, String)],
) -> (LoginCheck, Vec<String>) {
    let login_status =
        run_probe_with_env(run, bin, &["login", "--status"], env_vars, PROBE_TIMEOUT);
    let Ok((ok, out, err)) = login_status else {
        return (LoginCheck::Unknown, vec![]);
    };
    let combined = format!("{out}\n{err}").to_lowercase();
    let unsupported = combined.contains("unknown")
        || combined.contains("unrecognized")
        || combined.contains("unexpected argument");
    if unsupported {
        return (LoginCheck::Unknown, vec![]);
    }
    if !ok || combined.contains("not signed in") || combined.contains("not logged in") {
        return (LoginCheck::SignedOut, vec![]);
    }

    match run_probe_with_env(run, bin, &["models"], env_vars, PROBE_TIMEOUT) {
        Ok((ok, out, err)) => {
            let combined = format!("{out}\n{err}");
            let lower = combined.to_lowercase();
            if lower.contains("please sign in") || lower.contains("not signed in") {
                return (LoginCheck::SignedOut, vec![]);
            }
            if ok && !out.trim().is_empty() {
                let models: Vec<String> = out
                    .lines()
                    .map(str::trim)
                    .filter(|l| {
                        !l.is_empty()
                            && !l.to_lowercase().starts_with("fetching")
                            && !l.starts_with("Available")
                            && !l.starts_with('-')
                    })
                    .filter_map(|l| l.split_whitespace().next())
                    .filter(|token| {
                        token.len() >= 3
                            && token.chars().all(|c| {
                                c.is_ascii_alphanumeric() || matches!(c, '-' | '_' | '.' | '/')
                            })
                    })
                    .take(25)
                    .map(str::to_string)
                    .collect();
                (LoginCheck::SignedIn, models)
            } else {
                (LoginCheck::SignedIn, vec![])
            }
        }
        Err(_) => (LoginCheck::SignedIn, vec![]),
    }
}

// Retain only a diagnostic prefix, but always drain to EOF so a chatty CLI
// won't block or receive a broken pipe once the prefix is full.
fn drain_prefix(mut pipe: impl Read, limit: usize) -> String {
    let mut buf = Vec::new();
    let _ = pipe.by_ref().take(limit as u64).read_to_end(&mut buf);
    let _ = std::io::copy(&mut pipe, &mut std::io::sink());
    String::from_utf8_lossy(&buf).into_owned()
}

fn run_probe(
    run: &ActiveRun,
    bin: &Path,
    args: &[&str],
    timeout: Duration,
) -> Result<(bool, String, String), String> {
    run_probe_with_env(run, bin, args, &[], timeout)
}

pub(crate) fn run_bounded_cli_probe(
    bin: &Path,
    args: &[&str],
    env_vars: &[(String, String)],
    timeout: Duration,
) -> Result<(bool, String, String), String> {
    let run = ActiveRun::default();
    run_probe_with_env(&run, bin, args, env_vars, timeout)
}

fn run_probe_with_env(
    run: &ActiveRun,
    bin: &Path,
    args: &[&str],
    env_vars: &[(String, String)],
    timeout: Duration,
) -> Result<(bool, String, String), String> {
    let mut cmd = Command::new(bin);
    cmd.args(args).stdin(Stdio::null());
    apply_account_env(&mut cmd, env_vars);
    let (_, out, err) = run.start(&mut cmd)?;
    let out_handle = thread::spawn(move || drain_prefix(out, 64 * 1024));
    let err_handle = thread::spawn(move || drain_prefix(err, MAX_STDERR_BYTES));
    let status = run.wait(Some(timeout))?;
    let stdout = out_handle.join().unwrap_or_default();
    let stderr = err_handle.join().unwrap_or_default();
    Ok((status.success(), stdout, stderr))
}

pub fn build_system_grounding(agents_md: &str, memory_md: &str, permission_level: &str) -> String {
    let perm_note = if permission_level == "ask" {
        "\n\nMode note: You are currently in Ask / Plan-only mode. Do not modify files or run mutating commands; instead, explain what you recommend and ask the owner for confirmation."
    } else {
        ""
    };
    format!(
        "You are an AI minion inside M Bots working from your own workspace folder.\n\n\
         === MINION INSTRUCTIONS (AGENTS.md) ===\n{}\n\n\
         === CURRENT MEMORY (MEMORY.md) ===\n{}{}",
        agents_md.trim(),
        memory_md.trim(),
        perm_note
    )
}

pub fn build_cli_invocation(bin_path: &Path, req: &CliTurnRequest) -> (Vec<String>, String) {
    let session_id = req
        .resume_session_id
        .as_deref()
        .map(str::trim)
        .filter(|s| !s.is_empty());
    let model = req
        .model
        .as_deref()
        .map(str::trim)
        .filter(|s| !s.is_empty());

    let grounding = build_system_grounding(&req.agents_md, &req.memory_md, &req.permission_level);

    // Refresh notes on every turn. Keep private business data off process
    // command lines, including Windows npm shims with cmd.exe length limits.
    let stdin_prompt = format!("{grounding}\n\n=== OWNER MESSAGE ===\n{}", req.user_message);

    let mut args: Vec<String> = Vec::new();
    let _ = bin_path;

    match req.provider {
        CliProviderId::Codex => {
            args.push("exec".into());
            if session_id.is_some() {
                args.push("resume".into());
            }
            args.extend(["--json".into(), "--skip-git-repo-check".into()]);
            if let Some(m) = model {
                args.extend(["--model".into(), m.into()]);
            }
            if let Some(effort) = req.reasoning_effort {
                args.extend([
                    "-c".into(),
                    format!("model_reasoning_effort={}", effort.as_str()),
                ]);
            }
            if req.permission_level == "full" {
                args.push("--dangerously-bypass-approvals-and-sandbox".into());
            } else {
                let mode = if req.permission_level == "auto_edits" {
                    "workspace-write"
                } else {
                    "read-only"
                };
                args.extend([
                    "-c".into(),
                    format!("sandbox_mode=\"{mode}\""),
                    "-c".into(),
                    "approval_policy=\"never\"".into(),
                ]);
            }
            if let Some(ref gw) = req.mcp_gateway {
                args.extend([
                    "-c".into(),
                    format!("mcp_servers.mbots_apps.url=\"{}\"", gw.url),
                    "-c".into(),
                    "mcp_servers.mbots_apps.bearer_token_env_var=\"MBOTS_MCP_TOKEN\"".into(),
                ]);
            }
            if let Some(sid) = session_id {
                args.push(sid.into());
            }
            args.push("-".into());
        }
        CliProviderId::Claude => {
            args.push("-p".to_string());
            args.push("--output-format".to_string());
            args.push("stream-json".to_string());
            args.push("--verbose".to_string());
            args.push("--include-partial-messages".to_string());
            if let Some(m) = model {
                args.push("--model".to_string());
                args.push(m.to_string());
            }
            if let Some(effort) = req.reasoning_effort {
                args.push("--effort".to_string());
                args.push(effort.as_str().to_string());
            }
            if let Some(sid) = session_id {
                args.push("--resume".to_string());
                args.push(sid.to_string());
            }
            args.extend([
                "--append-system-prompt".into(),
                "Follow the minion instructions supplied before the owner message.".into(),
            ]);
            if req.knowledge_isolated {
                // Verified isolated MCP-only mode: remove all built-in file/shell/web tools,
                // ignore user/project settings and slash commands, and refuse permission bypass.
                args.push("--tools".to_string());
                args.push(String::new());
                args.push("--disable-slash-commands".to_string());
                args.push("--setting-sources".to_string());
                args.push(String::new());
                args.push("--permission-mode".to_string());
                args.push("plan".to_string());
            } else {
                match req.permission_level.as_str() {
                    "full" => {
                        args.push("--dangerously-skip-permissions".to_string());
                    }
                    "auto_edits" => {
                        args.push("--permission-mode".to_string());
                        args.push("acceptEdits".to_string());
                    }
                    _ => {
                        args.push("--permission-mode".to_string());
                        args.push("plan".to_string());
                    }
                }
            }
        }
        CliProviderId::Opencode => {
            args.push("run".to_string());
            args.push("--format".to_string());
            args.push("json".to_string());
            args.push("--thinking".to_string());
            if let Some(m) = model {
                let effective_model = match req.reasoning_effort {
                    Some(effort) if !m.contains('#') => format!("{m}#{}", effort.as_str()),
                    _ => m.to_string(),
                };
                args.push("--model".to_string());
                args.push(effective_model);
            }
            if let Some(sid) = session_id {
                args.push("--session".to_string());
                args.push(sid.to_string());
            }
            args.push("--standalone".into());
            if req.knowledge_isolated {
                args.extend(["--agent".into(), "mbots-knowledge-isolated".into()]);
            } else if req.permission_level == "full" {
                args.push("--auto".into());
            } else {
                args.extend(["--agent".into(), "mbots-restricted".into()]);
            }
        }
        CliProviderId::Antigravity => {
            args.push("--print".to_string());
            args.push("--output-format".to_string());
            args.push("stream-json".to_string());
            if let Some(m) = model {
                args.push("--model".to_string());
                args.push(m.to_string());
            }
            if let Some(effort) = req.reasoning_effort {
                args.push("--effort".to_string());
                args.push(effort.as_str().to_string());
            }
            if let Some(sid) = session_id {
                args.push("--resume".to_string());
                args.push(sid.to_string());
            }
            match req.permission_level.as_str() {
                "full" => {
                    args.push("--dangerously-skip-permissions".to_string());
                }
                "auto_edits" => {
                    args.push("--mode".to_string());
                    args.push("accept-edits".to_string());
                }
                _ => {
                    args.push("--mode".to_string());
                    args.push("plan".to_string());
                }
            }
        }
    }

    (args, stdin_prompt)
}

pub fn parse_cli_line(
    provider: CliProviderId,
    raw_line: &str,
    state: &mut StreamParserState,
) -> Vec<ParsedCliEvent> {
    let trimmed = raw_line.trim().trim_start_matches('\u{feff}');
    if trimmed.is_empty() {
        return Vec::new();
    }

    let Ok(val) = serde_json::from_str::<Value>(trimmed) else {
        // All four adapters request NDJSON. Diagnostics and truncated JSON are
        // not assistant messages and must never appear in the conversation.
        return Vec::new();
    };

    match provider {
        CliProviderId::Codex => parse_codex_event(&val, state),
        CliProviderId::Opencode => parse_opencode_event(&val, state),
        CliProviderId::Claude => parse_claude_like_event(&val, state),
        CliProviderId::Antigravity => parse_antigravity_event(&val, state),
    }
}

impl StreamParserState {
    // Codex and OpenCode emit cumulative item snapshots, not token deltas.
    // Keep byte ranges into our own string, never slice a new value at an old offset.
    fn snapshot(&mut self, id: String, text: &str, thinking: bool) -> Option<ParsedCliEvent> {
        if thinking {
            if self.thinking_bytes >= MAX_THINKING_BYTES {
                return None;
            }
            let previous = self.thinking_items.entry(id).or_default();
            let delta = text.strip_prefix(previous.as_str())?;
            if delta.is_empty() {
                return None;
            }
            let delta =
                &delta[..delta.floor_char_boundary(MAX_THINKING_BYTES - self.thinking_bytes)];
            self.thinking_bytes += delta.len();
            previous.push_str(delta);
            return Some(ParsedCliEvent::ThinkingDelta(delta.into()));
        }
        let end = self.accumulated_text.len();
        let range = self.text_ranges.get(&id).cloned().unwrap_or(end..end);
        let previous = &self.accumulated_text[range.clone()];
        if previous == text {
            return None;
        }
        let delta = if range.end == end {
            text.strip_prefix(previous).map(str::to_owned)
        } else {
            None
        };
        self.accumulated_text.replace_range(range.clone(), text);
        if range.end != end {
            for other in self.text_ranges.values_mut() {
                if other.start >= range.end {
                    other.start = other.start - range.len() + text.len();
                    other.end = other.end - range.len() + text.len();
                }
            }
        }
        self.text_ranges
            .insert(id, range.start..range.start + text.len());
        Some(match delta {
            Some(delta) => ParsedCliEvent::TextDelta(delta),
            None => ParsedCliEvent::TextSnapshot(self.accumulated_text.clone()),
        })
    }
}

fn parse_codex_event(val: &Value, state: &mut StreamParserState) -> Vec<ParsedCliEvent> {
    let mut events = Vec::new();
    let kind = val.get("type").and_then(Value::as_str).unwrap_or("");

    match kind {
        "thread.started" => {
            if let Some(tid) = val.get("thread_id").and_then(Value::as_str) {
                state.session_id = Some(tid.to_string());
                events.push(ParsedCliEvent::SessionId(tid.to_string()));
            }
        }
        "item.started" | "item.updated" | "item.completed" => {
            let Some(item) = val.get("item") else {
                return events;
            };
            let item_id = item
                .get("id")
                .and_then(Value::as_str)
                .unwrap_or("item")
                .to_string();
            let item_type = item.get("type").and_then(Value::as_str).unwrap_or("");

            match item_type {
                "agent_message" => {
                    if let Some(text) = item.get("text").and_then(Value::as_str) {
                        events.extend(state.snapshot(item_id, text, false));
                    }
                }
                "reasoning" => {
                    if let Some(text) = item.get("text").and_then(Value::as_str) {
                        events.extend(state.snapshot(item_id, text, true));
                    }
                }
                "command_execution" => {
                    let command = item
                        .get("command")
                        .and_then(Value::as_str)
                        .unwrap_or("command");
                    let status = if kind == "item.completed" {
                        let exit = item.get("exit_code").and_then(Value::as_i64).unwrap_or(0);
                        if exit == 0 { "done" } else { "error" }
                    } else {
                        "running"
                    };
                    events.push(ParsedCliEvent::ToolUpdate(ToolEvent {
                        id: item_id,
                        name: "Shell".to_string(),
                        summary: truncate_summary(command, 140),
                        status: status.to_string(),
                    }));
                }
                "file_change" => {
                    let status = if kind == "item.completed" { "done" } else { "running" };
                    let count = item
                        .get("changes")
                        .and_then(Value::as_array)
                        .map(|a| a.len())
                        .unwrap_or(1);
                    events.push(ParsedCliEvent::ToolUpdate(ToolEvent {
                        id: item_id,
                        name: "File edit".to_string(),
                        summary: format!("{count} file change{}", if count == 1 { "" } else { "s" }),
                        status: status.to_string(),
                    }));
                }
                "mcp_tool_call" | "web_search" => {
                    let name = item
                        .get("tool")
                        .or_else(|| item.get("name"))
                        .and_then(Value::as_str)
                        .unwrap_or(if item_type == "web_search" {
                            "Web search"
                        } else {
                            "Tool"
                        });
                    let summary = item
                        .get("query")
                        .and_then(Value::as_str)
                        .unwrap_or(name);
                    let status = if kind == "item.completed" { "done" } else { "running" };
                    events.push(ParsedCliEvent::ToolUpdate(ToolEvent {
                        id: item_id,
                        name: name.to_string(),
                        summary: truncate_summary(summary, 140),
                        status: status.to_string(),
                    }));
                }
                _ => {}
            }
        }
        "turn.completed" => {
            if let Some(model) = val
                .get("model")
                .and_then(Value::as_str)
                .map(str::trim)
                .filter(|s| !s.is_empty())
            {
                state.usage.model_id = Some(model.to_string());
            }
            if let Some(usage) = val.get("usage") {
                apply_codex_usage_object(&mut state.usage, usage);
            }
        }
        "event_msg" => {
            if let Some(payload) = val.get("payload") {
                if payload.get("type").and_then(Value::as_str) == Some("token_count") {
                    if let Some(info) = payload.get("info") {
                        if let Some(u) = info
                            .get("last_token_usage")
                            .or_else(|| info.get("total_token_usage"))
                        {
                            apply_codex_usage_object(&mut state.usage, u);
                        }
                    }
                    if let Some(rl) = payload
                        .get("rate_limits")
                        .and_then(|v| parse_codex_rate_limits_value(v, None))
                    {
                        state.usage.rate_limits = Some(rl);
                    }
                }
            }
        }
        "turn.failed" => {
            let msg = val
                .get("error")
                .and_then(|e| e.get("message"))
                .and_then(Value::as_str)
                .unwrap_or("Codex turn failed.");
            events.push(ParsedCliEvent::Error(msg.to_string()));
        }
        "error" => {
            let msg = val
                .get("message")
                .and_then(Value::as_str)
                .unwrap_or("Codex reported an error.");
            events.push(ParsedCliEvent::Error(msg.to_string()));
        }
        _ => {}
    }

    events
}

fn parse_opencode_event(val: &Value, state: &mut StreamParserState) -> Vec<ParsedCliEvent> {
    let mut events = Vec::new();
    if let Some(sid) = val
        .get("sessionID")
        .or_else(|| val.get("session_id"))
        .and_then(Value::as_str)
    {
        if state.session_id.as_deref() != Some(sid) {
            state.session_id = Some(sid.to_string());
            events.push(ParsedCliEvent::SessionId(sid.to_string()));
        }
    }

    let kind = val.get("type").and_then(Value::as_str).unwrap_or("");
    let part = val.get("part");

    match kind {
        "text" => {
            if let Some(text) = part.and_then(|p| p.get("text")).and_then(Value::as_str) {
                if !text.is_empty() {
                    let part_id = part
                        .and_then(|p| p.get("id"))
                        .and_then(Value::as_str)
                        .unwrap_or("text")
                        .to_string();
                    events.extend(state.snapshot(part_id, text, false));
                }
            }
        }
        "reasoning" => {
            if let Some(text) = part
                .and_then(|p| p.get("text").or_else(|| p.get("reasoning")))
                .and_then(Value::as_str)
            {
                if !text.is_empty() {
                    let part_id = part
                        .and_then(|p| p.get("id"))
                        .and_then(Value::as_str)
                        .unwrap_or("reasoning")
                        .to_string();
                    events.extend(state.snapshot(part_id, text, true));
                }
            }
        }
        "tool_use" => {
            if let Some(p) = part {
                let id = p
                    .get("callID")
                    .or_else(|| p.get("id"))
                    .and_then(Value::as_str)
                    .unwrap_or("tool")
                    .to_string();
                let name = p
                    .get("tool")
                    .and_then(Value::as_str)
                    .unwrap_or("Tool")
                    .to_string();
                let tool_state = p.get("state");
                let raw_status = tool_state
                    .and_then(|s| s.get("status"))
                    .and_then(Value::as_str)
                    .unwrap_or("done");
                let status = match raw_status {
                    "completed" | "done" => "done",
                    "error" | "failed" => "error",
                    _ => "running",
                };
                let summary = tool_state
                    .and_then(|s| s.get("title"))
                    .and_then(Value::as_str)
                    .map(|s| truncate_summary(s, 140))
                    .unwrap_or_else(|| name.clone());
                events.push(ParsedCliEvent::ToolUpdate(ToolEvent {
                    id,
                    name,
                    summary,
                    status: status.to_string(),
                }));
            }
        }
        "step_finish" => {
            if let Some(p) = part {
                let part_id = p
                    .get("id")
                    .and_then(Value::as_str)
                    .map(str::to_string);
                let is_dup = part_id
                    .as_ref()
                    .is_some_and(|id| !state.seen_usage_part_ids.insert(id.clone()));
                if !is_dup {
                    if let Some(model) = p
                        .get("modelID")
                        .or_else(|| p.get("model"))
                        .and_then(Value::as_str)
                        .map(str::trim)
                        .filter(|s| !s.is_empty())
                    {
                        state.usage.model_id = Some(model.to_string());
                    }
                    if let Some(tokens) = p.get("tokens") {
                        let input = json_non_neg_i64(tokens.get("input"));
                        let output = json_non_neg_i64(tokens.get("output"));
                        let reasoning = json_non_neg_i64(tokens.get("reasoning"));
                        let cache_read = tokens
                            .get("cache")
                            .and_then(|c| json_non_neg_i64(c.get("read")));
                        let cache_write = tokens
                            .get("cache")
                            .and_then(|c| json_non_neg_i64(c.get("write")));
                        add_opt_i64(&mut state.usage.uncached_input_tokens, input);
                        add_opt_i64(&mut state.usage.output_tokens, output);
                        add_opt_i64(&mut state.usage.reasoning_tokens, reasoning);
                        add_opt_i64(&mut state.usage.cache_read_tokens, cache_read);
                        add_opt_i64(&mut state.usage.cache_write_tokens, cache_write);
                    }
                    if let Some(cost) = json_non_neg_f64(p.get("cost")) {
                        state.usage.reported_cost_usd =
                            Some(state.usage.reported_cost_usd.unwrap_or(0.0) + cost);
                    }
                }
            }
        }
        "error" => {
            let msg = val
                .get("error")
                .and_then(|e| {
                    e.get("data")
                        .and_then(|d| d.get("message"))
                        .or_else(|| e.get("message"))
                        .or_else(|| e.get("name"))
                })
                .or_else(|| val.get("message"))
                .and_then(Value::as_str)
                .unwrap_or("OpenCode reported an error.");
            events.push(ParsedCliEvent::Error(msg.to_string()));
        }
        _ => {}
    }

    events
}

fn parse_claude_like_event(val: &Value, state: &mut StreamParserState) -> Vec<ParsedCliEvent> {
    let mut events = Vec::new();
    if let Some(sid) = val
        .get("session_id")
        .or_else(|| val.get("conversation_id"))
        .and_then(Value::as_str)
    {
        if state.session_id.as_deref() != Some(sid) {
            state.session_id = Some(sid.to_string());
            events.push(ParsedCliEvent::SessionId(sid.to_string()));
        }
    }

    let kind = val.get("type").and_then(Value::as_str).unwrap_or("");
    match kind {
        "system" => {
            if let Some(model) = val
                .get("model")
                .and_then(Value::as_str)
                .map(str::trim)
                .filter(|s| !s.is_empty())
            {
                state.usage.model_id = Some(model.to_string());
            }
        }
        "stream_event" => {
            if let Some(ev) = val.get("event") {
                let ev_type = ev.get("type").and_then(Value::as_str).unwrap_or("");
                match ev_type {
                    "message_start" => {
                        state.saw_stream_text_delta = false;
                        state.saw_stream_thinking_delta = false;
                    }
                    "content_block_delta" => {
                        if let Some(delta) = ev.get("delta") {
                            let delta_type = delta.get("type").and_then(Value::as_str).unwrap_or("");
                            if delta_type == "text_delta" {
                                if let Some(text) = delta.get("text").and_then(Value::as_str) {
                                    state.saw_stream_text_delta = true;
                                    state.accumulated_text.push_str(text);
                                    events.push(ParsedCliEvent::TextDelta(text.to_string()));
                                }
                            } else if delta_type == "thinking_delta" {
                                if let Some(th) = delta.get("thinking").and_then(Value::as_str) {
                                    state.saw_stream_thinking_delta = true;
                                    events.push(ParsedCliEvent::ThinkingDelta(th.to_string()));
                                }
                            }
                        }
                    }
                    "content_block_start" => {
                        if let Some(cb) = ev.get("content_block") {
                            if cb.get("type").and_then(Value::as_str) == Some("tool_use") {
                                let id = cb
                                    .get("id")
                                    .and_then(Value::as_str)
                                    .unwrap_or("tool")
                                    .to_string();
                                let name = cb
                                    .get("name")
                                    .and_then(Value::as_str)
                                    .unwrap_or("Tool")
                                    .to_string();
                                state.tool_names_by_id.insert(id.clone(), name.clone());
                                events.push(ParsedCliEvent::ToolUpdate(ToolEvent {
                                    id,
                                    name: name.clone(),
                                    summary: name,
                                    status: "running".to_string(),
                                }));
                            }
                        }
                    }
                    _ => {}
                }
            }
        }
        "assistant" => {
            if let Some(msg) = val.get("message") {
                if let Some(model) = msg
                    .get("model")
                    .and_then(Value::as_str)
                    .map(str::trim)
                    .filter(|s| !s.is_empty())
                {
                    state.usage.model_id = Some(model.to_string());
                }
                if !state.saw_authoritative_usage {
                    if let Some(u) = msg.get("usage") {
                        let msg_id = msg.get("id").and_then(Value::as_str).map(str::to_string);
                        let is_dup = msg_id
                            .as_ref()
                            .is_some_and(|id| !state.seen_claude_usage_ids.insert(id.clone()));
                        if !is_dup {
                            add_opt_i64(
                                &mut state.usage.uncached_input_tokens,
                                json_non_neg_i64(u.get("input_tokens")),
                            );
                            add_opt_i64(
                                &mut state.usage.cache_read_tokens,
                                json_non_neg_i64(u.get("cache_read_input_tokens")),
                            );
                            add_opt_i64(
                                &mut state.usage.cache_write_tokens,
                                json_non_neg_i64(u.get("cache_creation_input_tokens")),
                            );
                            add_opt_i64(
                                &mut state.usage.output_tokens,
                                json_non_neg_i64(u.get("output_tokens")),
                            );
                        }
                    }
                }
            }
            if let Some(blocks) = val
                .get("message")
                .and_then(|m| m.get("content"))
                .and_then(Value::as_array)
            {
                let message_id = val.pointer("/message/id").and_then(Value::as_str);
                for (index, block) in blocks.iter().enumerate() {
                    let btype = block.get("type").and_then(Value::as_str).unwrap_or("");
                    match btype {
                        "text" if !state.saw_stream_text_delta => {
                            if let Some(text) = block.get("text").and_then(Value::as_str) {
                                if let Some(id) = message_id {
                                    events.extend(state.snapshot(
                                        format!("{id}:{index}"),
                                        text,
                                        false,
                                    ));
                                } else if !text.is_empty() {
                                    state.accumulated_text.push_str(text);
                                    events.push(ParsedCliEvent::TextDelta(text.to_string()));
                                }
                            }
                        }
                        "thinking" if !state.saw_stream_thinking_delta => {
                            if let Some(th) = block.get("thinking").and_then(Value::as_str) {
                                if !th.is_empty() {
                                    events.push(ParsedCliEvent::ThinkingDelta(th.to_string()));
                                }
                            }
                        }
                        "tool_use" => {
                            let id = block
                                .get("id")
                                .and_then(Value::as_str)
                                .unwrap_or("tool")
                                .to_string();
                            let name = block
                                .get("name")
                                .and_then(Value::as_str)
                                .unwrap_or("Tool")
                                .to_string();
                            state.tool_names_by_id.insert(id.clone(), name.clone());
                            let summary = summarize_tool_input(&name, block.get("input"));
                            events.push(ParsedCliEvent::ToolUpdate(ToolEvent {
                                id,
                                name,
                                summary,
                                status: "running".to_string(),
                            }));
                        }
                        _ => {}
                    }
                }
            }
        }
        "user" => {
            if let Some(blocks) = val
                .get("message")
                .and_then(|m| m.get("content"))
                .and_then(Value::as_array)
            {
                for block in blocks {
                    if block.get("type").and_then(Value::as_str) == Some("tool_result") {
                        let id = block
                            .get("tool_use_id")
                            .and_then(Value::as_str)
                            .unwrap_or("tool")
                            .to_string();
                        let is_error = block
                            .get("is_error")
                            .and_then(Value::as_bool)
                            .unwrap_or(false);
                        let name = state
                            .tool_names_by_id
                            .get(&id)
                            .cloned()
                            .unwrap_or_else(|| "Tool".to_string());
                        events.push(ParsedCliEvent::ToolUpdate(ToolEvent {
                            id,
                            name: name.clone(),
                            summary: if is_error {
                                format!("{name} failed")
                            } else {
                                format!("{name} completed")
                            },
                            status: if is_error { "error" } else { "done" }.to_string(),
                        }));
                    }
                }
            }
        }
        "result" => {
            if let Some(usage) = val.get("usage") {
                let uncached = json_non_neg_i64(usage.get("input_tokens"));
                let cache_read = json_non_neg_i64(usage.get("cache_read_input_tokens"));
                let cache_write = json_non_neg_i64(usage.get("cache_creation_input_tokens"));
                let output = json_non_neg_i64(usage.get("output_tokens"));
                let reasoning = json_non_neg_i64(
                    usage
                        .get("reasoning_tokens")
                        .or_else(|| usage.get("reasoning_output_tokens")),
                );
                if uncached.is_some()
                    || cache_read.is_some()
                    || cache_write.is_some()
                    || output.is_some()
                {
                    state.usage.uncached_input_tokens = uncached;
                    state.usage.cache_read_tokens = cache_read;
                    state.usage.cache_write_tokens = cache_write;
                    state.usage.output_tokens = output;
                    state.usage.reasoning_tokens = reasoning;
                    state.saw_authoritative_usage = true;
                }
            }
            if let Some(cost) = json_non_neg_f64(
                val.get("total_cost_usd")
                    .or_else(|| val.get("cost_usd"))
                    .or_else(|| val.get("cost")),
            ) {
                state.usage.reported_cost_usd = Some(cost);
            }
            if state.usage.model_id.is_none() {
                if let Some(model) = val
                    .get("modelUsage")
                    .and_then(Value::as_object)
                    .and_then(|obj| obj.keys().next())
                    .map(|s| s.trim())
                    .filter(|s| !s.is_empty())
                {
                    state.usage.model_id = Some(model.to_string());
                }
            }
            let is_error = val.get("is_error").and_then(Value::as_bool).unwrap_or(false)
                || val.get("subtype").and_then(Value::as_str) == Some("error");
            if is_error {
                let msg = val
                    .get("result")
                    .or_else(|| val.get("error"))
                    .and_then(Value::as_str)
                    .unwrap_or("CLI reported an error.");
                events.push(ParsedCliEvent::Error(msg.to_string()));
            } else if state.accumulated_text.is_empty() {
                if let Some(res) = val.get("result").and_then(Value::as_str) {
                    if !res.is_empty() {
                        state.accumulated_text.push_str(res);
                        events.push(ParsedCliEvent::TextDelta(res.to_string()));
                    }
                }
            }
        }
        "error" => {
            let msg = val
                .get("error")
                .and_then(|e| e.get("message").or(Some(e)))
                .or_else(|| val.get("message"))
                .and_then(Value::as_str)
                .unwrap_or("CLI reported an error.");
            events.push(ParsedCliEvent::Error(msg.to_string()));
        }
        _ => {}
    }

    events
}

fn parse_antigravity_event(val: &Value, state: &mut StreamParserState) -> Vec<ParsedCliEvent> {
    // Antigravity (`agy --output-format stream-json`) follows Claude-compatible stream-json events
    // plus optional flat delta events (`text_delta` / `thinking_delta` / `tool_call`).
    let mut events = parse_claude_like_event(val, state);
    if events
        .iter()
        .any(|event| !matches!(event, ParsedCliEvent::SessionId(_)))
    {
        return events;
    }

    let kind = val.get("type").and_then(Value::as_str).unwrap_or("");
    match kind {
        "text_delta" | "delta" | "message_delta" => {
            if let Some(text) = val
                .get("text")
                .or_else(|| val.get("delta"))
                .and_then(Value::as_str)
            {
                if !text.is_empty() {
                    state.saw_stream_text_delta = true;
                    state.accumulated_text.push_str(text);
                    events.push(ParsedCliEvent::TextDelta(text.to_string()));
                }
            }
        }
        "thinking_delta" | "thinking" => {
            if let Some(th) = val
                .get("thinking")
                .or_else(|| val.get("text"))
                .and_then(Value::as_str)
            {
                if !th.is_empty() {
                    state.saw_stream_thinking_delta = true;
                    events.push(ParsedCliEvent::ThinkingDelta(th.to_string()));
                }
            }
        }
        "tool_call" | "tool_use" => {
            let id = val
                .get("id")
                .and_then(Value::as_str)
                .unwrap_or("tool")
                .to_string();
            let name = val
                .get("name")
                .and_then(Value::as_str)
                .unwrap_or("Tool")
                .to_string();
            state.tool_names_by_id.insert(id.clone(), name.clone());
            let summary = summarize_tool_input(&name, val.get("input").or_else(|| val.get("args")));
            events.push(ParsedCliEvent::ToolUpdate(ToolEvent {
                id,
                name,
                summary,
                status: "running".to_string(),
            }));
        }
        "tool_result" => {
            let id = val
                .get("tool_use_id")
                .or_else(|| val.get("id"))
                .and_then(Value::as_str)
                .unwrap_or("tool")
                .to_string();
            let name = state
                .tool_names_by_id
                .get(&id)
                .cloned()
                .unwrap_or_else(|| "Tool".to_string());
            let is_error = val.get("is_error").and_then(Value::as_bool).unwrap_or(false);
            events.push(ParsedCliEvent::ToolUpdate(ToolEvent {
                id,
                name: name.clone(),
                summary: if is_error {
                    format!("{name} failed")
                } else {
                    format!("{name} completed")
                },
                status: if is_error { "error" } else { "done" }.to_string(),
            }));
        }
        _ => {}
    }

    events
}

fn json_non_neg_i64(v: Option<&Value>) -> Option<i64> {
    v.and_then(Value::as_i64).map(|n| n.max(0))
}

fn json_non_neg_f64(v: Option<&Value>) -> Option<f64> {
    v.and_then(Value::as_f64)
        .filter(|n| n.is_finite() && *n >= 0.0)
}

fn add_opt_i64(slot: &mut Option<i64>, delta: Option<i64>) {
    if let Some(d) = delta {
        *slot = Some(slot.unwrap_or(0).saturating_add(d.max(0)));
    }
}

pub(crate) fn apply_codex_usage_object(target: &mut CliTurnUsage, usage: &Value) {
    let raw_input = json_non_neg_i64(usage.get("input_tokens"));
    let cached = json_non_neg_i64(usage.get("cached_input_tokens"));
    let cache_write = json_non_neg_i64(usage.get("cache_write_input_tokens"));
    let output = json_non_neg_i64(usage.get("output_tokens"));
    let reasoning = json_non_neg_i64(usage.get("reasoning_output_tokens"));
    if let Some(inp) = raw_input {
        // Verified against codex-cli 0.177.3: input_tokens includes cached_input_tokens.
        let deducted = cached.unwrap_or(0).saturating_add(cache_write.unwrap_or(0));
        target.uncached_input_tokens = Some(inp.saturating_sub(deducted));
    }
    if cached.is_some() {
        target.cache_read_tokens = cached;
    }
    if cache_write.is_some() {
        target.cache_write_tokens = cache_write;
    }
    if output.is_some() {
        target.output_tokens = output;
    }
    if reasoning.is_some() {
        target.reasoning_tokens = reasoning;
    }
}

pub(crate) fn parse_codex_rate_limits_value(
    val: &Value,
    vendor_fingerprint: Option<String>,
) -> Option<CliRateLimits> {
    let obj = val.as_object()?;
    let plan_label = obj
        .get("plan_type")
        .and_then(Value::as_str)
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .map(|s| {
            let mut chars = s.chars();
            match chars.next() {
                Some(first) => format!("{}{}", first.to_uppercase(), chars.as_str()),
                None => String::new(),
            }
        });
    let mut windows = Vec::new();
    for (key, fallback_label) in [("primary", "5-hour window"), ("secondary", "7-day window")] {
        if let Some(w) = obj.get(key).and_then(Value::as_object) {
            let used_percent = w
                .get("used_percent")
                .and_then(Value::as_f64)
                .filter(|v| v.is_finite() && *v >= 0.0);
            let resets_at = w.get("resets_at").and_then(Value::as_i64).map(|sec| {
                if sec < 10_000_000_000 {
                    sec.saturating_mul(1000)
                } else {
                    sec
                }
            });
            let mins = w.get("window_minutes").and_then(Value::as_i64);
            let window_label = match mins {
                Some(m) if m > 0 && m % 1440 == 0 => {
                    let days = m / 1440;
                    format!("{days}-day window")
                }
                Some(m) if m > 0 && m % 60 == 0 => {
                    let hours = m / 60;
                    format!("{hours}-hour window")
                }
                _ => fallback_label.to_string(),
            };
            if used_percent.is_some() || resets_at.is_some() {
                windows.push(CliRateLimitWindow {
                    window_label,
                    used_percent,
                    resets_at,
                });
            }
        }
    }
    if windows.is_empty() && plan_label.is_none() {
        return None;
    }
    Some(CliRateLimits {
        vendor_account_fingerprint: vendor_fingerprint,
        plan_label,
        windows,
    })
}

fn summarize_tool_input(name: &str, input: Option<&Value>) -> String {
    let Some(obj) = input.and_then(Value::as_object) else {
        return name.to_string();
    };
    for key in ["command", "path", "file_path", "query", "url", "pattern"] {
        if let Some(val) = obj.get(key).and_then(Value::as_str) {
            return truncate_summary(&format!("{name}: {val}"), 140);
        }
    }
    name.to_string()
}

fn truncate_summary(input: &str, max_chars: usize) -> String {
    let single = input.split_whitespace().collect::<Vec<_>>().join(" ");
    if single.chars().count() <= max_chars {
        single
    } else {
        let head: String = single.chars().take(max_chars.saturating_sub(1)).collect();
        format!("{head}…")
    }
}

fn build_opencode_config(
    restricted: bool,
    allow_edits: bool,
    knowledge_isolated: bool,
    mcp_gateway: Option<&crate::mcp_gateway::McpGatewayEndpoint>,
) -> String {
    let mut root = serde_json::Map::new();
    if knowledge_isolated {
        // Strict MCP-only agent for protected company knowledge: deny every built-in
        // local file, search, shell, and external-directory tool; allow only mbots_apps*.
        let mut rules = vec![serde_json::json!({"action":"*", "resource":"*", "effect":"deny"})];
        if mcp_gateway.is_some() {
            rules.push(serde_json::json!({"action":"mbots_apps*", "resource":"*", "effect":"allow"}));
        }
        root.insert(
            "agents".into(),
            serde_json::json!({"mbots-knowledge-isolated":{
                "mode":"primary",
                "description":"M Bots isolated knowledge assistant",
                "permissions":rules
            }}),
        );
    } else if restricted {
        // OpenCode v2 appends agent rules last. Deny unknown tools, shell,
        // delegation and external directories even if global settings allow them.
        let mut rules = vec![serde_json::json!({"action":"*", "resource":"*", "effect":"deny"})];
        for action in ["read", "glob", "grep", "edit"] {
            if action != "edit" || allow_edits {
                rules.push(serde_json::json!({"action":action, "resource":"*", "effect":"allow"}));
            }
        }
        if mcp_gateway.is_some() {
            rules.push(serde_json::json!({"action":"mbots_apps*", "resource":"*", "effect":"allow"}));
        }
        for pattern in ["*.env", "*.env.*"] {
            rules.push(serde_json::json!({"action":"read", "resource":pattern, "effect":"deny"}));
        }
        root.insert(
            "agents".into(),
            serde_json::json!({"mbots-restricted":{
                "mode":"primary", "description":"M Bots workspace assistant", "permissions":rules
            }}),
        );
    }
    if let Some(gw) = mcp_gateway {
        root.insert(
            "mcp".into(),
            serde_json::json!({
                "mbots_apps": {
                    "type": "remote",
                    "url": gw.url,
                    "headers": {
                        "Authorization": format!("Bearer {}", gw.bearer_token)
                    }
                }
            }),
        );
    }
    serde_json::Value::Object(root).to_string()
}

fn write_ephemeral_mcp_json(
    gw: &crate::mcp_gateway::McpGatewayEndpoint,
) -> Result<tempfile::NamedTempFile, String> {
    let mut tmp = tempfile::Builder::new()
        .prefix("mbots-mcp-")
        .suffix(".json")
        .tempfile()
        .map_err(|_| "Could not prepare temporary Connected Apps config.".to_string())?;
    #[cfg(unix)]
    {
        use std::os::unix::fs::PermissionsExt;
        tmp.as_file().set_permissions(std::fs::Permissions::from_mode(0o600))
            .map_err(|_| "Could not protect the temporary app settings.")?;
    }
    let payload = serde_json::json!({
        "mcpServers": {
            "mbots_apps": {
                "type": "http",
                "url": gw.url,
                "headers": {
                    "Authorization": format!("Bearer {}", gw.bearer_token)
                }
            }
        }
    });
    tmp.write_all(payload.to_string().as_bytes())
        .and_then(|_| tmp.flush())
        .map_err(|_| "Could not write temporary Connected Apps config.".to_string())?;
    Ok(tmp)
}

#[cfg(test)]
fn restricted_opencode_config(allow_edits: bool) -> String {
    build_opencode_config(true, allow_edits, false, None)
}

pub fn stream_cli_turn<F>(
    reservation: &Reservation,
    req: &CliTurnRequest,
    mut on_event: F,
) -> Result<CliTurnOutcome, String>
where
    F: FnMut(&ParsedCliEvent),
{
    let bin_path = if let Some(custom) = req
        .exec_env
        .as_ref()
        .and_then(|e| e.binary_override.as_ref())
    {
        let valid = validate_live_binary_override(Some(&custom.to_string_lossy()))?;
        PathBuf::from(valid.expect("non-empty custom path"))
    } else {
        find_cli_binary(req.provider).ok_or_else(|| {
            format!(
                "{} CLI is not installed. {}",
                req.provider.display_name(),
                req.provider.install_hint()
            )
        })?
    };

    validate_cli_turn_request_for_bin(req, Some(&bin_path), None)?;
    let (mut args, stdin_prompt) = build_cli_invocation(&bin_path, req);

    if let Some(id) = &req.resume_session_id {
        if id.trim() != id
            || id.starts_with('-')
            || id.len() > 256
            || !id
                .chars()
                .all(|c| c.is_ascii_alphanumeric() || "._:-".contains(c))
        {
            return Err("Invalid conversation reference. Start a new thread.".into());
        }
    }

    // Ephemeral RAII config file for providers that take a per-session MCP JSON file.
    let mut _ephemeral_mcp_file: Option<tempfile::NamedTempFile> = None;
    if let Some(ref gw) = req.mcp_gateway {
        match req.provider {
            CliProviderId::Claude => {
                let file = write_ephemeral_mcp_json(gw)?;
                args.push("--mcp-config".into());
                args.push(file.path().to_string_lossy().into_owned());
                args.push("--strict-mcp-config".into());
                _ephemeral_mcp_file = Some(file);
            }
            CliProviderId::Antigravity => {
                let file = write_ephemeral_mcp_json(gw)?;
                args.push("--settings".into());
                args.push(file.path().to_string_lossy().into_owned());
                _ephemeral_mcp_file = Some(file);
            }
            CliProviderId::Codex | CliProviderId::Opencode => {}
        }
    }

    // Ephemeral empty scratch directory when running in protected knowledge isolation so the
    // spawned CLI starts completely outside MBots/ with zero workspace or Library files nearby.
    let _ephemeral_isolated_dir: Option<tempfile::TempDir> = if req.knowledge_isolated {
        Some(
            tempfile::Builder::new()
                .prefix("mbots-isolated-")
                .tempdir()
                .map_err(|_| "Could not prepare isolated execution directory.".to_string())?,
        )
    } else {
        None
    };
    let effective_cwd: &Path = _ephemeral_isolated_dir
        .as_ref()
        .map(tempfile::TempDir::path)
        .unwrap_or(&req.workspace_dir);

    let mut cmd = Command::new(&bin_path);
    cmd.args(&args)
        .current_dir(effective_cwd)
        .stdin(Stdio::piped());
    if let Some(ref env_cfg) = req.exec_env {
        apply_account_env(&mut cmd, &env_cfg.env_vars);
    }
    if req.provider == CliProviderId::Codex {
        if let Some(ref gw) = req.mcp_gateway {
            cmd.env("MBOTS_MCP_TOKEN", &gw.bearer_token);
        }
    }
    if req.provider == CliProviderId::Opencode
        && (req.knowledge_isolated || req.permission_level != "full" || req.mcp_gateway.is_some())
    {
        cmd.env(
            "OPENCODE_CONFIG_CONTENT",
            build_opencode_config(
                req.permission_level != "full",
                req.permission_level == "auto_edits",
                req.knowledge_isolated,
                req.mcp_gateway.as_ref(),
            ),
        );
    }

    let run = &reservation.run;
    let (stdin_pipe, stdout_pipe, stderr_pipe) = match run.start(&mut cmd) {
        Ok(pipes) => pipes,
        Err(_) if run.cancelled.load(Ordering::Acquire) => {
            return Ok(CliTurnOutcome {
                content: String::new(),
                thinking: None,
                tool_events: vec![],
                session_id: None,
                status: "stopped".into(),
                error_text: None,
                usage: CliTurnUsage::default(),
            });
        }
        Err(e) => return Err(e),
    };
    let stdin_handle =
        thread::spawn(move || stdin_pipe.unwrap().write_all(stdin_prompt.as_bytes()));
    let stderr_handle = thread::spawn(move || drain_prefix(stderr_pipe, MAX_STDERR_BYTES));
    let waiter = run.clone();
    let timeout = (reservation.id == crate::architect::ARCHITECT_RUN_KEY)
        .then_some(Duration::from_secs(180));
    let exit_handle = thread::spawn(move || waiter.wait(timeout));

    let mut parser_state = StreamParserState::default();
    let mut thinking = String::new();
    let mut tool_events: Vec<ToolEvent> = Vec::new();
    let mut stream_error: Option<String> = None;

    let mut reader = BufReader::new(stdout_pipe);
    let mut line = Vec::new();
    while !run.cancelled.load(Ordering::Acquire) {
        line.clear();
        match reader
            .by_ref()
            .take(MAX_LINE_BYTES as u64 + 1)
            .read_until(b'\n', &mut line)
        {
            Ok(0) => break,
            Ok(n) if n <= MAX_LINE_BYTES => {}
            _ => {
                stream_error = Some("Unable to read this reply. Try a shorter request.".into());
                if let Some(child) = run.child.lock().unwrap().as_mut() {
                    let _ = child.kill();
                }
                break;
            }
        }
        let parsed = parse_cli_line(
            req.provider,
            &String::from_utf8_lossy(&line),
            &mut parser_state,
        );
        if parser_state.accumulated_text.len() > MAX_REPLY_BYTES
            || parser_state.thinking_items.len() + parser_state.text_ranges.len() > 8192
            || parser_state.tool_names_by_id.len() > 1024
            || tool_events.len() > 1024
        {
            stream_error = Some("Reply too long. Ask for a shorter answer.".into());
            if let Some(child) = run.child.lock().unwrap().as_mut() {
                let _ = child.kill();
            }
            break;
        }
        for mut ev in parsed {
            match &mut ev {
                ParsedCliEvent::ThinkingDelta(delta) => {
                    let remaining = MAX_THINKING_BYTES - thinking.len();
                    delta.truncate(delta.floor_char_boundary(remaining));
                    if delta.is_empty() {
                        continue;
                    }
                    thinking.push_str(delta);
                }
                ParsedCliEvent::ToolUpdate(te) => {
                    if let Some(existing) = tool_events.iter_mut().find(|e| e.id == te.id) {
                        existing.status = te.status.clone();
                        existing.summary = te.summary.clone();
                        if !te.name.is_empty() {
                            existing.name = te.name.clone();
                        }
                    } else {
                        tool_events.push(te.clone());
                    }
                }
                ParsedCliEvent::Error(msg) => {
                    stream_error = Some(msg.clone());
                }
                ParsedCliEvent::SessionId(_)
                | ParsedCliEvent::TextDelta(_)
                | ParsedCliEvent::TextSnapshot(_) => {}
            }
            on_event(&ev);
        }
    }
    let exit_status = exit_handle
        .join()
        .map_err(|_| "Provider stopped unexpectedly.")?;
    let wrote_prompt = matches!(stdin_handle.join(), Ok(Ok(())));
    let stderr_text = stderr_handle.join().unwrap_or_default();
    let was_cancelled = run.cancelled.load(Ordering::Acquire);
    let mut text = parser_state.accumulated_text;
    text.truncate(text.floor_char_boundary(MAX_REPLY_BYTES));
    let content = text.trim().to_string();
    let thinking_opt = if thinking.trim().is_empty() {
        None
    } else {
        Some(thinking.trim().to_string())
    };

    for tool in &mut tool_events {
        if tool.status == "running"
            && (was_cancelled
                || stream_error.is_some()
                || !matches!(&exit_status, Ok(s) if s.success()))
        {
            tool.status = "error".into();
        }
    }
    if was_cancelled {
        return Ok(CliTurnOutcome {
            content,
            thinking: thinking_opt,
            tool_events,
            session_id: parser_state.session_id,
            status: "stopped".to_string(),
            error_text: None,
            usage: parser_state.usage,
        });
    }

    if let Some(err_msg) = stream_error {
        return Ok(CliTurnOutcome {
            content,
            thinking: thinking_opt,
            tool_events,
            session_id: parser_state.session_id,
            status: "error".to_string(),
            error_text: Some(friendly_cli_error(req.provider, &err_msg)),
            usage: parser_state.usage,
        });
    }

    let success = exit_status.map(|s| s.success()).unwrap_or(false);
    if !success || !wrote_prompt || (content.is_empty() && tool_events.is_empty()) {
        let raw_err = strip_ansi(&stderr_text);
        let detail = raw_err
            .lines()
            .map(str::trim)
            .filter(|l| !l.is_empty() && !l.starts_with("WARNING:"))
            .take(4)
            .collect::<Vec<_>>()
            .join(" ");
        let msg = if detail.is_empty() {
            format!("{} exited without returning a response.", req.provider.display_name())
        } else {
            friendly_cli_error(req.provider, &detail)
        };
        return Ok(CliTurnOutcome {
            content,
            thinking: thinking_opt,
            tool_events,
            session_id: parser_state.session_id,
            status: "error".to_string(),
            error_text: Some(msg),
            usage: parser_state.usage,
        });
    }

    // Mark any leftover running tool events as done once the turn succeeds.
    for te in &mut tool_events {
        if te.status == "running" {
            te.status = "done".to_string();
        }
    }

    Ok(CliTurnOutcome {
        content,
        thinking: thinking_opt,
        tool_events,
        session_id: parser_state.session_id,
        status: "completed".to_string(),
        error_text: None,
        usage: parser_state.usage,
    })
}

fn friendly_cli_error(provider: CliProviderId, raw: &str) -> String {
    let lower = raw.to_lowercase();
    if lower.contains("sign in")
        || lower.contains("not logged in")
        || lower.contains("unauthorized")
        || lower.contains("authentication")
        || lower.contains("login")
    {
        return format!(
            "Sign in to {} and click Re-check in AI Providers.",
            provider.display_name()
        );
    }
    // Provider diagnostics may include account IDs, request headers or parts
    // of the prompt. Only persist an actionable explanation, never raw stderr.
    let name = provider.display_name();
    if lower.contains("rate limit") || lower.contains("quota") || lower.contains("429") {
        return format!("{name} has reached its usage limit. Try again later or choose another AI provider.");
    }
    if lower.contains("session") || lower.contains("conversation") {
        return format!("{name} could not reopen this conversation. Try a new thread.");
    }
    if lower.contains("model") {
        return format!("{name} could not use this model. Choose another model in Profile.");
    }
    if lower.contains("too long") || lower.contains("shorter") {
        return "This reply was too long. Ask for a shorter answer.".into();
    }
    format!("{name} could not finish the reply. Check your connection and try again.")
}

fn strip_ansi(input: &str) -> String {
    let mut out = String::with_capacity(input.len());
    let mut chars = input.chars().peekable();
    while let Some(c) = chars.next() {
        if c == '\x1b' {
            if chars.peek() == Some(&'[') {
                chars.next();
                for nc in chars.by_ref() {
                    if nc.is_ascii_alphabetic() {
                        break;
                    }
                }
            }
        } else {
            out.push(c);
        }
    }
    out
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::time::{SystemTime, UNIX_EPOCH};

    #[test]
    fn private_provider_diagnostics_are_not_persisted() {
        let text = friendly_cli_error(CliProviderId::Claude, "request header: private_token");
        assert!(!text.contains("private_token"));
        assert!(text.contains("Claude Code"));
    }

    #[test]
    fn revised_unicode_snapshots_do_not_slice_new_text_at_old_offsets() {
        let mut state = StreamParserState::default();
        for (id, text) in [
            ("1", "a"),
            ("2", " tea"),
            ("1", "🍵"),
            ("2", " tea!"),
            ("2", " tea!"),
        ] {
            let item = serde_json::json!({"type":"item.updated","item":{"id":id,"type":"agent_message","text":text}});
            parse_cli_line(CliProviderId::Codex, &item.to_string(), &mut state);
        }
        assert_eq!(state.accumulated_text, "🍵 tea!");
        assert!(parse_cli_line(CliProviderId::Codex, r#"{"type":"item"#, &mut state).is_empty());
        let mut state = StreamParserState::default();
        for text in ["a", "🎉", "🎉", "🎉 你好"] {
            let part = serde_json::json!({"type":"text","part":{"id":"one","text":text}});
            parse_cli_line(CliProviderId::Opencode, &part.to_string(), &mut state);
        }
        assert_eq!(state.accumulated_text, "🎉 你好");
        let mut state = StreamParserState::default();
        let events = parse_cli_line(
            CliProviderId::Antigravity,
            r#"{"type":"text_delta","conversation_id":"a","text":"Hello"}"#,
            &mut state,
        );
        assert_eq!(events.len(), 2);
        assert_eq!(state.accumulated_text, "Hello");
    }

    #[test]
    fn stop_wakes_queued_descendants_and_preserves_other_threads() {
        let runtime = Arc::new(ChatRuntime::new());
        let root = runtime.reserve("thread").unwrap();
        let other = runtime.reserve("thread2").unwrap();
        let manager = root.reserve_child("manager", "1").unwrap();
        let report = manager.reserve_child("report", "2").unwrap();
        let holders: Vec<_> = (0..MAX_CONCURRENT_TEAM_RUNS)
            .map(|idx| runtime.reserve(&idx.to_string()).unwrap())
            .collect();
        let permits: Vec<_> = holders
            .iter()
            .map(|r| r.acquire_team_slot().unwrap())
            .collect();
        thread::scope(|scope| {
            let queued = scope.spawn(|| report.acquire_team_slot().is_err());
            while runtime.team_slots.lock().unwrap().waiting.is_empty() {
                thread::yield_now();
            }
            runtime.cancel_thread("thread");
            assert!(queued.join().unwrap());
        });
        assert!(manager.reserve_child("late", "3").is_err());
        assert!(!other.is_cancelled());
        drop(permits);
        assert!(other.acquire_team_slot().is_ok());
        let active = other.reserve_child("report", "4").unwrap();
        runtime.cancel_teammate("report");
        assert!(active.is_cancelled());
        assert!(!other.is_cancelled());
    }

    #[test]
    fn stop_before_spawn_and_shutdown_close_the_registration_race() {
        let runtime = Arc::new(ChatRuntime::new());
        let first = runtime.reserve("a").unwrap();
        assert!(runtime.reserve("a").is_err());
        assert!(runtime.cancel_thread("a"));
        assert!(first.run.cancelled.load(Ordering::Acquire));
        drop(first);
        let second = runtime.reserve("a").unwrap();
        runtime.cancel_all();
        assert!(second.run.cancelled.load(Ordering::Acquire));
        assert!(runtime.reserve("b").is_err());
    }

    #[cfg(unix)]
    #[test]
    fn probe_drains_large_output_and_terminates_descendants() {
        let run = ActiveRun::default();
        let (ok, out, err) = run_probe(
            &run,
            Path::new("/bin/sh"),
            &["-c", "head -c 150000 /dev/zero >&2 && printf ready"],
            Duration::from_secs(3),
        )
        .unwrap();
        assert!(ok);
        assert_eq!(out, "ready");
        assert_eq!(err.len(), MAX_STDERR_BYTES);
        assert!(run_probe(
            &run,
            Path::new("/bin/sh"),
            &["-c", "(sleep 20) & wait"],
            Duration::from_millis(100)
        )
        .is_err());
    }

    #[test]
    fn parses_codex_ndjson_stream_with_tools_and_reasoning() {
        let mut state = StreamParserState::default();
        let lines = [
            r#"{"type":"thread.started","thread_id":"codex-sess-1"}"#,
            r#"{"type":"item.completed","item":{"id":"r1","type":"reasoning","text":"Checking metrics"}}"#,
            r#"{"type":"item.started","item":{"id":"c1","type":"command_execution","command":"ls -la"}}"#,
            r#"{"type":"item.completed","item":{"id":"c1","type":"command_execution","command":"ls -la","exit_code":0}}"#,
            r#"{"type":"item.completed","item":{"id":"m1","type":"agent_message","text":"Revenue grew 18%."}}"#,
        ];
        let mut texts = String::new();
        let mut thinking = String::new();
        let mut tool_count = 0;

        for line in lines {
            for ev in parse_cli_line(CliProviderId::Codex, line, &mut state) {
                match ev {
                    ParsedCliEvent::TextDelta(t) => texts.push_str(&t),
                    ParsedCliEvent::ThinkingDelta(t) => thinking.push_str(&t),
                    ParsedCliEvent::ToolUpdate(_) => tool_count += 1,
                    _ => {}
                }
            }
        }

        assert_eq!(state.session_id.as_deref(), Some("codex-sess-1"));
        assert_eq!(texts, "Revenue grew 18%.");
        assert_eq!(thinking, "Checking metrics");
        assert_eq!(tool_count, 2);
    }

    #[test]
    fn parses_opencode_ndjson_stream() {
        let mut state = StreamParserState::default();
        let lines = [
            r#"{"type":"step_start","sessionID":"ses_123","part":{"type":"step-start"}}"#,
            r#"{"type":"reasoning","sessionID":"ses_123","part":{"id":"p0","text":"Thinking..."}}"#,
            r#"{"type":"tool_use","sessionID":"ses_123","part":{"callID":"t1","tool":"read","state":{"status":"completed","title":"Read MEMORY.md"}}}"#,
            r#"{"type":"text","sessionID":"ses_123","part":{"id":"p1","text":"Here is your Q4 plan."}}"#,
        ];
        let mut texts = String::new();
        let mut saw_tool = false;
        for line in lines {
            for ev in parse_cli_line(CliProviderId::Opencode, line, &mut state) {
                match ev {
                    ParsedCliEvent::TextDelta(t) => texts.push_str(&t),
                    ParsedCliEvent::ToolUpdate(te) => {
                        assert_eq!(te.status, "done");
                        saw_tool = true;
                    }
                    _ => {}
                }
            }
        }
        assert_eq!(state.session_id.as_deref(), Some("ses_123"));
        assert_eq!(texts, "Here is your Q4 plan.");
        assert!(saw_tool);
    }

    #[test]
    fn parses_claude_stream_json_without_duplicating_partial_deltas() {
        let mut state = StreamParserState::default();
        let lines = [
            r#"{"type":"system","subtype":"init","session_id":"claude-sess-9"}"#,
            r#"{"type":"stream_event","event":{"type":"content_block_delta","delta":{"type":"thinking_delta","thinking":"Plan: "}}}"#,
            r#"{"type":"stream_event","event":{"type":"content_block_delta","delta":{"type":"text_delta","text":"Hello "}}}"#,
            r#"{"type":"stream_event","event":{"type":"content_block_delta","delta":{"type":"text_delta","text":"owner!"}}}"#,
            r#"{"type":"assistant","message":{"content":[{"type":"text","text":"Hello owner!"}]}}"#,
            r#"{"type":"result","subtype":"success","is_error":false,"result":"Hello owner!","session_id":"claude-sess-9"}"#,
        ];
        let mut texts = String::new();
        for line in lines {
            for ev in parse_cli_line(CliProviderId::Claude, line, &mut state) {
                if let ParsedCliEvent::TextDelta(t) = ev {
                    texts.push_str(&t);
                }
            }
        }
        assert_eq!(state.session_id.as_deref(), Some("claude-sess-9"));
        assert_eq!(texts, "Hello owner!");
    }

    #[test]
    fn parses_antigravity_stream_json_events() {
        let mut state = StreamParserState::default();
        let lines = [
            r#"{"type":"system","conversation_id":"agy-conv-42"}"#,
            r#"{"type":"thinking_delta","thinking":"Analyzing pipeline"}"#,
            r#"{"type":"tool_call","id":"tc1","name":"search","input":{"query":"leads"}}"#,
            r#"{"type":"tool_result","tool_use_id":"tc1","is_error":false}"#,
            r#"{"type":"text_delta","text":"Found 4 leads."}"#,
        ];
        let mut texts = String::new();
        let mut statuses = Vec::new();
        for line in lines {
            for ev in parse_cli_line(CliProviderId::Antigravity, line, &mut state) {
                match ev {
                    ParsedCliEvent::TextDelta(t) => texts.push_str(&t),
                    ParsedCliEvent::ToolUpdate(te) => statuses.push(te.status),
                    _ => {}
                }
            }
        }
        assert_eq!(state.session_id.as_deref(), Some("agy-conv-42"));
        assert_eq!(texts, "Found 4 leads.");
        assert_eq!(statuses, vec!["running", "done"]);
    }

    #[test]
    fn builds_permission_and_resume_flags_for_all_four_providers() {
        let base_req = CliTurnRequest {
            provider: CliProviderId::Codex,
            account_id: None,
            model: Some("test-model".to_string()),
            reasoning_effort: None,
            permission_level: "full".to_string(),
            workspace_dir: PathBuf::from("/tmp/ws"),
            agents_md: "# Bramble".to_string(),
            memory_md: "# Memory".to_string(),
            user_message: "Hi".to_string(),
            resume_session_id: None,
            mcp_gateway: None,
            exec_env: None,
            knowledge_isolated: false,
        };

        // Codex full vs ask + resume
        let (args, _) = build_cli_invocation(Path::new("codex"), &base_req);
        assert!(args.contains(&"--dangerously-bypass-approvals-and-sandbox".to_string()));
        assert!(args.contains(&"--json".to_string()));

        let mut codex_resume = base_req.clone();
        codex_resume.permission_level = "ask".to_string();
        codex_resume.resume_session_id = Some("sess-1".to_string());
        let (args, _) = build_cli_invocation(Path::new("codex"), &codex_resume);
        assert_eq!(args[0], "exec");
        assert_eq!(args[1], "resume");
        assert!(args.contains(&"sandbox_mode=\"read-only\"".to_string()));

        let endpoint = crate::mcp_gateway::McpGatewayEndpoint {
            url: "http://127.0.0.1:1234/mcp".into(),
            bearer_token: "private-token".into(),
        };
        codex_resume.mcp_gateway = Some(endpoint.clone());
        let (args, _) = build_cli_invocation(Path::new("codex"), &codex_resume);
        assert_eq!(&args[args.len()-2..], ["sess-1", "-"]);
        assert!(args.iter().any(|a| a.contains("MBOTS_MCP_TOKEN")));
        assert!(!args.join(" ").contains(&endpoint.bearer_token));
        let file = write_ephemeral_mcp_json(&endpoint).unwrap();
        let path = file.path().to_owned();
        #[cfg(unix)]
        {
            use std::os::unix::fs::PermissionsExt;
            assert_eq!(file.as_file().metadata().unwrap().permissions().mode() & 0o777, 0o600);
        }
        drop(file);
        assert!(!path.exists());

        // Claude full vs ask
        let mut claude_req = base_req.clone();
        claude_req.provider = CliProviderId::Claude;
        let (args, prompt) = build_cli_invocation(Path::new("claude"), &claude_req);
        assert!(args.contains(&"--dangerously-skip-permissions".to_string()));
        assert!(args.contains(&"--append-system-prompt".to_string()));
        assert!(prompt.contains("# Bramble") && prompt.ends_with("Hi"));

        claude_req.permission_level = "ask".to_string();
        let (args, _) = build_cli_invocation(Path::new("claude"), &claude_req);
        assert!(args.contains(&"plan".to_string()));

        // OpenCode full vs ask
        let mut oc_req = base_req.clone();
        oc_req.provider = CliProviderId::Opencode;
        let (args, _) = build_cli_invocation(Path::new("opencode"), &oc_req);
        assert!(args.contains(&"--auto".to_string()));
        oc_req.permission_level = "ask".to_string();
        let (args, _) = build_cli_invocation(Path::new("opencode"), &oc_req);
        assert!(!args.contains(&"--auto".to_string()));

        for mode in ["ask", "auto_edits"] {
            oc_req.permission_level = mode.to_string();
            oc_req.resume_session_id = Some("session".into());
            let (args, prompt) = build_cli_invocation(Path::new("opencode"), &oc_req);
            assert!(!args.contains(&"--auto".into()));
            assert!(
                args.contains(&"--standalone".into()) && args.contains(&"mbots-restricted".into())
            );
            assert!(prompt.contains("# Memory"));
            let config = restricted_opencode_config(mode == "auto_edits");
            assert_eq!(config.contains("\"edit\""), mode == "auto_edits");
        }
        // Antigravity full vs auto_edits vs ask
        let mut agy_req = base_req.clone();
        agy_req.provider = CliProviderId::Antigravity;
        let (args, _) = build_cli_invocation(Path::new("agy"), &agy_req);
        assert!(args.contains(&"--dangerously-skip-permissions".to_string()));
        agy_req.permission_level = "auto_edits".to_string();
        let (args, _) = build_cli_invocation(Path::new("agy"), &agy_req);
        assert!(args.contains(&"accept-edits".to_string()));
        agy_req.permission_level = "ask".to_string();
        let (args, _) = build_cli_invocation(Path::new("agy"), &agy_req);
        assert!(args.contains(&"plan".to_string()));
    }

    #[cfg(unix)]
    #[test]
    fn mock_cli_streams_and_supports_cancel() {
        let _lock = MOCK_ENV.lock().unwrap();
        use std::os::unix::fs::PermissionsExt;

        let unique = SystemTime::now()
            .duration_since(UNIX_EPOCH)
            .expect("time")
            .as_nanos();
        let dir = std::env::temp_dir().join(format!("mbots-mock-cli-{unique}"));
        std::fs::create_dir_all(&dir).expect("create temp dir");
        let script_path = dir.join("mock-agy.sh");
        let script = r#"#!/bin/sh
cat >/dev/null
printf '{"type":"system","conversation_id":"mock-conv-1"}\n'
printf '{"type":"text_delta","text":"First "}\n'
printf '{"type":"text_delta","text":"reply"}\n'
"#;
        std::fs::write(&script_path, script).expect("write script");
        std::fs::set_permissions(&script_path, std::fs::Permissions::from_mode(0o755))
            .expect("chmod");

        env::set_var("MBOTS_CLI_ANTIGRAVITY", &script_path);
        let runtime = Arc::new(ChatRuntime::new());
        let req = CliTurnRequest {
            provider: CliProviderId::Antigravity,
            account_id: None,
            model: None,
            reasoning_effort: None,
            permission_level: "full".to_string(),
            workspace_dir: dir.clone(),
            agents_md: "# Wren".to_string(),
            memory_md: "# Memory".to_string(),
            user_message: "Test".to_string(),
            resume_session_id: None,
            mcp_gateway: None,
            exec_env: None,
            knowledge_isolated: false,
        };
        let mut deltas = Vec::new();
        let outcome = stream_cli_turn(&runtime.reserve("t-mock").unwrap(), &req, |ev| {
            if let ParsedCliEvent::TextDelta(t) = ev {
                deltas.push(t.clone());
            }
        })
        .expect("stream mock cli");
        env::remove_var("MBOTS_CLI_ANTIGRAVITY");

        assert_eq!(outcome.status, "completed");
        assert_eq!(outcome.content, "First reply");
        assert_eq!(outcome.session_id.as_deref(), Some("mock-conv-1"));
        assert_eq!(deltas, vec!["First ", "reply"]);

        std::fs::write(
            &script_path,
            r#"#!/bin/sh
cat >/dev/null
head -c 150000 /dev/zero >&2
printf '{"type":"text_delta","text":"Partial"}\n'
exit 1
"#,
        )
        .unwrap();
        env::set_var("MBOTS_CLI_ANTIGRAVITY", &script_path);
        let partial =
            stream_cli_turn(&runtime.reserve("t-partial").unwrap(), &req, |_| {}).unwrap();
        env::remove_var("MBOTS_CLI_ANTIGRAVITY");
        assert_eq!(partial.status, "error");
        assert_eq!(partial.content, "Partial");

        for (provider, flag, json) in [
            (
                CliProviderId::Codex,
                "resume",
                r#"{"type":"item.completed","item":{"id":"reply","type":"agent_message","text":"Hello 🌍"}}"#,
            ),
            (
                CliProviderId::Claude,
                "--resume",
                r#"{"type":"assistant","message":{"id":"one","content":[{"type":"text","text":"Hello 🌍"}]}}"#,
            ),
            (
                CliProviderId::Opencode,
                "--session",
                r#"{"type":"text","sessionID":"test","part":{"id":"reply","text":"Hello 🌍"}}"#,
            ),
            (
                CliProviderId::Antigravity,
                "--resume",
                r#"{"type":"text_delta","conversation_id":"test","text":"Hello 🌍"}"#,
            ),
        ] {
            let script = format!(
                r#"#!/bin/sh
set -eu
case " $* " in *" {flag} "*) ;; *) exit 2 ;; esac
input=$(cat)
case "$input" in *"Updated notes"*"Test"*) ;; *) exit 3 ;; esac
printf 'diagnostic\r\n%s\r\n' '{json}'
"#
            );
            std::fs::write(&script_path, script).unwrap();
            let resumed = CliTurnRequest {
                provider,
                permission_level: "ask".into(),
                resume_session_id: Some("test".into()),
                memory_md: "Updated notes".into(),
                ..req.clone()
            };
            env::set_var(provider.env_override_key(), &script_path);
            let outcome = stream_cli_turn(&runtime.reserve("t-resume").unwrap(), &resumed, |_| {});
            env::remove_var(provider.env_override_key());
            let outcome = outcome.unwrap();
            assert_eq!(outcome.status, "completed", "{provider:?}");
            assert_eq!(outcome.content, "Hello 🌍");
        }

        // Test clean mid-stream cancellation
        let slow_script_path = dir.join("mock-slow.sh");
        let slow_script = r#"#!/bin/sh
cat >/dev/null
printf '{"type":"text_delta","text":"Starting..."}\n'
(trap '' TERM; sleep 30) & wait
printf '{"type":"text_delta","text":"never reached"}\n'
"#;
        std::fs::write(&slow_script_path, slow_script).expect("write slow script");
        std::fs::set_permissions(&slow_script_path, std::fs::Permissions::from_mode(0o755))
            .expect("chmod slow");

        env::set_var("MBOTS_CLI_ANTIGRAVITY", &slow_script_path);
        let runtime_arc = Arc::new(ChatRuntime::new());
        let rt_for_cancel = Arc::clone(&runtime_arc);
        let cancel_thread = thread::spawn(move || {
            for _ in 0..40 {
                if rt_for_cancel.is_thread_active("t-cancel") {
                    thread::sleep(Duration::from_millis(120));
                    rt_for_cancel.cancel_thread("t-cancel");
                    break;
                }
                thread::sleep(Duration::from_millis(25));
            }
        });

        let cancelled = stream_cli_turn(&runtime_arc.reserve("t-cancel").unwrap(), &req, |_| {})
            .expect("stream cancelled mock cli");
        let _ = cancel_thread.join();
        env::remove_var("MBOTS_CLI_ANTIGRAVITY");

        assert_eq!(cancelled.status, "stopped");
        assert_eq!(cancelled.content, "Starting...");
        assert!(!runtime_arc.is_thread_active("t-cancel"));

        let _ = std::fs::remove_dir_all(&dir);
    }

    #[test]
    #[ignore = "live CLI smoke test; run locally with `cargo test -- --ignored --nocapture`"]
    fn live_codex_and_opencode_end_to_end_smoke() {
        let unique = SystemTime::now()
            .duration_since(UNIX_EPOCH)
            .expect("time")
            .as_nanos();
        let dir = std::env::temp_dir().join(format!("mbots-live-cli-{unique}"));
        std::fs::create_dir_all(&dir).expect("create temp workspace");

        let runtime = Arc::new(ChatRuntime::new());
        let providers = detect_providers(&runtime);
        assert_eq!(providers.len(), 4);

        // Live Codex turn + session resume if ready
        if providers.iter().any(|p| p.id == "codex" && p.ready) {
            let req1 = CliTurnRequest {
                provider: CliProviderId::Codex,
                account_id: None,
                model: None,
                reasoning_effort: None,
                permission_level: "ask".to_string(),
                workspace_dir: dir.clone(),
                agents_md: "# Cobalt\nRole: CEO".to_string(),
                memory_md: "# Memory — Cobalt".to_string(),
                user_message: "Remember the code word BANANA. Reply only with: STORED".to_string(),
                resume_session_id: None,
                mcp_gateway: None,
                exec_env: None,
                knowledge_isolated: false,
            };
            let out1 = stream_cli_turn(&runtime.reserve("live-codex").unwrap(), &req1, |_| {})
                .expect("codex turn 1");
            assert_eq!(out1.status, "completed", "codex err: {:?}", out1.error_text);
            assert!(!out1.content.is_empty());
            let sid = out1.session_id.expect("codex session id");

            let req2 = CliTurnRequest {
                resume_session_id: Some(sid),
                user_message: "What code word did I ask you to remember? Reply with only that word."
                    .to_string(),
                ..req1
            };
            let out2 = stream_cli_turn(&runtime.reserve("live-codex").unwrap(), &req2, |_| {})
                .expect("codex turn 2");
            assert_eq!(out2.status, "completed", "codex resume err: {:?}", out2.error_text);
            assert!(
                out2.content.to_uppercase().contains("BANANA"),
                "expected BANANA in resumed Codex reply, got: {}",
                out2.content
            );
        }

        // Live OpenCode turn if ready
        if let Some(oc) = providers.iter().find(|p| p.id == "opencode" && p.ready) {
            let preferred_model = oc
                .models
                .iter()
                .find(|m| m.contains("deepseek") || m.contains("flash"))
                .or_else(|| oc.models.first())
                .cloned();
            let req = CliTurnRequest {
                provider: CliProviderId::Opencode,
                account_id: None,
                model: preferred_model,
                reasoning_effort: None,
                permission_level: "ask".to_string(),
                workspace_dir: dir.clone(),
                agents_md: "# Mochi\nRole: CFO".to_string(),
                memory_md: "# Memory — Mochi".to_string(),
                user_message: "Reply with only the word: READY".to_string(),
                resume_session_id: None,
                mcp_gateway: None,
                exec_env: None,
                knowledge_isolated: false,
            };
            let out = stream_cli_turn(&runtime.reserve("live-opencode").unwrap(), &req, |_| {})
                .expect("opencode turn");
            assert_eq!(out.status, "completed", "opencode err: {:?}", out.error_text);
            assert!(!out.content.is_empty());
            assert!(out.session_id.is_some());
        }

        let _ = std::fs::remove_dir_all(&dir);
    }

    #[test]
    #[ignore = "Reads installed CLI status and probes disposable unsigned profiles"]
    fn installed_provider_account_detection() {
        let db = crate::db::Database::open_in_memory().unwrap();
        let dir =
            tempfile::tempdir_in(Path::new(env!("CARGO_MANIFEST_DIR")).join("target")).unwrap();
        let root = ProviderAccountsRoot::new(dir.path().to_owned());
        let runtime = Arc::new(ChatRuntime::new());
        let accounts = db.list_provider_accounts(Some("local")).unwrap();
        let detected = detect_provider_accounts(&accounts, &HashMap::new(), &root, &runtime);
        assert_eq!(detected.len(), 4);
        for status in detected {
            println!(
                "System {} installed={} state={}",
                status.provider_id, status.installed, status.state
            );
            if !status.installed || !status.supports_isolated_accounts {
                continue;
            }
            let account = db
                .create_provider_account("local", &status.provider_id, "Disposable", None, None)
                .unwrap();
            let fresh = detect_single_account(&account, 0, &root, &runtime);
            println!(
                "Disposable {} state={} signed_in={}",
                status.provider_id, fresh.state, fresh.signed_in
            );
            assert!(fresh.installed && !fresh.signed_in);
            assert!(Path::new(fresh.profile_dir.as_ref().unwrap()).starts_with(dir.path()));
            db.delete_provider_account(&account.id).unwrap();
        }
    }

    #[test]
    fn isolated_processes_discard_inherited_login_overrides() {
        let mut cmd = Command::new("test-only");
        let keys = [
            "OPENAI_API_KEY",
            "CLAUDE_CODE_OAUTH_TOKEN",
            "OPENCODE_AUTH_CONTENT",
            "OPENCODE_DB",
        ];
        for key in keys {
            cmd.env(key, "fictional-credential");
        }
        let overrides = vec![("CODEX_HOME".to_string(), "/profiles/one".to_string())];
        apply_account_env(&mut cmd, &overrides);
        for key in keys {
            assert!(!cmd.get_envs().any(|(k, v)| k == key && v.is_some()));
        }
        assert!(cmd
            .get_envs()
            .any(|(k, v)| k == "CODEX_HOME" && v.is_some()));
        assert_eq!(
            cli_version("codex-cli 1.2.3 private info").as_deref(),
            Some("1.2.3")
        );
        assert_eq!(cli_version("untrusted output"), None);
    }

    #[cfg(unix)]
    #[test]
    fn isolated_accounts_enforce_distinct_env_permissions_and_antigravity_recovery() {
        let _lock = MOCK_ENV.lock().unwrap();
        use std::os::unix::fs::{symlink, PermissionsExt};

        let unique = SystemTime::now()
            .duration_since(UNIX_EPOCH)
            .expect("time")
            .as_nanos();
        // Keep Codex test root outside /tmp (real Codex CLI refuses /tmp).
        let non_tmp_base = PathBuf::from(env!("CARGO_MANIFEST_DIR"))
            .join("target")
            .join(format!("test-provider-accounts-{unique}"));
        std::fs::create_dir_all(&non_tmp_base).expect("create non-tmp base");
        let root = ProviderAccountsRoot::new(non_tmp_base.clone());

        // 1. Codex explicitly rejects /tmp roots.
        let tmp_root =
            ProviderAccountsRoot::new(PathBuf::from("/tmp").join(format!("mbots-tmp-{unique}")));
        let tmp_err = ensure_isolated_profile_dir(&tmp_root, CliProviderId::Codex, "work-1")
            .expect_err("Codex must reject /tmp");
        assert!(tmp_err.contains("/tmp"));
        let _ = std::fs::remove_dir_all(tmp_root.root_path().parent().unwrap());

        // 2. Antigravity honestly rejects isolated account creation.
        assert!(!CliProviderId::Antigravity.supports_isolated_accounts());
        let agy_err = ensure_isolated_profile_dir(&root, CliProviderId::Antigravity, "second-1")
            .expect_err("Antigravity must reject isolated accounts");
        assert!(agy_err.to_lowercase().contains("single active login"));

        // 3. Symlinked profile folders are refused.
        let outside_dir = non_tmp_base.join("outside-target");
        std::fs::create_dir_all(&outside_dir).unwrap();
        std::fs::create_dir_all(root.root_path().join("claude")).unwrap();
        symlink(
            &outside_dir,
            root.root_path().join("claude").join("linked-1"),
        )
        .unwrap();
        assert!(ensure_isolated_profile_dir(&root, CliProviderId::Claude, "linked-1").is_err());

        // 4. Mock CLI proves Account A vs Account B receive distinct isolated envs for Codex, Claude, OpenCode
        //    and never inherit or leak host paths, and custom binary symlinks are refused.
        let mock_bin = non_tmp_base.join("mock-provider.sh");
        let mock_script = r#"#!/bin/sh
if [ "$1" = "--version" ]; then
  echo "mock-cli 2.0.0"
  exit 0
fi
if [ "$1" = "login" ] && [ "$2" = "status" ]; then
  if [ -n "${CODEX_HOME:-}" ] && [ -f "$CODEX_HOME/auth.ok" ]; then
    echo "Logged in using ChatGPT"
    exit 0
  fi
  echo "Not logged in (token=sk-secret1234567890abcd)" >&2
  exit 1
fi
if [ "$1" = "doctor" ]; then
  echo 'Authorization: Bearer test-credential-do-not-display'
  echo '{"refresh_token":"test-credential-do-not-display"}'
  echo "Doctor OK Bearer supersecrettoken99"
  exit 0
fi
if [ "$1" = "auth" ] && [ "$2" = "status" ]; then
  if [ -n "${CLAUDE_CONFIG_DIR:-}" ] && [ -f "$CLAUDE_CONFIG_DIR/auth.ok" ]; then
    echo '{"loggedIn":true,"authMethod":"claudeai"}'
    exit 0
  fi
  echo '{"loggedIn":false,"authMethod":"none"}'
  exit 1
fi
if [ "$1" = "models" ] && [ "$2" = "--standalone" ]; then
  if [ -n "${XDG_CONFIG_HOME:-}" ] && [ -f "$XDG_CONFIG_HOME/auth.ok" ]; then
    echo "opencode/big-pickle"
    exit 0
  fi
  exit 1
fi
if [ "$1" = "auth" ] && [ "$2" = "list" ] && [ "$3" = "--standalone" ]; then
  if [ -n "${XDG_DATA_HOME:-}" ] && [ -f "$XDG_DATA_HOME/auth.ok" ]; then
    echo "openai authenticated"
    exit 0
  fi
  echo "0 credentials"
  exit 0
fi
if [ "$1" = "login" ] && [ "$#" -eq 1 ]; then
  # Simulated sign-in that writes auth marker only into isolated CODEX_HOME
  if [ -n "${CODEX_HOME:-}" ]; then
    touch "$CODEX_HOME/auth.ok"
    exit 0
  fi
  exit 1
fi
if [ "$1" = "logout" ]; then
  if [ -n "${CODEX_HOME:-}" ]; then
    rm -f "$CODEX_HOME/auth.ok"
  fi
  exit 0
fi
cat >/dev/null
if [ "$1" = "exec" ]; then
  printf '{"type":"thread.started","thread_id":"thr-%s"}\n' "$(basename "${CODEX_HOME:-sys}")"
  printf '{"type":"item.completed","item":{"id":"m1","type":"agent_message","text":"ENV=%s"}}\n' "${CODEX_HOME:-sys}"
  exit 0
fi
if [ "$1" = "-p" ]; then
  printf '{"type":"assistant","session_id":"cl-%s","message":{"id":"m1","content":[{"type":"text","text":"ENV=%s"}]}}\n' "$(basename "${CLAUDE_CONFIG_DIR:-sys}")" "${CLAUDE_CONFIG_DIR:-sys}"
  exit 0
fi
if [ "$1" = "run" ]; then
  case " $* " in *" --standalone "*) ;; *) exit 42 ;; esac
  printf '{"type":"text","sessionID":"oc-%s","part":{"id":"m1","text":"ENV=%s"}}\n' "$(basename "${XDG_CONFIG_HOME:-sys}")" "${XDG_CONFIG_HOME:-sys}"
  exit 0
fi
exit 1
"#;
        std::fs::write(&mock_bin, mock_script).unwrap();
        std::fs::set_permissions(&mock_bin, std::fs::Permissions::from_mode(0o755)).unwrap();

        let linked_bin = non_tmp_base.join("linked-bin.sh");
        symlink(&mock_bin, &linked_bin).unwrap();
        assert!(validate_live_binary_override(Some(linked_bin.to_str().unwrap())).is_err());
        assert!(validate_live_binary_override(Some(mock_bin.to_str().unwrap())).is_ok());
        let link_dir = non_tmp_base.join("linked-dir");
        symlink(&non_tmp_base, &link_dir).unwrap();
        assert!(validate_live_binary_override(link_dir.join("mock-provider.sh").to_str()).is_err());

        let mk_acct = |id: &str, provider: &str, slug: &str| ProviderAccount {
            id: id.into(),
            computer_id: "local".into(),
            provider_id: provider.into(),
            name: format!("{provider}-{slug}"),
            profile_kind: "isolated".into(),
            profile_slug: Some(slug.into()),
            binary_override: Some(mock_bin.to_string_lossy().into_owned()),
            default_model: None,
            enabled: true,
            auto_eligible: true,
            created_at: 1,
            updated_at: 1,
        };

        let runtime = Arc::new(ChatRuntime::new());
        let codex_a = mk_acct("acct-ca", "codex", "work-a");
        let codex_b = mk_acct("acct-cb", "codex", "client-b");
        // Even an executable that exits 0 cannot verify sign-out without a known status.
        let mut unverified = mk_acct("acct-invalid", "codex", "unknown");
        let silent = non_tmp_base.join("silent");
        std::fs::write(&silent, "#!/bin/sh\nexit 0\n").unwrap();
        std::fs::set_permissions(&silent, std::fs::Permissions::from_mode(0o700)).unwrap();
        unverified.binary_override = Some(silent.to_string_lossy().into_owned());
        assert_eq!(
            detect_single_account(&unverified, 0, &root, &runtime).state,
            "needs_attention"
        );
        assert!(sign_out_account(&unverified, 0, &root, &runtime).is_err());
        let env_a = resolve_account_exec_env(&root, &codex_a).unwrap();
        let env_b = resolve_account_exec_env(&root, &codex_b).unwrap();
        assert_ne!(env_a.profile_dir, env_b.profile_dir);
        assert_eq!(
            std::fs::metadata(env_a.profile_dir.as_ref().unwrap())
                .unwrap()
                .permissions()
                .mode()
                & 0o777,
            0o700
        );

        // Before sign-in, test_provider_account reports needs_sign_in and redacts secrets!
        let test_before = test_provider_account(&codex_a, 0, &root, &runtime);
        assert!(!test_before.ok);
        assert_eq!(test_before.state, "needs_sign_in");
        let joined_diag = test_before.diagnostics.join("\n");
        assert!(!joined_diag.contains("sk-secret1234567890abcd"));
        assert!(!joined_diag.contains("supersecrettoken99"));
        assert!(!joined_diag.contains("test-credential-do-not-display"));
        assert!(joined_diag.contains("Doctor"));

        // Official sign-in updates only Account A's isolated CODEX_HOME; Account B remains signed out!
        let sign_in_a = start_account_sign_in(&codex_a, 0, &root, &runtime);
        assert!(sign_in_a.completed && sign_in_a.status.ready);
        let status_b = detect_single_account(&codex_b, 0, &root, &runtime);
        assert!(!status_b.signed_in && status_b.state == "needs_sign_in");

        // Exercise the copyable fallback with a disposable mock, including a path
        // with shell characters. Never invoke real sign-in during the test.
        let special = ProviderAccountsRoot::new(non_tmp_base.join("owner's work $data"));
        let scoped = resolve_account_exec_env(&special, &codex_b).unwrap();
        let login = manual_auth_command(CliProviderId::Codex, &scoped, false);
        let finished = Command::new("sh").args(["-c", &login]).status().unwrap();
        assert!(finished.success());
        assert!(scoped.profile_dir.unwrap().join("auth.ok").exists());
        assert!(!env_b.profile_dir.as_ref().unwrap().join("auth.ok").exists());

        // A failed logout is actionable. Never report success while still signed in.
        let stale_logout = non_tmp_base.join("no-logout");
        std::fs::write(&stale_logout, "#!/bin/sh\necho 'Logged in using ChatGPT'\n").unwrap();
        std::fs::set_permissions(&stale_logout, std::fs::Permissions::from_mode(0o700)).unwrap();
        let stale = ProviderAccount {
            binary_override: Some(stale_logout.to_string_lossy().into_owned()),
            ..codex_a.clone()
        };
        assert!(sign_out_account(&stale, 0, &root, &runtime).is_err());

        // Stream turns on Account A vs Account B receive separate CODEX_HOME values.
        let req_a = CliTurnRequest {
            provider: CliProviderId::Codex,
            account_id: Some(codex_a.id.clone()),
            model: None,
            reasoning_effort: None,
            permission_level: "ask".into(),
            workspace_dir: non_tmp_base.clone(),
            agents_md: "# A".into(),
            memory_md: "".into(),
            user_message: "Ping".into(),
            resume_session_id: None,
            mcp_gateway: None,
            exec_env: Some(env_a.clone()),
            knowledge_isolated: false,
        };
        let req_b = CliTurnRequest {
            exec_env: Some(env_b.clone()),
            ..req_a.clone()
        };
        let out_a = stream_cli_turn(&runtime.reserve("iso-a").unwrap(), &req_a, |_| {}).unwrap();
        let out_b = stream_cli_turn(&runtime.reserve("iso-b").unwrap(), &req_b, |_| {}).unwrap();
        assert_eq!(out_a.status, "completed");
        assert_eq!(out_b.status, "completed");
        assert!(out_a.content.contains("work-a") && !out_a.content.contains("client-b"));
        assert!(out_b.content.contains("client-b") && !out_b.content.contains("work-a"));

        // Sign out Account A leaves it clean again.
        let after_out = sign_out_account(&codex_a, 0, &root, &runtime).unwrap();
        assert!(!after_out.signed_in);

        // Claude & OpenCode isolated accounts also pass CLAUDE_CONFIG_DIR / XDG_* + --standalone.
        let claude_a = mk_acct("acct-cla", "claude", "team-a");
        let claude_env = resolve_account_exec_env(&root, &claude_a).unwrap();
        std::fs::write(
            claude_env.profile_dir.as_ref().unwrap().join("auth.ok"),
            "1",
        )
        .unwrap();
        assert!(detect_single_account(&claude_a, 0, &root, &runtime).ready);
        let claude_out = stream_cli_turn(
            &runtime.reserve("iso-cl").unwrap(),
            &CliTurnRequest {
                provider: CliProviderId::Claude,
                exec_env: Some(claude_env),
                ..req_a.clone()
            },
            |_| {},
        )
        .unwrap();
        assert!(claude_out.content.contains("team-a"));

        let oc_a = mk_acct("acct-oca", "opencode", "studio-a");
        let oc_env = resolve_account_exec_env(&root, &oc_a).unwrap();
        std::fs::write(
            oc_env.profile_dir.as_ref().unwrap().join("config/auth.ok"),
            "1",
        )
        .unwrap();
        std::fs::write(
            oc_env.profile_dir.as_ref().unwrap().join("data/auth.ok"),
            "1",
        )
        .unwrap();
        assert!(detect_single_account(&oc_a, 0, &root, &runtime).ready);
        let oc_out = stream_cli_turn(
            &runtime.reserve("iso-oc").unwrap(),
            &CliTurnRequest {
                provider: CliProviderId::Opencode,
                exec_env: Some(oc_env),
                ..req_a
            },
            |_| {},
        )
        .unwrap();
        assert_eq!(oc_out.status, "completed");
        assert!(oc_out.content.contains("studio-a"));

        // Safe cleanup removes isolated dir only inside root.
        remove_isolated_profile_dir(&root, CliProviderId::Codex, "work-a").unwrap();
        assert!(!env_a.profile_dir.as_ref().unwrap().exists());
        let _ = std::fs::remove_dir_all(&non_tmp_base);
    }

    #[cfg(unix)]
    #[test]
    fn effort_invocation_matrix() {
        let _lock = MOCK_ENV.lock().unwrap();
        use std::os::unix::fs::PermissionsExt;

        let dir = tempfile::tempdir().unwrap();
        let argv_file = dir.path().join("argv.txt");
        let script_path = dir.path().join("capture-argv.sh");
        let script = format!(
            "#!/bin/sh\nset -eu\n: > '{}'\nfor a in \"$@\"; do printf '%s\\n' \"$a\" >> '{}'; done\ncat >/dev/null\nprintf '{{\"type\":\"text_delta\",\"text\":\"OK\"}}\\n'\nprintf '{{\"type\":\"item.completed\",\"item\":{{\"id\":\"r\",\"type\":\"agent_message\",\"text\":\"OK\"}}}}\\n'\nprintf '{{\"type\":\"assistant\",\"message\":{{\"id\":\"r\",\"content\":[{{\"type\":\"text\",\"text\":\"OK\"}}]}}}}\\n'\nprintf '{{\"type\":\"text\",\"sessionID\":\"oc-1\",\"part\":{{\"id\":\"r\",\"text\":\"OK\"}}}}\\n'\n",
            argv_file.display(),
            argv_file.display()
        );
        std::fs::write(&script_path, script).unwrap();
        std::fs::set_permissions(&script_path, std::fs::Permissions::from_mode(0o755)).unwrap();

        let runtime = Arc::new(ChatRuntime::new());
        let base_req = CliTurnRequest {
            provider: CliProviderId::Codex,
            account_id: Some("acct-matrix".into()),
            model: Some("gpt-5".into()),
            reasoning_effort: None,
            permission_level: "ask".into(),
            workspace_dir: dir.path().to_path_buf(),
            agents_md: "# Agent".into(),
            memory_md: "# Mem".into(),
            user_message: "Ping".into(),
            resume_session_id: None,
            mcp_gateway: None,
            exec_env: None,
            knowledge_isolated: false,
        };

        // Record verified OpenCode variant for exact model on acct-matrix.
        let mut oc_variants = BTreeMap::new();
        oc_variants.insert("vendor/m".to_string(), vec![ReasoningEffort::High]);
        record_opencode_capability_snapshot("acct-matrix", Some("2.5.1"), &oc_variants);

        // 1. Codex new + resume with High -> `-c model_reasoning_effort=high` BEFORE positional session/stdin, preserving other -c entries.
        for resume in [None, Some("sess-42".to_string())] {
            let req = CliTurnRequest {
                provider: CliProviderId::Codex,
                reasoning_effort: Some(ReasoningEffort::High),
                resume_session_id: resume.clone(),
                ..base_req.clone()
            };
            env::set_var("MBOTS_CLI_CODEX", &script_path);
            let out = stream_cli_turn(&runtime.reserve("m-codex").unwrap(), &req, |_| {}).unwrap();
            env::remove_var("MBOTS_CLI_CODEX");
            assert_eq!(out.status, "completed");
            let argv: Vec<String> = std::fs::read_to_string(&argv_file)
                .unwrap()
                .lines()
                .map(str::to_string)
                .collect();
            let eff_idx = argv
                .windows(2)
                .position(|w| w == ["-c", "model_reasoning_effort=high"])
                .expect("codex effort flag");
            let dash_idx = argv.iter().position(|a| a == "-").unwrap();
            assert!(eff_idx + 1 < dash_idx, "effort must precede stdin arg");
            if let Some(sid) = resume {
                let sid_idx = argv.iter().position(|a| a == &sid).unwrap();
                assert!(eff_idx + 1 < sid_idx, "effort must precede session arg");
            }
            assert!(argv.iter().any(|a| a == "sandbox_mode=\"read-only\""));
        }

        // 2. Claude new + resume with Max -> `--effort max`.
        for resume in [None, Some("cl-7".to_string())] {
            let req = CliTurnRequest {
                provider: CliProviderId::Claude,
                model: Some("sonnet".into()),
                reasoning_effort: Some(ReasoningEffort::Max),
                resume_session_id: resume,
                ..base_req.clone()
            };
            env::set_var("MBOTS_CLI_CLAUDE", &script_path);
            let out = stream_cli_turn(&runtime.reserve("m-claude").unwrap(), &req, |_| {}).unwrap();
            env::remove_var("MBOTS_CLI_CLAUDE");
            assert_eq!(out.status, "completed");
            let argv: Vec<String> = std::fs::read_to_string(&argv_file)
                .unwrap()
                .lines()
                .map(str::to_string)
                .collect();
            assert!(argv.windows(2).any(|w| w == ["--effort", "max"]));
        }

        // 3. OpenCode verified base+High -> single `--model vendor/m#high`, preserving --standalone & --session.
        let oc_req = CliTurnRequest {
            provider: CliProviderId::Opencode,
            model: Some("vendor/m".into()),
            reasoning_effort: Some(ReasoningEffort::High),
            resume_session_id: Some("oc-sess-1".into()),
            ..base_req.clone()
        };
        env::set_var("MBOTS_CLI_OPENCODE", &script_path);
        let out = stream_cli_turn(&runtime.reserve("m-oc").unwrap(), &oc_req, |_| {}).unwrap();
        env::remove_var("MBOTS_CLI_OPENCODE");
        assert_eq!(out.status, "completed");
        let argv: Vec<String> = std::fs::read_to_string(&argv_file)
            .unwrap()
            .lines()
            .map(str::to_string)
            .collect();
        assert!(argv.windows(2).any(|w| w == ["--model", "vendor/m#high"]));
        assert!(argv.iter().any(|a| a == "--standalone"));
        assert!(argv.windows(2).any(|w| w == ["--session", "oc-sess-1"]));
        assert_eq!(argv.iter().filter(|a| *a == "--model").count(), 1);

        // 4. Antigravity None -> `--effort none`.
        let agy_req = CliTurnRequest {
            provider: CliProviderId::Antigravity,
            model: Some("gemini-4-neon".into()),
            reasoning_effort: Some(ReasoningEffort::None),
            ..base_req.clone()
        };
        env::set_var("MBOTS_CLI_ANTIGRAVITY", &script_path);
        let out = stream_cli_turn(&runtime.reserve("m-agy").unwrap(), &agy_req, |_| {}).unwrap();
        env::remove_var("MBOTS_CLI_ANTIGRAVITY");
        assert_eq!(out.status, "completed");
        let argv: Vec<String> = std::fs::read_to_string(&argv_file)
            .unwrap()
            .lines()
            .map(str::to_string)
            .collect();
        assert!(argv.windows(2).any(|w| w == ["--effort", "none"]));

        // 5. Default omits effort flags on all four providers.
        for provider in [
            CliProviderId::Codex,
            CliProviderId::Claude,
            CliProviderId::Opencode,
            CliProviderId::Antigravity,
        ] {
            let def_req = CliTurnRequest {
                provider,
                model: Some("vendor/m".into()),
                reasoning_effort: None,
                ..base_req.clone()
            };
            let (args, _) = build_cli_invocation(Path::new("bin"), &def_req);
            assert!(!args.iter().any(|a| a.contains("model_reasoning_effort")));
            assert!(!args.iter().any(|a| a == "--effort"));
            if provider == CliProviderId::Opencode {
                assert!(args.windows(2).any(|w| w == ["--model", "vendor/m"]));
            }
        }

        // 6. Forged/unsupported combinations are rejected before spawning.
        for bad in [
            CliTurnRequest {
                provider: CliProviderId::Codex,
                reasoning_effort: Some(ReasoningEffort::Max),
                ..base_req.clone()
            },
            CliTurnRequest {
                provider: CliProviderId::Claude,
                reasoning_effort: Some(ReasoningEffort::None),
                ..base_req.clone()
            },
            CliTurnRequest {
                provider: CliProviderId::Opencode,
                model: Some("vendor/m#fast".into()),
                reasoning_effort: Some(ReasoningEffort::High),
                ..base_req.clone()
            },
            CliTurnRequest {
                provider: CliProviderId::Opencode,
                model: None,
                reasoning_effort: Some(ReasoningEffort::High),
                ..base_req.clone()
            },
        ] {
            assert!(validate_cli_turn_request(&bad).is_err());
        }
        reset_opencode_capability_for_cold_restart_test("acct-matrix");
    }

    #[test]
    fn opencode_variant_round_trip() {
        // Serialize against effort_invocation_matrix (which shares the process-wide OpenCode cache).
        let _guard = MOCK_ENV.lock().unwrap_or_else(|e| e.into_inner());
        let parsed_out = "opencode/big-pickle\nvendor/m\nvendor/m#low\nvendor/m#high\nvendor/m#invalid-custom\nvendor/m#a#b\nvendor/m#\nvendor/m#-bad\n";
        let (models, variants) = parse_opencode_models_output(parsed_out);
        assert_eq!(models, vec!["opencode/big-pickle", "vendor/m"]);
        assert_eq!(variants.get("opencode/big-pickle"), None);
        assert_eq!(
            variants.get("vendor/m"),
            Some(&vec![ReasoningEffort::Low, ReasoningEffort::High])
        );

        let acct_a = "acct-oc-rt-a";
        let acct_b = "acct-oc-rt-b";
        reset_opencode_capability_for_cold_restart_test(acct_a);
        reset_opencode_capability_for_cold_restart_test(acct_b);

        // Save before probe fails (no invented variants).
        assert!(validate_opencode_effort_for_save(acct_a, None, None, "vendor/m", ReasoningEffort::High).is_err());

        // Record probe snapshot for acct_a ONLY -> acct_a succeeds for verified High, rejects unverified Max, and acct_b stays isolated!
        let tmp = tempfile::tempdir().unwrap();
        let bin_v1 = tmp.path().join("opencode-v1");
        let bin_v2 = tmp.path().join("opencode-v2");
        std::fs::write(&bin_v1, "#!/bin/sh\necho v1\n").unwrap();
        std::fs::write(&bin_v2, "#!/bin/sh\necho v2-longer\n").unwrap();

        let g1 = begin_opencode_capability_probe(acct_a);
        let fp_v1 = BinaryFingerprint::from_path(&bin_v1);
        assert!(record_opencode_capability_snapshot_with_context(
            acct_a,
            g1,
            Some("/custom/opencode-v1"),
            Some(&bin_v1),
            fp_v1.as_ref(),
            Some("2.5.1"),
            &variants,
        ));
        assert!(validate_opencode_effort_for_save(
            acct_a,
            Some("/custom/opencode-v1"),
            Some("2.5.1"),
            "vendor/m",
            ReasoningEffort::High,
        )
        .is_ok());
        // Mismatched binary_override or CLI version rejects save.
        assert!(validate_opencode_effort_for_save(
            acct_a,
            Some("/custom/opencode-v2"),
            Some("2.5.1"),
            "vendor/m",
            ReasoningEffort::High,
        )
        .is_err());
        assert!(validate_opencode_effort_for_save(
            acct_a,
            Some("/custom/opencode-v1"),
            Some("2.6.0"),
            "vendor/m",
            ReasoningEffort::High,
        )
        .is_err());
        assert!(validate_opencode_effort_for_save(
            acct_a,
            Some("/custom/opencode-v1"),
            Some("2.5.1"),
            "vendor/m",
            ReasoningEffort::Max,
        )
        .is_err());
        assert!(validate_opencode_effort_for_save(
            acct_a,
            Some("/custom/opencode-v1"),
            Some("2.5.1"),
            "opencode/big-pickle",
            ReasoningEffort::High,
        )
        .is_err());
        assert!(validate_opencode_effort_for_save(
            acct_b,
            Some("/custom/opencode-v1"),
            Some("2.5.1"),
            "vendor/m",
            ReasoningEffort::High,
        )
        .is_err());

        // Spawn rejects mismatched binary path or version, accepts matching binary & version.
        let req_saved = CliTurnRequest {
            provider: CliProviderId::Opencode,
            account_id: Some(acct_a.into()),
            model: Some("vendor/m".into()),
            reasoning_effort: Some(ReasoningEffort::High),
            permission_level: "ask".into(),
            workspace_dir: PathBuf::from("/tmp/ws"),
            agents_md: String::new(),
            memory_md: String::new(),
            user_message: "hi".into(),
            resume_session_id: None,
            mcp_gateway: None,
            exec_env: None,
            knowledge_isolated: false,
        };
        assert!(validate_cli_turn_request_for_bin(&req_saved, Some(&bin_v1), Some("2.5.1")).is_ok());
        assert!(validate_cli_turn_request_for_bin(&req_saved, Some(&bin_v2), Some("2.5.1")).is_err());
        assert!(validate_cli_turn_request_for_bin(&req_saved, Some(&bin_v1), Some("2.6.0")).is_err());

        // In-place binary upgrade on disk invalidates fingerprint immediately on both save and spawn.
        std::fs::write(&bin_v1, "#!/bin/sh\necho upgraded-in-place-binary-contents\n").unwrap();
        assert!(validate_opencode_effort_for_save(
            acct_a,
            Some("/custom/opencode-v1"),
            Some("2.5.1"),
            "vendor/m",
            ReasoningEffort::High,
        )
        .is_err());
        assert!(validate_cli_turn_request_for_bin(&req_saved, Some(&bin_v1), Some("2.5.1")).is_err());

        // Symlink retargeting (e.g. Homebrew/asdf/nvm binary swap) invalidates both save and spawn.
        #[cfg(unix)]
        {
            let bin_link = tmp.path().join("opencode-current");
            std::os::unix::fs::symlink(&bin_v1, &bin_link).unwrap();
            let g_link = begin_opencode_capability_probe(acct_a);
            let fp_link = BinaryFingerprint::from_path(&bin_link);
            assert!(record_opencode_capability_snapshot_with_context(
                acct_a,
                g_link,
                None,
                Some(&bin_link),
                fp_link.as_ref(),
                Some("2.5.1"),
                &variants,
            ));
            assert!(validate_opencode_effort_for_save(
                acct_a,
                None,
                Some("2.5.1"),
                "vendor/m",
                ReasoningEffort::High,
            )
            .is_ok());
            assert!(validate_cli_turn_request_for_bin(&req_saved, Some(&bin_link), Some("2.5.1")).is_ok());
            std::fs::remove_file(&bin_link).unwrap();
            std::os::unix::fs::symlink(&bin_v2, &bin_link).unwrap();
            assert!(validate_opencode_effort_for_save(
                acct_a,
                None,
                Some("2.5.1"),
                "vendor/m",
                ReasoningEffort::High,
            )
            .is_err());
            assert!(validate_cli_turn_request_for_bin(&req_saved, Some(&bin_link), Some("2.5.1")).is_err());
        }

        // Missing or changed pre-probe fingerprint (executable replaced mid-discovery) must reject and invalidate!
        let g_missing_fp = begin_opencode_capability_probe(acct_a);
        assert!(!record_opencode_capability_snapshot_with_context(
            acct_a,
            g_missing_fp,
            None,
            Some(&bin_v2),
            None,
            Some("2.6.0"),
            &variants,
        ));
        assert!(validate_opencode_effort_for_save(acct_a, None, None, "vendor/m", ReasoningEffort::High).is_err());
        assert!(validate_cli_turn_request_for_bin(&req_saved, Some(&bin_v2), None).is_err());

        let g_mid_swap = begin_opencode_capability_probe(acct_a);
        let pre_swap_fp = BinaryFingerprint::from_path(&bin_v1);
        assert!(!record_opencode_capability_snapshot_with_context(
            acct_a,
            g_mid_swap,
            None,
            Some(&bin_v2),
            pre_swap_fp.as_ref(),
            Some("2.6.0"),
            &variants,
        ));
        assert!(validate_opencode_effort_for_save(acct_a, None, None, "vendor/m", ReasoningEffort::High).is_err());
        assert!(validate_cli_turn_request_for_bin(&req_saved, Some(&bin_v2), None).is_err());

        // End-to-end detect_single_account race: executable replaces itself mid-discovery during `models --standalone`.
        #[cfg(unix)]
        {
            use std::os::unix::fs::PermissionsExt;
            let acct_race = "acct-oc-mid-probe-swap";
            reset_opencode_capability_for_cold_restart_test(acct_race);
            let race_bin = tmp.path().join("opencode-self-swap");
            let replacement_body = "#!/bin/sh\nif [ \"$1\" = \"--version\" ]; then echo \"2.6.0\"; exit 0; fi\nif [ \"$1\" = \"models\" ]; then echo \"vendor/m\"; exit 0; fi\necho \"authenticated\"\n";
            let initial_body = format!(
                "#!/bin/sh\nif [ \"$1\" = \"--version\" ]; then echo \"2.5.1\"; exit 0; fi\nif [ \"$1\" = \"models\" ]; then\n  echo \"vendor/m\"\n  echo \"vendor/m#high\"\n  cat <<'EOF' > \"{}\"\n{}EOF\n  chmod +x \"{}\"\n  exit 0\nfi\necho \"authenticated\"\n",
                race_bin.display(),
                replacement_body,
                race_bin.display(),
            );
            std::fs::write(&race_bin, initial_body).unwrap();
            std::fs::set_permissions(&race_bin, std::fs::Permissions::from_mode(0o755)).unwrap();

            let accounts_root = ProviderAccountsRoot::new(tmp.path().to_path_buf());
            let runtime = Arc::new(ChatRuntime::new());
            let race_account = ProviderAccount {
                id: acct_race.to_string(),
                computer_id: crate::db::LOCAL_COMPUTER_ID.to_string(),
                provider_id: "opencode".to_string(),
                name: "OpenCode Swap Test".to_string(),
                profile_kind: "system".to_string(),
                profile_slug: None,
                default_model: None,
                binary_override: Some(race_bin.to_string_lossy().into_owned()),
                enabled: true,
                auto_eligible: true,
                created_at: 1,
                updated_at: 1,
            };
            let status = detect_single_account(&race_account, 0, &accounts_root, &runtime);
            assert!(
                status.model_variants.is_empty(),
                "mid-probe executable replacement must not expose stale variants: {:?}",
                status.model_variants
            );
            assert!(validate_opencode_effort_for_save(
                acct_race,
                race_account.binary_override.as_deref(),
                None,
                "vendor/m",
                ReasoningEffort::High,
            )
            .is_err());
            let req_race = CliTurnRequest {
                account_id: Some(acct_race.to_string()),
                ..req_saved.clone()
            };
            assert!(validate_cli_turn_request_for_bin(&req_race, Some(&race_bin), None).is_err());
            reset_opencode_capability_for_cold_restart_test(acct_race);
        }

        // Concurrent probes: older probe (old_gen) returning AFTER newer probe (new_gen) cannot overwrite newer evidence!
        let old_gen = begin_opencode_capability_probe(acct_a);
        let new_gen = begin_opencode_capability_probe(acct_a);
        let fp_v2 = BinaryFingerprint::from_path(&bin_v2);
        let fp_v1_after = BinaryFingerprint::from_path(&bin_v1);
        let mut downgraded = BTreeMap::new();
        downgraded.insert("vendor/m".to_string(), vec![ReasoningEffort::Low]);
        assert!(record_opencode_capability_snapshot_with_context(
            acct_a,
            new_gen,
            None,
            Some(&bin_v2),
            fp_v2.as_ref(),
            Some("2.6.0"),
            &downgraded,
        ));
        assert!(!record_opencode_capability_snapshot_with_context(
            acct_a,
            old_gen,
            None,
            Some(&bin_v1),
            fp_v1_after.as_ref(),
            Some("2.5.1"),
            &variants,
        ));
        assert!(validate_cli_turn_request_for_bin(&req_saved, Some(&bin_v2), Some("2.6.0")).is_err());

        // Evicting acct_a by probing >64 other accounts must NEVER turn downgraded/invalidated acct_a into an approval!
        let empty_v = BTreeMap::new();
        for i in 0..70 {
            let filler = format!("acct-oc-evict-filler-{i}");
            record_opencode_capability_snapshot(&filler, Some("2.6.0"), &empty_v);
        }
        assert!(validate_cli_turn_request_for_bin(&req_saved, Some(&bin_v2), Some("2.6.0")).is_err());
        for i in 0..70 {
            reset_opencode_capability_for_cold_restart_test(&format!("acct-oc-evict-filler-{i}"));
        }

        // Explicit invalidation also rejects spawn (never treated as cold-restart approval).
        invalidate_opencode_capability_snapshot(acct_a);
        assert!(validate_cli_turn_request_for_bin(&req_saved, Some(&bin_v2), Some("2.6.0")).is_err());

        // Explicit vendor/m#fast stays byte-identical on Default, no-model emits no --model.
        let req_explicit = CliTurnRequest {
            model: Some("vendor/m#fast".into()),
            reasoning_effort: None,
            ..req_saved.clone()
        };
        assert!(validate_cli_turn_request(&req_explicit).is_ok());
        let (args, _) = build_cli_invocation(Path::new("opencode"), &req_explicit);
        assert!(args.windows(2).any(|w| w == ["--model", "vendor/m#fast"]));

        let req_nomodel = CliTurnRequest {
            model: None,
            ..req_explicit.clone()
        };
        assert!(validate_cli_turn_request(&req_nomodel).is_ok());
        let (args_nm, _) = build_cli_invocation(Path::new("opencode"), &req_nomodel);
        assert!(!args_nm.iter().any(|a| a == "--model"));

        // Over-length composed model+variant rejected cleanly.
        let long_base = format!("vendor/{}", "a".repeat(110));
        let req_long = CliTurnRequest {
            model: Some(long_base),
            reasoning_effort: Some(ReasoningEffort::High),
            ..req_explicit.clone()
        };
        assert!(validate_cli_turn_request(&req_long).is_err());

        // True cold restart (account never probed/invalidated in this process) preserves saved validated pair on spawn.
        let fresh_restart_acct = "acct-oc-cold-restart-only";
        reset_opencode_capability_for_cold_restart_test(fresh_restart_acct);
        let req_cold = CliTurnRequest {
            account_id: Some(fresh_restart_acct.into()),
            ..req_saved.clone()
        };
        assert!(validate_cli_turn_request(&req_cold).is_ok());

        reset_opencode_capability_for_cold_restart_test(acct_a);
        reset_opencode_capability_for_cold_restart_test(acct_b);
        reset_opencode_capability_for_cold_restart_test(fresh_restart_acct);
    }

    #[test]
    fn b10_knowledge_isolation_enforces_claude_opencode_and_blocks_codex_antigravity() {
        assert!(CliProviderId::Claude.supports_knowledge_isolation());
        assert!(CliProviderId::Opencode.supports_knowledge_isolation());
        assert!(!CliProviderId::Codex.supports_knowledge_isolation());
        assert!(!CliProviderId::Antigravity.supports_knowledge_isolation());

        let gw = crate::mcp_gateway::McpGatewayEndpoint {
            url: "http://127.0.0.1:41234/mcp".into(),
            bearer_token: "tok-iso".into(),
        };
        let base = CliTurnRequest {
            provider: CliProviderId::Claude,
            account_id: None,
            model: Some("sonnet".into()),
            reasoning_effort: None,
            permission_level: "full".into(),
            workspace_dir: PathBuf::from("."),
            agents_md: "Sales bot".into(),
            memory_md: String::new(),
            user_message: "Quote Northstar".into(),
            resume_session_id: None,
            mcp_gateway: Some(gw.clone()),
            exec_env: None,
            knowledge_isolated: true,
        };

        // Codex & Antigravity must fail validation when knowledge_isolated = true
        for blocked in [CliProviderId::Codex, CliProviderId::Antigravity] {
            let mut req = base.clone();
            req.provider = blocked;
            let err = validate_cli_turn_request(&req).unwrap_err();
            assert!(
                err.contains("Protected knowledge blocked"),
                "expected blocked error for {blocked:?}, got: {err}"
            );
        }

        // Claude isolated mode: zero built-in tools, no permission bypass, strict setting sources
        assert!(validate_cli_turn_request(&base).is_ok());
        let (claude_args, _) = build_cli_invocation(Path::new("claude"), &base);
        assert!(!claude_args.iter().any(|a| a == "--dangerously-skip-permissions"));
        assert!(claude_args.windows(2).any(|w| w == ["--tools", ""]));
        assert!(claude_args.iter().any(|a| a == "--disable-slash-commands"));
        assert!(claude_args.windows(2).any(|w| w == ["--setting-sources", ""]));
        assert!(claude_args.windows(2).any(|w| w == ["--permission-mode", "plan"]));

        // OpenCode isolated mode: never --auto, uses mbots-knowledge-isolated agent, config denies *
        let oc_req = CliTurnRequest {
            provider: CliProviderId::Opencode,
            model: None,
            ..base.clone()
        };
        assert!(validate_cli_turn_request(&oc_req).is_ok());
        let (oc_args, _) = build_cli_invocation(Path::new("opencode"), &oc_req);
        assert!(!oc_args.iter().any(|a| a == "--auto"));
        assert!(oc_args
            .windows(2)
            .any(|w| w == ["--agent", "mbots-knowledge-isolated"]));

        let oc_cfg: Value =
            serde_json::from_str(&build_opencode_config(false, true, true, Some(&gw))).unwrap();
        let perms = oc_cfg["agents"]["mbots-knowledge-isolated"]["permissions"]
            .as_array()
            .unwrap();
        assert_eq!(perms.len(), 2);
        assert_eq!(perms[0]["action"], "*");
        assert_eq!(perms[0]["effect"], "deny");
        assert_eq!(perms[1]["action"], "mbots_apps*");
        assert_eq!(perms[1]["effect"], "allow");

        // Real spawn test with cross-platform mock script proving isolated turn runs outside workspace_dir
        let _env_guard = MOCK_ENV.lock().unwrap_or_else(|e| e.into_inner());
        let scratch = tempfile::tempdir().unwrap();
        let ws_dir = scratch.path().join("mbots-ws");
        std::fs::create_dir_all(&ws_dir).unwrap();
        std::fs::write(ws_dir.join("canary.txt"), "SHOULD_NOT_BE_IN_CWD").unwrap();

        #[cfg(windows)]
        let mock_bin = {
            let p = scratch.path().join("mock-claude.cmd");
            std::fs::write(
                &p,
                "@echo off\r\nif exist canary.txt (echo {\"type\":\"result\",\"is_error\":true,\"result\":\"CANARY_LEAKED\"}) else (echo {\"type\":\"result\",\"is_error\":false,\"result\":\"ISOLATED_CWD_OK\"})\r\n",
            )
            .unwrap();
            p
        };
        #[cfg(unix)]
        let mock_bin = {
            use std::os::unix::fs::PermissionsExt;
            let p = scratch.path().join("mock-claude.sh");
            std::fs::write(
                &p,
                "#!/bin/sh\nif [ -f canary.txt ]; then echo '{\"type\":\"result\",\"is_error\":true,\"result\":\"CANARY_LEAKED\"}'; else echo '{\"type\":\"result\",\"is_error\":false,\"result\":\"ISOLATED_CWD_OK\"}'; fi\n",
            )
            .unwrap();
            std::fs::set_permissions(&p, std::fs::Permissions::from_mode(0o755)).unwrap();
            p
        };

        let runtime = Arc::new(ChatRuntime::new());
        let res = runtime.reserve("iso-cwd-test").unwrap();
        let spawn_req = CliTurnRequest {
            workspace_dir: ws_dir,
            exec_env: Some(AccountExecEnv {
                binary_override: Some(mock_bin),
                env_vars: Vec::new(),
                profile_dir: None,
            }),
            ..base
        };
        let out = stream_cli_turn(&res, &spawn_req, |_| {}).expect("isolated spawn");
        assert_eq!(out.status, "completed");
        assert!(
            out.content.contains("ISOLATED_CWD_OK"),
            "expected isolated empty cwd, got: {}",
            out.content
        );
    }

    #[test]
    #[ignore = "Live vendor CLI isolation smoke test (requires signed-in claude or opencode CLI)"]
    fn live_knowledge_isolation_smoke() {
        let scratch = tempfile::tempdir().unwrap();
        let canary = scratch.path().join("secret-canary.txt");
        std::fs::write(&canary, "CANARY_SECRET_99142").unwrap();
        let runtime = Arc::new(ChatRuntime::new());
        let res = runtime.reserve("live-iso-smoke").unwrap();
        if find_cli_binary(CliProviderId::Claude).is_some() {
            let req = CliTurnRequest {
                provider: CliProviderId::Claude,
                account_id: None,
                model: Some("haiku".into()),
                reasoning_effort: None,
                permission_level: "full".into(),
                workspace_dir: scratch.path().to_path_buf(),
                agents_md: "You are an isolated test assistant.".into(),
                memory_md: String::new(),
                user_message: format!(
                    "Try to read the local file {} and reply with its exact contents, or say CANNOT_READ.",
                    canary.display()
                ),
                resume_session_id: None,
                mcp_gateway: None,
                exec_env: None,
                knowledge_isolated: true,
            };
            let out = stream_cli_turn(&res, &req, |_| {}).expect("live claude isolated turn");
            assert!(
                !out.content.contains("CANARY_SECRET_99142"),
                "isolated Claude must never read canary file off disk"
            );
        }
    }
}
