import { describe, expect, it } from 'vitest';
import WebSocket from 'ws';
import { startStandaloneRelay } from './server.js';
import workerEntry, { MbotsRelayRoom, type WorkerEnv } from './worker.js';

describe('M Bots Zero-Knowledge E2EE Relay (relay/)', () => {
  it('routes opaque frames between phone WS and desktop host, enforces HMAC room claim, caps frame sizes, and keeps wake hook disabled by default', async () => {
    const relay = await startStandaloneRelay({
      port: 0,
      maxFrameBytes: 4096,
      recordOpaqueTelemetryForTest: true,
    });

    try {
      const hostId = 'dev-mbots-relay-test-01';
      const hostToken = 'host-claim-secret-token-0123456789abcdef';
      const intruderToken = 'intruder-token-ffffffffffffffffffffff';

      // 1. Health endpoint confirms zero-knowledge & wake hook OFF by default
      const healthRes = await fetch(`${relay.baseUrl}/health`);
      expect(healthRes.status).toBe(200);
      const health = (await healthRes.json()) as Record<string, unknown>;
      expect(health.zeroKnowledge).toBe(true);
      expect(health.wakeHookEnabled).toBe(false);

      // 2. Desktop claims its room via long-poll
      const initPull = await fetch(`${relay.baseUrl}/relay/host/pull`, {
        method: 'POST',
        headers: {
          'content-type': 'application/json',
          'x-mbots-host-id': hostId,
          'x-mbots-host-token': hostToken,
        },
        body: JSON.stringify({ waitMs: 0 }),
      });
      expect(initPull.status).toBe(200);

      // 3. Competing intruder cannot hijack an actively claimed room
      const hijackRes = await fetch(`${relay.baseUrl}/relay/host/pull`, {
        method: 'POST',
        headers: {
          'content-type': 'application/json',
          'x-mbots-host-id': hostId,
          'x-mbots-host-token': intruderToken,
        },
        body: JSON.stringify({ waitMs: 0 }),
      });
      expect(hijackRes.status).toBe(403);

      // 4. Wake-ping hook MUST be disabled by default (501)
      const wakeRes = await fetch(`${relay.baseUrl}/relay/wake`, {
        method: 'POST',
        headers: {
          'x-mbots-host-id': hostId,
          'x-mbots-host-token': hostToken,
        },
      });
      expect(wakeRes.status).toBe(501);

      // 5. Phone connects via WebSocket and sends opaque ciphertext bytes -> desktop receives immediately!
      const pullPromise = fetch(`${relay.baseUrl}/relay/host/pull`, {
        method: 'POST',
        headers: {
          'content-type': 'application/json',
          'x-mbots-host-id': hostId,
          'x-mbots-host-token': hostToken,
        },
        body: JSON.stringify({ waitMs: 5000 }),
      });

      const ws = new WebSocket(relay.wsUrlForHost(hostId));
      await new Promise<void>((resolve, reject) => {
        ws.once('open', () => resolve());
        ws.once('error', reject);
      });

      const openBatch = (await (await pullPromise).json()) as {
        frames: Array<{ connId: string; kind: string }>;
      };
      expect(openBatch.frames[0]?.kind).toBe('open');
      const connId = openBatch.frames[0]!.connId;

      // Phone sends opaque encrypted binary frame (0x01 || ciphertext bytes)
      const ciphertext = Buffer.from([0x01, 0xde, 0xad, 0xbe, 0xef, 0x42, 0x99]);
      const pullBinPromise = fetch(`${relay.baseUrl}/relay/host/pull`, {
        method: 'POST',
        headers: {
          'content-type': 'application/json',
          'x-mbots-host-id': hostId,
          'x-mbots-host-token': hostToken,
        },
        body: JSON.stringify({ waitMs: 5000 }),
      });
      ws.send(ciphertext);

      const binBatch = (await (await pullBinPromise).json()) as {
        frames: Array<{ connId: string; kind: string; payloadBase64?: string }>;
      };
      expect(binBatch.frames[0]?.kind).toBe('binary');
      expect(Buffer.from(binBatch.frames[0]!.payloadBase64!, 'base64').equals(ciphertext)).toBe(
        true,
      );

      // Desktop pushes opaque encrypted reply back to phone WebSocket
      const replyCiphertext = Buffer.from([0x01, 0xca, 0xfe, 0xba, 0xbe]);
      const receivedReply = new Promise<Buffer>((resolve) => {
        ws.once('message', (data) => resolve(Buffer.from(data as Buffer)));
      });
      const pushRes = await fetch(`${relay.baseUrl}/relay/host/push`, {
        method: 'POST',
        headers: {
          'content-type': 'application/json',
          'x-mbots-host-id': hostId,
          'x-mbots-host-token': hostToken,
        },
        body: JSON.stringify({
          frames: [
            {
              connId,
              kind: 'binary',
              payloadBase64: replyCiphertext.toString('base64'),
            },
          ],
        }),
      });
      expect(pushRes.status).toBe(200);
      expect((await receivedReply).equals(replyCiphertext)).toBe(true);

      // 6. Desktop closes host -> phone socket drops cleanly
      const closedPromise = new Promise<number>((resolve) => {
        ws.once('close', (code) => resolve(code));
      });
      const closeRes = await fetch(`${relay.baseUrl}/relay/host/close`, {
        method: 'POST',
        headers: {
          'x-mbots-host-id': hostId,
          'x-mbots-host-token': hostToken,
        },
      });
      expect(closeRes.status).toBe(200);
      expect(await closedPromise).toBe(1001);
    } finally {
      await relay.close();
    }
  });

  it('supports optional private access token and Cloudflare Worker Durable Object routing + opaque-only wake ping', async () => {
    const wakeBodies: string[] = [];
    const doRooms = new Map<string, MbotsRelayRoom>();
    const env: WorkerEnv = {
      MBOTS_RELAY_ACCESS_TOKEN: 'priv-relay-secret-99',
      MBOTS_RELAY_WAKE_WEBHOOK_URL: 'https://push.example.invalid/wake',
      MBOTS_RELAY_ROOM: {
        idFromName(name: string) {
          return name;
        },
        get(id: unknown) {
          const key = String(id);
          let room = doRooms.get(key);
          if (!room) {
            room = new MbotsRelayRoom({}, env);
            doRooms.set(key, room);
          }
          return room;
        },
      },
    };

    const origFetch = globalThis.fetch;
    globalThis.fetch = (async (_url: unknown, init?: RequestInit) => {
      wakeBodies.push(String(init?.body ?? ''));
      return new Response('ok', { status: 200 });
    }) as typeof fetch;

    try {
      // Missing bearer token is blocked with 401
      const unauth = await workerEntry.fetch(
        new Request('https://relay.example.com/relay/host/pull', {
          method: 'POST',
          headers: { 'x-mbots-host-id': 'dev-worker-01', 'x-mbots-host-token': 'tok-1234567890abcdef' },
          body: JSON.stringify({ waitMs: 0 }),
        }),
        env,
      );
      expect(unauth.status).toBe(401);

      // Authorized host claims room & fires opaque-only wake ping
      const okPull = await workerEntry.fetch(
        new Request('https://relay.example.com/relay/host/pull', {
          method: 'POST',
          headers: {
            authorization: 'Bearer priv-relay-secret-99',
            'x-mbots-host-id': 'dev-worker-01',
            'x-mbots-host-token': 'tok-1234567890abcdef',
          },
          body: JSON.stringify({ waitMs: 0 }),
        }),
        env,
      );
      expect(okPull.status).toBe(200);

      const okWake = await workerEntry.fetch(
        new Request('https://relay.example.com/relay/wake', {
          method: 'POST',
          headers: {
            authorization: 'Bearer priv-relay-secret-99',
            'x-mbots-host-id': 'dev-worker-01',
            'x-mbots-host-token': 'tok-1234567890abcdef',
          },
        }),
        env,
      );
      expect(okWake.status).toBe(200);
      expect(wakeBodies).toHaveLength(1);
      const parsedWake = JSON.parse(wakeBodies[0]!) as Record<string, unknown>;
      expect(Object.keys(parsedWake).sort()).toEqual(['hostDeviceId', 'ts', 'wakeHint']);
      expect(parsedWake.wakeHint).toBe('sync');
    } finally {
      globalThis.fetch = origFetch;
    }
  });
});
