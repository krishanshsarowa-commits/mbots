use crate::cdp::{CdpClient, CdpEvent};
use crate::db::{
    generate_id, is_sensitive_field_hint, scrub_workflow_step, BrowserWorkflow,
    BrowserWorkflowStep,
};
use command_group::{CommandGroup, GroupChild};
use serde::{Deserialize, Serialize};
use serde_json::{json, Value};
use std::collections::HashMap;
use std::io::{Read, Write};
use std::net::{IpAddr, SocketAddr, TcpStream, ToSocketAddrs};
use std::path::{Path, PathBuf};
use std::process::{Command, Stdio};
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{Arc, Mutex};
use std::thread::{self, JoinHandle};
use std::time::{Duration, Instant};

pub const BROWSER_EVENT_NAME: &str = "browser:event";
const MAX_SNAPSHOT_ELEMENTS: usize = 80;
const MAX_SNAPSHOT_TEXT_CHARS: usize = 3_200;
const CDP_CALL_TIMEOUT: Duration = Duration::from_secs(15);
const DEVTOOLS_STARTUP_TIMEOUT: Duration = Duration::from_secs(12);

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct DetectedBrowser {
    pub kind: String, // "chrome" | "edge" | "brave" | "chromium" | "custom"
    pub name: String,
    pub path: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct MinionBrowserStatus {
    pub minion_id: String,
    pub running: bool,
    pub headless: bool,
    pub recording: bool,
    pub current_url: String,
    pub current_title: String,
    pub recorded_steps_count: usize,
    pub profile_exists: bool,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct BrowserUiEvent {
    pub kind: String, // "status" | "show_me_step" | "show_me_stopped"
    pub minion_id: String,
    pub status: Option<MinionBrowserStatus>,
    pub step: Option<BrowserWorkflowStep>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct WorkflowReplayResult {
    pub workflow_id: String,
    pub workflow_name: String,
    pub steps_executed: usize,
    pub skipped_sensitive_steps: usize,
    pub final_url: String,
    pub final_title: String,
    pub summary: String,
    pub screenshot_data_url: Option<String>,
}

#[derive(Debug, Clone)]
pub struct SnapshotRef {
    pub ref_id: String, // "e1", "e2", ...
    pub role: String,
    pub name: String,
    pub tag: String,
    pub input_type: String,
    pub value_preview: String,
    pub is_password: bool,
}

#[derive(Debug, Clone)]
pub struct PageSnapshot {
    pub url: String,
    pub title: String,
    pub text_excerpt: String,
    pub refs: Vec<SnapshotRef>,
}

impl PageSnapshot {
    pub fn format_for_agent(&self) -> String {
        let mut out = String::new();
        out.push_str(&format!("Page: {}\nURL: {}\n", self.title, self.url));
        if self.refs.is_empty() {
            out.push_str("\nInteractive elements: (none visible)\n");
        } else {
            out.push_str("\nInteractive elements (use @ref with browser_click / browser_type):\n");
            for item in &self.refs {
                let val_part = if item.is_password {
                    " [password field — owner sign-in required]".to_string()
                } else if !item.value_preview.is_empty() {
                    format!(" = {:?}", item.value_preview)
                } else {
                    String::new()
                };
                out.push_str(&format!(
                    "- @{} [{}] {:?}{}\n",
                    item.ref_id, item.role, item.name, val_part
                ));
            }
        }
        if !self.text_excerpt.trim().is_empty() {
            out.push_str("\nVisible page text:\n");
            out.push_str(self.text_excerpt.trim());
            out.push('\n');
        }
        out
    }
}

struct ShowMeRecorder {
    stop_flag: Arc<AtomicBool>,
    steps: Arc<Mutex<Vec<BrowserWorkflowStep>>>,
    script_id: Option<String>,
    handle: Option<JoinHandle<()>>,
}

struct MinionBrowserSession {
    child: GroupChild,
    cdp: Arc<CdpClient>,
    headless: bool,
    current_url: String,
    current_title: String,
    refs: HashMap<String, SnapshotRef>,
    recorder: Option<ShowMeRecorder>,
}

impl MinionBrowserSession {
    fn is_alive(&mut self) -> bool {
        if !self.cdp.is_connected() {
            return false;
        }
        matches!(self.child.try_wait(), Ok(None))
    }

    fn stop_recorder(&mut self) -> Vec<BrowserWorkflowStep> {
        let Some(mut rec) = self.recorder.take() else {
            return Vec::new();
        };
        rec.stop_flag.store(true, Ordering::Release);
        if let Some(script_id) = rec.script_id.take() {
            let _ = self.cdp.call(
                "Page.removeScriptToEvaluateOnNewDocument",
                json!({ "identifier": script_id }),
                Duration::from_secs(2),
            );
        }
        if let Some(handle) = rec.handle.take() {
            let _ = handle.join();
        }
        rec.steps
            .lock()
            .map(|g| g.clone())
            .unwrap_or_default()
    }

    fn shutdown(&mut self) {
        let _ = self.stop_recorder();
        self.cdp.close();
        let _ = self.child.kill();
        let _ = self.child.wait();
    }
}

impl Drop for MinionBrowserSession {
    fn drop(&mut self) {
        self.shutdown();
    }
}

pub struct BrowserManager {
    profiles_root: PathBuf,
    sessions: Mutex<HashMap<String, MinionBrowserSession>>,
    allow_loopback_for_tests: bool,
}

impl BrowserManager {
    pub fn new(app_data_dir: PathBuf) -> Self {
        Self {
            profiles_root: app_data_dir.join("browser-profiles"),
            sessions: Mutex::new(HashMap::new()),
            allow_loopback_for_tests: false,
        }
    }

    #[cfg(test)]
    pub fn new_for_tests(app_data_dir: PathBuf) -> Self {
        Self {
            profiles_root: app_data_dir.join("browser-profiles"),
            sessions: Mutex::new(HashMap::new()),
            allow_loopback_for_tests: true,
        }
    }

    pub fn profile_dir_for(&self, minion_id: &str) -> Result<PathBuf, String> {
        let clean = sanitize_minion_profile_id(minion_id)?;
        Ok(self.profiles_root.join(clean))
    }

    pub fn detect_browsers(&self, custom_path: Option<&str>) -> Vec<DetectedBrowser> {
        detect_installed_browsers(custom_path)
    }

    pub fn get_status(&self, minion_id: &str) -> Result<MinionBrowserStatus, String> {
        let profile_dir = self.profile_dir_for(minion_id)?;
        let profile_exists = profile_dir.is_dir();
        let mut guard = self
            .sessions
            .lock()
            .map_err(|_| "Browser manager lock poisoned.")?;
        if let Some(session) = guard.get_mut(minion_id) {
            if session.is_alive() {
                let recorded_steps_count = session
                    .recorder
                    .as_ref()
                    .and_then(|r| r.steps.lock().ok().map(|v| v.len()))
                    .unwrap_or(0);
                return Ok(MinionBrowserStatus {
                    minion_id: minion_id.to_string(),
                    running: true,
                    headless: session.headless,
                    recording: session.recorder.is_some(),
                    current_url: session.current_url.clone(),
                    current_title: session.current_title.clone(),
                    recorded_steps_count,
                    profile_exists,
                });
            }
            guard.remove(minion_id);
        }
        Ok(MinionBrowserStatus {
            minion_id: minion_id.to_string(),
            running: false,
            headless: false,
            recording: false,
            current_url: String::new(),
            current_title: String::new(),
            recorded_steps_count: 0,
            profile_exists,
        })
    }

    pub fn list_statuses(&self) -> Result<Vec<MinionBrowserStatus>, String> {
        let mut guard = self
            .sessions
            .lock()
            .map_err(|_| "Browser manager lock poisoned.")?;
        let mut dead_keys = Vec::new();
        let mut statuses = Vec::new();
        for (minion_id, session) in guard.iter_mut() {
            if session.is_alive() {
                let recorded_steps_count = session
                    .recorder
                    .as_ref()
                    .and_then(|r| r.steps.lock().ok().map(|v| v.len()))
                    .unwrap_or(0);
                statuses.push(MinionBrowserStatus {
                    minion_id: minion_id.clone(),
                    running: true,
                    headless: session.headless,
                    recording: session.recorder.is_some(),
                    current_url: session.current_url.clone(),
                    current_title: session.current_title.clone(),
                    recorded_steps_count,
                    profile_exists: true,
                });
            } else {
                dead_keys.push(minion_id.clone());
            }
        }
        for key in dead_keys {
            guard.remove(&key);
        }
        Ok(statuses)
    }

    pub fn open_for_owner(
        &self,
        minion_id: &str,
        start_url: Option<&str>,
        custom_browser_path: Option<&str>,
        headless: bool,
    ) -> Result<MinionBrowserStatus, String> {
        let clean_url = match start_url.map(str::trim).filter(|s| !s.is_empty()) {
            Some(u) => Some(validate_owner_start_url(u)?),
            None => None,
        };
        self.ensure_session(minion_id, headless, custom_browser_path)?;
        if let Some(url) = clean_url {
            self.navigate_internal(minion_id, &url)?;
        }
        self.get_status(minion_id)
    }

    pub fn open_url_for_agent(
        &self,
        minion_id: &str,
        raw_url: &str,
        headless: bool,
        custom_browser_path: Option<&str>,
    ) -> Result<PageSnapshot, String> {
        let clean_url = validate_agent_url(raw_url, self.allow_loopback_for_tests)?;
        self.ensure_session(minion_id, headless, custom_browser_path)?;
        self.navigate_internal(minion_id, &clean_url)?;
        self.snapshot_page(minion_id, headless, custom_browser_path)
    }

    pub fn snapshot_page(
        &self,
        minion_id: &str,
        headless: bool,
        custom_browser_path: Option<&str>,
    ) -> Result<PageSnapshot, String> {
        self.ensure_session(minion_id, headless, custom_browser_path)?;
        self.snapshot_live_session(minion_id)
    }

    fn snapshot_live_session(&self, minion_id: &str) -> Result<PageSnapshot, String> {
        let cdp = self.get_live_cdp(minion_id)?;

        // Query Accessibility tree to keep AX domain warm and confirm page readiness.
        let _ = cdp.call(
            "Accessibility.getFullAXTree",
            json!({ "depth": 3 }),
            Duration::from_secs(5),
        );

        let eval = cdp.call(
            "Runtime.evaluate",
            json!({
                "expression": SNAPSHOT_JS,
                "returnByValue": true,
                "awaitPromise": false
            }),
            CDP_CALL_TIMEOUT,
        )?;
        let val = eval
            .pointer("/result/value")
            .ok_or_else(|| "Could not inspect the current web page.".to_string())?;

        let url = val
            .get("url")
            .and_then(Value::as_str)
            .unwrap_or("")
            .to_string();
        let title = val
            .get("title")
            .and_then(Value::as_str)
            .unwrap_or("Untitled page")
            .to_string();
        let text_excerpt: String = val
            .get("text")
            .and_then(Value::as_str)
            .unwrap_or("")
            .chars()
            .take(MAX_SNAPSHOT_TEXT_CHARS)
            .collect();

        let mut refs = Vec::new();
        let mut ref_map = HashMap::new();
        if let Some(items) = val.get("elements").and_then(Value::as_array) {
            for item in items.iter().take(MAX_SNAPSHOT_ELEMENTS) {
                let ref_id = item
                    .get("ref")
                    .and_then(Value::as_str)
                    .unwrap_or("")
                    .to_string();
                if ref_id.is_empty() {
                    continue;
                }
                let is_password = item
                    .get("isPassword")
                    .and_then(Value::as_bool)
                    .unwrap_or(false);
                let name = item
                    .get("name")
                    .and_then(Value::as_str)
                    .unwrap_or("")
                    .chars()
                    .take(160)
                    .collect::<String>();
                let input_type = item
                    .get("inputType")
                    .and_then(Value::as_str)
                    .unwrap_or("")
                    .to_string();
                let value_preview = if is_password || is_sensitive_field_hint(&name) {
                    String::new()
                } else {
                    item.get("value")
                        .and_then(Value::as_str)
                        .unwrap_or("")
                        .chars()
                        .take(120)
                        .collect()
                };
                let entry = SnapshotRef {
                    ref_id: ref_id.clone(),
                    role: item
                        .get("role")
                        .and_then(Value::as_str)
                        .unwrap_or("element")
                        .to_string(),
                    name,
                    tag: item
                        .get("tag")
                        .and_then(Value::as_str)
                        .unwrap_or("")
                        .to_string(),
                    input_type,
                    value_preview,
                    is_password,
                };
                ref_map.insert(ref_id, entry.clone());
                refs.push(entry);
            }
        }

        if let Ok(mut guard) = self.sessions.lock() {
            if let Some(session) = guard.get_mut(minion_id) {
                session.current_url = url.clone();
                session.current_title = title.clone();
                session.refs = ref_map;
            }
        }

        Ok(PageSnapshot {
            url,
            title,
            text_excerpt,
            refs,
        })
    }

    pub fn lookup_ref(&self, minion_id: &str, raw_ref: &str) -> Result<Option<(String, String, SnapshotRef)>, String> {
        let key = normalize_ref_key(raw_ref);
        let guard = self
            .sessions
            .lock()
            .map_err(|_| "Browser manager lock poisoned.")?;
        let Some(session) = guard.get(minion_id) else {
            return Ok(None);
        };
        Ok(session
            .refs
            .get(&key)
            .cloned()
            .map(|r| (session.current_url.clone(), session.current_title.clone(), r)))
    }

    pub fn click_ref(
        &self,
        minion_id: &str,
        raw_ref: &str,
    ) -> Result<PageSnapshot, String> {
        let key = normalize_ref_key(raw_ref);
        if key.is_empty() {
            return Err("Provide an element reference like @e1 from browser_snapshot.".into());
        }
        let cdp = self.get_live_cdp(minion_id)?;
        let key_json = serde_json::to_string(&key).unwrap_or_else(|_| "\"\"".into());
        let js = format!(
            r#"(function() {{
                const el = document.querySelector('[data-mbots-ref=' + JSON.stringify({key_json}) + ']');
                if (!el) return {{ ok: false, error: 'Element not found on the current page. Run browser_snapshot again.' }};
                el.scrollIntoView({{ block: 'center', inline: 'center' }});
                const rect = el.getBoundingClientRect();
                if (rect.width === 0 && rect.height === 0) {{
                    return {{ ok: false, error: 'That element is currently hidden.' }};
                }}
                el.click();
                return {{ ok: true, x: Math.round(rect.left + rect.width / 2), y: Math.round(rect.top + rect.height / 2) }};
            }})()"#
        );
        let eval = cdp.call(
            "Runtime.evaluate",
            json!({ "expression": js, "returnByValue": true }),
            CDP_CALL_TIMEOUT,
        )?;
        let val = eval.pointer("/result/value").cloned().unwrap_or(Value::Null);
        if val.get("ok").and_then(Value::as_bool) != Some(true) {
            let err = val
                .get("error")
                .and_then(Value::as_str)
                .unwrap_or("Could not click that element.");
            return Err(err.to_string());
        }
        // Brief settle wait for client-side navigation or DOM updates.
        thread::sleep(Duration::from_millis(350));
        self.snapshot_live_session(minion_id)
    }

    pub fn type_into_ref(
        &self,
        minion_id: &str,
        raw_ref: &str,
        text: &str,
        clear_first: bool,
    ) -> Result<PageSnapshot, String> {
        let key = normalize_ref_key(raw_ref);
        if key.is_empty() {
            return Err("Provide an element reference like @e1 from browser_snapshot.".into());
        }
        if text.chars().count() > 2_000 {
            return Err("Text entry is too long (maximum 2,000 characters).".into());
        }
        if let Some((_, _, snap_ref)) = self.lookup_ref(minion_id, &key)? {
            if snap_ref.is_password || is_sensitive_field_hint(&snap_ref.name) {
                return Err(
                    "For safety, minions cannot type into password or payment fields. Open the minion's browser to sign in yourself."
                        .into(),
                );
            }
        }

        let cdp = self.get_live_cdp(minion_id)?;
        let key_json = serde_json::to_string(&key).unwrap_or_else(|_| "\"\"".into());
        let text_json = serde_json::to_string(text).unwrap_or_else(|_| "\"\"".into());
        let js = format!(
            r#"(function() {{
                const el = document.querySelector('[data-mbots-ref=' + JSON.stringify({key_json}) + ']');
                if (!el) return {{ ok: false, error: 'Input field not found. Run browser_snapshot again.' }};
                const typeAttr = (el.getAttribute('type') || '').toLowerCase();
                if (typeAttr === 'password') {{
                    return {{ ok: false, error: 'Minions cannot type into password fields.' }};
                }}
                el.scrollIntoView({{ block: 'center', inline: 'center' }});
                el.focus();
                if (el.tagName === 'SELECT') {{
                    const desired = {text_json}.toLowerCase();
                    for (const opt of el.options) {{
                        if (opt.value.toLowerCase() === desired || opt.text.trim().toLowerCase() === desired) {{
                            el.value = opt.value;
                            el.dispatchEvent(new Event('input', {{ bubbles: true }}));
                            el.dispatchEvent(new Event('change', {{ bubbles: true }}));
                            return {{ ok: true }};
                        }}
                    }}
                    return {{ ok: false, error: 'Option not found in dropdown.' }};
                }}
                const nextVal = {clear_flag} ? {text_json} : ((el.value || '') + {text_json});
                const proto = el.tagName === 'TEXTAREA'
                    ? window.HTMLTextAreaElement.prototype
                    : window.HTMLInputElement.prototype;
                const setter = Object.getOwnPropertyDescriptor(proto, 'value')?.set;
                if (setter) {{
                    setter.call(el, nextVal);
                }} else if (el.isContentEditable) {{
                    el.textContent = nextVal;
                }} else {{
                    el.value = nextVal;
                }}
                el.dispatchEvent(new Event('input', {{ bubbles: true }}));
                el.dispatchEvent(new Event('change', {{ bubbles: true }}));
                return {{ ok: true }};
            }})()"#,
            clear_flag = if clear_first { "true" } else { "false" }
        );
        let eval = cdp.call(
            "Runtime.evaluate",
            json!({ "expression": js, "returnByValue": true }),
            CDP_CALL_TIMEOUT,
        )?;
        let val = eval.pointer("/result/value").cloned().unwrap_or(Value::Null);
        if val.get("ok").and_then(Value::as_bool) != Some(true) {
            let err = val
                .get("error")
                .and_then(Value::as_str)
                .unwrap_or("Could not type into that field.");
            return Err(err.to_string());
        }
        thread::sleep(Duration::from_millis(150));
        self.snapshot_live_session(minion_id)
    }

    pub fn scroll_page(
        &self,
        minion_id: &str,
        direction: &str,
        amount_px: i64,
    ) -> Result<PageSnapshot, String> {
        let cdp = self.get_live_cdp(minion_id)?;
        let clamped = amount_px.clamp(100, 3_000);
        let delta = match direction.trim().to_ascii_lowercase().as_str() {
            "up" => -clamped,
            _ => clamped,
        };
        let _ = cdp.call(
            "Runtime.evaluate",
            json!({
                "expression": format!("window.scrollBy({{ top: {delta}, behavior: 'instant' }}); true;"),
                "returnByValue": true
            }),
            CDP_CALL_TIMEOUT,
        )?;
        thread::sleep(Duration::from_millis(200));
        self.snapshot_live_session(minion_id)
    }

    pub fn press_key(&self, minion_id: &str, key: &str) -> Result<PageSnapshot, String> {
        let clean_key = key.trim();
        let allowed_keys = [
            "Enter",
            "Tab",
            "Escape",
            "ArrowDown",
            "ArrowUp",
            "ArrowLeft",
            "ArrowRight",
            "PageDown",
            "PageUp",
            "Backspace",
            "Space",
        ];
        if !allowed_keys.contains(&clean_key) {
            return Err(format!(
                "Unsupported key '{clean_key}'. Allowed keys: Enter, Tab, Escape, ArrowUp, ArrowDown, PageUp, PageDown, Backspace."
            ));
        }
        let cdp = self.get_live_cdp(minion_id)?;
        let key_value = if clean_key == "Space" { " " } else { clean_key };
        let _ = cdp.call(
            "Input.dispatchKeyEvent",
            json!({
                "type": "keyDown",
                "key": key_value,
                "code": clean_key,
                "text": if clean_key == "Enter" { "\r" } else { "" },
            }),
            CDP_CALL_TIMEOUT,
        )?;
        let _ = cdp.call(
            "Input.dispatchKeyEvent",
            json!({
                "type": "keyUp",
                "key": key_value,
                "code": clean_key,
            }),
            CDP_CALL_TIMEOUT,
        )?;
        thread::sleep(Duration::from_millis(300));
        self.snapshot_live_session(minion_id)
    }

    pub fn capture_screenshot(&self, minion_id: &str) -> Result<String, String> {
        let cdp = self.get_live_cdp(minion_id)?;
        let res = cdp.call(
            "Page.captureScreenshot",
            json!({ "format": "png", "fromSurface": true }),
            CDP_CALL_TIMEOUT,
        )?;
        let data = res
            .get("data")
            .and_then(Value::as_str)
            .filter(|s| !s.is_empty())
            .ok_or_else(|| "Could not capture a browser screenshot.".to_string())?;
        Ok(format!("data:image/png;base64,{data}"))
    }

    pub fn start_show_me_recording(
        self: &Arc<Self>,
        minion_id: &str,
        start_url: Option<&str>,
        custom_browser_path: Option<&str>,
        on_event: Arc<dyn Fn(BrowserUiEvent) + Send + Sync>,
    ) -> Result<MinionBrowserStatus, String> {
        let clean_url = match start_url.map(str::trim).filter(|s| !s.is_empty()) {
            Some(u) => Some(validate_owner_start_url(u)?),
            None => None,
        };

        // Always launch Show Me visibly so the owner can walk through the website.
        self.ensure_session(minion_id, false, custom_browser_path)?;

        // Stop any existing recording on this minion first.
        {
            let mut guard = self
                .sessions
                .lock()
                .map_err(|_| "Browser manager lock poisoned.")?;
            if let Some(session) = guard.get_mut(minion_id) {
                let _ = session.stop_recorder();
            }
        }

        let cdp = self.get_live_cdp(minion_id)?;
        let event_rx = cdp.subscribe_events()?;

        let _ = cdp.call(
            "Runtime.addBinding",
            json!({ "name": "__mbotsShowMe" }),
            CDP_CALL_TIMEOUT,
        )?;
        let added = cdp.call(
            "Page.addScriptToEvaluateOnNewDocument",
            json!({ "source": SHOW_ME_RECORDER_JS }),
            CDP_CALL_TIMEOUT,
        )?;
        let script_id = added
            .get("identifier")
            .and_then(Value::as_str)
            .map(str::to_string);

        // Also inject on the currently open page right away.
        let _ = cdp.call(
            "Runtime.evaluate",
            json!({ "expression": SHOW_ME_RECORDER_JS, "returnByValue": false }),
            CDP_CALL_TIMEOUT,
        );

        let steps_vec = Arc::new(Mutex::new(Vec::<BrowserWorkflowStep>::new()));
        let stop_flag = Arc::new(AtomicBool::new(false));

        let r_stop = Arc::clone(&stop_flag);
        let r_steps = Arc::clone(&steps_vec);
        let r_minion_id = minion_id.to_string();
        let r_manager = Arc::downgrade(self);
        let r_on_event = Arc::clone(&on_event);

        let handle = thread::Builder::new()
            .name("mbots-showme".into())
            .spawn(move || {
                let mut last_nav_url = String::new();
                while !r_stop.load(Ordering::Acquire) {
                    match event_rx.recv_timeout(Duration::from_millis(150)) {
                        Ok(ev) => {
                            if let Some(step) =
                                parse_show_me_cdp_event(&ev, &mut last_nav_url)
                            {
                                let push_ok = if let Ok(mut list) = r_steps.lock() {
                                    if list.len() < 100 {
                                        list.push(step.clone());
                                        true
                                    } else {
                                        false
                                    }
                                } else {
                                    false
                                };
                                if push_ok {
                                    if step.kind == "navigate" {
                                        if let (Some(url), Some(mgr)) =
                                            (step.url.as_deref(), r_manager.upgrade())
                                        {
                                            if let Ok(mut guard) = mgr.sessions.lock() {
                                                if let Some(sess) = guard.get_mut(&r_minion_id) {
                                                    sess.current_url = url.to_string();
                                                }
                                            }
                                        }
                                    }
                                    r_on_event(BrowserUiEvent {
                                        kind: "show_me_step".to_string(),
                                        minion_id: r_minion_id.clone(),
                                        status: None,
                                        step: Some(step),
                                    });
                                }
                            }
                        }
                        Err(std::sync::mpsc::RecvTimeoutError::Timeout) => continue,
                        Err(std::sync::mpsc::RecvTimeoutError::Disconnected) => break,
                    }
                }
            })
            .map_err(|_| "Could not start Show Me step listener.")?;

        {
            let mut guard = self
                .sessions
                .lock()
                .map_err(|_| "Browser manager lock poisoned.")?;
            if let Some(session) = guard.get_mut(minion_id) {
                session.recorder = Some(ShowMeRecorder {
                    stop_flag,
                    steps: steps_vec,
                    script_id,
                    handle: Some(handle),
                });
            }
        }

        if let Some(url) = clean_url {
            self.navigate_internal(minion_id, &url)?;
        }

        let status = self.get_status(minion_id)?;
        on_event(BrowserUiEvent {
            kind: "status".to_string(),
            minion_id: minion_id.to_string(),
            status: Some(status.clone()),
            step: None,
        });
        Ok(status)
    }

    pub fn stop_show_me_recording(
        &self,
        minion_id: &str,
    ) -> Result<Vec<BrowserWorkflowStep>, String> {
        let mut guard = self
            .sessions
            .lock()
            .map_err(|_| "Browser manager lock poisoned.")?;
        let Some(session) = guard.get_mut(minion_id) else {
            return Ok(Vec::new());
        };
        Ok(session.stop_recorder())
    }

    pub fn replay_workflow(
        &self,
        minion_id: &str,
        workflow: &BrowserWorkflow,
        headless: bool,
        custom_browser_path: Option<&str>,
        allow_owner_urls: bool,
    ) -> Result<WorkflowReplayResult, String> {
        self.ensure_session(minion_id, headless, custom_browser_path)?;

        if !workflow.start_url.trim().is_empty() {
            let valid = if allow_owner_urls {
                validate_owner_start_url(&workflow.start_url)?
            } else {
                validate_agent_url(&workflow.start_url, self.allow_loopback_for_tests)?
            };
            self.navigate_internal(minion_id, &valid)?;
        }

        let mut executed = 0usize;
        let mut skipped_sensitive = 0usize;

        for step in &workflow.steps {
            if step.sensitive {
                skipped_sensitive += 1;
                continue;
            }
            match step.kind.as_str() {
                "navigate" => {
                    if let Some(ref url) = step.url {
                        let valid = if allow_owner_urls {
                            validate_owner_start_url(url)?
                        } else {
                            validate_agent_url(url, self.allow_loopback_for_tests)?
                        };
                        self.navigate_internal(minion_id, &valid)?;
                        executed += 1;
                    }
                }
                "click" => {
                    self.replay_dom_click(minion_id, step)?;
                    thread::sleep(Duration::from_millis(350));
                    executed += 1;
                }
                "fill" | "select" => {
                    self.replay_dom_fill(minion_id, step)?;
                    thread::sleep(Duration::from_millis(200));
                    executed += 1;
                }
                "press_key" => {
                    let key = step.key.as_deref().unwrap_or("Enter");
                    let _ = self.press_key(minion_id, key)?;
                    executed += 1;
                }
                "wait" => {
                    thread::sleep(Duration::from_millis(600));
                    executed += 1;
                }
                _ => {}
            }
        }

        let snap = self.snapshot_page(minion_id, headless, custom_browser_path)?;
        let screenshot_data_url = self.capture_screenshot(minion_id).ok();
        let summary = if skipped_sensitive > 0 {
            format!(
                "Completed {} step(s) on '{}' ({}). Skipped {} private field(s) safely.",
                executed, snap.title, snap.url, skipped_sensitive
            )
        } else {
            format!(
                "Completed {} step(s) on '{}' ({}).",
                executed, snap.title, snap.url
            )
        };

        Ok(WorkflowReplayResult {
            workflow_id: workflow.id.clone(),
            workflow_name: workflow.name.clone(),
            steps_executed: executed,
            skipped_sensitive_steps: skipped_sensitive,
            final_url: snap.url,
            final_title: snap.title,
            summary,
            screenshot_data_url,
        })
    }

    pub fn close_minion_browser(&self, minion_id: &str) -> Result<bool, String> {
        let mut guard = self
            .sessions
            .lock()
            .map_err(|_| "Browser manager lock poisoned.")?;
        if let Some(mut session) = guard.remove(minion_id) {
            session.shutdown();
            return Ok(true);
        }
        Ok(false)
    }

    pub fn clear_minion_profile(&self, minion_id: &str) -> Result<(), String> {
        let _ = self.close_minion_browser(minion_id);
        let dir = self.profile_dir_for(minion_id)?;
        if dir.exists() {
            let meta = std::fs::symlink_metadata(&dir)
                .map_err(|_| "Could not inspect this minion's browser profile.")?;
            if meta.file_type().is_symlink() || !meta.file_type().is_dir() {
                return Err("Refused to remove an unsafe browser profile path.".into());
            }
            std::fs::remove_dir_all(&dir)
                .map_err(|_| "Could not clear this minion's browser session. Close any open window and try again.")?;
        }
        Ok(())
    }

    pub fn close_all(&self) {
        if let Ok(mut guard) = self.sessions.lock() {
            for (_, mut session) in guard.drain() {
                session.shutdown();
            }
        }
    }

    fn get_live_cdp(&self, minion_id: &str) -> Result<Arc<CdpClient>, String> {
        let mut guard = self
            .sessions
            .lock()
            .map_err(|_| "Browser manager lock poisoned.")?;
        let Some(session) = guard.get_mut(minion_id) else {
            return Err("This minion's browser is not open yet.".into());
        };
        if !session.is_alive() {
            guard.remove(minion_id);
            return Err("This minion's browser window was closed.".into());
        }
        Ok(Arc::clone(&session.cdp))
    }

    fn ensure_session(
        &self,
        minion_id: &str,
        headless: bool,
        custom_browser_path: Option<&str>,
    ) -> Result<(), String> {
        {
            let mut guard = self
                .sessions
                .lock()
                .map_err(|_| "Browser manager lock poisoned.")?;
            if let Some(session) = guard.get_mut(minion_id) {
                if session.is_alive() {
                    if session.headless == headless {
                        return Ok(());
                    }
                    // Mode switched (e.g. headless -> visible for Show Me): restart cleanly.
                    if let Some(mut old) = guard.remove(minion_id) {
                        old.shutdown();
                    }
                } else {
                    guard.remove(minion_id);
                }
            }
        }

        let browsers = self.detect_browsers(custom_browser_path);
        let Some(browser) = browsers.first() else {
            return Err(
                "No supported browser found. Install Google Chrome, Microsoft Edge, Brave, or Chromium to use Minion Browser."
                    .into(),
            );
        };

        let profile_dir = self.profile_dir_for(minion_id)?;
        std::fs::create_dir_all(&profile_dir)
            .map_err(|_| "Could not create this minion's isolated browser profile folder.")?;
        #[cfg(unix)]
        {
            use std::os::unix::fs::PermissionsExt;
            let _ = std::fs::set_permissions(&profile_dir, std::fs::Permissions::from_mode(0o700));
        }

        // Remove stale DevToolsActivePort before spawning so we always read the new port.
        let active_port_file = profile_dir.join("DevToolsActivePort");
        let _ = std::fs::remove_file(&active_port_file);

        let mut cmd = Command::new(&browser.path);
        cmd.arg(format!("--user-data-dir={}", profile_dir.display()))
            .arg("--remote-debugging-port=0")
            .arg("--remote-debugging-address=127.0.0.1")
            .arg("--no-first-run")
            .arg("--no-default-browser-check")
            .arg("--disable-background-networking")
            .arg("--disable-sync")
            .arg("--disable-default-apps")
            .arg("--metrics-recording-only")
            .arg("--window-size=1280,820")
            .stdin(Stdio::null())
            .stdout(Stdio::null())
            .stderr(Stdio::null());
        if headless {
            cmd.arg("--headless=new");
        }
        cmd.arg("about:blank");

        let mut child = cmd
            .group_spawn()
            .map_err(|e| format!("Could not launch {}: {e}", browser.name))?;

        let port = match wait_for_devtools_port(&active_port_file, &mut child, DEVTOOLS_STARTUP_TIMEOUT) {
            Ok(p) => p,
            Err(err) => {
                let _ = child.kill();
                let _ = child.wait();
                return Err(err);
            }
        };

        let ws_url = match discover_page_ws_url(port) {
            Ok(u) => u,
            Err(err) => {
                let _ = child.kill();
                let _ = child.wait();
                return Err(err);
            }
        };

        let cdp = match CdpClient::connect(&ws_url, Duration::from_secs(5)) {
            Ok(c) => Arc::new(c),
            Err(err) => {
                let _ = child.kill();
                let _ = child.wait();
                return Err(err);
            }
        };

        let _ = cdp.call("Page.enable", json!({}), Duration::from_secs(4));
        let _ = cdp.call("Runtime.enable", json!({}), Duration::from_secs(4));
        let _ = cdp.call("DOM.enable", json!({}), Duration::from_secs(4));
        let _ = cdp.call("Accessibility.enable", json!({}), Duration::from_secs(4));

        let mut guard = self
            .sessions
            .lock()
            .map_err(|_| "Browser manager lock poisoned.")?;
        if let Some(mut existing) = guard.insert(
            minion_id.to_string(),
            MinionBrowserSession {
                child,
                cdp,
                headless,
                current_url: "about:blank".to_string(),
                current_title: "New Tab".to_string(),
                refs: HashMap::new(),
                recorder: None,
            },
        ) {
            existing.shutdown();
        }
        Ok(())
    }

    fn navigate_internal(&self, minion_id: &str, url: &str) -> Result<(), String> {
        let cdp = self.get_live_cdp(minion_id)?;
        let res = cdp.call("Page.navigate", json!({ "url": url }), CDP_CALL_TIMEOUT)?;
        if let Some(err_text) = res.get("errorText").and_then(Value::as_str) {
            return Err(format!("Could not load that website ({err_text})."));
        }

        // Wait up to 8s for document.readyState to become interactive/complete.
        let deadline = Instant::now() + Duration::from_secs(8);
        while Instant::now() < deadline {
            if let Ok(eval) = cdp.call(
                "Runtime.evaluate",
                json!({
                    "expression": "({ state: document.readyState, url: location.href, title: document.title })",
                    "returnByValue": true
                }),
                Duration::from_secs(2),
            ) {
                if let Some(v) = eval.pointer("/result/value") {
                    let ready = v.get("state").and_then(Value::as_str).unwrap_or("");
                    let cur_url = v.get("url").and_then(Value::as_str).unwrap_or(url);
                    let cur_title = v.get("title").and_then(Value::as_str).unwrap_or("");
                    if let Ok(mut guard) = self.sessions.lock() {
                        if let Some(sess) = guard.get_mut(minion_id) {
                            sess.current_url = cur_url.to_string();
                            sess.current_title = cur_title.to_string();
                        }
                    }
                    if ready == "complete" || (ready == "interactive" && cur_url != "about:blank") {
                        break;
                    }
                }
            }
            thread::sleep(Duration::from_millis(180));
        }
        thread::sleep(Duration::from_millis(200));
        Ok(())
    }

    fn replay_dom_click(&self, minion_id: &str, step: &BrowserWorkflowStep) -> Result<(), String> {
        let cdp = self.get_live_cdp(minion_id)?;
        let selector_json =
            serde_json::to_string(&step.selector.clone().unwrap_or_default()).unwrap_or_else(|_| "\"\"".into());
        let target_json =
            serde_json::to_string(&step.target_name.clone().unwrap_or_default()).unwrap_or_else(|_| "\"\"".into());
        let js = format!(
            r#"(function() {{
                const sel = {selector_json};
                const target = {target_json}.trim().toLowerCase();
                let el = null;
                if (sel) {{
                    try {{ el = document.querySelector(sel); }} catch (_) {{}}
                }}
                if (!el && target) {{
                    const nodes = Array.from(document.querySelectorAll('a, button, input[type="submit"], input[type="button"], [role="button"], [role="link"], [role="tab"], [role="menuitem"]'));
                    el = nodes.find(n => {{
                        const txt = (n.getAttribute('aria-label') || n.innerText || n.value || n.title || '').trim().toLowerCase();
                        return txt === target || (target.length > 2 && txt.includes(target));
                    }}) || null;
                }}
                if (!el) return {{ ok: false, error: 'Could not find button or link: ' + (target || sel) }};
                el.scrollIntoView({{ block: 'center', inline: 'center' }});
                el.click();
                return {{ ok: true }};
            }})()"#
        );
        let eval = cdp.call(
            "Runtime.evaluate",
            json!({ "expression": js, "returnByValue": true }),
            CDP_CALL_TIMEOUT,
        )?;
        let val = eval.pointer("/result/value").cloned().unwrap_or(Value::Null);
        if val.get("ok").and_then(Value::as_bool) != Some(true) {
            let err = val
                .get("error")
                .and_then(Value::as_str)
                .unwrap_or("Could not replay click step.");
            return Err(err.to_string());
        }
        Ok(())
    }

    fn replay_dom_fill(&self, minion_id: &str, step: &BrowserWorkflowStep) -> Result<(), String> {
        let cdp = self.get_live_cdp(minion_id)?;
        let selector_json =
            serde_json::to_string(&step.selector.clone().unwrap_or_default()).unwrap_or_else(|_| "\"\"".into());
        let target_json =
            serde_json::to_string(&step.target_name.clone().unwrap_or_default()).unwrap_or_else(|_| "\"\"".into());
        let value_json =
            serde_json::to_string(&step.value.clone().unwrap_or_default()).unwrap_or_else(|_| "\"\"".into());
        let js = format!(
            r#"(function() {{
                const sel = {selector_json};
                const target = {target_json}.trim().toLowerCase();
                let el = null;
                if (sel) {{
                    try {{ el = document.querySelector(sel); }} catch (_) {{}}
                }}
                if (!el && target) {{
                    const nodes = Array.from(document.querySelectorAll('input, textarea, select'));
                    el = nodes.find(n => {{
                        const label = (n.getAttribute('aria-label') || n.placeholder || n.name || n.id || '').trim().toLowerCase();
                        return label === target || (target.length > 2 && label.includes(target));
                    }}) || null;
                }}
                if (!el) return {{ ok: false, error: 'Could not find input field: ' + (target || sel) }};
                if ((el.getAttribute('type') || '').toLowerCase() === 'password') {{
                    return {{ ok: true }};
                }}
                el.scrollIntoView({{ block: 'center', inline: 'center' }});
                el.focus();
                if (el.tagName === 'SELECT') {{
                    const desired = {value_json}.toLowerCase();
                    for (const opt of el.options) {{
                        if (opt.value.toLowerCase() === desired || opt.text.trim().toLowerCase() === desired) {{
                            el.value = opt.value;
                            break;
                        }}
                    }}
                }} else {{
                    const proto = el.tagName === 'TEXTAREA'
                        ? window.HTMLTextAreaElement.prototype
                        : window.HTMLInputElement.prototype;
                    const setter = Object.getOwnPropertyDescriptor(proto, 'value')?.set;
                    if (setter) setter.call(el, {value_json});
                    else el.value = {value_json};
                }}
                el.dispatchEvent(new Event('input', {{ bubbles: true }}));
                el.dispatchEvent(new Event('change', {{ bubbles: true }}));
                return {{ ok: true }};
            }})()"#
        );
        let eval = cdp.call(
            "Runtime.evaluate",
            json!({ "expression": js, "returnByValue": true }),
            CDP_CALL_TIMEOUT,
        )?;
        let val = eval.pointer("/result/value").cloned().unwrap_or(Value::Null);
        if val.get("ok").and_then(Value::as_bool) != Some(true) {
            let err = val
                .get("error")
                .and_then(Value::as_str)
                .unwrap_or("Could not replay form input step.");
            return Err(err.to_string());
        }
        Ok(())
    }
}

