// Browser preview & offline test fallback for Bucket B.16:
// Pair computers on the local network (Windows <-> Linux), open the same bot and conversation,
// disconnect while preserving unsent drafts, reconnect and reconcile, revoke one device, and
// reject unpaired access attempts cleanly.
import type {
  Channel,
  ChannelMessage,
  ChannelMessagePage,
  ChatMessage,
  MessagePage,
  Minion,
  Role,
  Thread,
} from './api';
import type {
  ActiveHomeConnection,
  ComputerPlatform,
  ComputersOverview,
  CreatePairingInviteInput,
  DiscoveredLanHost,
  LocalDeviceIdentity,
  NetworkActivityEntry,
  PairedComputer,
  PairingInviteView,
  PairingScope,
  RemoteWorkspaceSnapshot,
  UpdateLocalComputerInput,
} from './computersApi';

export const BROWSER_COMPUTERS_STORAGE_KEY = 'mbots-v2-computers-preview-v1';

export interface SimulatedLanHomeFixture {
  deviceId: string;
  displayName: string;
  platform: ComputerPlatform;
  fingerprint: string;
  host: string;
  port: number;
  online: boolean;
  revokedLocalDevice: boolean;
  validInvites: Array<{
    id: string;
    secret: string;
    scope: PairingScope;
    expiresAt: number;
    consumed: boolean;
    revoked: boolean;
  }>;
  roles: Role[];
  minions: Minion[];
  threadsByMinion: Record<string, Thread[]>;
  messagesByThread: Record<string, ChatMessage[]>;
  channels: Channel[];
  channelMessagesByChannel: Record<string, ChannelMessage[]>;
}

interface StoredComputersState {
  identity: LocalDeviceIdentity;
  lanAdvertisedHost: string;
  invites: Array<PairingInviteView & { secret?: string }>;
  pairedComputers: PairedComputer[];
  activeHome: ActiveHomeConnection | null;
  activity: NetworkActivityEntry[];
  simulatedHome: SimulatedLanHomeFixture | null;
}

let seq = 1;
function makeId(prefix: string): string {
  seq += 1;
  return `${prefix}-${Date.now().toString(36)}-${seq.toString(36)}`;
}

function defaultLocalIdentity(now: number): LocalDeviceIdentity {
  return {
    deviceId: 'dev-local-win-01',
    displayName: 'Founder Laptop',
    platform: 'windows',
    fingerprint: 'A4F1-9C20-7E8B-11D4',
    role: 'standalone',
    lanEnabled: false,
    lanPort: 48160,
    discoveryEnabled: false,
    createdAt: now,
    updatedAt: now,
  };
}

function readState(): StoredComputersState {
  const now = Date.now();
  try {
    const raw = window.localStorage.getItem(BROWSER_COMPUTERS_STORAGE_KEY);
    if (!raw) {
      return {
        identity: defaultLocalIdentity(now),
        lanAdvertisedHost: '192.168.1.42',
        invites: [],
        pairedComputers: [],
        activeHome: null,
        activity: [],
        simulatedHome: null,
      };
    }
    const parsed = JSON.parse(raw) as Partial<StoredComputersState>;
    return {
      identity: parsed.identity ?? defaultLocalIdentity(now),
      lanAdvertisedHost: parsed.lanAdvertisedHost ?? '192.168.1.42',
      invites: Array.isArray(parsed.invites) ? parsed.invites : [],
      pairedComputers: Array.isArray(parsed.pairedComputers) ? parsed.pairedComputers : [],
      activeHome: parsed.activeHome ?? null,
      activity: Array.isArray(parsed.activity) ? parsed.activity : [],
      simulatedHome: parsed.simulatedHome ?? null,
    };
  } catch {
    return {
      identity: defaultLocalIdentity(now),
      lanAdvertisedHost: '192.168.1.42',
      invites: [],
      pairedComputers: [],
      activeHome: null,
      activity: [],
      simulatedHome: null,
    };
  }
}

function writeState(state: StoredComputersState): void {
  window.localStorage.setItem(BROWSER_COMPUTERS_STORAGE_KEY, JSON.stringify(state));
}

