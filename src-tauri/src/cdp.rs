use crate::secrets::fill_os_random;
use serde_json::{json, Value};
use std::collections::HashMap;
use std::io::{BufRead, BufReader, Read, Write};
use std::net::{Shutdown, SocketAddr, TcpStream};
use std::sync::atomic::{AtomicBool, AtomicU64, Ordering};
use std::sync::{mpsc, Arc, Mutex};
use std::thread::{self, JoinHandle};
use std::time::{Duration, Instant};

const WS_GUID: &str = "258EAFA5-E914-47DA-95CA-C5AB0DC85B11";
const MAX_HANDSHAKE_HEADER_BYTES: usize = 16 * 1024;
const MAX_WS_MESSAGE_BYTES: usize = 16 * 1024 * 1024;
const EVENT_CHANNEL_CAPACITY: usize = 256;

#[derive(Debug, Clone)]
pub struct CdpEvent {
    pub method: String,
    pub params: Value,
}

struct ParsedWsTarget {
    addr: SocketAddr,
    host_header: String,
    path: String,
}

fn parse_loopback_ws_url(raw: &str) -> Result<ParsedWsTarget, String> {
    if raw.len() > 4096 || !raw.bytes().all(|b| b.is_ascii_graphic()) || raw.contains(['#', '\\']) {
        return Err("Invalid browser connection address.".into());
    }
    let trimmed = raw;
    let rest = trimmed
        .strip_prefix("ws://")
        .ok_or_else(|| "CDP WebSocket URL must use ws:// on loopback.".to_string())?;
    let (authority, path) = match rest.find('/') {
        Some(idx) => (&rest[..idx], &rest[idx..]),
        None => (rest, "/"),
    };
    if authority.is_empty()
        || authority.contains('@')
        || path.chars().any(|c| c.is_control() || c.is_whitespace())
    {
        return Err("Invalid CDP WebSocket address.".to_string());
    }

    let (host, port_str) = if let Some(after_bracket) = authority.strip_prefix('[') {
        let (h, tail) = after_bracket
            .split_once("]:")
            .ok_or_else(|| "CDP WebSocket URL requires an explicit loopback port.".to_string())?;
        (h, tail)
    } else {
        authority
            .rsplit_once(':')
            .ok_or_else(|| "CDP WebSocket URL requires an explicit loopback port.".to_string())?
    };

    if authority.starts_with('[') != (host == "::1")
        || !port_str.bytes().all(|b| b.is_ascii_digit())
    {
        return Err("Invalid browser connection address.".into());
    }
    let port: u16 = port_str
        .parse()
        .ok()
        .filter(|&p| p > 0)
        .ok_or_else(|| "Invalid CDP WebSocket port.".to_string())?;

    let addr: SocketAddr = match host {
        "127.0.0.1" | "localhost" => SocketAddr::from(([127, 0, 0, 1], port)),
        "::1" => SocketAddr::from(([0, 0, 0, 0, 0, 0, 0, 1], port)),
        _ => return Err("Refused to connect CDP WebSocket to a non-loopback address.".to_string()),
    };

    let host_header = if host == "::1" {
        format!("[::1]:{port}")
    } else {
        format!("127.0.0.1:{port}")
    };

    Ok(ParsedWsTarget {
        addr,
        host_header,
        path: path.to_string(),
    })
}

