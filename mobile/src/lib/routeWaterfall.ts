/**
 * Bucket M.07 — 4-Route Waterfall & Direct-Route Upgrade Helper (`LAN → Tailscale → Cloudflare → Relay`).
 *
 * Guarantees:
 * - Deterministic priority order (`lan` -> `tailscale` -> `cloudflare` -> `relay`) so direct LAN
 *   and tailnet connections are always preferred over the zero-knowledge Relay, while dead LAN
 *   or cellular transitions automatically fall back to Relay in < 2 s.
 * - Preserves query parameters (such as `?host=<hostDeviceId>`) on Relay endpoints.
 * - Computes strictly higher-priority upgrade candidates when currently connected over a slower
 *   route (`relay` or `cloudflare`) so mobile can transparently promote back to LAN on return home.
 */

import { MOBILE_WS_PATH, type MobileRouteKind } from '../../../shared/mobile-protocol';
import type { AvailableRouteRecord, PairedComputerRecord } from '../storage/offlineDb';

export const ROUTE_PRIORITY: readonly MobileRouteKind[] = [
  'lan',
  'tailscale',
  'cloudflare',
  'relay',
];

export interface RouteCandidate {
  routeKind: MobileRouteKind;
  wsUrl: string;
  connectTimeoutMs: number;
}

export function routePriorityIndex(kind: MobileRouteKind): number {
  const idx = ROUTE_PRIORITY.indexOf(kind);
  return idx === -1 ? ROUTE_PRIORITY.length : idx;
}

export function isLoopbackHost(hostname: string): boolean {
  const lower = hostname.trim().toLowerCase();
  return (
    lower === '127.0.0.1' ||
    lower === 'localhost' ||
    lower === '::1' ||
    lower === '[::1]' ||
    lower === '10.0.2.2'
  );
}

/**
 * Normalizes a user-typed Relay URL (`https://relay.example.com`, `wss://relay.example.com/ws/mobile?host=...`,
 * or local `http://127.0.0.1:8787`) into a canonical phone WebSocket URL with `?host=<hostDeviceId>`.
 */
export function normalizeRelayEndpoint(raw: string, hostDeviceId?: string): string {
  const trimmed = raw.trim();
  if (!trimmed) {
    throw new Error('Enter your self-hosted Relay URL first.');
  }
  if (/\s/.test(trimmed)) {
    throw new Error('Relay URL cannot contain spaces.');
  }

  let s = trimmed;
  const lower = s.toLowerCase();
  if (lower.startsWith('http://')) {
    s = `ws://${s.slice('http://'.length)}`;
  } else if (lower.startsWith('https://')) {
    s = `wss://${s.slice('https://'.length)}`;
  } else if (!lower.startsWith('ws://') && !lower.startsWith('wss://')) {
    const guessScheme =
      lower.startsWith('127.0.0.1') || lower.startsWith('localhost') || lower.startsWith('10.0.2.2')
        ? 'ws://'
        : 'wss://';
    s = `${guessScheme}${s}`;
  }

  let parsed: URL;
  try {
    parsed = new URL(s);
  } catch {
    throw new Error('Invalid Relay URL format.');
  }

  if (parsed.protocol === 'ws:' && !isLoopbackHost(parsed.hostname)) {
    throw new Error(
      'Public Relay URLs must use https:// or wss:// (TLS). Local http:// is only allowed on localhost/127.0.0.1.',
    );
  }

  let cleanPath = parsed.pathname.replace(/\/+$/, '');
  for (const suffix of ['/relay/host/pull', '/relay/host/push', '/relay', '/health']) {
    if (cleanPath.endsWith(suffix)) {
      cleanPath = cleanPath.slice(0, -suffix.length).replace(/\/+$/, '');
    }
  }
  if (!cleanPath.endsWith(MOBILE_WS_PATH)) {
    parsed.pathname = `${cleanPath}${MOBILE_WS_PATH}`;
  } else {
    parsed.pathname = cleanPath;
  }

  const existingHost = parsed.searchParams.get('host')?.trim();
  if (!existingHost) {
    const cleanHostId = hostDeviceId?.trim();
    if (!cleanHostId) {
      throw new Error(
        'Include ?host=<computerId> in the Relay URL or scan the Relay QR code from desktop.',
      );
    }
    parsed.searchParams.set('host', cleanHostId);
  }

  return parsed.toString();
}

function isValidWsCandidateUrl(raw: string): boolean {
  const clean = raw.trim();
  if (!clean) return false;
  try {
    const u = new URL(clean);
    if (u.protocol !== 'ws:' && u.protocol !== 'wss:') return false;
    if (u.port) {
      const p = Number(u.port);
      if (!Number.isInteger(p) || p < 1 || p > 65535) return false;
    }
    return true;
  } catch {
    return false;
  }
}

function defaultTimeoutForRoute(routeKind: MobileRouteKind, hasFallback: boolean): number {
  if (!hasFallback) return 4500;
  switch (routeKind) {
    case 'lan':
      return 1200;
    case 'tailscale':
      return 1600;
    case 'cloudflare':
      return 2400;
    case 'relay':
      return 4500;
  }
}

/**
 * Builds the strictly prioritized 4-route waterfall (`LAN -> Tailscale -> Cloudflare -> Relay`)
 * for reconnecting to a paired computer. Direct routes fail fast when a fallback route exists so
 * dead-LAN -> Relay cellular failover completes within the < 2 s reconnect budget (D-M7).
 */
