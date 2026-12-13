use crate::db::ToolEvent;
use command_group::{CommandGroup, GroupChild};
use serde::{Deserialize, Serialize};
use serde_json::Value;
use std::collections::{HashMap, VecDeque};
use std::env;
use std::io::{BufRead, BufReader, Read, Write};
use std::path::{Path, PathBuf};
use std::process::{ChildStderr, ChildStdin, ChildStdout, Command, ExitStatus, Stdio};
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{Arc, Condvar, Mutex};
use std::thread;
use std::time::{Duration, Instant};

pub(crate) const MAX_CONCURRENT_TEAM_RUNS: usize = 4;

#[cfg(all(test, unix))]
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
            Self::Opencode => "opencode auth login",
            Self::Claude => "claude auth login",
            Self::Codex => "codex login",
            Self::Antigravity => "agy login",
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
    pub install_hint: String,
    pub login_command: String,
}

#[derive(Debug, Clone)]
pub struct CliTurnRequest {
    pub provider: CliProviderId,
    pub model: Option<String>,
    pub permission_level: String,
    pub workspace_dir: PathBuf,
    pub agents_md: String,
    pub memory_md: String,
    pub user_message: String,
    pub resume_session_id: Option<String>,
    pub mcp_gateway: Option<crate::mcp_gateway::McpGatewayEndpoint>,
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
}

#[derive(Debug, Clone)]
pub struct CliTurnOutcome {
    pub content: String,
    pub thinking: Option<String>,
    pub tool_events: Vec<ToolEvent>,
    pub session_id: Option<String>,
    pub status: String, // "completed" | "stopped" | "error"
    pub error_text: Option<String>,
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

    let (signed_in, ready, status_note, models) = match provider {
        CliProviderId::Codex => probe_codex(run, &bin_path),
        CliProviderId::Claude => probe_claude(run, &bin_path),
        CliProviderId::Opencode => probe_opencode(run, &bin_path),
        CliProviderId::Antigravity => probe_antigravity(run, &bin_path),
    };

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
        install_hint: provider.install_hint().to_string(),
        login_command: provider.login_command().to_string(),
    }
}

fn probe_codex(run: &ActiveRun, bin: &Path) -> (bool, bool, String, Vec<String>) {
    match run_probe(run, bin, &["login", "status"], PROBE_TIMEOUT) {
        Ok((ok, out, err)) => {
            let combined = format!("{out}\n{err}");
            let lower = combined.to_lowercase();
            let logged_in = ok && lower.contains("logged in") && !lower.contains("not logged in");
            if logged_in {
                (true, true, "Signed in and ready".to_string(), vec![])
            } else {
                (
                    false,
                    false,
                    "Installed — run `codex login` to sign in".to_string(),
                    vec![],
                )
            }
        }
        Err(_) => (
            false,
            false,
            "Installed — sign in with `codex login`".to_string(),
            vec![],
        ),
    }
}

fn probe_claude(run: &ActiveRun, bin: &Path) -> (bool, bool, String, Vec<String>) {
    let models = CliProviderId::Claude.fallback_models();
    match run_probe(run, bin, &["auth", "status"], PROBE_TIMEOUT) {
        Ok((ok, out, _err)) => {
            if let Ok(json) = serde_json::from_str::<Value>(out.trim()) {
                let logged_in = json
                    .get("loggedIn")
                    .and_then(Value::as_bool)
                    .unwrap_or(false);
                if ok && logged_in {
                    return (true, true, "Signed in and ready".to_string(), models);
                }
            }
            (
                false,
                false,
                "Installed — run `claude auth login` to sign in".to_string(),
                models,
            )
        }
        Err(_) => (
            false,
            false,
            "Installed — sign in with `claude auth login`".to_string(),
            models,
        ),
    }
}

fn probe_opencode(run: &ActiveRun, bin: &Path) -> (bool, bool, String, Vec<String>) {
    let models: Vec<String> = run_probe(run, bin, &["models", "--standalone"], PROBE_TIMEOUT)
        .ok()
        .filter(|(ok, _, _)| *ok)
        .map(|(_, out, _)| {
            out.lines()
                .map(str::trim)
                .filter(|l| !l.is_empty() && l.contains('/') && !l.contains(' '))
                .take(30)
                .map(str::to_string)
                .collect()
        })
        .unwrap_or_default();

    let signed_in = run_probe(run, bin, &["auth", "list", "--standalone"], PROBE_TIMEOUT)
        .ok()
        .map(|(ok, out, _)| {
            let lower = out.to_lowercase();
            ok && !lower.contains("0 credentials")
                && !lower.contains("no authenticated")
                && !out.trim().is_empty()
        })
        .unwrap_or(false);

    if signed_in {
        (true, true, "Signed in and ready".to_string(), models)
    } else if !models.is_empty() {
        (
            false,
            true,
            format!("Ready ({} models available)", models.len()),
            models,
        )
    } else {
        (
            false,
            false,
            "Installed — run `opencode auth login` to connect a provider".to_string(),
            models,
        )
    }
}