// Consume only the upgrade headers. The first frames may already be in this reader.
fn verify_handshake(
    reader: &mut BufReader<TcpStream>,
    accept: &str,
    timeout: Duration,
) -> Result<(), String> {
    const ERROR: &str = "The browser connection could not be verified.";
    let deadline = Instant::now() + timeout;
    let mut bytes = Vec::new();
    while !bytes.ends_with(b"\r\n\r\n") {
        if bytes.len() == MAX_HANDSHAKE_HEADER_BYTES {
            return Err(ERROR.into());
        }
        if reader.buffer().is_empty() {
            let left = deadline
                .checked_duration_since(Instant::now())
                .ok_or(ERROR)?;
            reader
                .get_ref()
                .set_read_timeout(Some(left))
                .map_err(|_| ERROR)?;
        }
        let chunk = reader.fill_buf().map_err(|_| ERROR)?;
        bytes.push(*chunk.first().ok_or(ERROR)?);
        reader.consume(1);
    }
    let mut lines = std::str::from_utf8(&bytes)
        .map_err(|_| ERROR)?
        .split("\r\n");
    if !lines
        .next()
        .is_some_and(|s| s.starts_with("HTTP/1.1 101 ") && !s.contains(['\r', '\n']))
    {
        return Err(ERROR.into());
    }
    let mut headers = HashMap::new();
    for line in lines.take_while(|l| !l.is_empty()) {
        let (k, v) = line.split_once(':').ok_or(ERROR)?;
        if k.is_empty()
            || !k.bytes().all(|b| b.is_ascii_alphanumeric() || b == b'-')
            || v.contains(['\r', '\n'])
            || headers.insert(k.to_ascii_lowercase(), v.trim()).is_some()
        {
            return Err(ERROR.into());
        }
    }
    if !headers
        .get("upgrade")
        .is_some_and(|v| v.eq_ignore_ascii_case("websocket"))
        || !headers.get("connection").is_some_and(|v| {
            v.split(',')
                .any(|t| t.trim().eq_ignore_ascii_case("upgrade"))
        })
        || headers.get("sec-websocket-accept") != Some(&accept)
        || headers.contains_key("sec-websocket-extensions")
        || headers.contains_key("sec-websocket-protocol")
    {
        return Err(ERROR.into());
    }
    Ok(())
}

type EventSubscribers = HashMap<u8, mpsc::SyncSender<CdpEvent>>;
const SUBSCRIBER_RECORDER: u8 = 0;
const SUBSCRIBER_REQUESTS: u8 = 1;
const SUBSCRIBER_SCREENCAST: u8 = 2;
type PendingRpcMap = HashMap<u64, mpsc::Sender<Result<Value, String>>>;

pub struct CdpClient {
    writer: Arc<Mutex<TcpStream>>,
    next_id: AtomicU64,
    pending: Arc<Mutex<PendingRpcMap>>,
    subscribers: Arc<Mutex<EventSubscribers>>,
    closed: Arc<AtomicBool>,
    reader_handle: Mutex<Option<JoinHandle<()>>>,
}

impl CdpClient {
    pub fn connect(ws_url: &str, timeout: Duration) -> Result<Self, String> {
        let target = parse_loopback_ws_url(ws_url)?;
        let stream = TcpStream::connect_timeout(&target.addr, timeout)
            .map_err(|e| format!("Could not connect to minion browser debug port: {e}"))?;
        let _ = stream.set_nodelay(true);
        stream
            .set_read_timeout(Some(timeout))
            .map_err(|_| "Could not configure browser connection timeout.")?;
        stream
            .set_write_timeout(Some(timeout))
            .map_err(|_| "Could not configure browser write timeout.")?;

        let mut key_bytes = [0u8; 16];
        fill_os_random(&mut key_bytes)?;
        let ws_key = base64_encode(&key_bytes);
        let expected_accept = compute_ws_accept(&ws_key);

        let handshake = format!(
            "GET {} HTTP/1.1\r\n\
             Host: {}\r\n\
             Upgrade: websocket\r\n\
             Connection: Upgrade\r\n\
             Sec-WebSocket-Key: {}\r\n\
             Sec-WebSocket-Version: 13\r\n\r\n",
            target.path, target.host_header, ws_key
        );

        let mut write_stream = stream
            .try_clone()
            .map_err(|_| "Could not clone browser socket.")?;
        write_stream
            .write_all(handshake.as_bytes())
            .and_then(|_| write_stream.flush())
            .map_err(|e| format!("Failed to send browser WebSocket handshake: {e}"))?;

        let mut reader = BufReader::new(stream);
        verify_handshake(&mut reader, &expected_accept, timeout)?;

        // Switch read socket to short poll timeout so shutdown exits cleanly.
        reader
            .get_ref()
            .set_read_timeout(Some(Duration::from_millis(150)))
            .map_err(|_| "Could not configure browser reader socket.")?;
        write_stream
            .set_write_timeout(Some(Duration::from_secs(5)))
            .map_err(|_| "Could not configure browser writer socket.")?;

        let writer = Arc::new(Mutex::new(write_stream));
        let pending: Arc<Mutex<PendingRpcMap>> = Arc::new(Mutex::new(HashMap::new()));
        let subscribers: Arc<Mutex<EventSubscribers>> = Arc::new(Mutex::new(HashMap::new()));
        let closed = Arc::new(AtomicBool::new(false));

        let r_writer = Arc::clone(&writer);
        let r_pending = Arc::clone(&pending);
        let r_subscribers = Arc::clone(&subscribers);
        let r_closed = Arc::clone(&closed);

        let handle = thread::Builder::new()
            .name("mbots-cdp-reader".into())
            .spawn(move || {
                run_reader_loop(reader, r_writer, r_pending, r_subscribers, r_closed);
            })
            .map_err(|_| "Could not start browser DevTools listener thread.".to_string())?;

        Ok(Self {
            writer,
            next_id: AtomicU64::new(1),
            pending,
            subscribers,
            closed,
            reader_handle: Mutex::new(Some(handle)),
        })
    }

