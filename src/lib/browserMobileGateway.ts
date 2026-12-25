/**
 * Browser-preview & Vitest mock backend for Bucket B9 M.01 Phone Access.
 * Mirrors `src-tauri/src/mobile_gateway.rs` invariants strictly (OFF by default, 10-min single-use
 * invites, route checks, live revocation, and audit logging).
 */

import {
  buildMobilePairingUri,
  DEFAULT_MOBILE_GATEWAY_PORT,
  formatPairingCode,
  MOBILE_PROTOCOL_VERSION,
  MUSE_MOBILE_EVENTS,
  MUSE_MOBILE_NAMESPACE_VERSION,
  MUSE_MOBILE_RPC_METHODS,
  type MobilePairingScope,
  type MobileRouteKind,
} from '../../shared/mobile-protocol';
import type {
  MobileActivityEntry,
  MobileGatewayOverview,
  MobilePairingInviteView,
  MobileRouteEndpointInfo,
  PairedPhoneView,
  UpdateMobileGatewayConfigInput,
} from './mobileGatewayApi';

const ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';

interface BrowserMobileState {
  enabled: boolean;
  port: number;
  activeRouteKind: MobileRouteKind;
  relayUrl: string;
  updatedAt: number;
  hostDeviceId: string;
  hostDisplayName: string;
  hostFingerprint: string;
  localLanIp: string;
  tailscaleHost: string;
  tailscaleEnabled: boolean;
  cloudflareHost: string;
  cloudflareReady: boolean;
  invites: MobilePairingInviteView[];
  phones: PairedPhoneView[];
  activity: MobileActivityEntry[];
}

let seq = 1;
function nextId(prefix: string): string {
  seq += 1;
  return `${prefix}-browser-${seq}`;
}

function createInitialState(): BrowserMobileState {
  const now = Date.now();
  return {
    enabled: false,
    port: DEFAULT_MOBILE_GATEWAY_PORT,
    activeRouteKind: 'lan',
    relayUrl: '',
    updatedAt: now,
    hostDeviceId: 'dev-home-mbots-demo',
    hostDisplayName: 'Studio Desktop',
    hostFingerprint: 'A4F8-29C1-7B03-E6D2',
    localLanIp: '192.168.1.42',
    tailscaleHost: '100.88.14.9',
    tailscaleEnabled: true,
    cloudflareHost: 'mbots.example.com',
    cloudflareReady: false,
    invites: [],
    phones: [],
    activity: [],
  };
}

let state: BrowserMobileState = createInitialState();

function isLoopbackRelayHost(host: string): boolean {
  const lower = host.trim().toLowerCase();
  return (
    lower === '127.0.0.1' ||
    lower === 'localhost' ||
    lower === '::1' ||
    lower === '[::1]' ||
    lower === '10.0.2.2'
  );
}

function normalizeBrowserRelayUrl(
  raw: string,
  hostDeviceId: string,
): { httpBase: string; wsUrl: string } | null {
  const trimmed = raw.trim();
  if (!trimmed) return null;
  if (/\s/.test(trimmed)) {
    throw new Error('Relay URL cannot contain spaces.');
  }
  const lower = trimmed.toLowerCase();
  const isTls = lower.startsWith('https://') || lower.startsWith('wss://');
  const isPlain = lower.startsWith('http://') || lower.startsWith('ws://');
  if (!isTls && !isPlain) {
    throw new Error('Relay URL must start with https:// or wss://.');
  }
  const asHttp = lower.startsWith('wss://')
    ? `https://${trimmed.slice(6)}`
    : lower.startsWith('ws://')
      ? `http://${trimmed.slice(5)}`
      : trimmed;
  let parsed: URL;
  try {
    parsed = new URL(asHttp);
  } catch {
    throw new Error('Enter a valid Relay host (for example https://relay.yourdomain.com).');
  }
  if (!isTls && !isLoopbackRelayHost(parsed.hostname)) {
    throw new Error(
      'Public Relay URLs must start with https:// or wss://. Local http:// is only allowed for localhost/127.0.0.1.',
    );
  }
  let cleanPath = parsed.pathname.replace(/\/+$/, '');
  for (const suffix of ['/ws/mobile', '/relay/host/pull', '/relay/host/push', '/relay', '/health']) {
    if (cleanPath.endsWith(suffix)) {
      cleanPath = cleanPath.slice(0, -suffix.length).replace(/\/+$/, '');
    }
  }
  const httpScheme = isTls ? 'https:' : 'http:';
  const wsScheme = isTls ? 'wss:' : 'ws:';
  const httpBase = `${httpScheme}//${parsed.host}${cleanPath}`;
  const wsUrl = `${wsScheme}//${parsed.host}${cleanPath}/ws/mobile?host=${encodeURIComponent(hostDeviceId)}`;
  return { httpBase, wsUrl };
}

