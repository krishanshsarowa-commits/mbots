import { describe, expect, it } from 'vitest';
import {
  buildOrderedRouteCandidates,
  mergeAvailableRoutes,
  normalizeRelayEndpoint,
  pickHigherPriorityRoutes,
  withUpdatedRelayRoute,
} from './routeWaterfall';

describe('Bucket M.07 — 4-Route Waterfall & Relay Endpoint Helpers', () => {
  it('orders candidates strictly LAN -> Tailscale -> Cloudflare -> Relay with fast direct timeouts', () => {
    const candidates = buildOrderedRouteCandidates({
      activeRouteKind: 'relay',
      wsUrl: 'wss://relay.mbots.example/ws/mobile?host=dev-home-1',
      availableRoutes: [
        { routeKind: 'cloudflare', enabled: true, endpoint: 'wss://mbots.example/ws/mobile' },
        { routeKind: 'relay', enabled: true, endpoint: 'wss://relay.mbots.example/ws/mobile?host=dev-home-1' },
        { routeKind: 'lan', enabled: true, endpoint: 'ws://192.168.1.42:48164/ws/mobile' },
        { routeKind: 'tailscale', enabled: true, endpoint: 'ws://100.88.14.9:48164/ws/mobile' },
      ],
    });

    expect(candidates.map((c) => c.routeKind)).toEqual([
      'lan',
      'tailscale',
      'cloudflare',
      'relay',
    ]);
    // Direct LAN has a crisp fast timeout when fallback routes exist so dead-LAN -> Relay finishes < 2 s!
    expect(candidates[0]!.connectTimeoutMs).toBeLessThanOrEqual(1500);
    expect(candidates[3]!.connectTimeoutMs).toBeGreaterThanOrEqual(4000);
  });

  it('picks strictly faster upgrade candidates when currently on Relay or Cloudflare', () => {
    const comp = {
      activeRouteKind: 'relay' as const,
      wsUrl: 'wss://relay.mbots.example/ws/mobile?host=dev-home-1',
      availableRoutes: [
        { routeKind: 'lan' as const, enabled: true, endpoint: 'ws://192.168.1.42:48164/ws/mobile' },
        { routeKind: 'tailscale' as const, enabled: true, endpoint: 'ws://100.88.14.9:48164/ws/mobile' },
        { routeKind: 'cloudflare' as const, enabled: false, endpoint: '' },
        { routeKind: 'relay' as const, enabled: true, endpoint: 'wss://relay.mbots.example/ws/mobile?host=dev-home-1' },
      ],
    };

    expect(pickHigherPriorityRoutes(comp, 'relay').map((c) => c.routeKind)).toEqual([
      'lan',
      'tailscale',
    ]);
    expect(pickHigherPriorityRoutes(comp, 'lan')).toEqual([]);
  });

  it('normalizes https/wss and loopback Relay URLs while rejecting public plaintext http', () => {
    expect(normalizeRelayEndpoint('https://relay.mbots.example/', 'dev-home-1')).toBe(
      'wss://relay.mbots.example/ws/mobile?host=dev-home-1',
    );
    expect(normalizeRelayEndpoint('http://127.0.0.1:8787', 'dev-home-1')).toBe(
      'ws://127.0.0.1:8787/ws/mobile?host=dev-home-1',
    );
    expect(
      normalizeRelayEndpoint('wss://relay.mbots.example/ws/mobile?host=dev-custom-9'),
    ).toBe('wss://relay.mbots.example/ws/mobile?host=dev-custom-9');
    expect(() => normalizeRelayEndpoint('http://public-relay.example.com', 'dev-home-1')).toThrow(
      /https:\/\/ or wss:\/\//i,
    );
  });

  it('preserves mobile Relay override when merging unconfigured desktop routes and allows clearing', () => {
    const withRelay = withUpdatedRelayRoute(
      [{ routeKind: 'lan', enabled: true, endpoint: 'ws://192.168.1.42:48164/ws/mobile' }],
      'dev-home-1',
      'https://relay.mbots.example',
    );
    expect(withRelay.find((r) => r.routeKind === 'relay')).toEqual({
      routeKind: 'relay',
      enabled: true,
      endpoint: 'wss://relay.mbots.example/ws/mobile?host=dev-home-1',
    });

    const merged = mergeAvailableRoutes(withRelay, [
      { routeKind: 'lan', enabled: true, endpoint: 'ws://192.168.1.42:48164/ws/mobile' },
      { routeKind: 'relay', enabled: false, endpoint: '' },
    ]);
    expect(merged.find((r) => r.routeKind === 'relay')?.enabled).toBe(true);

    const cleared = withUpdatedRelayRoute(merged, 'dev-home-1', '');
    expect(cleared.find((r) => r.routeKind === 'relay')?.enabled).toBe(false);
  });
});