    pub fn is_connected(&self) -> bool {
        !self.closed.load(Ordering::Acquire)
    }

    pub fn subscribe_events(&self, requests: bool) -> Result<mpsc::Receiver<CdpEvent>, String> {
        let (tx, rx) = mpsc::sync_channel(EVENT_CHANNEL_CAPACITY);
        let mut subs = self
            .subscribers
            .lock()
            .map_err(|_| "Browser event subscriber lock poisoned.")?;
        if !self.is_connected() {
            return Err("The browser window was closed.".into());
        }
        // Separate slots for recorder, request interceptor, and remote screencast.
        let slot = if requests {
            SUBSCRIBER_REQUESTS
        } else {
            SUBSCRIBER_RECORDER
        };
        subs.insert(slot, tx);
        Ok(rx)
    }

    pub fn subscribe_screencast(&self) -> Result<mpsc::Receiver<CdpEvent>, String> {
        let (tx, rx) = mpsc::sync_channel(16);
        let mut subs = self
            .subscribers
            .lock()
            .map_err(|_| "Browser event subscriber lock poisoned.")?;
        if !self.is_connected() {
            return Err("The browser window was closed.".into());
        }
        subs.insert(SUBSCRIBER_SCREENCAST, tx);
        Ok(rx)
    }

    pub fn unsubscribe_screencast(&self) {
        if let Ok(mut subs) = self.subscribers.lock() {
            subs.remove(&SUBSCRIBER_SCREENCAST);
        }
    }

    pub fn call(&self, method: &str, params: Value, timeout: Duration) -> Result<Value, String> {
        if !self.is_connected() {
            return Err("The minion browser window was closed.".to_string());
        }
        let deadline = Instant::now() + timeout;
        let id = self.next_id.fetch_add(1, Ordering::Relaxed);
        let (tx, rx) = mpsc::channel();
        {
            let mut guard = self
                .pending
                .lock()
                .map_err(|_| "Browser RPC lock poisoned.")?;
            guard.insert(id, tx);
        }

        let payload = json!({
            "id": id,
            "method": method,
            "params": params,
        });
        let encoded =
            serde_json::to_vec(&payload).map_err(|_| "Could not prepare browser action.")?;

        let write_result = {
            let mut stream = self
                .writer
                .lock()
                .map_err(|_| "Browser writer lock poisoned.")?;
            if !self.is_connected() || Instant::now() >= deadline {
                Err("Browser connection unavailable.".into())
            } else {
                write_masked_frame(&mut stream, 0x1, &encoded)
            }
        };
        if let Err(err) = write_result {
            if let Ok(mut guard) = self.pending.lock() {
                guard.remove(&id);
            }
            self.close();
            return Err(err);
        }

        loop {
            let now = Instant::now();
            if now >= deadline {
                if let Ok(mut guard) = self.pending.lock() {
                    guard.remove(&id);
                }
                return Err("The browser took too long to respond.".into());
            }
            let wait = (deadline - now).min(Duration::from_millis(150));
            match rx.recv_timeout(wait) {
                Ok(res) => return res,
                Err(mpsc::RecvTimeoutError::Timeout) => {
                    if !self.is_connected() {
                        if let Ok(mut guard) = self.pending.lock() {
                            guard.remove(&id);
                        }
                        return Err("The minion browser connection closed.".to_string());
                    }
                }
                Err(mpsc::RecvTimeoutError::Disconnected) => {
                    return Err("The minion browser connection closed.".to_string());
                }
            }
        }
    }

    pub fn close(&self) {
        let send_close = !self.closed.swap(true, Ordering::AcqRel);
        if let Ok(mut stream) = self.writer.lock() {
            if send_close {
                let _ = write_masked_frame(&mut stream, 0x8, &[]);
            }
            let _ = stream.shutdown(Shutdown::Both);
        }
        fail_all_pending(&self.pending, "The minion browser connection closed.");
        if let Ok(mut guard) = self.reader_handle.lock() {
            if let Some(handle) = guard.take() {
                let _ = handle.join();
            }
        }
    }
}