function buildRoutes(): MobileRouteEndpointInfo[] {
  const port = state.port || DEFAULT_MOBILE_GATEWAY_PORT;
  let relayNorm: { httpBase: string; wsUrl: string } | null = null;
  try {
    relayNorm = normalizeBrowserRelayUrl(state.relayUrl, state.hostDeviceId);
  } catch {
    relayNorm = null;
  }
  return [
    {
      routeKind: 'lan',
      ready: true,
      wsUrl: `ws://${state.localLanIp}:${port}/ws/mobile`,
      detail: `Same Wi-Fi / local network (${state.localLanIp}:${port})`,
    },
    {
      routeKind: 'tailscale',
      ready: state.tailscaleEnabled && Boolean(state.tailscaleHost),
      wsUrl: state.tailscaleHost ? `ws://${state.tailscaleHost}:${port}/ws/mobile` : '',
      detail: state.tailscaleEnabled
        ? `Tailscale tailnet (${state.tailscaleHost})`
        : 'Configure Tailscale in Settings -> Paired Computers to pair over your tailnet.',
    },
    {
      routeKind: 'cloudflare',
      ready: state.cloudflareReady && Boolean(state.cloudflareHost),
      wsUrl: state.cloudflareHost ? `wss://${state.cloudflareHost}/ws/mobile` : '',
      detail: state.cloudflareReady
        ? `Cloudflare Tunnel (https://${state.cloudflareHost})`
        : 'Enable Cloudflare Tunnel + Access in Paired Computers to pair remotely.',
    },
    {
      routeKind: 'relay',
      ready: Boolean(relayNorm),
      wsUrl: relayNorm?.wsUrl ?? '',
      detail: relayNorm
        ? `Self-hosted zero-knowledge E2EE Relay (${relayNorm.httpBase})`
        : 'Enter a self-hosted E2EE Relay URL (Cloudflare Worker or Docker) to connect over cellular.',
    },
  ];
}

function logEvent(
  eventKind: string,
  phoneId: string | null,
  phoneName: string,
  routeKind: MobileRouteKind,
  remoteAddr: string,
  outcome: MobileActivityEntry['outcome'],
  detail: string,
): void {
  state.activity = [
    {
      id: nextId('mact'),
      eventKind,
      phoneId,
      phoneName,
      routeKind,
      remoteAddr,
      outcome,
      detail,
      createdAt: Date.now(),
    },
    ...state.activity,
  ].slice(0, 100);
}

export function resetBrowserMobileGateway(): void {
  state = createInitialState();
}

export function seedBrowserPairedPhone(overrides?: Partial<PairedPhoneView>): PairedPhoneView {
  const now = Date.now();
  const phone: PairedPhoneView = {
    phoneId: overrides?.phoneId ?? nextId('phone'),
    displayName: overrides?.displayName ?? 'Pixel 9 Pro',
    platform: overrides?.platform ?? 'android',
    osVersion: overrides?.osVersion ?? 'Android 16',
    appVersion: overrides?.appVersion ?? '0.1.0',
    deviceFingerprint: overrides?.deviceFingerprint ?? '9C2B-41E0-8D7F-3A19',
    scope: overrides?.scope ?? 'full_control',
    lastRouteKind: overrides?.lastRouteKind ?? 'lan',
    lastEndpoint: overrides?.lastEndpoint ?? '192.168.1.98:51822',
    status: overrides?.status ?? 'paired',
    online: overrides?.online ?? true,
    pairedAt: overrides?.pairedAt ?? now - 120_000,
    lastSeenAt: overrides?.lastSeenAt ?? now - 4_000,
    revokedAt: overrides?.revokedAt ?? null,
    revokedReason: overrides?.revokedReason ?? '',
  };
  state.phones = [phone, ...state.phones.filter((p) => p.phoneId !== phone.phoneId)];
  logEvent(
    'phone_paired',
    phone.phoneId,
    phone.displayName,
    phone.lastRouteKind,
    phone.lastEndpoint,
    'allowed',
    `Paired ${phone.platform} via ${phone.lastRouteKind}.`,
  );
  return phone;
}

export function seedBrowserDeniedActivity(detail = 'Rejected invalid phone pairing code.'): void {
  logEvent('pairing_denied', 'phone-unknown', 'Unknown device', 'lan', '192.168.1.144:40211', 'denied', detail);
}

export async function browserGetMobileGatewayOverview(): Promise<MobileGatewayOverview> {
  const now = Date.now();
  const activeInvites = state.invites
    .filter((i) => !i.consumedAt && !i.revokedAt && i.expiresAt > now)
    .map((i) => ({ ...i, pairingCode: null, pairingUri: null, wsUrl: null }));
  return {
    protocolVersion: MOBILE_PROTOCOL_VERSION,
    museNamespaceVersion: MUSE_MOBILE_NAMESPACE_VERSION,
    museRpcMethods: [...MUSE_MOBILE_RPC_METHODS],
    museEvents: [...MUSE_MOBILE_EVENTS],
    config: {
      enabled: state.enabled,
      port: state.port,
      activeRouteKind: state.activeRouteKind,
      relayUrl: state.relayUrl,
      updatedAt: state.updatedAt,
    },
    running: state.enabled,
    boundPort: state.enabled ? state.port : null,
    hostDeviceId: state.hostDeviceId,
    hostDisplayName: state.hostDisplayName,
    hostFingerprint: state.hostFingerprint,
    localLanIp: state.localLanIp,
    routes: buildRoutes(),
    activeInvites,
    pairedPhones: state.phones.map((p) => ({
      ...p,
      online: state.enabled && p.status === 'paired' && p.online,
    })),
    recentActivity: [...state.activity],
  };
}

