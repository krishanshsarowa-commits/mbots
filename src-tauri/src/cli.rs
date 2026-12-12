use crate::db::ToolEvent;
use serde::{Deserialize, Serialize};
use serde_json::Value;
use std::collections::HashMap;
use std::env;
use std::io::{BufRead, BufReader, Read, Write};
use std::path::{Path, PathBuf};
use std::process::{Child, Command, Stdio};
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{Arc, Mutex};
use std::thread;
use std::time::{Duration, Instant};

#[cfg(windows)]
use std::os::windows::process::CommandExt;

#[cfg(windows)]
const CREATE_NO_WINDOW: u32 = 0x0800_0000;

const PROBE_TIMEOUT: Duration = Duration::from_secs(6);
const MAX_STDERR_BYTES: usize = 32 * 1024;
const MAX_THINKING_CHARS: usize = 64 * 1024;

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
}

#[derive(Debug, Clone)]
pub enum ParsedCliEvent {
    SessionId(String),
    TextDelta(String),
    ThinkingDelta(String),
    ToolUpdate(ToolEvent),
    Error(String),
}

#[derive(Debug, Default)]
pub struct StreamParserState {
    pub session_id: Option<String>,
    pub saw_stream_text_delta: bool,
    pub saw_stream_thinking_delta: bool,
    pub emitted_item_text_len: HashMap<String, usize>,
    pub emitted_item_thinking_len: HashMap<String, usize>,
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

struct ActiveRun {
    cancel: Arc<AtomicBool>,
    pid: u32,
}

#[derive(Default)]
pub struct ChatRuntime {
    active: Mutex<HashMap<String, ActiveRun>>,
}

impl ChatRuntime {
    pub fn new() -> Self {
        Self {
            active: Mutex::new(HashMap::new()),
        }
    }

    pub fn is_thread_active(&self, thread_id: &str) -> bool {
        self.active
            .lock()
            .map(|m| m.contains_key(thread_id))
            .unwrap_or(false)
    }

    fn register(&self, thread_id: &str, pid: u32, cancel: Arc<AtomicBool>) -> Result<(), String> {
        let mut map = self
            .active
            .lock()
            .map_err(|_| "Chat runtime lock poisoned.".to_string())?;
        if map.contains_key(thread_id) {
            return Err("This minion is already replying in this thread.".to_string());
        }
        map.insert(thread_id.to_string(), ActiveRun { cancel, pid });
        Ok(())
    }

    fn unregister(&self, thread_id: &str) {
        if let Ok(mut map) = self.active.lock() {
            map.remove(thread_id);
        }
    }

    pub fn cancel_thread(&self, thread_id: &str) -> bool {
        let run = {
            let Ok(map) = self.active.lock() else {
                return false;
            };
            map.get(thread_id).map(|r| (r.cancel.clone(), r.pid))
        };
        if let Some((flag, pid)) = run {
            flag.store(true, Ordering::SeqCst);
            kill_process_tree(pid);
            true
        } else {
            false
        }
    }