impl Drop for CdpClient {
    fn drop(&mut self) {
        self.close();
    }
}

fn fail_all_pending(pending: &Mutex<PendingRpcMap>, msg: &str) {
    if let Ok(mut guard) = pending.lock() {
        for (_, tx) in guard.drain() {
            let _ = tx.send(Err(msg.to_string()));
        }
    }
}

fn run_reader_loop(
    mut reader: BufReader<TcpStream>,
    writer: Arc<Mutex<TcpStream>>,
    pending: Arc<Mutex<PendingRpcMap>>,
    subscribers: Arc<Mutex<EventSubscribers>>,
    closed: Arc<AtomicBool>,
) {
    let mut fragmented = Vec::new();
    let mut fragment_started: Option<Instant> = None;
    let mut close_code = 1002u16;
    while !closed.load(Ordering::Acquire) {
        if fragment_started.is_some_and(|t| t.elapsed() > Duration::from_secs(15)) {
            break;
        }
        let Ok(frame) = read_ws_frame(&mut reader, &closed, false) else {
            break;
        };
        let Some((fin, opcode, payload)) = frame else {
            continue;
        };
        match opcode {
            0x8 => {
                if payload.len() == 1
                    || (payload.len() >= 2
                        && (!matches!(u16::from_be_bytes([payload[0],payload[1]]),1000..=1003|1007..=1014|3000..=4999)
                            || std::str::from_utf8(&payload[2..]).is_err()))
                {
                    break;
                }
                if !closed.swap(true, Ordering::AcqRel) {
                    if let Ok(mut stream) = writer.lock() {
                        let _ = write_masked_frame(&mut stream, 8, &payload);
                    }
                }
                break;
            }
            0x9 => {
                let Ok(mut stream) = writer.lock() else { break };
                if write_masked_frame(&mut stream, 0xA, &payload).is_err() {
                    break;
                }
                continue;
            }
            0xA => continue,
            0x1 if fragment_started.is_none() => {
                fragment_started = Some(Instant::now());
                fragmented = payload;
            }
            0 if fragment_started.is_some() => {
                if fragmented.len() + payload.len() > MAX_WS_MESSAGE_BYTES {
                    close_code = 1009;
                    break;
                }
                fragmented.extend_from_slice(&payload);
            }
            2 => {
                close_code = 1003;
                break;
            }
            _ => break,
        }
        if fin {
            if std::str::from_utf8(&fragmented).is_err() {
                close_code = 1007;
                break;
            }
            dispatch_cdp_text(&fragmented, &pending, &subscribers);
            fragment_started = None;
        }
    }

    if !closed.swap(true, Ordering::AcqRel) {
        if let Ok(mut stream) = writer.lock() {
            let _ = write_masked_frame(&mut stream, 8, &close_code.to_be_bytes());
        }
    }
    let _ = reader.get_ref().shutdown(Shutdown::Both);
    fail_all_pending(&pending, "The minion browser closed unexpectedly.");
    if let Ok(mut subs) = subscribers.lock() {
        subs.clear();
    }
}

fn dispatch_cdp_text(
    bytes: &[u8],
    pending: &Mutex<HashMap<u64, mpsc::Sender<Result<Value, String>>>>,
    subscribers: &Mutex<EventSubscribers>,
) {
    let Ok(val) = serde_json::from_slice::<Value>(bytes) else {
        return;
    };
    if let Some(id) = val.get("id").and_then(Value::as_u64) {
        let sender = pending.lock().ok().and_then(|mut map| map.remove(&id));
        if let Some(tx) = sender {
            if val.get("error").is_some() {
                let _ = tx.send(Err("The browser could not complete this action.".into()));
            } else {
                let result = val.get("result").cloned().unwrap_or_else(|| json!({}));
                let _ = tx.send(Ok(result));
            }
        }
        return;
    }

    if let Some(method) = val.get("method").and_then(Value::as_str) {
        let slot = if method == "Fetch.requestPaused" {
            SUBSCRIBER_REQUESTS
        } else if method == "Page.screencastFrame" {
            SUBSCRIBER_SCREENCAST
        } else if matches!(method, "Page.frameNavigated" | "Runtime.bindingCalled") {
            SUBSCRIBER_RECORDER
        } else {
            return;
        };
        // Do not queue request bodies, cookies, or authorization headers.
        let params = if slot == SUBSCRIBER_REQUESTS {
            json!({"requestId":val["params"]["requestId"],"url":val["params"]["request"]["url"],
                "document":val["params"]["resourceType"]=="Document"})
        } else {
            val["params"].clone()
        };
        let ev = CdpEvent {
            method: method.to_string(),
            params,
        };
        if let Ok(mut subs) = subscribers.lock() {
            if let Some(tx) = subs.get(&slot) {
                match tx.try_send(ev) {
                    Ok(()) => {}
                    Err(mpsc::TrySendError::Disconnected(_)) => {
                        subs.remove(&slot);
                    }
                    Err(mpsc::TrySendError::Full(_)) => {
                        // Drop overflow frame cleanly on screencast; evict stalled recorder/request listeners.
                        if slot != SUBSCRIBER_SCREENCAST {
                            subs.remove(&slot);
                        }
                    }
                }
            }
        }
    }
}

