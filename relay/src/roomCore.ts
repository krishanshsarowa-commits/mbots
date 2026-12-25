/**
 * Zero-Knowledge E2EE Relay Room Engine (`mbots-relay-v1`).
 *
 * Security invariants (Charter D-M2, D-M5):
 * - Forwards ONLY opaque frames between phone WebSockets and the paired desktop host room.
 * - NEVER receives, inspects, or logs pairing codes, device tokens, X25519 private keys,
 *   or decrypted RPC payloads.
 * - Host room claims are bound to an opaque host claim digest so third parties cannot hijack
 *   an active desktop's `hostDeviceId` room.
 * - Optional wake-ping hook is strictly OFF by default and only forwards `{ hostDeviceId, wakeHint }`.
 */

export const RELAY_PROTOCOL_VERSION = 'mbots-relay-v1';
export const MAX_RELAY_FRAME_BYTES = 2_621_440; // 2.5 MiB (covers 2 MiB encrypted frame + overhead)
export const MAX_CONNS_PER_ROOM = 8;
export const MAX_QUEUED_FRAMES = 256;
export const HOST_LEASE_TTL_MS = 90_000;

export type RelayFrameToHost =
  | { connId: string; kind: 'open'; remoteHint?: string }
  | { connId: string; kind: 'text'; text: string }
  | { connId: string; kind: 'binary'; payloadBase64: string }
  | { connId: string; kind: 'close'; code?: number; reason?: string };

export type RelayFrameFromHost =
  | { connId: string; kind: 'text'; text: string }
  | { connId: string; kind: 'binary'; payloadBase64: string }
  | { connId: string; kind: 'close'; code?: number; reason?: string };

export interface RelayPhoneSocket {
  sendText(text: string): void;
  sendBinary(bytes: Uint8Array): void;
  close(code?: number, reason?: string): void;
}

export interface RelayRoomOptions {
  maxConnsPerRoom?: number;
  maxFrameBytes?: number;
  hostLeaseTtlMs?: number;
  accessToken?: string | null;
  wakeWebhookUrl?: string | null;
  wakeFetch?: typeof fetch;
}

export function isValidHostId(raw: string | null | undefined): raw is string {
  if (!raw) return false;
  const s = raw.trim();
  return s.length >= 6 && s.length <= 128 && /^[A-Za-z0-9._:-]+$/.test(s);
}

export function base64ToBytes(b64: string): Uint8Array {
  if (typeof Buffer !== 'undefined') {
    return new Uint8Array(Buffer.from(b64, 'base64'));
  }
  const bin = atob(b64);
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i += 1) {
    out[i] = bin.charCodeAt(i);
  }
  return out;
}

export function bytesToBase64(bytes: Uint8Array): string {
  if (typeof Buffer !== 'undefined') {
    return Buffer.from(bytes).toString('base64');
  }
  let bin = '';
  for (let i = 0; i < bytes.length; i += 1) {
    bin += String.fromCharCode(bytes[i]!);
  }
  return btoa(bin);
}

export function constantTimeEqual(a: string, b: string): boolean {
  if (a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i += 1) {
    diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  }
  return diff === 0;
}

export class RelayRoom {
  readonly hostDeviceId: string;
  private readonly maxConns: number;
  private readonly maxFrameBytes: number;
  private readonly hostLeaseTtlMs: number;

  private hostToken: string | null = null;
  private hostLastSeenAt = 0;
  private connSeq = 0;
  private readonly conns = new Map<string, RelayPhoneSocket>();
  private readonly inbox: RelayFrameToHost[] = [];
  private waiter: ((frames: RelayFrameToHost[]) => void) | null = null;
  private waiterTimer: ReturnType<typeof setTimeout> | null = null;

  constructor(hostDeviceId: string, opts: RelayRoomOptions = {}) {
    this.hostDeviceId = hostDeviceId;
    this.maxConns = opts.maxConnsPerRoom ?? MAX_CONNS_PER_ROOM;
    this.maxFrameBytes = opts.maxFrameBytes ?? MAX_RELAY_FRAME_BYTES;
    this.hostLeaseTtlMs = opts.hostLeaseTtlMs ?? HOST_LEASE_TTL_MS;
  }

  isHostOnline(now = Date.now()): boolean {
    return this.hostToken !== null && now - this.hostLastSeenAt <= this.hostLeaseTtlMs;
  }

  activePhoneCount(): number {
    return this.conns.size;
  }

