import { spawn, type ChildProcessWithoutNullStreams } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import readline from 'node:readline';
import { afterAll, describe, expect, it } from 'vitest';
import WebSocket from 'ws';
import { parseMobilePairingUri } from '../../../shared/mobile-protocol';
import {
  GatewayClientError,
  MbotsGatewayClient,
  probeGatewayHealth,
  type WebSocketConstructor,
} from './gatewayClient';

interface HarnessReadyInfo {
  port: number;
  wsUrl: string;
  pairingCode: string;
  pairingUri: string;
  inviteId: string;
  hostDeviceId: string;
  hostDisplayName: string;
  hostFingerprint: string;
}

const HARNESS_EXE = path.resolve(
  __dirname,
  '../../../src-tauri/target/debug/examples/mobile_gateway_harness.exe',
);

const describeLive = fs.existsSync(HARNESS_EXE) ? describe : describe.skip;

describeLive('Live Rust <-> TypeScript E2EE Gateway Interop (real mobile_gateway.rs)', () => {
  let child: ChildProcessWithoutNullStreams | null = null;

  afterAll(() => {
    if (child && !child.killed) {
      try {
        child.stdin.write('quit\n');
      } catch {
        // Ignore
      }
      child.kill();
    }
  });

  it('pairs via QR URI, exchanges E2EE RPCs & M Muse pulse, reconnects, receives push events, and handles live desktop revocation', async () => {
    child = spawn(HARNESS_EXE, [], { stdio: ['pipe', 'pipe', 'pipe'] });
    const rl = readline.createInterface({ input: child.stdout });
    const nextLine = (): Promise<string> =>
      new Promise((resolve, reject) => {
        const timer = setTimeout(() => reject(new Error('Harness timed out')), 10000);
        rl.once('line', (line) => {
          clearTimeout(timer);
          resolve(line);
        });
      });

    const ready = JSON.parse(await nextLine()) as HarnessReadyInfo;

    // 1. Parse desktop QR URI and rewrite host to loopback (matching local test harness)
    const parsedQr = parseMobilePairingUri(ready.pairingUri);
    expect(parsedQr).not.toBeNull();
    expect(parsedQr!.hostDeviceId).toBe(ready.hostDeviceId);
    expect(ready.hostFingerprint.startsWith(parsedQr!.hostFingerprintPrefix)).toBe(true);

    // 2. Probe unauthenticated `/health`
    const health = await probeGatewayHealth(ready.wsUrl);
    expect(health.protocol).toBe('mbots-mobile-v1');
    expect(health.hostDeviceId).toBe(ready.hostDeviceId);

    // 3. Pair via real X25519 + HKDF-SHA256 + ChaCha20-HMAC-SHA256 E2EE WebSocket
    const phoneId = 'mphone-live-ts-01';
    const client = new MbotsGatewayClient();
    const { session, pairResult } = await client.connectAndPair({
      wsUrl: ready.wsUrl,
      routeKind: 'lan',
      pairingCode: parsedQr!.pairingCode,
      expectedFingerprintPrefix: parsedQr!.hostFingerprintPrefix,
      inviteId: ready.inviteId,
      phoneId,
      displayName: 'Pixel 9 Pro Test',
      platform: 'android',
      osVersion: 'android 35',
      appVersion: '0.2.0',
      WebSocketCtor: WebSocket as unknown as WebSocketConstructor,
    });

    expect(session.hostDeviceId).toBe(ready.hostDeviceId);
    expect(session.hostFingerprint).toBe(ready.hostFingerprint);
    expect(pairResult.deviceToken.length).toBeGreaterThanOrEqual(32);

    // 4. Call encrypted `ping`, `host.identity`, `workspace.summary`, and `muse.overview`
    const pingRes = await client.ping();
    expect(pingRes.result.hostDeviceId).toBe(ready.hostDeviceId);

    const identity = await client.getHostIdentity();
    expect(identity.museNamespaceVersion).toBe('muse-v1');
    expect(identity.museRpcMethods?.length).toBe(14);

    const summary = await client.getWorkspaceSummary();
    expect(summary.minions.map((m) => m.name)).toContain('Bramble');
    expect(summary.minions.map((m) => m.name)).toContain('Penny');
    expect(summary.minions.map((m) => m.name)).toContain('Mochi');
    expect(summary.museNamespaceVersion).toBe('muse-v1');

    const muse = await client.getMuseOverview();
    expect(muse.namespace).toBe('muse-v1');
    expect(muse.overview.pulse.teamCount).toBe(3);
    expect(muse.overview.pulse.openDealsCount).toBe(1);
    expect(muse.overview.pulse.spacesCount).toBe(1);

    // Verify ZERO desktop canary secrets leaked across ANY mobile payload!
    const allWire = JSON.stringify({ health, session, pairResult, identity, summary, muse });
    expect(allWire).not.toContain('sk-CANARY-M02-COMPOSIO-998877');
    expect(allWire).not.toContain('777:CANARY-M02-TG-TOKEN');
    expect(allWire).not.toContain('sk-CANARY-M02-VOICE-5544');

    // 5. Disconnect and reconnect using the saved Keystore deviceToken + pinned host fingerprint
    client.disconnect();
    const reconnected = await client.connectSession({
      wsUrl: ready.wsUrl,
      routeKind: 'lan',
      deviceToken: pairResult.deviceToken,
      expectedHostDeviceId: ready.hostDeviceId,
      expectedHostFingerprint: ready.hostFingerprint,
      phoneId,
      displayName: 'Pixel 9 Pro Test',
      platform: 'android',
      osVersion: 'android 35',
      appVersion: '0.2.0',
      WebSocketCtor: WebSocket as unknown as WebSocketConstructor,
    });
    expect(reconnected.hostDeviceId).toBe(ready.hostDeviceId);

    // 6. Receive live encrypted `muse.heartbeat` push broadcast from Rust desktop!
    const heartbeatReceived = new Promise<Record<string, unknown>>((resolve, reject) => {
      const t = setTimeout(() => reject(new Error('Did not receive muse.heartbeat push')), 5000);
      const off = client.onEvent((ev, payload) => {
        if (ev === 'muse.heartbeat') {
          clearTimeout(t);
          off();
          resolve(payload as Record<string, unknown>);
        }
      });
    });
    child.stdin.write('broadcast\n');
    await nextLine();
    const hbPayload = await heartbeatReceived;
    expect(hbPayload.heartbeatId).toBe('hb-live-1');

    // 7. Trigger live desktop revocation -> phone receives encrypted `session.revoked` & drops!
    const revokedEvent = new Promise<{ event: boolean; closedRevoked: boolean }>((resolve, reject) => {
      let sawEvent = false;
      const t = setTimeout(() => reject(new Error('Did not receive live revocation')), 5000);
      client.onEvent((ev) => {
        if (ev === 'session.revoked') sawEvent = true;
      });
      client.onClose(({ revoked }) => {
        clearTimeout(t);
        resolve({ event: sawEvent, closedRevoked: revoked });
      });
    });
    child.stdin.write(`revoke ${phoneId}\n`);
    await nextLine();
    const rev = await revokedEvent;
    expect(rev.event).toBe(true);
    expect(rev.closedRevoked).toBe(true);

    // 8. Reconnect attempt with revoked device token is rejected with `revoked`!
    let reconnectErr: unknown = null;
    try {
      await client.connectSession({
        wsUrl: ready.wsUrl,
        routeKind: 'lan',
        deviceToken: pairResult.deviceToken,
        expectedHostDeviceId: ready.hostDeviceId,
        expectedHostFingerprint: ready.hostFingerprint,
        phoneId,
        displayName: 'Pixel 9 Pro Test',
        platform: 'android',
        osVersion: 'android 35',
        appVersion: '0.2.0',
        WebSocketCtor: WebSocket as unknown as WebSocketConstructor,
      });
    } catch (err) {
      reconnectErr = err;
    }
    expect(reconnectErr).toBeInstanceOf(GatewayClientError);
    expect((reconnectErr as GatewayClientError).code).toBe('revoked');

    child.stdin.write('quit\n');
  });
});