fn read_exact_interruptible<R: Read>(
    reader: &mut R,
    buf: &mut [u8],
    closed: &AtomicBool,
    allow_idle_before_first_byte: bool,
) -> Result<bool, String> {
    let deadline = Instant::now() + Duration::from_secs(5);
    let mut filled = 0usize;
    while filled < buf.len() {
        if Instant::now() >= deadline || closed.load(Ordering::Acquire) {
            return Err("closed".into());
        }
        match reader.read(&mut buf[filled..]) {
            Ok(0) => return Err("eof".into()),
            Ok(n) => filled += n,
            Err(e)
                if matches!(
                    e.kind(),
                    std::io::ErrorKind::TimedOut | std::io::ErrorKind::WouldBlock
                ) =>
            {
                if filled == 0 && allow_idle_before_first_byte {
                    return Ok(false);
                }
                continue;
            }
            Err(e) if e.kind() == std::io::ErrorKind::Interrupted => continue,
            Err(e) => return Err(format!("read error: {e}")),
        }
    }
    Ok(true)
}

fn read_ws_frame<R: Read>(
    reader: &mut R,
    closed: &AtomicBool,
    expect_mask: bool,
) -> Result<Option<(bool, u8, Vec<u8>)>, String> {
    let mut header = [0u8; 2];
    if !read_exact_interruptible(reader, &mut header, closed, true)? {
        return Ok(None);
    }

    let fin = (header[0] & 0x80) != 0;
    let opcode = header[0] & 0x0F;
    let masked = (header[1] & 0x80) != 0;
    let len_code = header[1] & 0x7F;

    let payload_len: usize = match len_code {
        0..=125 => len_code as usize,
        126 => {
            let mut ext = [0u8; 2];
            read_exact_interruptible(reader, &mut ext, closed, false)?;
            u16::from_be_bytes(ext) as usize
        }
        127 => {
            let mut ext = [0u8; 8];
            read_exact_interruptible(reader, &mut ext, closed, false)?;
            let raw = u64::from_be_bytes(ext);
            usize::try_from(raw).map_err(|_| "frame length overflow".to_string())?
        }
        _ => unreachable!(),
    };

    let is_control = (opcode & 0x08) != 0;
    if masked != expect_mask
        || header[0] & 0x70 != 0
        || (len_code == 126 && payload_len < 126)
        || (len_code == 127 && payload_len <= 65535)
        || (is_control && (!fin || payload_len > 125))
    {
        return Err("Invalid WebSocket frame".into());
    }
    if payload_len > MAX_WS_MESSAGE_BYTES {
        return Err("WebSocket message exceeded size limit".into());
    }

    let mask_key = if masked {
        let mut m = [0u8; 4];
        read_exact_interruptible(reader, &mut m, closed, false)?;
        Some(m)
    } else {
        None
    };

    let mut payload = vec![0u8; payload_len];
    if payload_len > 0 {
        read_exact_interruptible(reader, &mut payload, closed, false)?;
        if let Some(mask) = mask_key {
            for (i, b) in payload.iter_mut().enumerate() {
                *b ^= mask[i % 4];
            }
        }
    }

    Ok(Some((fin, opcode, payload)))
}