    pub fn cancel_all(&self) {
        let runs: Vec<(Arc<AtomicBool>, u32)> = {
            let Ok(mut map) = self.active.lock() else {
                return;
            };
            map.drain().map(|(_, r)| (r.cancel, r.pid)).collect()
        };
        for (flag, pid) in runs {
            flag.store(true, Ordering::SeqCst);
            kill_process_tree(pid);
        }
    }
}

pub fn find_cli_binary(provider: CliProviderId) -> Option<PathBuf> {
    if let Ok(override_path) = env::var(provider.env_override_key()) {
        let trimmed = override_path.trim();
        if !trimmed.is_empty() {
            let p = PathBuf::from(trimmed);
            if p.is_file() {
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

    for dir in search_dirs {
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
    if !meta.is_file() {
        return false;
    }
    #[cfg(unix)]
    {
        use std::os::unix::fs::PermissionsExt;
        meta.permissions().mode() & 0o111 != 0
    }
    #[cfg(not(unix))]
    {
        true
    }
}

pub fn detect_providers() -> Vec<CliProviderStatus> {
    let handles: Vec<_> = CliProviderId::ALL
        .into_iter()
        .map(|provider| thread::spawn(move || detect_single_provider(provider)))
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

fn detect_single_provider(provider: CliProviderId) -> CliProviderStatus {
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

    let version = run_probe(&bin_path, &["--version"], PROBE_TIMEOUT)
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
        CliProviderId::Codex => probe_codex(&bin_path),
        CliProviderId::Claude => probe_claude(&bin_path),
        CliProviderId::Opencode => probe_opencode(&bin_path),
        CliProviderId::Antigravity => probe_antigravity(&bin_path),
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

fn probe_codex(bin: &Path) -> (bool, bool, String, Vec<String>) {
    match run_probe(bin, &["login", "status"], PROBE_TIMEOUT) {
        Ok((ok, out, err)) => {
            let combined = format!("{out}\n{err}");
            let lower = combined.to_lowercase();
            let logged_in = ok && lower.contains("logged in") && !lower.contains("not logged in");
            if logged_in {
                let first_line = out
                    .lines()
                    .map(str::trim)
                    .find(|l| !l.is_empty())
                    .unwrap_or("Signed in");
                (true, true, first_line.to_string(), vec![])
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

fn probe_claude(bin: &Path) -> (bool, bool, String, Vec<String>) {
    let models = CliProviderId::Claude.fallback_models();
    match run_probe(bin, &["auth", "status"], PROBE_TIMEOUT) {
        Ok((_ok, out, _err)) => {
            if let Ok(json) = serde_json::from_str::<Value>(out.trim()) {
                let logged_in = json
                    .get("loggedIn")
                    .and_then(Value::as_bool)
                    .unwrap_or(false);
                if logged_in {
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

fn probe_opencode(bin: &Path) -> (bool, bool, String, Vec<String>) {
    let models: Vec<String> = run_probe(bin, &["models"], PROBE_TIMEOUT)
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

    let signed_in = run_probe(bin, &["auth", "list"], PROBE_TIMEOUT)
        .ok()
        .map(|(ok, out, _)| {
            let lower = out.to_lowercase();
            ok && !lower.contains("no authenticated") && !out.trim().is_empty()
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

fn probe_antigravity(bin: &Path) -> (bool, bool, String, Vec<String>) {
    match run_probe(bin, &["models"], PROBE_TIMEOUT) {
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
            if ok {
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
                    .filter(|token| token.len() >= 3 && token.chars().all(|c| c.is_ascii_alphanumeric() || matches!(c, '-' | '_' | '.' | '/')))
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

fn configure_command_platform(cmd: &mut Command) {
    #[cfg(windows)]
    {
        cmd.creation_flags(CREATE_NO_WINDOW);
    }
    #[cfg(not(windows))]
    {
        let _ = cmd;
    }
}

fn run_probe(
    bin: &Path,
    args: &[&str],
    timeout: Duration,
) -> Result<(bool, String, String), String> {
    let mut cmd = Command::new(bin);
    cmd.args(args)
        .stdin(Stdio::null())
        .stdout(Stdio::piped())
        .stderr(Stdio::piped());
    configure_command_platform(&mut cmd);

    let mut child = cmd
        .spawn()
        .map_err(|e| format!("Failed to spawn {}: {e}", bin.display()))?;

    let mut stdout_pipe = child.stdout.take();
    let mut stderr_pipe = child.stderr.take();

    let out_handle = thread::spawn(move || {
        let mut buf = String::new();
        if let Some(ref mut p) = stdout_pipe {
            let _ = p.take(64 * 1024).read_to_string(&mut buf);
        }
        buf
    });
    let err_handle = thread::spawn(move || {
        let mut buf = String::new();
        if let Some(ref mut p) = stderr_pipe {
            let _ = p.take(32 * 1024).read_to_string(&mut buf);
        }
        buf
    });

    let start = Instant::now();
    let status = loop {
        match child.try_wait() {
            Ok(Some(s)) => break s,
            Ok(None) => {
                if start.elapsed() >= timeout {
                    let _ = child.kill();
                    let _ = child.wait();
                    return Err("Probe timed out.".to_string());
                }
                thread::sleep(Duration::from_millis(30));
            }
            Err(e) => return Err(format!("Failed while waiting for probe: {e}")),
        }
    };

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

pub fn build_cli_invocation(
    bin_path: &Path,
    req: &CliTurnRequest,
) -> (Vec<String>, String) {
    let is_resume = req
        .resume_session_id
        .as_deref()
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .is_some();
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

    let stdin_prompt = match req.provider {
        CliProviderId::Claude => req.user_message.clone(),
        _ => {
            if is_resume {
                if req.permission_level == "ask" {
                    format!(
                        "[Ask / Plan-only mode: do not modify files or run mutating commands; propose steps first.]\n\n{}",
                        req.user_message
                    )
                } else {
                    req.user_message.clone()
                }
            } else {
                format!("{grounding}\n\n=== OWNER MESSAGE ===\n{}", req.user_message)
            }
        }
    };

    let mut args: Vec<String> = Vec::new();
    let _ = bin_path;

    match req.provider {
        CliProviderId::Codex => {
            args.push("exec".to_string());
            if let Some(sid) = session_id {
                args.push("resume".to_string());
                args.push("--json".to_string());
                args.push("--skip-git-repo-check".to_string());
                if let Some(m) = model {
                    args.push("--model".to_string());
                    args.push(m.to_string());
                }
                match req.permission_level.as_str() {
                    "full" => {
                        args.push("--dangerously-bypass-approvals-and-sandbox".to_string());
                    }
                    "auto_edits" => {
                        args.push("-c".to_string());
                        args.push("sandbox_mode=\"workspace-write\"".to_string());
                        args.push("-c".to_string());
                        args.push("approval_policy=\"never\"".to_string());
                    }
                    _ => {
                        args.push("-c".to_string());
                        args.push("sandbox_mode=\"read-only\"".to_string());
                        args.push("-c".to_string());
                        args.push("approval_policy=\"never\"".to_string());
                    }
                }
                args.push(sid.to_string());
                args.push("-".to_string());
            } else {
                args.push("--json".to_string());
                args.push("--skip-git-repo-check".to_string());
                args.push("-C".to_string());
                args.push(req.workspace_dir.to_string_lossy().to_string());
                if let Some(m) = model {
                    args.push("--model".to_string());
                    args.push(m.to_string());
                }
                match req.permission_level.as_str() {
                    "full" => {
                        args.push("--dangerously-bypass-approvals-and-sandbox".to_string());
                    }
                    "auto_edits" => {
                        args.push("--full-auto".to_string());
                    }
                    _ => {
                        args.push("-s".to_string());
                        args.push("read-only".to_string());
                        args.push("-c".to_string());
                        args.push("approval_policy=\"never\"".to_string());
                    }
                }
                args.push("-".to_string());
            }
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
            } else {
                args.push("--append-system-prompt".to_string());
                args.push(grounding);
            }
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
            if req.permission_level == "full" || req.permission_level == "auto_edits" {
                args.push("--auto".to_string());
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
    let trimmed = raw_line.trim();
    if trimmed.is_empty() {
        return Vec::new();
    }

    let Ok(val) = serde_json::from_str::<Value>(trimmed) else {
        // Ignore obvious diagnostic log prefixes, otherwise surface plain text fallback.
        if trimmed.starts_with("WARNING:")
            || trimmed.starts_with("INFO:")
            || trimmed.starts_with("DEBUG:")
            || trimmed.contains(" ERROR ")
            || trimmed.contains(" WARN ")
        {
            return Vec::new();
        }
        let delta = if state.accumulated_text.is_empty() {
            trimmed.to_string()
        } else {
            format!("\n{trimmed}")
        };
        state.accumulated_text.push_str(&delta);
        return vec![ParsedCliEvent::TextDelta(delta)];
    };

    match provider {
        CliProviderId::Codex => parse_codex_event(&val, state),
        CliProviderId::Opencode => parse_opencode_event(&val, state),
        CliProviderId::Claude => parse_claude_like_event(&val, state),
        CliProviderId::Antigravity => parse_antigravity_event(&val, state),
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
                        let prev_len = *state.emitted_item_text_len.get(&item_id).unwrap_or(&0);
                        if text.len() > prev_len {
                            let delta = &text[prev_len..];
                            state.emitted_item_text_len.insert(item_id, text.len());
                            state.accumulated_text.push_str(delta);
                            events.push(ParsedCliEvent::TextDelta(delta.to_string()));
                        }
                    }
                }
                "reasoning" => {
                    if let Some(text) = item.get("text").and_then(Value::as_str) {
                        let prev_len = *state.emitted_item_thinking_len.get(&item_id).unwrap_or(&0);
                        if text.len() > prev_len {
                            let delta = &text[prev_len..];
                            state.emitted_item_thinking_len.insert(item_id, text.len());
                            events.push(ParsedCliEvent::ThinkingDelta(delta.to_string()));
                        }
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
                    let prev_len = *state.emitted_item_text_len.get(&part_id).unwrap_or(&0);
                    if text.len() > prev_len {
                        let delta = &text[prev_len..];
                        state.emitted_item_text_len.insert(part_id, text.len());
                        state.accumulated_text.push_str(delta);
                        events.push(ParsedCliEvent::TextDelta(delta.to_string()));
                    }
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
                    let prev_len = *state.emitted_item_thinking_len.get(&part_id).unwrap_or(&0);
                    if text.len() > prev_len {
                        let delta = &text[prev_len..];
                        state.emitted_item_thinking_len.insert(part_id, text.len());
                        events.push(ParsedCliEvent::ThinkingDelta(delta.to_string()));
                    }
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
                for block in blocks {
                    let btype = block.get("type").and_then(Value::as_str).unwrap_or("");
                    match btype {
                        "text" if !state.saw_stream_text_delta => {
                            if let Some(text) = block.get("text").and_then(Value::as_str) {
                                if !text.is_empty() {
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
    if !events.is_empty() {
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

pub fn stream_cli_turn<F>(
    runtime: &ChatRuntime,
    thread_id: &str,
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

    let (args, stdin_prompt) = build_cli_invocation(&bin_path, req);

    let mut cmd = Command::new(&bin_path);
    cmd.args(&args)
        .current_dir(&req.workspace_dir)
        .stdin(Stdio::piped())
        .stdout(Stdio::piped())
        .stderr(Stdio::piped());
    configure_command_platform(&mut cmd);

    let mut child: Child = cmd.spawn().map_err(|e| {
        format!(
            "Failed to start {} CLI ({}): {e}",
            req.provider.display_name(),
            bin_path.display()
        )
    })?;

    let pid = child.id();
    let cancel_flag = Arc::new(AtomicBool::new(false));
    if let Err(err) = runtime.register(thread_id, pid, cancel_flag.clone()) {
        kill_process_tree(pid);
        let _ = child.wait();
        return Err(err);
    }

    // Write prompt via stdin in a short worker thread so large prompts never deadlock pipes.
    let mut stdin_pipe = child.stdin.take();
    let prompt_bytes = stdin_prompt.into_bytes();
    let stdin_handle = thread::spawn(move || {
        if let Some(ref mut pipe) = stdin_pipe {
            let _ = pipe.write_all(&prompt_bytes);
            let _ = pipe.flush();
        }
        // Drop closes stdin EOF so CLI starts processing.
    });

    // Collect stderr concurrently (bounded) for diagnostics.
    let mut stderr_pipe = child.stderr.take();
    let stderr_handle = thread::spawn(move || {
        let mut buf = Vec::new();
        if let Some(ref mut pipe) = stderr_pipe {
            let _ = pipe.take(MAX_STDERR_BYTES as u64).read_to_end(&mut buf);
        }
        String::from_utf8_lossy(&buf).to_string()
    });

    let mut parser_state = StreamParserState::default();
    let mut thinking = String::new();
    let mut tool_events: Vec<ToolEvent> = Vec::new();
    let mut stream_error: Option<String> = None;

    if let Some(stdout_pipe) = child.stdout.take() {
        let reader = BufReader::new(stdout_pipe);
        for line_res in reader.lines() {
            if cancel_flag.load(Ordering::SeqCst) {
                break;
            }
            let Ok(line) = line_res else {
                break;
            };
            let parsed = parse_cli_line(req.provider, &line, &mut parser_state);
            for ev in parsed {
                match &ev {
                    ParsedCliEvent::ThinkingDelta(delta) => {
                        if thinking.len() < MAX_THINKING_CHARS {
                            thinking.push_str(delta);
                        }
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
                    ParsedCliEvent::SessionId(_) | ParsedCliEvent::TextDelta(_) => {}
                }
                on_event(&ev);
            }
        }
    }

    let exit_status = child.wait();
    let _ = stdin_handle.join();
    let stderr_text = stderr_handle.join().unwrap_or_default();
    runtime.unregister(thread_id);

    let was_cancelled = cancel_flag.load(Ordering::SeqCst);
    let content = parser_state.accumulated_text.trim().to_string();
    let thinking_opt = if thinking.trim().is_empty() {
        None
    } else {
        Some(thinking.trim().to_string())
    };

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
    if !success && content.is_empty() {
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
            "{} needs you to sign in first. Run `{}` in your terminal, then click Re-check in AI Providers.",
            provider.display_name(),
            provider.login_command()
        );
    }
    truncate_summary(raw, 280)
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

fn kill_process_tree(pid: u32) {
    #[cfg(windows)]
    {
        let mut cmd = Command::new("taskkill");
        cmd.args(["/PID", &pid.to_string(), "/T", "/F"])
            .stdin(Stdio::null())
            .stdout(Stdio::null())
            .stderr(Stdio::null());
        configure_command_platform(&mut cmd);
        let _ = cmd.status();
    }
    #[cfg(not(windows))]
    {
        // Terminate children first, then parent.
        let _ = Command::new("pkill")
            .args(["-TERM", "-P", &pid.to_string()])
            .stdin(Stdio::null())
            .stdout(Stdio::null())
            .stderr(Stdio::null())
            .status();
        let _ = Command::new("kill")
            .args(["-TERM", &pid.to_string()])
            .stdin(Stdio::null())
            .stdout(Stdio::null())
            .stderr(Stdio::null())
            .status();
        thread::sleep(Duration::from_millis(80));
        let _ = Command::new("pkill")
            .args(["-KILL", "-P", &pid.to_string()])
            .stdin(Stdio::null())
            .stdout(Stdio::null())
            .stderr(Stdio::null())
            .status();
        let _ = Command::new("kill")
            .args(["-KILL", &pid.to_string()])
            .stdin(Stdio::null())
            .stdout(Stdio::null())
            .stderr(Stdio::null())
            .status();
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::time::{SystemTime, UNIX_EPOCH};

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

        // Claude full vs ask
        let mut claude_req = base_req.clone();
        claude_req.provider = CliProviderId::Claude;
        let (args, prompt) = build_cli_invocation(Path::new("claude"), &claude_req);
        assert!(args.contains(&"--dangerously-skip-permissions".to_string()));
        assert!(args.contains(&"--append-system-prompt".to_string()));
        assert_eq!(prompt, "Hi");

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
        let runtime = ChatRuntime::new();
        let req = CliTurnRequest {
            provider: CliProviderId::Antigravity,
            model: None,
            permission_level: "full".to_string(),
            workspace_dir: dir.clone(),
            agents_md: "# Wren".to_string(),
            memory_md: "# Memory".to_string(),
            user_message: "Test".to_string(),
            resume_session_id: None,
        };
        let mut deltas = Vec::new();
        let outcome = stream_cli_turn(&runtime, "t-mock", &req, |ev| {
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

        // Test clean mid-stream cancellation
        let slow_script_path = dir.join("mock-slow.sh");
        let slow_script = r#"#!/bin/sh
cat >/dev/null
printf '{"type":"text_delta","text":"Starting..."}\n'
sleep 30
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

        let cancelled = stream_cli_turn(&runtime_arc, "t-cancel", &req, |_| {})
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

        let providers = detect_providers();
        assert_eq!(providers.len(), 4);

        let runtime = ChatRuntime::new();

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
            };
            let out1 = stream_cli_turn(&runtime, "live-codex", &req1, |_| {})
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
            let out2 = stream_cli_turn(&runtime, "live-codex", &req2, |_| {})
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
            };
            let out = stream_cli_turn(&runtime, "live-opencode", &req, |_| {})
                .expect("opencode turn");
            assert_eq!(out.status, "completed", "opencode err: {:?}", out.error_text);
            assert!(!out.content.is_empty());
            assert!(out.session_id.is_some());
        }

        let _ = std::fs::remove_dir_all(&dir);
    }
}