  /**
   * Authenticates or claims the room for the desktop host.
   * Rejects competing callers while an active host lease is alive.
   */
  claimHost(hostToken: string, now = Date.now()): { ok: true } | { ok: false; error: string } {
    const clean = hostToken.trim();
    if (clean.length < 16 || clean.length > 256) {
      return { ok: false, error: 'Invalid host claim token.' };
    }
    if (this.hostToken && this.isHostOnline(now) && !constantTimeEqual(this.hostToken, clean)) {
      return { ok: false, error: 'Room is already claimed by another active host.' };
    }
    this.hostToken = clean;
    this.hostLastSeenAt = now;
    return { ok: true };
  }

  verifyHost(hostToken: string, now = Date.now()): boolean {
    if (!this.hostToken || !this.isHostOnline(now)) return false;
    return constantTimeEqual(this.hostToken, hostToken.trim());
  }

  /**
   * Long-polls for opaque frames from phones. Resolves immediately if frames are queued,
   * or the instant a new frame arrives.
   */
  async pullFrames(hostToken: string, waitMs = 15_000): Promise<RelayFrameToHost[]> {
    const claim = this.claimHost(hostToken);
    if (!claim.ok) {
      throw new Error(claim.error);
    }
    if (this.inbox.length > 0) {
      return this.inbox.splice(0, this.inbox.length);
    }
    const clampedWait = Math.max(0, Math.min(25_000, Math.floor(waitMs)));
    if (clampedWait === 0) {
      return [];
    }

    // Cancel any superseded pull waiter cleanly so only one long-poll stands per room.
    if (this.waiter) {
      const prev = this.waiter;
      this.clearWaiter();
      prev([]);
    }

    return new Promise<RelayFrameToHost[]>((resolve) => {
      this.waiter = resolve;
      this.waiterTimer = setTimeout(() => {
        const cb = this.waiter;
        this.clearWaiter();
        if (cb) cb([]);
      }, clampedWait);
    });
  }

  /**
   * Delivers opaque frames from desktop host to target phone WebSockets.
   */
  pushFromHost(hostToken: string, frames: RelayFrameFromHost[]): { delivered: number } {
    const claim = this.claimHost(hostToken);
    if (!claim.ok) {
      throw new Error(claim.error);
    }
    let delivered = 0;
    for (const frame of frames) {
      const sock = this.conns.get(frame.connId);
      if (!sock) continue;
      if (frame.kind === 'text') {
        if (Buffer.byteLength(frame.text, 'utf8') > this.maxFrameBytes) {
          sock.close(1009, 'Frame exceeds relay limit');
          this.conns.delete(frame.connId);
          continue;
        }
        try {
          sock.sendText(frame.text);
          delivered += 1;
        } catch {
          this.conns.delete(frame.connId);
        }
      } else if (frame.kind === 'binary') {
        const bytes = base64ToBytes(frame.payloadBase64);
        if (bytes.byteLength > this.maxFrameBytes) {
          sock.close(1009, 'Frame exceeds relay limit');
          this.conns.delete(frame.connId);
          continue;
        }
        try {
          sock.sendBinary(bytes);
          delivered += 1;
        } catch {
          this.conns.delete(frame.connId);
        }
      } else if (frame.kind === 'close') {
        try {
          sock.close(frame.code ?? 1000, frame.reason ?? 'Closed by desktop host');
        } catch {
          // Ignore close error
        }
        this.conns.delete(frame.connId);
        delivered += 1;
      }
    }
    return { delivered };
  }

  /**
   * Desktop host intentionally disconnects (e.g., Phone Access turned OFF or Relay URL cleared).
   */
  closeHost(hostToken: string): void {
    if (this.hostToken && !constantTimeEqual(this.hostToken, hostToken.trim())) {
      throw new Error('Unauthorized host close.');
    }
    for (const [, sock] of this.conns) {
      try {
        sock.close(1001, 'Desktop host went offline');
      } catch {
        // Ignore
      }
    }
    this.conns.clear();
    this.inbox.length = 0;
    if (this.waiter) {
      const cb = this.waiter;
      this.clearWaiter();
      cb([]);
    }
    this.hostToken = null;
    this.hostLastSeenAt = 0;
  }

  /**
   * Attaches a newly upgraded phone WebSocket to this host room.
   */
  attachPhone(
    socket: RelayPhoneSocket,
    remoteHint = 'relay',
  ): { ok: true; connId: string } | { ok: false; code: number; reason: string } {
    if (!this.isHostOnline()) {
      return { ok: false, code: 4404, reason: 'Desktop host is currently offline on relay.' };
    }
    if (this.conns.size >= this.maxConns) {
      return { ok: false, code: 4429, reason: 'Too many active phone sessions on this host.' };
    }
    this.connSeq += 1;
    const connId = `rc-${Date.now().toString(36)}-${this.connSeq}`;
    this.conns.set(connId, socket);
    this.enqueueToHost({ connId, kind: 'open', remoteHint });
    return { ok: true, connId };
  }

