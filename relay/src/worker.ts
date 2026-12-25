/**
 * Cloudflare Worker + Durable Object Entrypoint (`MbotsRelayRoom`) for Zero-Knowledge E2EE Relay.
 *
 * Deploy with: `cd relay && npx wrangler deploy`
 * Each `hostDeviceId` maps 1:1 to an isolated Durable Object room that forwards ONLY opaque
 * encrypted frames and never sees pairing codes, device tokens, or plaintext RPC payloads.
 */

import {
  isValidHostId,
  RELAY_PROTOCOL_VERSION,
  RelayRoom,
  type RelayFrameFromHost,
} from './roomCore.js';

export interface WorkerEnv {
  MBOTS_RELAY_ROOM: DurableObjectNamespaceLike;
  MBOTS_RELAY_ACCESS_TOKEN?: string;
  MBOTS_RELAY_WAKE_WEBHOOK_URL?: string;
}

export interface DurableObjectNamespaceLike {
  idFromName(name: string): unknown;
  get(id: unknown): { fetch(request: Request): Promise<Response> };
}

interface CfWebSocketPair {
  0: WebSocket & { accept(): void };
  1: WebSocket & { accept(): void };
}

declare const WebSocketPair: { new (): CfWebSocketPair };

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: {
      'content-type': 'application/json; charset=utf-8',
      'cache-control': 'no-store',
    },
  });
}

export class MbotsRelayRoom {
  private room: RelayRoom | null = null;
  private readonly env: WorkerEnv;

  constructor(_state: unknown, env: WorkerEnv) {
    this.env = env;
  }

  private ensureRoom(hostId: string): RelayRoom {
    if (!this.room) {
      this.room = new RelayRoom(hostId, {
        accessToken: this.env.MBOTS_RELAY_ACCESS_TOKEN ?? null,
        wakeWebhookUrl: this.env.MBOTS_RELAY_WAKE_WEBHOOK_URL ?? null,
      });
    }
    return this.room;
  }