export function resetBrowserComputersState(): void {
  try {
    window.localStorage.removeItem(BROWSER_COMPUTERS_STORAGE_KEY);
  } catch {
    // ignore
  }
}

function pushActivity(
  state: StoredComputersState,
  entry: Omit<NetworkActivityEntry, 'id' | 'createdAt'>,
): void {
  state.activity.unshift({
    id: makeId('net'),
    createdAt: Date.now(),
    ...entry,
  });
  if (state.activity.length > 200) {
    state.activity.length = 200;
  }
}

/** Test & preview helper: configure a simulated LAN Home computer (e.g. Studio Linux). */
export function seedSimulatedLanHome(home: SimulatedLanHomeFixture): void {
  const state = readState();
  state.simulatedHome = home;
  writeState(state);
}

/** Test & preview helper: toggle whether the simulated LAN Home computer is reachable. */
export function setSimulatedLanHomeOnline(online: boolean): void {
  const state = readState();
  if (state.simulatedHome) {
    state.simulatedHome.online = online;
    writeState(state);
  }
}

/** Test & preview helper: append a message directly on Home while Peer is offline. */
export function appendSimulatedHomeMessage(threadId: string, content: string, role: 'user' | 'assistant' = 'assistant'): void {
  const state = readState();
  if (!state.simulatedHome) return;
  const list = state.simulatedHome.messagesByThread[threadId] ?? [];
  const now = Date.now();
  list.push({
    id: makeId('msg-home'),
    threadId,
    role,
    content,
    thinking: null,
    toolEvents: [],
    status: 'completed',
    providerId: role === 'assistant' ? 'claude' : null,
    modelId: role === 'assistant' ? 'sonnet' : null,
    errorText: null,
    createdAt: now,
    completedAt: now,
  });
  state.simulatedHome.messagesByThread[threadId] = list;
  writeState(state);
}

/** Test & preview helper: revoke this Peer from the Home computer side. */
export function revokeLocalPeerFromSimulatedHome(reason = 'Revoked from Home workstation'): void {
  const state = readState();
  if (!state.simulatedHome) return;
  state.simulatedHome.revokedLocalDevice = true;
  if (state.activeHome && state.activeHome.homeDeviceId === state.simulatedHome.deviceId) {
    state.activeHome.status = 'revoked';
    state.activeHome.statusReason = `This computer's access was revoked by ${state.simulatedHome.displayName}: ${reason}`;
  }
  const pc = state.pairedComputers.find((c) => c.deviceId === state.simulatedHome?.deviceId);
  if (pc) {
    pc.status = 'revoked';
    pc.revokedAt = Date.now();
    pc.revokedReason = reason;
    pc.online = false;
  }
  pushActivity(state, {
    eventKind: 'device_revoked',
    deviceId: state.simulatedHome.deviceId,
    deviceName: state.simulatedHome.displayName,
    routeKind: 'lan',
    remoteAddr: `${state.simulatedHome.host}:${state.simulatedHome.port}`,
    outcome: 'revoked',
    detail: `Access revoked by Home: ${reason}`,
  });
  writeState(state);
}

/** Test & preview helper: simulate an unpaired machine trying to open this Home workspace. */
export function simulateUnpairedAccessAttempt(
  attackerName = 'Unpaired Guest Laptop',
  remoteAddr = '192.168.1.99:54120',
): { denied: boolean; code: string; message: string } {
  const state = readState();
  const message = 'This computer is not paired with the Home workspace.';
  pushActivity(state, {
    eventKind: 'unpaired_denied',
    deviceId: 'dev-unpaired-guest',
    deviceName: attackerName,
    routeKind: 'lan',
    remoteAddr,
    outcome: 'denied',
    detail: 'Blocked unpaired computer from opening the workspace.',
  });
  writeState(state);
  return { denied: true, code: 'PAIRING_REQUIRED', message };
}