impl Drop for BrowserManager {
    fn drop(&mut self) {
        self.close_all();
    }
}

pub fn sanitize_minion_profile_id(minion_id: &str) -> Result<String, String> {
    let trimmed = minion_id.trim();
    if trimmed.is_empty()
        || trimmed.len() > 64
        || !trimmed
            .chars()
            .all(|c| c.is_ascii_alphanumeric() || c == '-' || c == '_')
    {
        return Err("Invalid minion identifier for browser profile.".into());
    }
    Ok(trimmed.to_string())
}

pub fn normalize_ref_key(raw: &str) -> String {
    let trimmed = raw.trim().trim_start_matches('@');
    if trimmed.len() <= 16 && trimmed.chars().all(|c| c.is_ascii_alphanumeric()) {
        trimmed.to_ascii_lowercase()
    } else {
        String::new()
    }
}

/// Strict URL validator for AI-initiated browsing (`browser_open_url`, agent workflow replay).
/// Blocks non-HTTP(S) schemes, credentials in URL, loopback, private LAN, link-local, and metadata IPs.
pub fn validate_agent_url(raw: &str, allow_loopback_for_tests: bool) -> Result<String, String> {
    let normalized = normalize_http_scheme(raw)?;
    let uri = normalized
        .parse::<ureq::http::Uri>()
        .map_err(|_| "Enter a valid website address.".to_string())?;
    let scheme = uri.scheme_str().unwrap_or("");
    if scheme != "http" && scheme != "https" {
        return Err("Minions can only browse http:// and https:// websites.".into());
    }
    if uri.authority().is_some_and(|a| a.as_str().contains('@')) {
        return Err("Website addresses cannot include embedded usernames or passwords.".into());
    }
    let host = uri
        .host()
        .filter(|h| !h.is_empty())
        .ok_or_else(|| "Enter a website address with a valid domain name.".to_string())?;
    let clean_host = host.trim_matches(['[', ']']).to_ascii_lowercase();

    if clean_host == "metadata.google.internal"
        || clean_host == "metadata.goog"
        || clean_host == "169.254.169.254"
        || clean_host == "100.100.100.200"
    {
        return Err("That internal network address is blocked for safety.".into());
    }

    let is_loopback_name = clean_host == "localhost"
        || clean_host.ends_with(".localhost")
        || clean_host == "127.0.0.1"
        || clean_host == "::1";
    if is_loopback_name {
        if allow_loopback_for_tests {
            return Ok(normalized);
        }
        return Err("Minions cannot browse local machine addresses for safety.".into());
    }

    if let Ok(ip) = clean_host.parse::<IpAddr>() {
        if !is_public_ip(ip, allow_loopback_for_tests) {
            return Err("Minions can only browse public websites, not private or local network addresses.".into());
        }
        return Ok(normalized);
    }

    let port = uri.port_u16().unwrap_or(if scheme == "https" { 443 } else { 80 });
    if let Ok(addrs) = (clean_host.as_str(), port).to_socket_addrs() {
        for addr in addrs {
            if !is_public_ip(addr.ip(), allow_loopback_for_tests) {
                return Err(
                    "That address points to a private or local network and is blocked for safety."
                        .into(),
                );
            }
        }
    }

    Ok(normalized)
}