  async fetch(request: Request): Promise<Response> {
    const url = new URL(request.url);
    const hostId =
      request.headers.get('x-mbots-host-id')?.trim() ||
      url.searchParams.get('host')?.trim() ||
      '';
    if (!isValidHostId(hostId)) {
      return jsonResponse({ ok: false, code: 'invalid_host', error: 'Invalid hostDeviceId.' }, 400);
    }
    const room = this.ensureRoom(hostId);

    if (url.pathname === '/health') {
      return jsonResponse({
        ok: true,
        service: 'mbots-e2ee-relay',
        protocol: RELAY_PROTOCOL_VERSION,
        zeroKnowledge: true,
        hostDeviceId: hostId,
        hostOnline: room.isHostOnline(),
        activePhones: room.activePhoneCount(),
        wakeHookEnabled: Boolean(this.env.MBOTS_RELAY_WAKE_WEBHOOK_URL?.trim()),
      });
    }

    if (url.pathname === '/ws/mobile') {
      if (request.headers.get('upgrade')?.toLowerCase() !== 'websocket') {
        return jsonResponse({ ok: false, error: 'Expected WebSocket upgrade.' }, 426);
      }
      if (!room.isHostOnline()) {
        return jsonResponse(
          { ok: false, code: 'host_offline', error: 'Desktop host is offline on relay.' },
          503,
        );
      }
      const pair = new WebSocketPair();
      const client = pair[0];
      const server = pair[1];
      server.accept();

      const attach = room.attachPhone({
        sendText(text: string) {
          server.send(text);
        },
        sendBinary(bytes: Uint8Array) {
          server.send(bytes);
        },
        close(code?: number, reason?: string) {
          try {
            server.close(code ?? 1000, reason ?? '');
          } catch {
            // Ignore
          }
        },
      });
      if (!attach.ok) {
        server.close(attach.code, attach.reason);
        return jsonResponse({ ok: false, error: attach.reason }, 429);
      }
      const { connId } = attach;
      server.addEventListener('message', (ev: MessageEvent) => {
        if (typeof ev.data === 'string') {
          room.onPhoneText(connId, ev.data);
        } else if (ev.data instanceof ArrayBuffer) {
          room.onPhoneBinary(connId, new Uint8Array(ev.data));
        }
      });
      server.addEventListener('close', () => {
        room.onPhoneClose(connId, 1000, '');
      });
      return new Response(null, { status: 101, webSocket: client } as ResponseInit & {
        webSocket: WebSocket;
      });
    }

    const hostToken = request.headers.get('x-mbots-host-token')?.trim() ?? '';

    if (request.method === 'POST' && url.pathname === '/relay/host/pull') {
      try {
        const body = (await request.json().catch(() => ({}))) as { waitMs?: number };
        const frames = await room.pullFrames(hostToken, body.waitMs ?? 15_000);
        return jsonResponse({ ok: true, frames });
      } catch (err) {
        return jsonResponse(
          { ok: false, error: err instanceof Error ? err.message : 'Host pull denied.' },
          403,
        );
      }
    }

    if (request.method === 'POST' && url.pathname === '/relay/host/push') {
      try {
        const body = (await request.json()) as { frames?: RelayFrameFromHost[] };
        const res = room.pushFromHost(hostToken, Array.isArray(body.frames) ? body.frames : []);
        return jsonResponse({ ok: true, ...res });
      } catch (err) {
        return jsonResponse(
          { ok: false, error: err instanceof Error ? err.message : 'Host push denied.' },
          403,
        );
      }
    }

    if (request.method === 'POST' && url.pathname === '/relay/host/close') {
      try {
        room.closeHost(hostToken);
        return jsonResponse({ ok: true });
      } catch (err) {
        return jsonResponse(
          { ok: false, error: err instanceof Error ? err.message : 'Unauthorized close.' },
          403,
        );
      }
    }

    if (request.method === 'POST' && url.pathname === '/relay/wake') {
      const webhookUrl = this.env.MBOTS_RELAY_WAKE_WEBHOOK_URL?.trim();
      if (!webhookUrl) {
        return jsonResponse(
          { ok: false, code: 'wake_disabled', error: 'Wake-ping hook is disabled by default.' },
          501,
        );
      }
      if (!room.verifyHost(hostToken)) {
        return jsonResponse({ ok: false, code: 'unauthorized', error: 'Unauthorized host.' }, 403);
      }
      const up = await fetch(webhookUrl, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ hostDeviceId: hostId, wakeHint: 'sync', ts: Date.now() }),
      });
      return up.ok
        ? jsonResponse({ ok: true })
        : jsonResponse({ ok: false, code: 'wake_upstream_error' }, 502);
    }

    return jsonResponse({ ok: false, code: 'not_found' }, 404);
  }
}

export default {
  async fetch(request: Request, env: WorkerEnv): Promise<Response> {
    const url = new URL(request.url);
    if (request.method === 'GET' && url.pathname === '/health' && !url.searchParams.get('host')) {
      return jsonResponse({
        ok: true,
        service: 'mbots-e2ee-relay',
        protocol: RELAY_PROTOCOL_VERSION,
        zeroKnowledge: true,
        wakeHookEnabled: Boolean(env.MBOTS_RELAY_WAKE_WEBHOOK_URL?.trim()),
      });
    }

    const requiredToken = env.MBOTS_RELAY_ACCESS_TOKEN?.trim();
    if (requiredToken && url.pathname.startsWith('/relay/')) {
      const auth = (request.headers.get('authorization') ?? '').trim();
      const supplied = auth.toLowerCase().startsWith('bearer ') ? auth.slice(7).trim() : auth;
      if (supplied !== requiredToken) {
        return jsonResponse({ ok: false, code: 'unauthorized' }, 401);
      }
    }

    const hostId =
      request.headers.get('x-mbots-host-id')?.trim() ||
      url.searchParams.get('host')?.trim() ||
      '';
    if (!isValidHostId(hostId)) {
      return jsonResponse({ ok: false, code: 'invalid_host', error: 'Missing hostDeviceId.' }, 400);
    }
    const stub = env.MBOTS_RELAY_ROOM.get(env.MBOTS_RELAY_ROOM.idFromName(hostId));
    return stub.fetch(request);
  },
};