fn probe_antigravity(run: &ActiveRun, bin: &Path) -> (bool, bool, String, Vec<String>) {
    match run_probe(run, bin, &["models"], PROBE_TIMEOUT) {
        Ok((ok, out, err)) => {
            let combined = format!("{out}\n{err}");
            let lower = combined.to_lowercase();
            if lower.contains("please sign in") || lower.contains("not signed in") {
                return (
                    false,
                    false,
                    "Installed — run `agy login` to sign in".to_string(),
                    vec![],
                );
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
                (true, true, "Signed in and ready".to_string(), models)
            } else {
                (
                    false,
                    false,
                    "Installed — run `agy login` to sign in".to_string(),
                    vec![],
                )
            }
        }
        Err(_) => (
            false,
            false,
            "Installed — sign in with `agy login`".to_string(),
            vec![],
        ),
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
    let mut cmd = Command::new(bin);
    cmd.args(args).stdin(Stdio::null());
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
            if let Some(sid) = session_id {
                args.push("--resume".to_string());
                args.push(sid.to_string());
            }
            args.extend([
                "--append-system-prompt".into(),
                "Follow the minion instructions supplied before the owner message.".into(),
            ]);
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
        CliProviderId::Opencode => {
            args.push("run".to_string());
            args.push("--format".to_string());
            args.push("json".to_string());
            args.push("--thinking".to_string());
            if let Some(m) = model {
                args.push("--model".to_string());
                args.push(m.to_string());
            }
            if let Some(sid) = session_id {
                args.push("--session".to_string());
                args.push(sid.to_string());
            }
            args.push("--standalone".into());
            if req.permission_level == "full" {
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
    mcp_gateway: Option<&crate::mcp_gateway::McpGatewayEndpoint>,
) -> String {
    let mut root = serde_json::Map::new();
    if restricted {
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
    build_opencode_config(true, allow_edits, None)
}

pub fn stream_cli_turn<F>(
    reservation: &Reservation,
    req: &CliTurnRequest,
    mut on_event: F,
) -> Result<CliTurnOutcome, String>
where
    F: FnMut(&ParsedCliEvent),
{
    let bin_path = find_cli_binary(req.provider).ok_or_else(|| {
        format!(
            "{} CLI is not installed. {}",
            req.provider.display_name(),
            req.provider.install_hint()
        )
    })?;

    let (mut args, stdin_prompt) = build_cli_invocation(&bin_path, req);

    crate::db::validate_optional_model(req.model.as_deref())?;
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

    let mut cmd = Command::new(&bin_path);
    cmd.args(&args)
        .current_dir(&req.workspace_dir)
        .stdin(Stdio::piped());
    if req.provider == CliProviderId::Codex {
        if let Some(ref gw) = req.mcp_gateway {
            cmd.env("MBOTS_MCP_TOKEN", &gw.bearer_token);
        }
    }
    if req.provider == CliProviderId::Opencode
        && (req.permission_level != "full" || req.mcp_gateway.is_some())
    {
        cmd.env(
            "OPENCODE_CONFIG_CONTENT",
            build_opencode_config(
                req.permission_level != "full",
                req.permission_level == "auto_edits",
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
            model: Some("test-model".to_string()),
            permission_level: "full".to_string(),
            workspace_dir: PathBuf::from("/tmp/ws"),
            agents_md: "# Bramble".to_string(),
            memory_md: "# Memory".to_string(),
            user_message: "Hi".to_string(),
            resume_session_id: None,
            mcp_gateway: None,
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
            model: None,
            permission_level: "full".to_string(),
            workspace_dir: dir.clone(),
            agents_md: "# Wren".to_string(),
            memory_md: "# Memory".to_string(),
            user_message: "Test".to_string(),
            resume_session_id: None,
            mcp_gateway: None,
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
                model: None,
                permission_level: "ask".to_string(),
                workspace_dir: dir.clone(),
                agents_md: "# Cobalt\nRole: CEO".to_string(),
                memory_md: "# Memory — Cobalt".to_string(),
                user_message: "Remember the code word BANANA. Reply only with: STORED".to_string(),
                resume_session_id: None,
                mcp_gateway: None,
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
                model: preferred_model,
                permission_level: "ask".to_string(),
                workspace_dir: dir.clone(),
                agents_md: "# Mochi\nRole: CFO".to_string(),
                memory_md: "# Memory — Mochi".to_string(),
                user_message: "Reply with only the word: READY".to_string(),
                resume_session_id: None,
                mcp_gateway: None,
            };
            let out = stream_cli_turn(&runtime.reserve("live-opencode").unwrap(), &req, |_| {})
                .expect("opencode turn");
            assert_eq!(out.status, "completed", "opencode err: {:?}", out.error_text);
            assert!(!out.content.is_empty());
            assert!(out.session_id.is_some());
        }

        let _ = std::fs::remove_dir_all(&dir);
    }
}