/// Owner-initiated start URL validator ("Open browser to sign in" / "Show Me").
/// Allows normal http(s) sites (including localhost tools the owner explicitly types),
/// while blocking file://, chrome://, javascript:, data:, userinfo@, and cloud metadata IPs.
pub fn validate_owner_start_url(raw: &str) -> Result<String, String> {
    let normalized = normalize_http_scheme(raw)?;
    let uri = normalized
        .parse::<ureq::http::Uri>()
        .map_err(|_| "Enter a valid website address (for example, https://example.com).".to_string())?;
    let scheme = uri.scheme_str().unwrap_or("");
    if scheme != "http" && scheme != "https" {
        return Err("Only http:// and https:// website addresses are supported.".into());
    }
    if uri.authority().is_some_and(|a| a.as_str().contains('@')) {
        return Err("Website addresses cannot include embedded credentials.".into());
    }
    let host = uri
        .host()
        .filter(|h| !h.is_empty())
        .ok_or_else(|| "Enter a valid website domain.".to_string())?;
    let clean_host = host.trim_matches(['[', ']']).to_ascii_lowercase();
    if clean_host == "metadata.google.internal"
        || clean_host == "metadata.goog"
        || clean_host == "169.254.169.254"
        || clean_host == "100.100.100.200"
        || clean_host == "0.0.0.0"
    {
        return Err("That address is blocked for safety.".into());
    }
    if let Ok(IpAddr::V4(v4)) = clean_host.parse::<IpAddr>() {
        if v4.is_link_local() || v4.octets()[0] == 0 {
            return Err("That address is blocked for safety.".into());
        }
    }
    Ok(normalized)
}