export function browserGetComputersOverview(): ComputersOverview {
  const state = readState();
  const now = Date.now();
  const invites: PairingInviteView[] = state.invites.map((inv) => ({
    id: inv.id,
    scope: inv.scope,
    label: inv.label,
    inviteCode: null,
    createdAt: inv.createdAt,
    expiresAt: inv.expiresAt,
    consumedAt: inv.consumedAt,
    consumedByDeviceId: inv.consumedByDeviceId,
    revokedAt: inv.revokedAt,
    failedAttempts: inv.failedAttempts,
    active: !inv.consumedAt && !inv.revokedAt && now <= inv.expiresAt && inv.failedAttempts < 5,
  }));
  const paired = state.pairedComputers.map((pc) => ({
    ...pc,
    online:
      pc.status === 'paired' &&
      ((pc.relation === 'home_host' &&
        state.activeHome?.homeDeviceId === pc.deviceId &&
        state.activeHome.status === 'connected') ||
        (pc.relation === 'peer_client' && state.identity.lanEnabled && pc.online)),
  }));
  return {
    identity: state.identity,
    lanServerRunning: state.identity.lanEnabled,
    lanListenAddr: state.identity.lanEnabled ? `0.0.0.0:${state.identity.lanPort}` : null,
    lanAdvertisedHost: state.lanAdvertisedHost,
    activeInvites: invites,
    pairedComputers: paired,
    activeHome: state.activeHome,
    recentActivity: state.activity.slice(0, 50),
  };
}

export function browserUpdateLocalComputerSettings(
  input: UpdateLocalComputerInput,
): ComputersOverview {
  const state = readState();
  if (input.displayName !== undefined && input.displayName !== null) {
    const clean = input.displayName.trim();
    if (!clean) throw new Error('Computer name cannot be empty.');
    if (clean.length > 64) throw new Error('Computer name must be 64 characters or fewer.');
    state.identity.displayName = clean;
  }
  if (input.lanEnabled !== undefined && input.lanEnabled !== null) {
    state.identity.lanEnabled = input.lanEnabled;
    state.identity.role = input.lanEnabled
      ? 'home'
      : state.identity.role === 'home'
        ? 'standalone'
        : state.identity.role;
    pushActivity(state, {
      eventKind: input.lanEnabled ? 'lan_hosting_enabled' : 'lan_hosting_disabled',
      deviceId: state.identity.deviceId,
      deviceName: state.identity.displayName,
      routeKind: 'lan',
      remoteAddr: input.lanEnabled
        ? `${state.lanAdvertisedHost}:${state.identity.lanPort}`
        : 'local',
      outcome: input.lanEnabled ? 'allowed' : 'recorded',
      detail: input.lanEnabled
        ? 'Encrypted local network service started.'
        : 'Local network hosting turned off.',
    });
  }
  if (input.lanPort !== undefined && input.lanPort !== null) {
    if (input.lanPort !== 0 && input.lanPort < 1024) {
      throw new Error('Choose a local network port between 1024 and 65535.');
    }
    state.identity.lanPort = input.lanPort || 48160;
  }
  if (input.discoveryEnabled !== undefined && input.discoveryEnabled !== null) {
    state.identity.discoveryEnabled = input.discoveryEnabled;
  }
  state.identity.updatedAt = Date.now();
  writeState(state);
  return browserGetComputersOverview();
}

