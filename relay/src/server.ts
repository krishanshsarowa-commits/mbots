import http, { type IncomingMessage, type ServerResponse } from 'node:http';
import type { AddressInfo } from 'node:net';
import { WebSocketServer, type WebSocket } from 'ws';
import {
  isValidHostId,
  MAX_RELAY_FRAME_BYTES,
  RelayHub,
  type RelayFrameFromHost,
  type RelayRoomOptions,
} from './roomCore.js';

export interface StandaloneRelayHandle {
  port: number;
  baseUrl: string;
  wsUrlForHost: (hostDeviceId: string) => string;
  hub: RelayHub;
  observedPayloads: string[];
  close: () => Promise<void>;
}

function sendJson(res: ServerResponse, status: number, body: unknown): void {
  const payload = JSON.stringify(body);
  res.writeHead(status, {
    'content-type': 'application/json; charset=utf-8',
    'cache-control': 'no-store',
  });
  res.end(payload);
}

async function readJsonBody<T>(req: IncomingMessage, maxBytes: number): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    const chunks: Buffer[] = [];
    let total = 0;
    req.on('data', (chunk: Buffer) => {
      total += chunk.length;
      if (total > maxBytes) {
        reject(new Error('Body exceeds relay frame limit.'));
        req.destroy();
        return;
      }
      chunks.push(chunk);
    });
    req.on('end', () => {
      try {
        const raw = Buffer.concat(chunks).toString('utf8');
        resolve((raw.trim() ? JSON.parse(raw) : {}) as T);
      } catch (err) {
        reject(err);
      }
    });
    req.on('error', reject);
  });
}