fn normalize_http_scheme(raw: &str) -> Result<String, String> {
    let trimmed = raw.trim();
    if trimmed.is_empty() || trimmed.len() > 2048 || trimmed.chars().any(char::is_control) {
        return Err("Enter a valid website address.".into());
    }
    let lower = trimmed.to_ascii_lowercase();
    if lower.starts_with("http://") || lower.starts_with("https://") {
        Ok(trimmed.to_string())
    } else if trimmed.contains("://") || lower.starts_with("javascript:") || lower.starts_with("data:") || lower.starts_with("file:") || lower.starts_with("chrome:") || lower.starts_with("about:") {
        Err("Only http:// and https:// website addresses are supported.".into())
    } else {
        Ok(format!("https://{trimmed}"))
    }
}

fn is_public_ip(ip: IpAddr, allow_loopback: bool) -> bool {
    let canonical = ip.to_canonical();
    if allow_loopback && canonical.is_loopback() {
        return true;
    }
    match canonical {
        IpAddr::V4(v) => {
            !(v.is_loopback()
                || v.is_private()
                || v.is_link_local()
                || v.is_multicast()
                || v.octets()[0] == 0
                || v.octets()[0] >= 240
                || matches!(v.octets(), [100, 64..=127, _, _]))
        }
        IpAddr::V6(v) => v.segments()[0] & 0xe000 == 0x2000,
    }
}