export function browserCreatePairingInvite(
  input: CreatePairingInviteInput = {},
): PairingInviteView {
  const state = readState();
  if (!state.identity.lanEnabled) {
    state.identity.lanEnabled = true;
    state.identity.role = 'home';
  }
  const scope: PairingScope = input.scope === 'workspace_read' ? 'workspace_read' : 'workspace_read_write';
  const label = (input.label ?? '').trim().slice(0, 80);
  const ttl = Math.max(1, Math.min(30, input.ttlMinutes ?? 10));
  const now = Date.now();
  const id = makeId('inv');
  const secret = btoa(`mbots-secret-${id}-${Math.random().toString(36).slice(2)}`)
    .replace(/\+/g, '-')
    .replace(/\//g, '_')
    .replace(/=+$/, '');
  const fpPrefix = state.identity.fingerprint.slice(0, 9);
  const inviteCode = `mbots-lan://1/${state.lanAdvertisedHost}:${state.identity.lanPort}/${id}/${secret}/${fpPrefix}`;

  const created: PairingInviteView & { secret?: string } = {
    id,
    scope,
    label,
    inviteCode,
    secret,
    createdAt: now,
    expiresAt: now + ttl * 60_000,
    consumedAt: null,
    consumedByDeviceId: null,
    revokedAt: null,
    failedAttempts: 0,
    active: true,
  };
  state.invites.unshift(created);
  pushActivity(state, {
    eventKind: 'invite_created',
    deviceId: state.identity.deviceId,
    deviceName: state.identity.displayName,
    routeKind: 'lan',
    remoteAddr: `${state.lanAdvertisedHost}:${state.identity.lanPort}`,
    outcome: 'recorded',
    detail: `Created single-use pairing invite (expires in ${ttl} min, scope: ${scope}).`,
  });
  writeState(state);
  return created;
}

export function browserCancelPairingInvite(inviteId: string): void {
  const state = readState();
  const inv = state.invites.find((i) => i.id === inviteId);
  if (inv && !inv.consumedAt && !inv.revokedAt) {
    inv.revokedAt = Date.now();
    inv.active = false;
    pushActivity(state, {
      eventKind: 'invite_cancelled',
      deviceId: state.identity.deviceId,
      deviceName: state.identity.displayName,
      routeKind: 'lan',
      remoteAddr: 'local',
      outcome: 'revoked',
      detail: `Cancelled pairing invite ${inviteId}.`,
    });
    writeState(state);
  }
}

export function browserScanLanComputers(): DiscoveredLanHost[] {
  const state = readState();
  if (!state.simulatedHome || !state.simulatedHome.online) {
    return [];
  }
  return [
    {
      deviceId: state.simulatedHome.deviceId,
      displayName: state.simulatedHome.displayName,
      platform: state.simulatedHome.platform,
      fingerprint: state.simulatedHome.fingerprint,
      host: state.simulatedHome.host,
      port: state.simulatedHome.port,
    },
  ];
}

export function browserPairWithHome(inviteCode: string): PairedComputer {
  const state = readState();
  const trimmed = inviteCode.trim();
  if (!trimmed.startsWith('mbots-lan://1/')) {
    throw new Error('Pairing invite must start with mbots-lan://1/.');
  }
  const rest = trimmed.slice('mbots-lan://1/'.length);
  const parts = rest.split('/');
  if (parts.length !== 4) {
    throw new Error('Pairing invite format is incomplete or invalid.');
  }
  const [endpoint, inviteId, secret, fpPrefix] = parts;
  const home = state.simulatedHome;
  if (!home || `${home.host}:${home.port}` !== endpoint) {
    pushActivity(state, {
      eventKind: 'pairing_denied',
      deviceId: null,
      deviceName: 'Unknown computer',
      routeKind: 'lan',
      remoteAddr: endpoint ?? '',
      outcome: 'denied',
      detail: 'Could not reach a Home computer matching this pairing invite.',
    });
    writeState(state);
    throw new Error('Could not reach a Home computer at that local network address.');
  }
  if (!home.online) {
    throw new Error(`Could not reach ${home.displayName} at ${endpoint}. Check that Home is online.`);
  }
  if (!home.fingerprint.toUpperCase().startsWith((fpPrefix ?? '').toUpperCase())) {
    pushActivity(state, {
      eventKind: 'pairing_denied',
      deviceId: home.deviceId,
      deviceName: home.displayName,
      routeKind: 'lan',
      remoteAddr: endpoint ?? '',
      outcome: 'denied',
      detail: 'Home computer identity fingerprint did not match this pairing invite.',
    });
    writeState(state);
    throw new Error('Home computer identity fingerprint did not match this pairing invite.');
  }
  const inv = home.validInvites.find((i) => i.id === inviteId);
  const now = Date.now();
  if (!inv) {
    pushActivity(state, {
      eventKind: 'pairing_denied',
      deviceId: home.deviceId,
      deviceName: home.displayName,
      routeKind: 'lan',
      remoteAddr: endpoint ?? '',
      outcome: 'denied',
      detail: 'Pairing invite was not found on this Home computer.',
    });
    writeState(state);
    throw new Error('Pairing invite was not found on this Home computer.');
  }
  if (inv.revoked) throw new Error('This pairing invite was cancelled.');
  if (inv.consumed) throw new Error('This pairing invite has already been used.');
  if (now > inv.expiresAt) throw new Error('This pairing invite expired. Generate a fresh invite on Home.');
  if (inv.secret !== secret) {
    pushActivity(state, {
      eventKind: 'pairing_denied',
      deviceId: home.deviceId,
      deviceName: home.displayName,
      routeKind: 'lan',
      remoteAddr: endpoint ?? '',
      outcome: 'denied',
      detail: 'Pairing invite code did not match.',
    });
    writeState(state);
    throw new Error('Pairing invite code did not match.');
  }

  inv.consumed = true;
  home.revokedLocalDevice = false;

  const paired: PairedComputer = {
    deviceId: home.deviceId,
    relation: 'home_host',
    displayName: home.displayName,
    platform: home.platform,
    fingerprint: home.fingerprint,
    scope: inv.scope,
    routeKind: 'lan',
    lastEndpoint: `${home.host}:${home.port}`,
    status: 'paired',
    pairedAt: now,
    lastSeenAt: now,
    revokedAt: null,
    revokedReason: '',
    online: false,
  };
  state.pairedComputers = state.pairedComputers.filter((c) => c.deviceId !== home.deviceId);
  state.pairedComputers.unshift(paired);
  if (!state.identity.lanEnabled) state.identity.role = 'peer';
  pushActivity(state, {
    eventKind: 'device_paired',
    deviceId: home.deviceId,
    deviceName: home.displayName,
    routeKind: 'lan',
    remoteAddr: `${home.host}:${home.port}`,
    outcome: 'allowed',
    detail: `Paired with Home computer ${home.displayName} (${home.platform}).`,
  });
  writeState(state);
  return paired;
}

export function browserConnectToHome(
  homeDeviceId: string,
  endpointOverride?: string | null,
): ActiveHomeConnection {
  const state = readState();
  const rec = state.pairedComputers.find(
    (c) => c.deviceId === homeDeviceId && c.relation === 'home_host',
  );
  if (!rec) throw new Error('Paired Home computer not found.');
  if (rec.status === 'revoked') {
    throw new Error('Access to this Home computer was revoked. Pair again with a new invite.');
  }
  const home = state.simulatedHome;
  if (!home || home.deviceId !== homeDeviceId) {
    throw new Error('Could not reach Home computer on the local network.');
  }
  if (!home.online) {
    const err = `Could not reach ${home.displayName} at ${rec.lastEndpoint}. Check that Home is online.`;
    if (state.activeHome && state.activeHome.homeDeviceId === homeDeviceId) {
      state.activeHome.status = 'offline';
      state.activeHome.statusReason = err;
    }
    pushActivity(state, {
      eventKind: 'session_disconnected',
      deviceId: homeDeviceId,
      deviceName: rec.displayName,
      routeKind: 'lan',
      remoteAddr: rec.lastEndpoint,
      outcome: 'disconnected',
      detail: err,
    });
    writeState(state);
    throw new Error(err);
  }
  if (home.revokedLocalDevice) {
    const msg = `This computer's access was revoked by ${home.displayName}.`;
    rec.status = 'revoked';
    rec.revokedAt = Date.now();
    rec.revokedReason = msg;
    if (state.activeHome && state.activeHome.homeDeviceId === homeDeviceId) {
      state.activeHome.status = 'revoked';
      state.activeHome.statusReason = msg;
    }
    pushActivity(state, {
      eventKind: 'device_revoked',
      deviceId: homeDeviceId,
      deviceName: rec.displayName,
      routeKind: 'lan',
      remoteAddr: rec.lastEndpoint,
      outcome: 'revoked',
      detail: msg,
    });
    writeState(state);
    throw new Error(msg);
  }

  const now = Date.now();
  const wasOffline =
    state.activeHome?.homeDeviceId === homeDeviceId && state.activeHome.status === 'offline';
  const endpoint = endpointOverride?.trim() || `${home.host}:${home.port}`;
  rec.lastEndpoint = endpoint;
  rec.lastSeenAt = now;
  const active: ActiveHomeConnection = {
    homeDeviceId: home.deviceId,
    homeName: home.displayName,
    homePlatform: home.platform,
    homeFingerprint: home.fingerprint,
    endpoint,
    scope: rec.scope,
    status: 'connected',
    statusReason: 'Encrypted local network session active.',
    connectedAt: now,
    lastSyncedAt: now,
  };
  state.activeHome = active;
  pushActivity(state, {
    eventKind: wasOffline ? 'session_reconnected' : 'session_connected',
    deviceId: home.deviceId,
    deviceName: home.displayName,
    routeKind: 'lan',
    remoteAddr: endpoint,
    outcome: wasOffline ? 'reconnected' : 'allowed',
    detail: wasOffline
      ? 'Reconnected to Home computer over encrypted LAN session.'
      : 'Connected to Home computer over encrypted LAN session.',
  });
  writeState(state);
  return active;
}

export function browserDisconnectFromHome(
  reason?: string | null,
): ActiveHomeConnection | null {
  const state = readState();
  if (!state.activeHome) return null;
  state.activeHome.status = 'offline';
  state.activeHome.statusReason =
    reason?.trim() || 'Disconnected from Home computer. Unsent local drafts are preserved.';
  pushActivity(state, {
    eventKind: 'session_disconnected',
    deviceId: state.activeHome.homeDeviceId,
    deviceName: state.activeHome.homeName,
    routeKind: 'lan',
    remoteAddr: state.activeHome.endpoint,
    outcome: 'disconnected',
    detail: state.activeHome.statusReason,
  });
  writeState(state);
  return state.activeHome;
}

export function browserReturnToLocalWorkspace(): void {
  const state = readState();
  state.activeHome = null;
  writeState(state);
}

export function browserRevokePairedComputer(
  deviceId: string,
  reason?: string | null,
): PairedComputer {
  const state = readState();
  const rec = state.pairedComputers.find((c) => c.deviceId === deviceId);
  if (!rec) throw new Error('Paired computer not found.');
  const cleanReason = reason?.trim() || 'Revoked by owner';
  const now = Date.now();
  rec.status = 'revoked';
  rec.revokedAt = now;
  rec.revokedReason = cleanReason;
  rec.online = false;
  if (state.activeHome && state.activeHome.homeDeviceId === deviceId) {
    state.activeHome.status = 'revoked';
    state.activeHome.statusReason = cleanReason;
  }
  pushActivity(state, {
    eventKind: 'device_revoked',
    deviceId,
    deviceName: rec.displayName,
    routeKind: rec.routeKind,
    remoteAddr: rec.lastEndpoint,
    outcome: 'revoked',
    detail: `Revoked access for ${rec.displayName}: ${cleanReason}`,
  });
  writeState(state);
  return rec;
}

function requireActiveConnectedHome(state: StoredComputersState): SimulatedLanHomeFixture {
  if (!state.activeHome) throw new Error('Not connected to a Home computer.');
  if (state.activeHome.status === 'revoked') {
    throw new Error(`DEVICE_REVOKED: ${state.activeHome.statusReason}`);
  }
  const home = state.simulatedHome;
  if (!home || home.deviceId !== state.activeHome.homeDeviceId) {
    throw new Error('HOME_OFFLINE: Home computer is unreachable.');
  }
  if (home.revokedLocalDevice) {
    state.activeHome.status = 'revoked';
    state.activeHome.statusReason = `This computer's access was revoked by ${home.displayName}.`;
    const pc = state.pairedComputers.find((c) => c.deviceId === home.deviceId);
    if (pc) {
      pc.status = 'revoked';
      pc.revokedAt = Date.now();
    }
    writeState(state);
    throw new Error(`DEVICE_REVOKED: ${state.activeHome.statusReason}`);
  }
  if (state.activeHome.status !== 'connected' || !home.online) {
    state.activeHome.status = 'offline';
    state.activeHome.statusReason =
      'Home computer is currently offline. Your local draft is preserved — click Reconnect when Home is reachable.';
    writeState(state);
    throw new Error(`HOME_OFFLINE: ${state.activeHome.statusReason}`);
  }
  return home;
}

export function browserGetRemoteWorkspaceSnapshot(): RemoteWorkspaceSnapshot {
  const state = readState();
  const home = requireActiveConnectedHome(state);
  const now = Date.now();
  state.activeHome!.lastSyncedAt = now;
  writeState(state);
  return {
    homeDeviceId: home.deviceId,
    homeName: home.displayName,
    homePlatform: home.platform,
    homeFingerprint: home.fingerprint,
    scope: state.activeHome!.scope,
    roles: home.roles,
    minions: home.minions,
    threadsByMinion: home.threadsByMinion,
    channels: home.channels,
    syncedAt: now,
  };
}

export function browserGetRemoteThreadMessages(
  threadId: string,
  limit = 80,
  beforeId?: string | null,
): MessagePage {
  const state = readState();
  const home = requireActiveConnectedHome(state);
  const full = home.messagesByThread[threadId] ?? [];
  const beforeIdx = beforeId ? full.findIndex((m) => m.id === beforeId) : -1;
  const all = beforeIdx > 0 ? full.slice(0, beforeIdx) : full;
  const slice = all.slice(-Math.max(1, Math.min(200, limit)));
  return {
    messages: slice,
    hasMore: all.length > slice.length,
    nextBeforeId: all.length > slice.length ? slice[0]?.id ?? null : null,
  };
}

export function browserSendRemoteThreadMessage(
  threadId: string,
  clientMessageId: string,
  content: string,
): ChatMessage {
  const state = readState();
  const home = requireActiveConnectedHome(state);
  if (state.activeHome!.scope !== 'workspace_read_write') {
    throw new Error('This computer has read-only access to the Home workspace.');
  }
  const clean = content.trim();
  if (!clean) throw new Error('Message content cannot be empty.');
  const list = home.messagesByThread[threadId] ?? [];
  const existing = list.find((m) => m.id === clientMessageId);
  if (existing) return existing;
  const now = Date.now();
  const msg: ChatMessage = {
    id: clientMessageId,
    threadId,
    role: 'user',
    content: clean,
    thinking: null,
    toolEvents: [],
    status: 'completed',
    providerId: null,
    modelId: null,
    errorText: null,
    createdAt: now,
    completedAt: now,
  };
  list.push(msg);
  home.messagesByThread[threadId] = list;
  // Update minion preview on Home
  for (const [mid, threads] of Object.entries(home.threadsByMinion)) {
    if (threads.some((t) => t.id === threadId)) {
      const m = home.minions.find((x) => x.id === mid);
      if (m) {
        m.lastMessagePreview = clean.slice(0, 120);
        m.lastMessageAt = now;
      }
      break;
    }
  }
  state.activeHome!.lastSyncedAt = now;
  writeState(state);
  return msg;
}

export function browserGetRemoteChannelMessages(
  channelId: string,
  limit = 80,
  beforeId?: string | null,
): ChannelMessagePage {
  const state = readState();
  const home = requireActiveConnectedHome(state);
  const full = home.channelMessagesByChannel[channelId] ?? [];
  const beforeIdx = beforeId ? full.findIndex((m) => m.id === beforeId) : -1;
  const all = beforeIdx > 0 ? full.slice(0, beforeIdx) : full;
  const slice = all.slice(-Math.max(1, Math.min(200, limit)));
  return {
    messages: slice,
    hasMore: all.length > slice.length,
    nextBeforeId: all.length > slice.length ? slice[0]?.id ?? null : null,
  };
}

export function browserListNetworkActivity(limit = 50): NetworkActivityEntry[] {
  const state = readState();
  return state.activity.slice(0, Math.max(1, Math.min(200, limit)));
}