  onPhoneText(connId: string, text: string): void {
    if (!this.conns.has(connId)) return;
    if (text.length * 4 > this.maxFrameBytes && new TextEncoder().encode(text).byteLength > this.maxFrameBytes) {
      const sock = this.conns.get(connId);
      sock?.close(1009, 'Frame exceeds relay limit');
      this.onPhoneClose(connId, 1009, 'Frame too large');
      return;
    }
    this.enqueueToHost({ connId, kind: 'text', text });
  }

  onPhoneBinary(connId: string, bytes: Uint8Array): void {
    if (!this.conns.has(connId)) return;
    if (bytes.byteLength > this.maxFrameBytes) {
      const sock = this.conns.get(connId);
      sock?.close(1009, 'Frame exceeds relay limit');
      this.onPhoneClose(connId, 1009, 'Frame too large');
      return;
    }
    this.enqueueToHost({ connId, kind: 'binary', payloadBase64: bytesToBase64(bytes) });
  }

  onPhoneClose(connId: string, code = 1000, reason = ''): void {
    if (!this.conns.delete(connId)) return;
    this.enqueueToHost({ connId, kind: 'close', code, reason });
  }

  private enqueueToHost(frame: RelayFrameToHost): void {
    if (this.waiter) {
      const cb = this.waiter;
      this.clearWaiter();
      cb([frame]);
      return;
    }
    if (this.inbox.length >= MAX_QUEUED_FRAMES) {
      this.inbox.shift();
    }
    this.inbox.push(frame);
  }

  private clearWaiter(): void {
    if (this.waiterTimer) {
      clearTimeout(this.waiterTimer);
      this.waiterTimer = null;
    }
    this.waiter = null;
  }
}

export class RelayHub {
  private readonly rooms = new Map<string, RelayRoom>();
  readonly options: RelayRoomOptions;

  constructor(options: RelayRoomOptions = {}) {
    this.options = options;
  }

  checkAccessToken(headerValue: string | null | undefined): boolean {
    const required = this.options.accessToken?.trim();
    if (!required) return true;
    const raw = (headerValue ?? '').trim();
    const token = raw.toLowerCase().startsWith('bearer ') ? raw.slice(7).trim() : raw;
    return constantTimeEqual(token, required);
  }

  getOrCreateRoom(hostDeviceId: string): RelayRoom {
    let room = this.rooms.get(hostDeviceId);
    if (!room) {
      room = new RelayRoom(hostDeviceId, this.options);
      this.rooms.set(hostDeviceId, room);
    }
    return room;
  }

  getRoom(hostDeviceId: string): RelayRoom | null {
    return this.rooms.get(hostDeviceId) ?? null;
  }

  healthSummary(): Record<string, unknown> {
    let onlineHosts = 0;
    let activePhones = 0;
    for (const room of this.rooms.values()) {
      if (room.isHostOnline()) onlineHosts += 1;
      activePhones += room.activePhoneCount();
    }
    return {
      ok: true,
      service: 'mbots-e2ee-relay',
      protocol: RELAY_PROTOCOL_VERSION,
      zeroKnowledge: true,
      wakeHookEnabled: Boolean(this.options.wakeWebhookUrl?.trim()),
      onlineHosts,
      activePhones,
    };
  }

  /**
   * Optional disabled-by-default wake-ping hook (Charter D-M5).
   * Forwards ONLY `{ hostDeviceId, wakeHint: "sync", ts }` — NEVER message text or secrets.
   */
  async dispatchWakePing(
    hostDeviceId: string,
    hostToken: string,
  ): Promise<{ ok: true } | { ok: false; status: number; code: string; error: string }> {
    const webhookUrl = this.options.wakeWebhookUrl?.trim();
    if (!webhookUrl) {
      return {
        ok: false,
        status: 501,
        code: 'wake_disabled',
        error: 'Wake-ping hook is disabled by default on this relay.',
      };
    }
    const room = this.rooms.get(hostDeviceId);
    if (!room || !room.verifyHost(hostToken)) {
      return {
        ok: false,
        status: 403,
        code: 'unauthorized',
        error: 'Host room is not claimed by this token.',
      };
    }
    const fetchImpl = this.options.wakeFetch ?? fetch;
    const res = await fetchImpl(webhookUrl, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        hostDeviceId,
        wakeHint: 'sync',
        ts: Date.now(),
      }),
    });
    if (!res.ok) {
      return {
        ok: false,
        status: 502,
        code: 'wake_upstream_error',
        error: `Wake webhook returned HTTP ${res.status}.`,
      };
    }
    return { ok: true };
  }
}