fn write_masked_frame(writer: &mut TcpStream, opcode: u8, payload: &[u8]) -> Result<(), String> {
    let mut mask = [0u8; 4];
    fill_os_random(&mut mask)?;

    let mut header = Vec::with_capacity(14);
    header.push(0x80 | (opcode & 0x0F));
    let len = payload.len();
    if len <= 125 {
        header.push(0x80 | (len as u8));
    } else if len <= 65535 {
        header.push(0x80 | 126);
        header.extend_from_slice(&(len as u16).to_be_bytes());
    } else {
        header.push(0x80 | 127);
        header.extend_from_slice(&(len as u64).to_be_bytes());
    }
    header.extend_from_slice(&mask);

    let mut masked_payload = Vec::with_capacity(len);
    for (i, &b) in payload.iter().enumerate() {
        masked_payload.push(b ^ mask[i % 4]);
    }

    let deadline = Instant::now() + Duration::from_secs(5);
    for mut bytes in [header.as_slice(), masked_payload.as_slice()] {
        while !bytes.is_empty() {
            let left = deadline
                .checked_duration_since(Instant::now())
                .ok_or("Browser write timed out.")?;
            writer
                .set_write_timeout(Some(left))
                .map_err(|_| "Could not set browser timeout.")?;
            let n = writer
                .write(bytes)
                .map_err(|_| "Browser connection closed.")?;
            if n == 0 {
                return Err("Browser connection closed.".into());
            }
            bytes = &bytes[n..];
        }
    }
    Ok(())
}

// Pure-Rust RFC 6455 Sec-WebSocket-Accept (SHA-1 + Base64) — zero external crates.
fn compute_ws_accept(ws_key: &str) -> String {
    let mut input = Vec::with_capacity(ws_key.len() + WS_GUID.len());
    input.extend_from_slice(ws_key.as_bytes());
    input.extend_from_slice(WS_GUID.as_bytes());
    base64_encode(&sha1(&input))
}

fn sha1(data: &[u8]) -> [u8; 20] {
    let mut h0: u32 = 0x67452301;
    let mut h1: u32 = 0xEFCDAB89;
    let mut h2: u32 = 0x98BADCFE;
    let mut h3: u32 = 0x10325476;
    let mut h4: u32 = 0xC3D2E1F0;

    let bit_len = (data.len() as u64).wrapping_mul(8);
    let mut msg = Vec::with_capacity(data.len() + 72);
    msg.extend_from_slice(data);
    msg.push(0x80);
    while (msg.len() % 64) != 56 {
        msg.push(0);
    }
    msg.extend_from_slice(&bit_len.to_be_bytes());

    let mut w = [0u32; 80];
    for chunk in msg.as_chunks::<64>().0 {
        for (i, word) in w.iter_mut().take(16).enumerate() {
            let off = i * 4;
            *word =
                u32::from_be_bytes([chunk[off], chunk[off + 1], chunk[off + 2], chunk[off + 3]]);
        }
        for i in 16..80 {
            w[i] = (w[i - 3] ^ w[i - 8] ^ w[i - 14] ^ w[i - 16]).rotate_left(1);
        }

        let (mut a, mut b, mut c, mut d, mut e) = (h0, h1, h2, h3, h4);
        for (i, &wi) in w.iter().enumerate() {
            let (f, k) = match i {
                0..=19 => ((b & c) | ((!b) & d), 0x5A827999u32),
                20..=39 => (b ^ c ^ d, 0x6ED9EBA1u32),
                40..=59 => ((b & c) | (b & d) | (c & d), 0x8F1BBCDCu32),
                _ => (b ^ c ^ d, 0xCA62C1D6u32),
            };
            let temp = a
                .rotate_left(5)
                .wrapping_add(f)
                .wrapping_add(e)
                .wrapping_add(k)
                .wrapping_add(wi);
            e = d;
            d = c;
            c = b.rotate_left(30);
            b = a;
            a = temp;
        }

        h0 = h0.wrapping_add(a);
        h1 = h1.wrapping_add(b);
        h2 = h2.wrapping_add(c);
        h3 = h3.wrapping_add(d);
        h4 = h4.wrapping_add(e);
    }

    let mut out = [0u8; 20];
    out[0..4].copy_from_slice(&h0.to_be_bytes());
    out[4..8].copy_from_slice(&h1.to_be_bytes());
    out[8..12].copy_from_slice(&h2.to_be_bytes());
    out[12..16].copy_from_slice(&h3.to_be_bytes());
    out[16..20].copy_from_slice(&h4.to_be_bytes());
    out
}