export function buildOrderedRouteCandidates(
  computer: Pick<PairedComputerRecord, 'activeRouteKind' | 'wsUrl' | 'availableRoutes'>,
): RouteCandidate[] {
  const byKind = new Map<MobileRouteKind, string[]>();
  const add = (kind: MobileRouteKind, rawUrl: string) => {
    const clean = rawUrl.trim();
    if (!isValidWsCandidateUrl(clean)) return;
    const list = byKind.get(kind) ?? [];
    if (!list.includes(clean)) {
      list.push(clean);
      byKind.set(kind, list);
    }
  };

  // Prefer explicit configured endpoints from `availableRoutes`, plus the last working `wsUrl`.
  add(computer.activeRouteKind, computer.wsUrl);
  for (const r of computer.availableRoutes) {
    if (r.enabled && r.endpoint) {
      add(r.routeKind, r.endpoint);
    }
  }

  const rawList: Array<{ routeKind: MobileRouteKind; wsUrl: string }> = [];
  for (const kind of ROUTE_PRIORITY) {
    const urls = byKind.get(kind) ?? [];
    for (const wsUrl of urls) {
      rawList.push({ routeKind: kind, wsUrl });
    }
  }

  return rawList.map((entry, idx) => ({
    routeKind: entry.routeKind,
    wsUrl: entry.wsUrl,
    connectTimeoutMs: defaultTimeoutForRoute(entry.routeKind, idx < rawList.length - 1),
  }));
}

/**
 * Returns strictly higher-priority routes than `currentRouteKind` (for example, when connected
 * via `relay`, returns configured `lan`, `tailscale`, and `cloudflare` routes to probe for a
 * seamless upgrade back to direct Wi-Fi).
 */
export function pickHigherPriorityRoutes(
  computer: Pick<PairedComputerRecord, 'activeRouteKind' | 'wsUrl' | 'availableRoutes'>,
  currentRouteKind: MobileRouteKind,
): RouteCandidate[] {
  const currentIdx = routePriorityIndex(currentRouteKind);
  if (currentIdx <= 0) return [];
  return buildOrderedRouteCandidates(computer)
    .filter((c) => routePriorityIndex(c.routeKind) < currentIdx)
    .map((c) => ({ ...c, connectTimeoutMs: Math.min(c.connectTimeoutMs, 1500) }));
}

/**
 * Merges freshly reported desktop `host.identity.availableRoutes` with any mobile-saved Relay
 * override so local Relay settings are not erased if desktop hasn't set a Relay URL yet, while
 * desktop-configured Relay URLs automatically propagate to mobile.
 */
export function mergeAvailableRoutes(
  existing: AvailableRouteRecord[],
  incoming: AvailableRouteRecord[] | undefined,
  activeSession?: { routeKind: MobileRouteKind; wsUrl: string },
): AvailableRouteRecord[] {
  const map = new Map<MobileRouteKind, AvailableRouteRecord>();
  for (const r of existing) {
    map.set(r.routeKind, r);
  }
  if (incoming) {
    for (const r of incoming) {
      if (r.routeKind === 'relay' && !r.enabled && !r.endpoint) {
        // Keep a previously saved mobile Relay override if desktop reports relay unconfigured.
        const prevRelay = map.get('relay');
        if (prevRelay?.enabled && prevRelay.endpoint) continue;
      }
      if (r.routeKind === 'lan') {
        const prevLan = map.get('lan');
        if (prevLan?.enabled && prevLan.endpoint && activeSession?.routeKind !== 'lan') {
          try {
            const prevUrl = new URL(prevLan.endpoint);
            if (isLoopbackHost(prevUrl.hostname)) {
              // Preserve local adb-reverse / loopback LAN binding while connected via Relay.
              continue;
            }
          } catch {
            // Ignore
          }
        }
      }
      map.set(r.routeKind, r);
    }
  }
  if (activeSession && isValidWsCandidateUrl(activeSession.wsUrl)) {
    const existingActive = map.get(activeSession.routeKind);
    if (
      !existingActive?.enabled ||
      !existingActive.endpoint ||
      activeSession.routeKind === 'lan'
    ) {
      map.set(activeSession.routeKind, {
        routeKind: activeSession.routeKind,
        enabled: true,
        endpoint: activeSession.wsUrl,
      });
    }
  }
  return ROUTE_PRIORITY.map((kind) => {
    return (
      map.get(kind) ?? {
        routeKind: kind,
        enabled: false,
        endpoint: '',
      }
    );
  });
}

/**
 * Sets or clears a computer's per-host Relay route inside `availableRoutes`.
 */
export function withUpdatedRelayRoute(
  existing: AvailableRouteRecord[],
  hostDeviceId: string,
  rawRelayUrl: string,
): AvailableRouteRecord[] {
  const trimmed = rawRelayUrl.trim();
  const nextRelay: AvailableRouteRecord = trimmed
    ? {
        routeKind: 'relay',
        enabled: true,
        endpoint: normalizeRelayEndpoint(trimmed, hostDeviceId),
      }
    : {
        routeKind: 'relay',
        enabled: false,
        endpoint: '',
      };

  const map = new Map<MobileRouteKind, AvailableRouteRecord>();
  for (const r of existing) map.set(r.routeKind, r);
  map.set('relay', nextRelay);
  return ROUTE_PRIORITY.map((kind) => map.get(kind) ?? { routeKind: kind, enabled: false, endpoint: '' });
}