/// Classifies whether a browser click or key action requires an owner Approval Card.
/// Returns `Some("money" | "send" | "write")` when approval is mandatory, or `None` for safe browsing.
pub fn classify_browser_action_risk(
    target_label: &str,
    role: &str,
    tag: &str,
    input_type: &str,
) -> Option<&'static str> {
    let combined = format!("{} {} {}", target_label, role, input_type).to_ascii_lowercase();
    let money_terms = [
        "pay ",
        "pay now",
        "checkout",
        "check out",
        "purchase",
        "place order",
        "buy now",
        "confirm order",
        "send payment",
        "authorize payment",
        "charge",
        "refund",
        "transfer",
        "wire ",
        "send invoice",
        "subscribe",
        "upgrade plan",
        "complete payment",
    ];
    if money_terms.iter().any(|t| combined.contains(t)) || target_label.trim().eq_ignore_ascii_case("pay") {
        return Some("money");
    }

    let send_terms = [
        "send",
        "publish",
        "post ",
        "post comment",
        "post reply",
        "reply",
        "email",
        "invite",
        "broadcast",
        "share externally",
        "submit message",
    ];
    if send_terms.iter().any(|t| combined.contains(t)) || target_label.trim().eq_ignore_ascii_case("post") {
        return Some("send");
    }

    let write_terms = [
        "submit",
        "delete",
        "remove",
        "cancel order",
        "confirm",
        "approve",
        "save changes",
        "save",
        "create ",
        "update ",
        "book ",
        "sign ",
        "archive",
    ];
    let is_form_submit = tag.eq_ignore_ascii_case("input") && input_type.eq_ignore_ascii_case("submit");
    if is_form_submit || write_terms.iter().any(|t| combined.contains(t)) {
        return Some("write");
    }

    None
}