pub(crate) fn base64_encode(bytes: &[u8]) -> String {
    const TABLE: &[u8; 64] = b"ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/";
    let mut out = String::with_capacity(bytes.len().div_ceil(3) * 4);
    for chunk in bytes.chunks(3) {
        let b0 = chunk[0] as u32;
        let b1 = if chunk.len() > 1 { chunk[1] as u32 } else { 0 };
        let b2 = if chunk.len() > 2 { chunk[2] as u32 } else { 0 };
        let triple = (b0 << 16) | (b1 << 8) | b2;
        out.push(TABLE[((triple >> 18) & 0x3F) as usize] as char);
        out.push(TABLE[((triple >> 12) & 0x3F) as usize] as char);
        if chunk.len() > 1 {
            out.push(TABLE[((triple >> 6) & 0x3F) as usize] as char);
        } else {
            out.push('=');
        }
        if chunk.len() > 2 {
            out.push(TABLE[(triple & 0x3F) as usize] as char);
        } else {
            out.push('=');
        }
    }
    out
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::net::TcpListener;

    fn write_server_frame<W: Write>(writer: &mut W, fin: bool, opcode: u8, payload: &[u8]) {
        let first = (if fin { 0x80 } else { 0x00 }) | (opcode & 0x0F);
        let mut header = vec![first];
        if payload.len() <= 125 {
            header.push(payload.len() as u8);
        } else if payload.len() <= 65535 {
            header.push(126);
            header.extend_from_slice(&(payload.len() as u16).to_be_bytes());
        } else {
            header.push(127);
            header.extend_from_slice(&(payload.len() as u64).to_be_bytes());
        }
        writer.write_all(&header).expect("write header");
        writer.write_all(payload).expect("write payload");
        writer.flush().expect("flush");
    }

    #[test]
    fn rejects_invalid_upgrade_and_frame_boundaries() {
        for bad in [
            "HTTP/1.1 200 101 bad\r\nConnection: Upgrade",
            "HTTP/1.1 101 OK",
            "HTTP/1.1 101 OK\r\nConnection: close",
            "HTTP/1.1 101 OK\r\nConnection: Upgrade\r\nSec-WebSocket-Accept: key",
        ] {
            let listener = TcpListener::bind("127.0.0.1:0").unwrap();
            let mut peer = TcpStream::connect(listener.local_addr().unwrap()).unwrap();
            let mut reader = BufReader::new(listener.accept().unwrap().0);
            write!(
                peer,
                "{bad}\r\nUpgrade: websocket\r\nSec-WebSocket-Accept: key\r\n\r\n"
            )
            .unwrap();
            assert!(verify_handshake(&mut reader, "key", Duration::from_secs(1)).is_err());
        }
        let listener = TcpListener::bind("127.0.0.1:0").unwrap();
        let mut peer = TcpStream::connect(listener.local_addr().unwrap()).unwrap();
        let mut reader = BufReader::new(listener.accept().unwrap().0);
        peer.write_all(&vec![b'x'; MAX_HANDSHAKE_HEADER_BYTES + 1])
            .unwrap();
        assert!(verify_handshake(&mut reader, "key", Duration::from_secs(1)).is_err());
        for mut bytes in [
            &b"\x09\x00"[..],
            b"\xc1\x00",
            b"\x81\x80abcd",
            b"\x81\x7e\x00\x00",
        ] {
            assert!(read_ws_frame(&mut bytes, &AtomicBool::new(false), false).is_err());
        }
    }

    #[test]
    fn rfc6455_handshake_accept_matches_spec() {
        assert_eq!(
            compute_ws_accept("dGhlIHNhbXBsZSBub25jZQ=="),
            "s3pPLMBiTxaQ9kYGzzhZRbK+xOo="
        );
    }

    #[test]
    fn rejects_non_loopback_and_invalid_ws_urls() {
        assert!(parse_loopback_ws_url("ws://192.168.1.5:9222/devtools/page/1").is_err());
        assert!(parse_loopback_ws_url("ws://example.com:9222/devtools/page/1").is_err());
        assert!(parse_loopback_ws_url("wss://127.0.0.1:9222/devtools/page/1").is_err());
        assert!(parse_loopback_ws_url("ws://127.0.0.1:9222/bad\r\nHeader: x").is_err());
        assert!(parse_loopback_ws_url("ws://127.0.0.1:9222/devtools/page/abc").is_ok());
        assert!(parse_loopback_ws_url("ws://[::1]:9222/devtools/page/abc").is_ok());
    }

    #[test]
    fn cdp_client_roundtrip_handles_ping_fragmented_reply_and_events() {
        let listener = TcpListener::bind("127.0.0.1:0").expect("bind loopback");
        let port = listener.local_addr().expect("addr").port();

        let server = thread::spawn(move || {
            let (stream, _) = listener.accept().expect("accept");
            stream
                .set_read_timeout(Some(Duration::from_secs(3)))
                .unwrap();
            let mut writer = stream.try_clone().expect("clone");
            let mut reader = BufReader::new(stream);
            let mut ws_key = String::new();
            loop {
                let mut line = String::new();
                reader.read_line(&mut line).expect("read header");
                let trimmed = line.trim();
                if trimmed.is_empty() {
                    break;
                }
                if let Some((k, v)) = trimmed.split_once(':') {
                    if k.eq_ignore_ascii_case("sec-websocket-key") {
                        ws_key = v.trim().to_string();
                    }
                }
            }
            let accept = compute_ws_accept(&ws_key);
            let resp = format!(
                "HTTP/1.1 101 Switching Protocols\r\n\
                 Upgrade: websocket\r\n\
                 Connection: Upgrade\r\n\
                 Sec-WebSocket-Accept: {accept}\r\n\r\n"
            );
            writer
                .write_all(&[resp.as_bytes(), b"\x89\x02hi"].concat())
                .expect("handshake resp");
            writer.flush().expect("flush");

            // The reader and the caller may acquire the writer in either order.
            // Drain both frames so closing a socket with an unread pong cannot
            // reset the connection and discard the fragmented reply.
            let never_closed = AtomicBool::new(false);
            let mut request = None;
            let mut received_pong = false;
            for _ in 0..2 {
                let (fin, opcode, data) = read_ws_frame(&mut reader, &never_closed, true)
                    .expect("read masked frame")
                    .expect("expected a client frame");
                assert!(fin);
                match opcode {
                    0xA => {
                        assert_eq!(data, b"hi");
                        received_pong = true;
                    }
                    0x1 => {
                        request = Some(serde_json::from_slice::<Value>(&data).expect("parse req"))
                    }
                    _ => panic!("unexpected client frame"),
                }
            }
            assert!(received_pong);
            let req = request.expect("missing client request");
            let id = req["id"].as_u64().expect("id");
            assert_eq!(req["method"], "Runtime.evaluate");

            let ev_json = serde_json::to_vec(&json!({
                "method": "Runtime.bindingCalled",
                "params": { "name": "__mbotsShowMe", "payload": "{\"kind\":\"click\"}" }
            }))
            .expect("ev json");
            write_server_frame(&mut writer, true, 0x1, &ev_json);

            // Reply across two fragmented frames to exercise RFC 6455 continuation handling.
            let reply_str = serde_json::to_string(&json!({
                "id": id,
                "result": { "result": { "value": "hello from cdp" } }
            }))
            .expect("reply json");
            let split = reply_str.len() / 2;
            write_server_frame(&mut writer, false, 0x1, &reply_str.as_bytes()[..split]);
            write_server_frame(&mut writer, true, 0x0, &reply_str.as_bytes()[split..]);
            let normal_close = 1000u16.to_be_bytes();
            write_server_frame(&mut writer, true, 0x8, &normal_close);
            assert_eq!(
                read_ws_frame(&mut reader, &never_closed, true).unwrap(),
                Some((true, 0x8, normal_close.to_vec()))
            );
        });

        let client = CdpClient::connect(
            &format!("ws://127.0.0.1:{port}/devtools/page/test"),
            Duration::from_secs(3),
        )
        .expect("connect");
        let events = client.subscribe_events(false).expect("subscribe");

        let reply = client
            .call(
                "Runtime.evaluate",
                json!({ "expression": "1 + 1" }),
                Duration::from_secs(3),
            )
            .expect("cdp call");
        assert_eq!(reply["result"]["value"], "hello from cdp");

        let ev = events
            .recv_timeout(Duration::from_secs(2))
            .expect("receive event");
        assert_eq!(ev.method, "Runtime.bindingCalled");
        assert_eq!(ev.params["name"], "__mbotsShowMe");

        server.join().expect("server join");
        client.close();
        assert!(!client.is_connected());
    }
}