export async function startStandaloneRelay(
  opts: RelayRoomOptions & {
    host?: string;
    port?: number;
    recordOpaqueTelemetryForTest?: boolean;
  } = {},
): Promise<StandaloneRelayHandle> {
  const hub = new RelayHub(opts);
  const maxBody = (opts.maxFrameBytes ?? MAX_RELAY_FRAME_BYTES) * 2;
  const observedPayloads: string[] = [];

  const server = http.createServer(async (req, res) => {
    const url = new URL(req.url ?? '/', 'http://localhost');
    const path = url.pathname;
    const method = (req.method ?? 'GET').toUpperCase();

    if (method === 'GET' && path === '/health') {
      const hostParam = url.searchParams.get('host');
      if (hostParam && isValidHostId(hostParam)) {
        const room = hub.getRoom(hostParam);
        sendJson(res, 200, {
          ...hub.healthSummary(),
          hostDeviceId: hostParam,
          hostOnline: room?.isHostOnline() ?? false,
        });
        return;
      }
      sendJson(res, 200, hub.healthSummary());
      return;
    }

    if (!hub.checkAccessToken(req.headers.authorization)) {
      sendJson(res, 401, { ok: false, code: 'unauthorized', error: 'Invalid relay access token.' });
      return;
    }

    const hostId = String(req.headers['x-mbots-host-id'] ?? '').trim();
    const hostToken = String(req.headers['x-mbots-host-token'] ?? '').trim();

    if (method === 'POST' && path === '/relay/host/pull') {
      if (!isValidHostId(hostId)) {
        sendJson(res, 400, { ok: false, code: 'invalid_host', error: 'Missing X-Mbots-Host-Id.' });
        return;
      }
      try {
        const body = await readJsonBody<{ waitMs?: number }>(req, 16_384);
        const room = hub.getOrCreateRoom(hostId);
        const frames = await room.pullFrames(hostToken, body.waitMs ?? 15_000);
        sendJson(res, 200, { ok: true, frames });
      } catch (err) {
        const message = err instanceof Error ? err.message : 'Host pull failed.';
        const status = message.includes('claimed') || message.includes('token') ? 403 : 400;
        sendJson(res, status, { ok: false, code: 'host_rejected', error: message });
      }
      return;
    }

    if (method === 'POST' && path === '/relay/host/push') {
      if (!isValidHostId(hostId)) {
        sendJson(res, 400, { ok: false, code: 'invalid_host', error: 'Missing X-Mbots-Host-Id.' });
        return;
      }
      try {
        const body = await readJsonBody<{ frames?: RelayFrameFromHost[] }>(req, maxBody);
        const room = hub.getOrCreateRoom(hostId);
        const frames = Array.isArray(body.frames) ? body.frames : [];
        if (opts.recordOpaqueTelemetryForTest) {
          for (const f of frames) {
            if (f.kind === 'text') observedPayloads.push(f.text);
            if (f.kind === 'binary') observedPayloads.push(f.payloadBase64);
          }
        }
        const result = room.pushFromHost(hostToken, frames);
        sendJson(res, 200, { ok: true, ...result });
      } catch (err) {
        const message = err instanceof Error ? err.message : 'Host push failed.';
        const status = message.includes('claimed') || message.includes('token') ? 403 : 400;
        sendJson(res, status, { ok: false, code: 'host_rejected', error: message });
      }
      return;
    }

    if (method === 'POST' && path === '/relay/host/close') {
      if (!isValidHostId(hostId)) {
        sendJson(res, 400, { ok: false, code: 'invalid_host', error: 'Missing X-Mbots-Host-Id.' });
        return;
      }
      try {
        const room = hub.getRoom(hostId);
        room?.closeHost(hostToken);
        sendJson(res, 200, { ok: true });
      } catch (err) {
        sendJson(res, 403, {
          ok: false,
          code: 'host_rejected',
          error: err instanceof Error ? err.message : 'Unauthorized close.',
        });
      }
      return;
    }

    if (method === 'POST' && path === '/relay/wake') {
      if (!isValidHostId(hostId)) {
        sendJson(res, 400, { ok: false, code: 'invalid_host', error: 'Missing X-Mbots-Host-Id.' });
        return;
      }
      const wake = await hub.dispatchWakePing(hostId, hostToken);
      if (!wake.ok) {
        sendJson(res, wake.status, wake);
      } else {
        sendJson(res, 200, { ok: true });
      }
      return;
    }

    sendJson(res, 404, { ok: false, code: 'not_found', error: 'Unknown relay endpoint.' });
  });

  const wss = new WebSocketServer({
    noServer: true,
    maxPayload: opts.maxFrameBytes ?? MAX_RELAY_FRAME_BYTES,
  });

  server.on('upgrade', (req, socket, head) => {
    const url = new URL(req.url ?? '/', 'http://localhost');
    if (url.pathname !== '/ws/mobile') {
      socket.write('HTTP/1.1 404 Not Found\r\nConnection: close\r\n\r\n');
      socket.destroy();
      return;
    }
    const hostId = url.searchParams.get('host');
    if (!isValidHostId(hostId)) {
      socket.write('HTTP/1.1 400 Bad Request\r\nConnection: close\r\n\r\n');
      socket.destroy();
      return;
    }
    const room = hub.getRoom(hostId);
    if (!room || !room.isHostOnline()) {
      socket.write('HTTP/1.1 503 Service Unavailable\r\nConnection: close\r\n\r\n');
      socket.destroy();
      return;
    }

    wss.handleUpgrade(req, socket, head, (ws: WebSocket) => {
      const attach = room.attachPhone(
        {
          sendText(text: string) {
            if (ws.readyState === ws.OPEN) ws.send(text);
          },
          sendBinary(bytes: Uint8Array) {
            if (ws.readyState === ws.OPEN) ws.send(bytes, { binary: true });
          },
          close(code?: number, reason?: string) {
            try {
              ws.close(code ?? 1000, reason ?? '');
            } catch {
              // Ignore
            }
          },
        },
        req.socket.remoteAddress ?? 'relay',
      );
      if (!attach.ok) {
        ws.close(attach.code, attach.reason);
        return;
      }
      const { connId } = attach;
      ws.on('message', (data, isBinary) => {
        if (isBinary) {
          const buf = Array.isArray(data)
            ? Buffer.concat(data)
            : Buffer.isBuffer(data)
              ? data
              : Buffer.from(data as ArrayBuffer);
          if (opts.recordOpaqueTelemetryForTest) {
            observedPayloads.push(buf.toString('utf8'));
          }
          room.onPhoneBinary(connId, new Uint8Array(buf));
        } else {
          const text = String(data);
          if (opts.recordOpaqueTelemetryForTest) {
            observedPayloads.push(text);
          }
          room.onPhoneText(connId, text);
        }
      });
      ws.on('close', (code, reasonBuf) => {
        room.onPhoneClose(connId, code, reasonBuf.toString('utf8'));
      });
      ws.on('error', () => {
        room.onPhoneClose(connId, 1011, 'Socket error');
      });
    });
  });

  const bindHost = opts.host ?? '127.0.0.1';
  const bindPort = opts.port ?? 0;

  await new Promise<void>((resolve, reject) => {
    server.once('error', reject);
    server.listen(bindPort, bindHost, () => {
      server.off('error', reject);
      resolve();
    });
  });

  const addr = server.address() as AddressInfo;
  const displayHost = bindHost === '0.0.0.0' ? '127.0.0.1' : bindHost;
  const baseUrl = `http://${displayHost}:${addr.port}`;

  return {
    port: addr.port,
    baseUrl,
    wsUrlForHost: (hostDeviceId: string) =>
      `ws://${displayHost}:${addr.port}/ws/mobile?host=${encodeURIComponent(hostDeviceId)}`,
    hub,
    observedPayloads,
    close: async () => {
      for (const client of wss.clients) {
        try {
          client.terminate();
        } catch {
          // Ignore
        }
      }
      await new Promise<void>((resolve) => wss.close(() => resolve()));
      await new Promise<void>((resolve) => server.close(() => resolve()));
    },
  };
}

// CLI entrypoint (`npm start`)
const isMain =
  typeof process !== 'undefined' &&
  process.argv[1] &&
  import.meta.url.endsWith(process.argv[1].replace(/\\/g, '/').split('/').pop() ?? '');

if (isMain) {
  const port = Number(process.env.PORT ?? '8787');
  const host = process.env.HOST ?? '0.0.0.0';
  const accessToken = process.env.MBOTS_RELAY_ACCESS_TOKEN || null;
  const wakeWebhookUrl = process.env.MBOTS_RELAY_WAKE_WEBHOOK_URL || null;

  startStandaloneRelay({ host, port, accessToken, wakeWebhookUrl })
    .then((handle) => {
      if (process.env.MBOTS_RELAY_READY_JSON === '1') {
        console.log(
          JSON.stringify({
            port: handle.port,
            baseUrl: handle.baseUrl,
            zeroKnowledge: true,
          }),
        );
      } else {
        console.log(
          `[mbots-e2ee-relay] listening on ${host}:${handle.port} (zero-knowledge mode, wake=${Boolean(wakeWebhookUrl)})`,
        );
      }
      const shutdown = () => {
        void handle.close().finally(() => process.exit(0));
      };
      process.on('SIGINT', shutdown);
      process.on('SIGTERM', shutdown);
    })
    .catch((err) => {
      console.error('[mbots-e2ee-relay] fatal startup error:', err);
      process.exit(1);
    });
}