export async function browserUpdateMobileGatewayConfig(
  input: UpdateMobileGatewayConfigInput,
): Promise<MobileGatewayOverview> {
  const wasEnabled = state.enabled;
  if (typeof input.enabled === 'boolean') state.enabled = input.enabled;
  if (typeof input.port === 'number') {
    if (input.port > 0 && input.port < 1024) {
      throw new Error('Choose port 0 (auto) or a port between 1024 and 65535.');
    }
    state.port = input.port;
  }
  if (input.activeRouteKind) state.activeRouteKind = input.activeRouteKind;
  if (typeof input.relayUrl === 'string') {
    const trimmed = input.relayUrl.trim();
    if (!trimmed) {
      state.relayUrl = '';
    } else {
      const norm = normalizeBrowserRelayUrl(trimmed, state.hostDeviceId);
      state.relayUrl = norm?.httpBase ?? '';
    }
  }
  state.updatedAt = Date.now();

  if (!wasEnabled && state.enabled) {
    logEvent(
      'gateway_enabled',
      null,
      '',
      state.activeRouteKind,
      `port:${state.port}`,
      'recorded',
      'Phone Access turned on.',
    );
  } else if (wasEnabled && !state.enabled) {
    logEvent(
      'gateway_disabled',
      null,
      '',
      state.activeRouteKind,
      '',
      'recorded',
      'Phone Access turned off and active phone sessions disconnected.',
    );
  }
  return browserGetMobileGatewayOverview();
}

export async function browserCreateMobilePairingInvite(input?: {
  routeKind?: MobileRouteKind;
  scope?: MobilePairingScope;
  label?: string;
}): Promise<MobilePairingInviteView> {
  const routeKind = input?.routeKind ?? state.activeRouteKind;
  const routeInfo = buildRoutes().find((r) => r.routeKind === routeKind);
  if (!routeInfo || !routeInfo.ready || !routeInfo.wsUrl) {
    throw new Error(routeInfo?.detail ?? 'Selected route is not ready.');
  }
  if (!state.enabled) {
    state.enabled = true;
    state.activeRouteKind = routeKind;
    state.updatedAt = Date.now();
  }

  let code = '';
  for (let i = 0; i < 8; i += 1) {
    code += ALPHABET[(seq * 7 + i * 13 + Math.floor(Math.random() * ALPHABET.length)) % ALPHABET.length]!;
  }
  const formatted = formatPairingCode(code);
  const now = Date.now();
  const fpPrefix = state.hostFingerprint.slice(0, 9);
  const uri = buildMobilePairingUri({
    hostDeviceId: state.hostDeviceId,
    hostFingerprintPrefix: fpPrefix,
    pairingCode: code,
    routeKind,
    wsUrl: routeInfo.wsUrl,
    hostDisplayName: state.hostDisplayName,
  });

  const invite: MobilePairingInviteView = {
    id: nextId('minv'),
    codeHint: `${code.slice(0, 4)}••••`,
    routeKind,
    scope: input?.scope ?? 'full_control',
    label: input?.label?.trim() ?? '',
    pairingCode: formatted,
    pairingUri: uri,
    wsUrl: routeInfo.wsUrl,
    createdAt: now,
    expiresAt: now + 10 * 60 * 1000,
    consumedAt: null,
    revokedAt: null,
    failedAttempts: 0,
  };
  state.invites = [invite, ...state.invites];
  logEvent(
    'invite_created',
    null,
    '',
    routeKind,
    routeInfo.wsUrl,
    'recorded',
    'Created 10-minute single-use phone pairing code.',
  );
  return invite;
}

export async function browserCancelMobilePairingInvite(inviteId: string): Promise<void> {
  const now = Date.now();
  state.invites = state.invites.map((inv) =>
    inv.id === inviteId && !inv.consumedAt ? { ...inv, revokedAt: now } : inv,
  );
  logEvent('invite_cancelled', null, '', state.activeRouteKind, '', 'recorded', 'Cancelled unused phone pairing code.');
}

export async function browserRevokePairedPhone(
  phoneId: string,
  reason?: string | null,
): Promise<MobileGatewayOverview> {
  const target = state.phones.find((p) => p.phoneId === phoneId);
  if (!target) throw new Error('Paired phone not found.');
  const now = Date.now();
  const cleanReason = reason?.trim() || 'Revoked by owner from desktop';
  state.phones = state.phones.map((p) =>
    p.phoneId === phoneId
      ? { ...p, status: 'revoked', online: false, revokedAt: now, revokedReason: cleanReason }
      : p,
  );
  logEvent('phone_revoked', phoneId, target.displayName, target.lastRouteKind, '', 'revoked', cleanReason);
  return browserGetMobileGatewayOverview();
}

export async function browserListMobileActivityLog(limit = 50): Promise<MobileActivityEntry[]> {
  return state.activity.slice(0, limit);
}