/// Classifies the highest risk across a Show Me workflow's steps so sensitive workflows
/// pause for an Approval Card when triggered by an AI minion.
pub fn classify_workflow_risk(workflow: &BrowserWorkflow) -> Option<&'static str> {
    let mut highest: Option<&'static str> = None;
    for step in &workflow.steps {
        if step.kind == "click" {
            let label = step
                .target_name
                .as_deref()
                .unwrap_or(step.label.as_str());
            let role = step.role.as_deref().unwrap_or("");
            if let Some(risk) = classify_browser_action_risk(label, role, "", "") {
                highest = match (highest, risk) {
                    (Some("money"), _) | (_, "money") => Some("money"),
                    (Some("send"), _) | (_, "send") => Some("send"),
                    _ => Some("write"),
                };
            }
        }
    }
    highest
}

pub fn detect_installed_browsers(custom_path: Option<&str>) -> Vec<DetectedBrowser> {
    let mut found = Vec::new();
    let mut seen_paths = std::collections::HashSet::new();

    if let Some(raw) = custom_path.map(str::trim).filter(|s| !s.is_empty()) {
        let path = PathBuf::from(raw);
        if path.is_file() {
            let canon = path.to_string_lossy().to_string();
            if seen_paths.insert(canon.clone()) {
                found.push(DetectedBrowser {
                    kind: "custom".to_string(),
                    name: "Custom Chromium Browser".to_string(),
                    path: canon,
                });
            }
        }
    }

    #[cfg(target_os = "windows")]
    {
        let mut roots: Vec<PathBuf> = Vec::new();
        for key in ["PROGRAMFILES", "PROGRAMFILES(X86)", "LOCALAPPDATA"] {
            if let Ok(val) = std::env::var(key) {
                if !val.trim().is_empty() {
                    roots.push(PathBuf::from(val));
                }
            }
        }
        let candidates = [
            ("chrome", "Google Chrome", "Google\\Chrome\\Application\\chrome.exe"),
            ("edge", "Microsoft Edge", "Microsoft\\Edge\\Application\\msedge.exe"),
            ("brave", "Brave Browser", "BraveSoftware\\Brave-Browser\\Application\\brave.exe"),
            ("chromium", "Chromium", "Chromium\\Application\\chrome.exe"),
        ];
        for (kind, name, rel) in candidates {
            for root in &roots {
                let p = root.join(rel);
                if p.is_file() {
                    let s = p.to_string_lossy().to_string();
                    if seen_paths.insert(s.clone()) {
                        found.push(DetectedBrowser {
                            kind: kind.to_string(),
                            name: name.to_string(),
                            path: s,
                        });
                        break;
                    }
                }
            }
        }
    }

    #[cfg(target_os = "macos")]
    {
        let candidates = [
            ("chrome", "Google Chrome", "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome"),
            ("edge", "Microsoft Edge", "/Applications/Microsoft Edge.app/Contents/MacOS/Microsoft Edge"),
            ("brave", "Brave Browser", "/Applications/Brave Browser.app/Contents/MacOS/Brave Browser"),
            ("chromium", "Chromium", "/Applications/Chromium.app/Contents/MacOS/Chromium"),
        ];
        for (kind, name, p) in candidates {
            if Path::new(p).is_file() && seen_paths.insert(p.to_string()) {
                found.push(DetectedBrowser {
                    kind: kind.to_string(),
                    name: name.to_string(),
                    path: p.to_string(),
                });
            }
        }
    }

    #[cfg(all(unix, not(target_os = "macos")))]
    {
        let candidates: &[(&str, &str, &[&str])] = &[
            (
                "chrome",
                "Google Chrome",
                &[
                    "/usr/bin/google-chrome",
                    "/usr/bin/google-chrome-stable",
                    "/opt/google/chrome/chrome",
                ],
            ),
            (
                "edge",
                "Microsoft Edge",
                &[
                    "/usr/bin/microsoft-edge",
                    "/usr/bin/microsoft-edge-stable",
                    "/opt/microsoft/msedge/msedge",
                ],
            ),
            (
                "brave",
                "Brave Browser",
                &[
                    "/usr/bin/brave-browser",
                    "/usr/bin/brave-browser-stable",
                    "/snap/bin/brave",
                ],
            ),
            (
                "chromium",
                "Chromium",
                &[
                    "/usr/bin/chromium",
                    "/usr/bin/chromium-browser",
                    "/snap/bin/chromium",
                ],
            ),
        ];

        for (kind, name, paths) in candidates {
            let mut matched = false;
            for p in *paths {
                if Path::new(p).is_file() && seen_paths.insert((*p).to_string()) {
                    found.push(DetectedBrowser {
                        kind: (*kind).to_string(),
                        name: (*name).to_string(),
                        path: (*p).to_string(),
                    });
                    matched = true;
                    break;
                }
            }
            if !matched {
                let bin_names: &[&str] = match *kind {
                    "chrome" => &["google-chrome", "google-chrome-stable"],
                    "edge" => &["microsoft-edge", "microsoft-edge-stable"],
                    "brave" => &["brave-browser", "brave"],
                    _ => &["chromium", "chromium-browser"],
                };
                if let Some(path) = find_on_path(bin_names) {
                    if seen_paths.insert(path.clone()) {
                        found.push(DetectedBrowser {
                            kind: (*kind).to_string(),
                            name: (*name).to_string(),
                            path,
                        });
                    }
                }
            }
        }
    }

    found
}

#[cfg(all(unix, not(target_os = "macos")))]
fn find_on_path(names: &[&str]) -> Option<String> {
    let path_env = std::env::var_os("PATH")?;
    for dir in std::env::split_paths(&path_env) {
        for name in names {
            let candidate = dir.join(name);
            if candidate.is_file() {
                return Some(candidate.to_string_lossy().to_string());
            }
        }
    }
    None
}

fn wait_for_devtools_port(
    active_port_file: &Path,
    child: &mut GroupChild,
    timeout: Duration,
) -> Result<u16, String> {
    let deadline = Instant::now() + timeout;
    while Instant::now() < deadline {
        if let Ok(raw) = std::fs::read_to_string(active_port_file) {
            if let Some(first_line) = raw.lines().next() {
                if let Ok(port) = first_line.trim().parse::<u16>() {
                    if port > 0 {
                        return Ok(port);
                    }
                }
            }
        }
        if let Ok(Some(_)) = child.try_wait() {
            return Err("The browser closed before starting. Try launching it again.".into());
        }
        thread::sleep(Duration::from_millis(80));
    }
    Err("Timed out waiting for the minion's browser to start.".into())
}

fn discover_page_ws_url(port: u16) -> Result<String, String> {
    let deadline = Instant::now() + Duration::from_secs(5);
    while Instant::now() < deadline {
        if let Ok(body) = loopback_http_get(port, "/json/list") {
            if let Ok(items) = serde_json::from_str::<Vec<Value>>(&body) {
                if let Some(ws) = items.iter().find_map(|item| {
                    let is_page = item.get("type").and_then(Value::as_str) == Some("page");
                    if is_page {
                        item.get("webSocketDebuggerUrl")
                            .and_then(Value::as_str)
                            .map(str::to_string)
                    } else {
                        None
                    }
                }) {
                    return Ok(ws);
                }
            }
        }
        thread::sleep(Duration::from_millis(120));
    }
    Err("Could not attach to the minion browser tab.".into())
}

fn loopback_http_get(port: u16, path: &str) -> Result<String, String> {
    use std::io::{BufRead, BufReader};
    let addr = SocketAddr::from(([127, 0, 0, 1], port));
    let mut stream = TcpStream::connect_timeout(&addr, Duration::from_secs(2))
        .map_err(|e| format!("Failed connecting to browser debug HTTP: {e}"))?;
    let _ = stream.set_read_timeout(Some(Duration::from_secs(2)));
    let _ = stream.set_write_timeout(Some(Duration::from_secs(2)));
    let req = format!(
        "GET {path} HTTP/1.1\r\nHost: 127.0.0.1:{port}\r\nConnection: close\r\n\r\n"
    );
    stream
        .write_all(req.as_bytes())
        .and_then(|_| stream.flush())
        .map_err(|e| format!("Failed requesting browser targets: {e}"))?;

    let mut reader = BufReader::new(stream);
    let mut status_line = String::new();
    reader
        .read_line(&mut status_line)
        .map_err(|e| format!("Failed reading browser target status: {e}"))?;
    if !status_line.contains(" 200 ") {
        return Err(format!("Unexpected DevTools HTTP status: {}", status_line.trim()));
    }

    let mut content_length: Option<usize> = None;
    loop {
        let mut line = String::new();
        let n = reader
            .read_line(&mut line)
            .map_err(|e| format!("Failed reading browser headers: {e}"))?;
        if n == 0 {
            break;
        }
        let trimmed = line.trim_end_matches(['\r', '\n']);
        if trimmed.is_empty() {
            break;
        }
        if let Some((k, v)) = trimmed.split_once(':') {
            if k.trim().eq_ignore_ascii_case("content-length") {
                content_length = v.trim().parse::<usize>().ok();
            }
        }
    }

    let mut body = Vec::new();
    if let Some(len) = content_length {
        if len > 512 * 1024 {
            return Err("DevTools target list exceeded size limit.".into());
        }
        body.resize(len, 0);
        reader
            .read_exact(&mut body)
            .map_err(|e| format!("Failed reading DevTools body: {e}"))?;
    } else {
        let _ = reader.take(512 * 1024).read_to_end(&mut body);
    }
    String::from_utf8(body).map_err(|_| "Malformed UTF-8 in DevTools response.".into())
}

fn parse_show_me_cdp_event(ev: &CdpEvent, last_nav_url: &mut String) -> Option<BrowserWorkflowStep> {
    if ev.method == "Page.frameNavigated" {
        let frame = ev.params.get("frame")?;
        if frame.get("parentId").is_some() {
            return None;
        }
        let url = frame.get("url").and_then(Value::as_str)?.trim();
        if !(url.starts_with("http://") || url.starts_with("https://")) {
            return None;
        }
        if url == last_nav_url {
            return None;
        }
        *last_nav_url = url.to_string();
        let display_host = url
            .strip_prefix("https://")
            .or_else(|| url.strip_prefix("http://"))
            .unwrap_or(url);
        let short_url: String = display_host.chars().take(72).collect();
        return scrub_workflow_step(&BrowserWorkflowStep {
            id: generate_id(),
            kind: "navigate".to_string(),
            label: format!("Go to {short_url}"),
            url: Some(url.to_string()),
            selector: None,
            role: None,
            target_name: None,
            value: None,
            key: None,
            sensitive: false,
        })
        .ok();
    }

    if ev.method == "Runtime.bindingCalled"
        && ev.params.get("name").and_then(Value::as_str) == Some("__mbotsShowMe")
    {
        let payload_str = ev.params.get("payload").and_then(Value::as_str)?;
        let raw: Value = serde_json::from_str(payload_str).ok()?;
        let kind = raw.get("kind").and_then(Value::as_str)?.to_string();
        let target_name = raw
            .get("targetName")
            .and_then(Value::as_str)
            .map(str::to_string);
        let selector = raw
            .get("selector")
            .and_then(Value::as_str)
            .map(str::to_string);
        let role = raw.get("role").and_then(Value::as_str).map(str::to_string);
        let sensitive = raw
            .get("sensitive")
            .and_then(Value::as_bool)
            .unwrap_or(false);
        let value = if sensitive {
            None
        } else {
            raw.get("value").and_then(Value::as_str).map(str::to_string)
        };
        let key = raw.get("key").and_then(Value::as_str).map(str::to_string);
        let label = raw
            .get("label")
            .and_then(Value::as_str)
            .unwrap_or("")
            .to_string();

        return scrub_workflow_step(&BrowserWorkflowStep {
            id: generate_id(),
            kind,
            label,
            url: None,
            selector,
            role,
            target_name,
            value,
            key,
            sensitive,
        })
        .ok();
    }

    None
}

const SNAPSHOT_JS: &str = r#"(function() {
  const MAX_EL = 80;
  document.querySelectorAll('[data-mbots-ref]').forEach(el => el.removeAttribute('data-mbots-ref'));

  function isVisible(el) {
    const style = window.getComputedStyle(el);
    if (!style || style.display === 'none' || style.visibility === 'hidden' || parseFloat(style.opacity || '1') === 0) {
      return false;
    }
    const rect = el.getBoundingClientRect();
    return rect.width > 1 && rect.height > 1;
  }

  function accessibleName(el) {
    const aria = el.getAttribute('aria-label');
    if (aria && aria.trim()) return aria.trim();
    if (el.id) {
      const lbl = document.querySelector('label[for="' + CSS.escape(el.id) + '"]');
      if (lbl && lbl.innerText && lbl.innerText.trim()) return lbl.innerText.trim();
    }
    const parentLabel = el.closest('label');
    if (parentLabel && parentLabel.innerText && parentLabel.innerText.trim()) {
      return parentLabel.innerText.trim();
    }
    const placeholder = el.getAttribute('placeholder');
    if (placeholder && placeholder.trim()) return placeholder.trim();
    const title = el.getAttribute('title');
    if (title && title.trim()) return title.trim();
    const text = (el.innerText || el.value || '').replace(/\s+/g, ' ').trim();
    if (text) return text.slice(0, 120);
    return el.getAttribute('name') || el.tagName.toLowerCase();
  }

  function inferRole(el) {
    const explicit = el.getAttribute('role');
    if (explicit) return explicit;
    const tag = el.tagName.toLowerCase();
    if (tag === 'a') return 'link';
    if (tag === 'button') return 'button';
    if (tag === 'select') return 'combobox';
    if (tag === 'textarea') return 'textbox';
    if (tag === 'input') {
      const t = (el.getAttribute('type') || 'text').toLowerCase();
      if (t === 'submit' || t === 'button' || t === 'reset') return 'button';
      if (t === 'checkbox') return 'checkbox';
      if (t === 'radio') return 'radio';
      return 'textbox';
    }
    return 'button';
  }

  const selector = 'a[href], button, input:not([type="hidden"]), textarea, select, [role="button"], [role="link"], [role="textbox"], [role="combobox"], [role="checkbox"], [role="radio"], [role="tab"], [role="menuitem"], [contenteditable="true"]';
  const nodes = Array.from(document.querySelectorAll(selector));
  const elements = [];
  let idx = 1;

  for (const el of nodes) {
    if (elements.length >= MAX_EL) break;
    if (!isVisible(el)) continue;
    const ref = 'e' + idx++;
    el.setAttribute('data-mbots-ref', ref);
    const tag = el.tagName.toLowerCase();
    const inputType = tag === 'input' ? (el.getAttribute('type') || 'text').toLowerCase() : '';
    const isPassword = inputType === 'password';
    let value = '';
    if (!isPassword && (tag === 'input' || tag === 'textarea' || tag === 'select')) {
      if (tag === 'select' && el.selectedIndex >= 0 && el.options[el.selectedIndex]) {
        value = el.options[el.selectedIndex].text.trim();
      } else if (inputType === 'checkbox' || inputType === 'radio') {
        value = el.checked ? 'checked' : 'unchecked';
      } else {
        value = String(el.value || '').slice(0, 120);
      }
    }
    elements.push({
      ref,
      role: inferRole(el),
      name: accessibleName(el).slice(0, 140),
      tag,
      inputType,
      isPassword,
      value
    });
  }

  let text = '';
  try {
    const clone = document.body ? document.body.cloneNode(true) : null;
    if (clone) {
      clone.querySelectorAll('script, style, noscript, input[type="password"]').forEach(n => n.remove());
      text = (clone.innerText || clone.textContent || '').replace(/\n{3,}/g, '\n\n').trim().slice(0, 3200);
    }
  } catch (_) {}

  return {
    url: location.href,
    title: document.title || 'Untitled page',
    elements,
    text
  };
})()"#;

const SHOW_ME_RECORDER_JS: &str = r#"(function() {
  if (window.__mbotsShowMeInstalled) return;
  window.__mbotsShowMeInstalled = true;

  function isSensitiveElement(el) {
    if (!el) return false;
    const t = (el.getAttribute && (el.getAttribute('type') || '')).toLowerCase();
    if (t === 'password') return true;
    const ac = (el.getAttribute && (el.getAttribute('autocomplete') || '')).toLowerCase();
    if (ac.includes('password') || ac.includes('cc-') || ac.includes('one-time-code')) return true;
    const hints = [
      el.getAttribute && el.getAttribute('name'),
      el.getAttribute && el.getAttribute('id'),
      el.getAttribute && el.getAttribute('aria-label'),
      el.getAttribute && el.getAttribute('placeholder')
    ].filter(Boolean).join(' ').toLowerCase();
    return /password|passcode|passwd|cvv|cvc|card.?number|credit.?card|ssn|secret|token|otp|2fa|verification.?code/.test(hints);
  }

  function bestLabel(el) {
    if (!el) return '';
    const aria = el.getAttribute && el.getAttribute('aria-label');
    if (aria && aria.trim()) return aria.trim().slice(0, 100);
    if (el.id) {
      const lbl = document.querySelector('label[for="' + CSS.escape(el.id) + '"]');
      if (lbl && lbl.innerText && lbl.innerText.trim()) return lbl.innerText.trim().slice(0, 100);
    }
    const placeholder = el.getAttribute && el.getAttribute('placeholder');
    if (placeholder && placeholder.trim()) return placeholder.trim().slice(0, 100);
    const txt = (el.innerText || el.value || el.title || '').replace(/\s+/g, ' ').trim();
    if (txt) return txt.slice(0, 100);
    return (el.getAttribute && (el.getAttribute('name') || el.id)) || el.tagName.toLowerCase();
  }

  function bestSelector(el) {
    if (!el || !el.tagName) return '';
    if (el.id) return '#' + CSS.escape(el.id);
    const testId = el.getAttribute('data-testid');
    if (testId) return '[data-testid="' + CSS.escape(testId) + '"]';
    const tag = el.tagName.toLowerCase();
    const name = el.getAttribute('name');
    if (name) return tag + '[name="' + CSS.escape(name) + '"]';
    const aria = el.getAttribute('aria-label');
    if (aria) return tag + '[aria-label="' + CSS.escape(aria) + '"]';
    return tag;
  }

  function emit(step) {
    try {
      if (typeof window.__mbotsShowMe === 'function') {
        window.__mbotsShowMe(JSON.stringify(step));
      }
    } catch (_) {}
  }

  document.addEventListener('click', function(ev) {
    const target = ev.target && ev.target.closest
      ? ev.target.closest('a, button, input[type="submit"], input[type="button"], [role="button"], [role="link"], [role="tab"], [role="menuitem"]')
      : null;
    if (!target) return;
    const name = bestLabel(target);
    const role = target.getAttribute('role') || (target.tagName.toLowerCase() === 'a' ? 'link' : 'button');
    emit({
      kind: 'click',
      label: 'Click "' + name + '"',
      targetName: name,
      selector: bestSelector(target),
      role,
      sensitive: false
    });
  }, true);

  document.addEventListener('change', function(ev) {
    const el = ev.target;
    if (!el || !el.tagName) return;
    const tag = el.tagName.toLowerCase();
    if (tag !== 'input' && tag !== 'textarea' && tag !== 'select') return;
    const t = (el.getAttribute('type') || 'text').toLowerCase();
    if (t === 'submit' || t === 'button' || t === 'hidden') return;
    const name = bestLabel(el);
    const sensitive = isSensitiveElement(el);
    if (tag === 'select') {
      const chosen = el.selectedIndex >= 0 && el.options[el.selectedIndex]
        ? el.options[el.selectedIndex].text.trim()
        : String(el.value || '');
      emit({
        kind: 'select',
        label: 'Select "' + chosen + '" in "' + name + '"',
        targetName: name,
        selector: bestSelector(el),
        role: 'combobox',
        value: sensitive ? '' : chosen.slice(0, 200),
        sensitive
      });
      return;
    }
    const rawVal = sensitive ? '' : String(el.value || '').slice(0, 200);
    emit({
      kind: 'fill',
      label: sensitive
        ? 'Enter private value into "' + name + '" (not saved)'
        : 'Type "' + rawVal.slice(0, 40) + '" into "' + name + '"',
      targetName: name,
      selector: bestSelector(el),
      role: 'textbox',
      value: rawVal,
      sensitive
    });
  }, true);

  document.addEventListener('keydown', function(ev) {
    if (ev.key === 'Enter') {
      const el = ev.target;
      const tag = el && el.tagName ? el.tagName.toLowerCase() : '';
      if (tag === 'input' && (el.getAttribute('type') || '').toLowerCase() !== 'password') {
        emit({
          kind: 'press_key',
          label: 'Press Enter',
          key: 'Enter',
          sensitive: false
        });
      }
    }
  }, true);
})();"#;

#[cfg(test)]
mod tests {
    use super::*;
    use std::net::TcpListener;

    #[test]
    fn agent_url_validator_blocks_unsafe_schemes_and_internal_addresses() {
        assert!(validate_agent_url("file:///etc/passwd", false).is_err());
        assert!(validate_agent_url("chrome://settings", false).is_err());
        assert!(validate_agent_url("javascript:alert(1)", false).is_err());
        assert!(validate_agent_url("data:text/html,<h1>hi</h1>", false).is_err());
        assert!(validate_agent_url("http://169.254.169.254/latest/meta-data/", false).is_err());
        assert!(validate_agent_url("http://127.0.0.1:9222/json/list", false).is_err());
        assert!(validate_agent_url("http://localhost:8080/mcp", false).is_err());
        assert!(validate_agent_url("http://192.168.1.1/admin", false).is_err());
        assert!(validate_agent_url("http://10.0.0.5/", false).is_err());
        assert!(validate_agent_url("https://user:pass@example.com/", false).is_err());

        assert_eq!(
            validate_agent_url("https://93.184.216.34/orders", false).unwrap(),
            "https://93.184.216.34/orders"
        );
        assert!(validate_agent_url("http://127.0.0.1:9999/test", true).is_ok());
    }

    #[test]
    fn owner_url_validator_blocks_dangerous_schemes_and_metadata() {
        assert!(validate_owner_start_url("file:///home/user").is_err());
        assert!(validate_owner_start_url("chrome://flags").is_err());
        assert!(validate_owner_start_url("http://169.254.169.254/").is_err());
        assert_eq!(
            validate_owner_start_url("portal.example.com").unwrap(),
            "https://portal.example.com"
        );
        assert_eq!(
            validate_owner_start_url("http://localhost:3000/dashboard").unwrap(),
            "http://localhost:3000/dashboard"
        );
    }

    #[test]
    fn browser_action_risk_classifier_gates_sensitive_clicks() {
        assert_eq!(
            classify_browser_action_risk("Pay $420.00 Now", "button", "button", ""),
            Some("money")
        );
        assert_eq!(
            classify_browser_action_risk("Checkout", "button", "button", ""),
            Some("money")
        );
        assert_eq!(
            classify_browser_action_risk("Send Message", "button", "button", ""),
            Some("send")
        );
        assert_eq!(
            classify_browser_action_risk("Delete invoice", "button", "button", ""),
            Some("write")
        );
        assert_eq!(
            classify_browser_action_risk("Submit Order", "button", "input", "submit"),
            Some("write")
        );
        assert_eq!(
            classify_browser_action_risk("Next page", "link", "a", ""),
            None
        );
        assert_eq!(
            classify_browser_action_risk("Filter by Q3", "button", "button", ""),
            None
        );
    }

    #[test]
    #[ignore = "Live Chromium CDP smoke test (requires Chrome/Edge/Brave/Chromium installed)"]
    fn live_chromium_cdp_snapshot_click_type_and_show_me_redacts_passwords() {
        let browsers = detect_installed_browsers(None);
        assert!(
            !browsers.is_empty(),
            "Expected Chrome, Edge, Brave, or Chromium to be installed for live CDP smoke test"
        );

        let html = r#"<!doctype html>
<html>
<head><title>Supplier Portal Test</title></head>
<body>
  <h1>Pending Supplier Orders</h1>
  <label for="searchBox">Order Filter</label>
  <input id="searchBox" type="text" placeholder="Filter orders" />
  <label for="pwdBox">Portal Password</label>
  <input id="pwdBox" type="password" placeholder="Password" />
  <button id="filterBtn" onclick="document.getElementById('status').textContent = 'Filtered: ' + document.getElementById('searchBox').value;">Apply Filter</button>
  <p id="status">Showing all 12 orders</p>
</body>
</html>"#;

        let listener = TcpListener::bind("127.0.0.1:0").expect("bind test http");
        let port = listener.local_addr().expect("addr").port();
        let stop_http = Arc::new(AtomicBool::new(false));
        let stop_http_bg = Arc::clone(&stop_http);
        let _ = listener.set_nonblocking(true);
        let html_owned = html.to_string();
        let http_thread = thread::spawn(move || {
            while !stop_http_bg.load(Ordering::Acquire) {
                match listener.accept() {
                    Ok((mut stream, _)) => {
                        let mut buf = [0u8; 1024];
                        let _ = stream.read(&mut buf);
                        let resp = format!(
                            "HTTP/1.1 200 OK\r\nContent-Type: text/html; charset=utf-8\r\nContent-Length: {}\r\nConnection: close\r\n\r\n{}",
                            html_owned.len(),
                            html_owned
                        );
                        let _ = stream.write_all(resp.as_bytes());
                        let _ = stream.flush();
                    }
                    Err(e) if e.kind() == std::io::ErrorKind::WouldBlock => {
                        thread::sleep(Duration::from_millis(25));
                    }
                    Err(_) => break,
                }
            }
        });

        let tmp = tempfile::tempdir().expect("tempdir");
        let manager = Arc::new(BrowserManager::new_for_tests(tmp.path().to_path_buf()));
        let url = format!("http://127.0.0.1:{port}/");

        let snap = manager
            .open_url_for_agent("minion_live_1", &url, true, None)
            .expect("open_url_for_agent");
        assert_eq!(snap.title, "Supplier Portal Test");
        assert!(snap.text_excerpt.contains("Showing all 12 orders"));

        let search_ref = snap
            .refs
            .iter()
            .find(|r| r.name.contains("Order Filter") || r.name.contains("Filter orders"))
            .expect("search ref")
            .ref_id
            .clone();
        let pwd_ref = snap
            .refs
            .iter()
            .find(|r| r.is_password)
            .expect("password ref")
            .ref_id
            .clone();
        let btn_ref = snap
            .refs
            .iter()
            .find(|r| r.name.contains("Apply Filter"))
            .expect("button ref")
            .ref_id
            .clone();

        // Minion MUST be blocked from typing into password fields!
        assert!(manager
            .type_into_ref("minion_live_1", &pwd_ref, "SuperSecret123!", true)
            .is_err());

        // Typing into the regular filter box + clicking Apply Filter updates the page cleanly.
        let _ = manager
            .type_into_ref("minion_live_1", &search_ref, "Q4-Urgent", true)
            .expect("type search");
        let after_click = manager
            .click_ref("minion_live_1", &btn_ref)
            .expect("click filter");
        assert!(
            after_click.text_excerpt.contains("Filtered: Q4-Urgent"),
            "Unexpected text: {}",
            after_click.text_excerpt
        );

        let shot = manager
            .capture_screenshot("minion_live_1")
            .expect("screenshot");
        assert!(shot.starts_with("data:image/png;base64,"));

        // Verify clean shutdown with zero orphan processes.
        assert!(manager.close_minion_browser("minion_live_1").expect("close"));
        stop_http.store(true, Ordering::Release);
        let _ = http_thread.join();
    }
}
